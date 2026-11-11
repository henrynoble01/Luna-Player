use std::fs::{File, Metadata};
use std::io::{self, Read};
use std::path::Path;
use std::path::PathBuf;
use std::process::Stdio;
use std::thread;
use std::time::{Duration, Instant};

use serde::Deserialize;

use crate::contracts::{CommandError, CommandErrorCode};
use crate::media_tools::hidden_command;

use super::formats::{classify_media_extension, extension_for};
use super::identity::{media_id, thumbnail_key};
use super::models::{make_command_error, MediaItem, MediaType};
use super::paths::{io_error, normalize_existing_file, path_to_string, system_time_to_rfc3339};

const MAX_IMAGE_HEADER_BYTES: u64 = 1_048_576;
const FFPROBE_TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct ProbeMetadata {
    pub duration_ms: Option<u64>,
    pub width: Option<u32>,
    pub height: Option<u32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProbeErrorKind {
    Io,
    Unsupported,
    Malformed,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProbeError {
    pub kind: ProbeErrorKind,
    pub message: String,
}

impl ProbeError {
    fn io(error: io::Error) -> Self {
        Self {
            kind: ProbeErrorKind::Io,
            message: format!("could not read media header: {error}"),
        }
    }

    fn unsupported(message: impl Into<String>) -> Self {
        Self {
            kind: ProbeErrorKind::Unsupported,
            message: message.into(),
        }
    }

    fn malformed(message: impl Into<String>) -> Self {
        Self {
            kind: ProbeErrorKind::Malformed,
            message: message.into(),
        }
    }
}

/// Metadata extraction is deliberately a trait so a real media probe crate or
/// native engine can be added later without changing directory enumeration.
pub trait MediaProbe: Send + Sync {
    fn probe(&self, path: &Path, media_type: MediaType) -> Result<ProbeMetadata, ProbeError>;
}

/// A `.ts` suffix is ambiguous: it can be an MPEG transport-stream video or
/// a TypeScript source file. Require the configured media probe to recognize
/// the file as a video before a scanner indexes it.
pub(crate) fn is_valid_video_file(path: &Path, probe: &dyn MediaProbe) -> bool {
    if extension_for(path).as_deref() != Some("ts") {
        return true;
    }

    probe.probe(path, MediaType::Video).is_ok()
}

/// Classify a file for directory/catalog scans. Most supported formats are
/// identified by extension; `.ts` is the exception because it collides with
/// TypeScript source files and therefore must also pass a video-stream probe.
pub(crate) fn classify_scannable_media(
    path: &Path,
    include_images: bool,
    probe: &dyn MediaProbe,
) -> Option<MediaType> {
    let media_type = classify_media_extension(path, include_images)?;
    if media_type == MediaType::Video && !is_valid_video_file(path, probe) {
        return None;
    }
    Some(media_type)
}

/// Dependency-free MVP probe. It can read dimensions from common image
/// headers, while video duration/container metadata remains unknown until a
/// probe crate is approved. Unknown duration is represented as `None`, never a
/// guessed value.
#[derive(Debug, Default, Clone, Copy)]
pub struct BasicMediaProbe;

impl MediaProbe for BasicMediaProbe {
    fn probe(&self, path: &Path, media_type: MediaType) -> Result<ProbeMetadata, ProbeError> {
        match media_type {
            MediaType::Video => Err(ProbeError::unsupported(
                "video duration and resolution probing is not configured",
            )),
            MediaType::Image => {
                let extension = extension_for(path).ok_or_else(|| {
                    ProbeError::unsupported("the image has no recognized extension")
                })?;
                let header = read_header(path)?;
                let (width, height) = image_dimensions(&extension, &header)?;
                Ok(ProbeMetadata {
                    duration_ms: None,
                    width: Some(width),
                    height: Some(height),
                })
            }
        }
    }
}

/// Convert a probe failure into the diagnostic shape used by directory scans.
/// A probe failure must never hide an otherwise readable file; callers should
/// retain the media item and surface this diagnostic separately.
pub fn probe_diagnostic(path: &Path, error: &ProbeError) -> MetadataDiagnostic {
    MetadataDiagnostic {
        code: CommandErrorCode::ProbeFailed,
        message: error.message.clone(),
        path: path.to_string_lossy().into_owned(),
    }
}

#[derive(Debug, Deserialize)]
struct FfprobeDocument {
    #[serde(default)]
    streams: Vec<FfprobeStream>,
    #[serde(default)]
    format: FfprobeFormat,
}

#[derive(Debug, Deserialize)]
struct FfprobeStream {
    width: Option<u32>,
    height: Option<u32>,
    duration: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
struct FfprobeFormat {
    duration: Option<String>,
}

/// FFprobe-backed metadata adapter. The executable path is injected by the
/// application resource resolver, so packaged builds do not depend on PATH.
#[derive(Debug, Clone)]
pub struct FfprobeMediaProbe {
    program: PathBuf,
}

impl FfprobeMediaProbe {
    pub fn new(program: impl Into<PathBuf>) -> Self {
        Self {
            program: program.into(),
        }
    }
}

impl MediaProbe for FfprobeMediaProbe {
    fn probe(&self, path: &Path, media_type: MediaType) -> Result<ProbeMetadata, ProbeError> {
        if media_type == MediaType::Image {
            return BasicMediaProbe.probe(path, media_type);
        }

        if extension_for(path).as_deref() == Some("ts") {
            ensure_mpeg_ts_sync(path)?;
        }

        let mut child = hidden_command(&self.program)
            .args([
                "-v",
                "error",
                "-select_streams",
                "v:0",
                "-show_entries",
                "stream=width,height,duration:format=duration",
                "-of",
                "json",
            ])
            .arg(path)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(ProbeError::io)?;
        let deadline = Instant::now() + FFPROBE_TIMEOUT;
        // Only one stream's numeric fields are printed. Discard stderr so a
        // large diagnostic cannot fill a pipe while waiting for the child.
        loop {
            match child.try_wait() {
                Ok(Some(_)) => break,
                Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(10)),
                result => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(ProbeError::io(result.err().unwrap_or_else(|| {
                        io::Error::new(io::ErrorKind::TimedOut, "ffprobe timed out")
                    })));
                }
            }
        }
        let output = child.wait_with_output().map_err(ProbeError::io)?;
        if !output.status.success() {
            File::open(path).map_err(ProbeError::io)?;
            return Err(ProbeError::unsupported("ffprobe could not read the media"));
        }

        let document = serde_json::from_slice::<FfprobeDocument>(&output.stdout)
            .map_err(|_| ProbeError::malformed("ffprobe returned invalid metadata"))?;
        let stream = document
            .streams
            .first()
            .ok_or_else(|| ProbeError::unsupported("media has no video stream"))?;
        let width = stream.width.filter(|value| *value > 0);
        let height = stream.height.filter(|value| *value > 0);
        let duration_ms = stream
            .duration
            .as_deref()
            .and_then(parse_probe_duration_ms)
            .or_else(|| {
                document
                    .format
                    .duration
                    .as_deref()
                    .and_then(parse_probe_duration_ms)
            });

        Ok(ProbeMetadata {
            duration_ms,
            width,
            height,
        })
    }
}

fn ensure_mpeg_ts_sync(path: &Path) -> Result<(), ProbeError> {
    if let Some(name) = path.file_name().and_then(|name| name.to_str()) {
        let lower = name.to_ascii_lowercase();
        if lower.ends_with(".d.ts") || lower.ends_with(".spec.ts") || lower.ends_with(".test.ts") {
            return Err(ProbeError::unsupported(
                "TypeScript source file is not an MPEG transport stream",
            ));
        }
    }

    let file = File::open(path).map_err(ProbeError::io)?;
    let mut header = Vec::with_capacity(4096);
    file.take(4096)
        .read_to_end(&mut header)
        .map_err(ProbeError::io)?;

    if !has_mpeg_ts_sync_bytes(&header) {
        return Err(ProbeError::unsupported(
            "file does not contain an MPEG transport stream sync header",
        ));
    }

    Ok(())
}

fn has_mpeg_ts_sync_bytes(bytes: &[u8]) -> bool {
    const SYNC_BYTE: u8 = 0x47;
    const PACKET_STRIDES: [usize; 3] = [188, 192, 204];

    if bytes.is_empty() {
        return false;
    }

    for stride in PACKET_STRIDES {
        if bytes.len() >= stride * 2 {
            let search_limit = stride.min(bytes.len() - stride);
            for offset in 0..search_limit {
                if bytes[offset] == SYNC_BYTE && bytes[offset + stride] == SYNC_BYTE {
                    return true;
                }
            }
        }
    }

    // For tiny clips shorter than two packets, require a leading 0x47 sync byte
    // and non-UTF8 binary payload so plain-text TypeScript files are rejected.
    bytes.len() < 376 && bytes[0] == SYNC_BYTE && std::str::from_utf8(bytes).is_err()
}

fn parse_probe_duration_ms(value: &str) -> Option<u64> {
    let seconds = value.parse::<f64>().ok()?;
    if !seconds.is_finite() || seconds < 0.0 {
        return None;
    }
    Some((seconds * 1000.0).round() as u64)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MetadataDiagnostic {
    pub code: CommandErrorCode,
    pub message: String,
    pub path: String,
}

#[derive(Debug, Clone)]
pub struct MetadataRead {
    pub media: MediaItem,
}

#[cfg(test)]
pub fn read_media_metadata(input_path: &str) -> Result<MediaItem, CommandError> {
    let probe = BasicMediaProbe;
    read_media_metadata_with_probe(input_path, &probe).map(|result| result.media)
}

pub fn read_media_metadata_with_probe(
    input_path: &str,
    probe: &dyn MediaProbe,
) -> Result<MetadataRead, CommandError> {
    let canonical_path = normalize_existing_file(input_path)?;
    let metadata =
        std::fs::metadata(&canonical_path).map_err(|error| io_error(input_path, error))?;
    let mut media = media_from_file(&canonical_path, &metadata, true)?;
    match probe.probe(&canonical_path, media.media_type) {
        Ok(metadata) => apply_probe_metadata(&mut media, metadata),
        Err(error) if media.extension == "ts" => {
            return Err(make_command_error(
                CommandErrorCode::UnsupportedMedia,
                format!(
                    "the .ts file is not a recognized video stream: {}",
                    error.message
                ),
                Some(input_path.to_owned()),
            ));
        }
        Err(_) => {}
    }
    Ok(MetadataRead { media })
}

pub(crate) fn media_from_file(
    canonical_path: &Path,
    metadata: &Metadata,
    include_images: bool,
) -> Result<MediaItem, CommandError> {
    let canonical_string = path_to_string(canonical_path);
    let media_type = classify_media_extension(canonical_path, include_images).ok_or_else(|| {
        make_command_error(
            CommandErrorCode::UnsupportedMedia,
            "the file extension is not supported by the library filter",
            Some(canonical_string.clone()),
        )
    })?;
    let modified_at = metadata
        .modified()
        .map_err(|error| io_error(&canonical_string, error))?;
    let id = media_id(canonical_path, metadata.len(), modified_at)?;
    let file_name = canonical_path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_else(|| canonical_string.clone());
    Ok(MediaItem {
        thumbnail_key: Some(thumbnail_key(&id)),
        id,
        canonical_path: canonical_string,
        file_name,
        extension: extension_for(canonical_path).unwrap_or_default(),
        media_type,
        size_bytes: metadata.len(),
        modified_at: system_time_to_rfc3339(modified_at),
        duration_ms: None,
        width: None,
        height: None,
        available: true,
        updated_at: system_time_to_rfc3339(std::time::SystemTime::now()),
    })
}

pub(crate) fn apply_probe_metadata(media: &mut MediaItem, metadata: ProbeMetadata) {
    let metadata = sanitize_probe_metadata(metadata);
    media.duration_ms = metadata.duration_ms;
    media.width = metadata.width;
    media.height = metadata.height;
}

fn sanitize_probe_metadata(metadata: ProbeMetadata) -> ProbeMetadata {
    let dimensions_are_valid = metadata.width.is_some_and(|width| width > 0)
        && metadata.height.is_some_and(|height| height > 0);

    ProbeMetadata {
        duration_ms: metadata.duration_ms,
        width: dimensions_are_valid.then_some(metadata.width.unwrap_or_default()),
        height: dimensions_are_valid.then_some(metadata.height.unwrap_or_default()),
    }
}

fn read_header(path: &Path) -> Result<Vec<u8>, ProbeError> {
    let file = File::open(path).map_err(ProbeError::io)?;
    let mut header = Vec::new();
    file.take(MAX_IMAGE_HEADER_BYTES)
        .read_to_end(&mut header)
        .map_err(ProbeError::io)?;
    Ok(header)
}

fn image_dimensions(extension: &str, bytes: &[u8]) -> Result<(u32, u32), ProbeError> {
    match extension {
        "png" => png_dimensions(bytes),
        "gif" => gif_dimensions(bytes),
        "bmp" => bmp_dimensions(bytes),
        "jpg" | "jpeg" => jpeg_dimensions(bytes),
        "webp" => webp_dimensions(bytes),
        _ => Err(ProbeError::unsupported(
            "the image format has no built-in header parser",
        )),
    }
}

fn png_dimensions(bytes: &[u8]) -> Result<(u32, u32), ProbeError> {
    if bytes.len() < 24 || &bytes[..8] != b"\x89PNG\r\n\x1a\n" {
        return Err(ProbeError::malformed("invalid PNG header"));
    }

    let width = u32::from_be_bytes(bytes[16..20].try_into().expect("length checked"));
    let height = u32::from_be_bytes(bytes[20..24].try_into().expect("length checked"));
    valid_dimensions(width, height)
}

fn gif_dimensions(bytes: &[u8]) -> Result<(u32, u32), ProbeError> {
    if bytes.len() < 10 || (&bytes[..6] != b"GIF87a" && &bytes[..6] != b"GIF89a") {
        return Err(ProbeError::malformed("invalid GIF header"));
    }

    let width = u16::from_le_bytes(bytes[6..8].try_into().expect("length checked")) as u32;
    let height = u16::from_le_bytes(bytes[8..10].try_into().expect("length checked")) as u32;
    valid_dimensions(width, height)
}

fn bmp_dimensions(bytes: &[u8]) -> Result<(u32, u32), ProbeError> {
    if bytes.len() < 26 || &bytes[..2] != b"BM" {
        return Err(ProbeError::malformed("invalid BMP header"));
    }

    let dib_size = u32::from_le_bytes(bytes[14..18].try_into().expect("length checked"));
    if dib_size == 12 {
        let width = u16::from_le_bytes(bytes[18..20].try_into().expect("length checked")) as u32;
        let height = u16::from_le_bytes(bytes[20..22].try_into().expect("length checked")) as u32;
        return valid_dimensions(width, height);
    }

    if dib_size < 40 || bytes.len() < 26 {
        return Err(ProbeError::malformed("unsupported BMP DIB header"));
    }

    let width =
        i32::from_le_bytes(bytes[18..22].try_into().expect("length checked")).unsigned_abs();
    let height =
        i32::from_le_bytes(bytes[22..26].try_into().expect("length checked")).unsigned_abs();
    valid_dimensions(width, height)
}

fn webp_dimensions(bytes: &[u8]) -> Result<(u32, u32), ProbeError> {
    if bytes.len() < 20 || &bytes[..4] != b"RIFF" || &bytes[8..12] != b"WEBP" {
        return Err(ProbeError::malformed("invalid WebP header"));
    }

    if &bytes[12..16] == b"VP8X" && bytes.len() >= 30 {
        let width = 1 + u24_le(&bytes[24..27]);
        let height = 1 + u24_le(&bytes[27..30]);
        return valid_dimensions(width, height);
    }

    // WebP lossless stores dimensions in the first four bytes following its
    // 0x2f signature. This covers common files without pretending to parse the
    // full codec bitstream.
    if &bytes[12..16] == b"VP8L" && bytes.len() >= 25 && bytes[20] == 0x2f {
        let width = 1 + (u16::from(bytes[21]) | (u16::from(bytes[22] & 0x3f) << 8)) as u32;
        let height = 1
            + (u32::from(bytes[22] >> 6)
                | (u32::from(bytes[23]) << 2)
                | (u32::from(bytes[24] & 0x0f) << 10));
        return valid_dimensions(width, height);
    }

    Err(ProbeError::unsupported(
        "this WebP variant is not supported by the built-in header parser",
    ))
}

fn jpeg_dimensions(bytes: &[u8]) -> Result<(u32, u32), ProbeError> {
    if bytes.len() < 2 || bytes[..2] != [0xff, 0xd8] {
        return Err(ProbeError::malformed("invalid JPEG header"));
    }

    let mut index = 2usize;
    while index + 1 < bytes.len() {
        if bytes[index] != 0xff {
            index += 1;
            continue;
        }

        while index < bytes.len() && bytes[index] == 0xff {
            index += 1;
        }
        if index >= bytes.len() {
            break;
        }

        let marker = bytes[index];
        index += 1;
        if marker == 0xd9 {
            break;
        }
        if marker == 0xd8 || marker == 0x01 || (0xd0..=0xd7).contains(&marker) {
            continue;
        }
        if index + 2 > bytes.len() {
            return Err(ProbeError::malformed("truncated JPEG segment"));
        }

        let segment_length = usize::from(u16::from_be_bytes(
            bytes[index..index + 2].try_into().expect("length checked"),
        ));
        if segment_length < 2 {
            return Err(ProbeError::malformed("invalid JPEG segment length"));
        }
        let segment_end = index + segment_length;
        if segment_end > bytes.len() {
            return Err(ProbeError::malformed("truncated JPEG segment"));
        }

        if is_jpeg_frame_marker(marker) {
            let frame = index + 2;
            if frame + 5 > segment_end {
                return Err(ProbeError::malformed("truncated JPEG frame header"));
            }
            let height = u32::from(u16::from_be_bytes(
                bytes[frame + 1..frame + 3]
                    .try_into()
                    .expect("length checked"),
            ));
            let width = u32::from(u16::from_be_bytes(
                bytes[frame + 3..frame + 5]
                    .try_into()
                    .expect("length checked"),
            ));
            return valid_dimensions(width, height);
        }

        index = segment_end;
    }

    Err(ProbeError::malformed(
        "JPEG frame dimensions were not found in the header",
    ))
}

fn is_jpeg_frame_marker(marker: u8) -> bool {
    matches!(
        marker,
        0xc0 | 0xc1 | 0xc2 | 0xc3 | 0xc5 | 0xc6 | 0xc7 | 0xc9 | 0xca | 0xcb | 0xcd | 0xce | 0xcf
    )
}

fn u24_le(bytes: &[u8]) -> u32 {
    u32::from(bytes[0]) | (u32::from(bytes[1]) << 8) | (u32::from(bytes[2]) << 16)
}

fn valid_dimensions(width: u32, height: u32) -> Result<(u32, u32), ProbeError> {
    if width == 0 || height == 0 {
        Err(ProbeError::malformed("media dimensions must be positive"))
    } else {
        Ok((width, height))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    struct RejectingProbe;

    impl MediaProbe for RejectingProbe {
        fn probe(&self, _path: &Path, _media_type: MediaType) -> Result<ProbeMetadata, ProbeError> {
            Err(ProbeError::unsupported("the file is not a video stream"))
        }
    }

    struct AcceptingProbe;

    impl MediaProbe for AcceptingProbe {
        fn probe(&self, _path: &Path, media_type: MediaType) -> Result<ProbeMetadata, ProbeError> {
            if media_type == MediaType::Video {
                Ok(ProbeMetadata::default())
            } else {
                Err(ProbeError::unsupported("the fixture is not an image"))
            }
        }
    }

    fn fixture_root(label: &str) -> std::path::PathBuf {
        let suffix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        std::env::temp_dir().join(format!(
            "luna-metadata-{label}-{}-{suffix}",
            std::process::id()
        ))
    }

    #[test]
    fn probes_png_dimensions_without_guessing_duration() {
        let root = fixture_root("png");
        fs::create_dir_all(&root).expect("fixture directory should be created");
        let path = root.join("poster.png");
        let mut png = vec![
            0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, // signature
            0, 0, 0, 13, b'I', b'H', b'D', b'R', // IHDR marker
            0, 0, 0, 0, // width
            0, 0, 0, 0, // height
        ];
        png[16..20].copy_from_slice(&1920_u32.to_be_bytes());
        png[20..24].copy_from_slice(&1080_u32.to_be_bytes());
        fs::write(&path, png).expect("PNG fixture should be written");

        let probe = BasicMediaProbe;
        let result = probe
            .probe(&path, MediaType::Image)
            .expect("PNG dimensions should be readable");
        assert_eq!(result.width, Some(1920));
        assert_eq!(result.height, Some(1080));
        assert_eq!(result.duration_ms, None);

        let media = read_media_metadata(&path.to_string_lossy())
            .expect("filesystem metadata should be returned for a supported image");
        assert_eq!(media.media_type, MediaType::Image);
        assert_eq!(media.width, Some(1920));
        assert_eq!(media.height, Some(1080));
        assert!(media.available);
        assert!(media.thumbnail_key.is_some());

        fs::remove_dir_all(root).expect("test fixture should be removed");
    }

    #[test]
    fn video_probe_failure_leaves_optional_fields_unknown() {
        let probe = BasicMediaProbe;
        let error = probe
            .probe(Path::new("movie.mp4"), MediaType::Video)
            .expect_err("video probe is intentionally unavailable");
        assert_eq!(error.kind, ProbeErrorKind::Unsupported);
    }

    #[test]
    fn typescript_sources_are_not_accepted_as_ts_videos() {
        let root = fixture_root("typescript");
        fs::create_dir_all(&root).expect("fixture directory should be created");
        let path = root.join("component.ts");
        fs::write(&path, "const title: string = 'Luna';")
            .expect("TypeScript fixture should be written");

        let error = read_media_metadata_with_probe(&path.to_string_lossy(), &RejectingProbe)
            .expect_err("a TypeScript source file must not be indexed as video");
        assert_eq!(error.code, CommandErrorCode::UnsupportedMedia);

        fs::remove_dir_all(root).expect("test fixture should be removed");
    }

    #[test]
    fn ts_is_scannable_only_when_the_probe_finds_a_video_stream() {
        assert_eq!(
            classify_scannable_media(Path::new("movie.ts"), false, &AcceptingProbe),
            Some(MediaType::Video)
        );
        assert_eq!(
            classify_scannable_media(Path::new("source.d.ts"), false, &RejectingProbe),
            None
        );
    }

    #[test]
    fn ffprobe_duration_parser_rejects_invalid_values_and_rounds_milliseconds() {
        assert_eq!(parse_probe_duration_ms("12.3456"), Some(12_346));
        assert_eq!(parse_probe_duration_ms("0"), Some(0));
        assert_eq!(parse_probe_duration_ms("NaN"), None);
        assert_eq!(parse_probe_duration_ms("-1"), None);
    }
}
