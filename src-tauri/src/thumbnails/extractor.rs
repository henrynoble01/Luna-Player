use super::error::{self, CommandError, CommandErrorCode};
use super::types::{MediaKind, ThumbnailSize, MAX_DECODE_DIMENSION, MAX_SOURCE_BYTES};
use crate::media_tools::hidden_command;
use serde::Deserialize;
use std::fs;
use std::io::{self, Read};
use std::path::Path;
use std::path::PathBuf;
use std::process::{Command, Output, Stdio};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

#[derive(Debug, Clone)]
pub struct DecodedFrame {
    pub width: u32,
    pub height: u32,
    /// Pixels are normalized to row-major RGBA8 before resizing/encoding.
    pub rgba: Vec<u8>,
}

impl DecodedFrame {
    pub fn new(width: u32, height: u32, rgba: Vec<u8>) -> Result<Self, CommandError> {
        let expected = (width as usize)
            .checked_mul(height as usize)
            .and_then(|pixels| pixels.checked_mul(4))
            .ok_or_else(|| error::internal("decoded thumbnail dimensions overflow"))?;
        if width == 0 || height == 0 || expected != rgba.len() {
            return Err(error::internal(
                "decoded thumbnail pixels do not match their dimensions",
            ));
        }
        if width > MAX_DECODE_DIMENSION || height > MAX_DECODE_DIMENSION {
            return Err(error::thumbnail_unavailable(
                "decoded thumbnail exceeds the safe decode dimensions",
                "",
            ));
        }
        Ok(Self {
            width,
            height,
            rgba,
        })
    }
}

pub struct VideoFrameRequest {
    pub target_size: ThumbnailSize,
    pub target_position_ms: Option<u64>,
}

const DEFAULT_FFMPEG_PROGRAM: &str = "ffmpeg";
const DEFAULT_FFPROBE_PROGRAM: &str = "ffprobe";
const PROBE_TIMEOUT: Duration = Duration::from_secs(5);
const FRAME_TIMEOUT: Duration = Duration::from_secs(8);
const MAX_HELPER_ALLOCATION: &str = "134217728";
const MAX_SOURCE_PIXELS: u64 = 8192 * 4320;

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

#[derive(Debug, Clone, Copy)]
struct ProbedMedia {
    width: u32,
    height: u32,
    duration_ms: Option<u64>,
}

#[derive(Clone)]
struct FfmpegFrameDecoder {
    ffmpeg_program: PathBuf,
    ffprobe_program: PathBuf,
}

impl FfmpegFrameDecoder {
    fn new(ffmpeg_program: impl Into<PathBuf>, ffprobe_program: impl Into<PathBuf>) -> Self {
        Self {
            ffmpeg_program: ffmpeg_program.into(),
            ffprobe_program: ffprobe_program.into(),
        }
    }

    fn probe(&self, path: &Path) -> Result<ProbedMedia, CommandError> {
        let mut command = hidden_command(&self.ffprobe_program);
        command
            .args([
                "-v",
                "error",
                "-max_alloc",
                MAX_HELPER_ALLOCATION,
                "-select_streams",
                "v:0",
                "-show_entries",
                "stream=width,height,duration:format=duration",
                "-of",
                "json",
            ])
            .arg(path);
        let output = run_helper(&mut command, path, "ffprobe", PROBE_TIMEOUT, 16 * 1024)?;

        if !output.status.success() {
            return Err(process_output_error(
                "ffprobe could not read media",
                path,
                &output,
            ));
        }

        let document =
            serde_json::from_slice::<FfprobeDocument>(&output.stdout).map_err(|error| {
                error::with_path(
                    CommandErrorCode::ThumbnailUnavailable,
                    format!("ffprobe returned invalid metadata: {error}"),
                    path.to_string_lossy(),
                )
            })?;
        let stream = document.streams.first().ok_or_else(|| {
            error::with_path(
                CommandErrorCode::ThumbnailUnavailable,
                "media does not contain a decodable video stream",
                path.to_string_lossy(),
            )
        })?;
        let width = stream.width.ok_or_else(|| {
            error::with_path(
                CommandErrorCode::ThumbnailUnavailable,
                "media dimensions are unavailable",
                path.to_string_lossy(),
            )
        })?;
        let height = stream.height.ok_or_else(|| {
            error::with_path(
                CommandErrorCode::ThumbnailUnavailable,
                "media dimensions are unavailable",
                path.to_string_lossy(),
            )
        })?;
        if width == 0 || height == 0 {
            return Err(error::with_path(
                CommandErrorCode::ThumbnailUnavailable,
                "media dimensions are invalid",
                path.to_string_lossy(),
            ));
        }
        if u64::from(width) * u64::from(height) > MAX_SOURCE_PIXELS {
            return Err(error::thumbnail_unavailable(
                "media dimensions exceed the thumbnail decode limit",
                path.to_string_lossy(),
            ));
        }

        let duration_ms = stream
            .duration
            .as_deref()
            .and_then(parse_duration_ms)
            .or_else(|| {
                document
                    .format
                    .duration
                    .as_deref()
                    .and_then(parse_duration_ms)
            });

        Ok(ProbedMedia {
            width,
            height,
            duration_ms,
        })
    }

    fn decode_frame(
        &self,
        path: &Path,
        media: ProbedMedia,
        target_size: ThumbnailSize,
        target_position_ms: Option<u64>,
    ) -> Result<DecodedFrame, CommandError> {
        let output_size = fit_inside(media.width, media.height, target_size);
        let expected_bytes = (output_size.width as usize)
            .checked_mul(output_size.height as usize)
            .and_then(|pixels| pixels.checked_mul(4))
            .ok_or_else(|| error::internal("ffmpeg thumbnail dimensions overflow"))?;
        let filter = format!(
            "scale=w={}:h={}:flags=lanczos,format=rgba",
            output_size.width, output_size.height
        );
        let position = target_position_ms
            .filter(|position| *position > 0)
            .map(|position| format!("{:.3}", position as f64 / 1000.0));

        let mut command = hidden_command(&self.ffmpeg_program);
        let max_pixels = MAX_SOURCE_PIXELS.to_string();
        command.args([
            "-hide_banner",
            "-loglevel",
            "error",
            "-nostdin",
            "-max_alloc",
            MAX_HELPER_ALLOCATION,
            "-filter_threads",
            "1",
            "-threads",
            "1",
            "-max_pixels",
            &max_pixels,
        ]);
        if let Some(position) = position.as_deref() {
            command.args(["-ss", position]);
        }
        command.args(["-i"]).arg(path).args([
            "-map",
            "0:v:0",
            "-frames:v",
            "1",
            "-threads:v",
            "1",
            "-vf",
            &filter,
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgba",
            "pipe:1",
        ]);
        let output = run_helper(&mut command, path, "ffmpeg", FRAME_TIMEOUT, expected_bytes)?;

        if !output.status.success() {
            return Err(process_output_error(
                "ffmpeg could not decode media",
                path,
                &output,
            ));
        }
        if output.stdout.len() != expected_bytes {
            return Err(error::with_path(
                CommandErrorCode::ThumbnailUnavailable,
                format!(
                    "ffmpeg returned {} bytes for a {}-byte frame",
                    output.stdout.len(),
                    expected_bytes
                ),
                path.to_string_lossy(),
            ));
        }

        DecodedFrame::new(output_size.width, output_size.height, output.stdout)
    }
}

/// Still-image adapter backed by the Windows-bundled FFmpeg helper. FFmpeg's
/// image2 demuxer applies supported orientation metadata and decodes JPEG,
/// PNG, WebP, GIF, and BMP sources without exposing source paths to callers.
#[derive(Clone)]
pub struct FfmpegImageDecoder {
    backend: FfmpegFrameDecoder,
}

impl FfmpegImageDecoder {
    pub fn new(ffmpeg_program: impl Into<PathBuf>, ffprobe_program: impl Into<PathBuf>) -> Self {
        Self {
            backend: FfmpegFrameDecoder::new(ffmpeg_program, ffprobe_program),
        }
    }

    pub fn from_system() -> Self {
        Self::new(DEFAULT_FFMPEG_PROGRAM, DEFAULT_FFPROBE_PROGRAM)
    }
}

impl Default for FfmpegImageDecoder {
    fn default() -> Self {
        Self::from_system()
    }
}

impl StillImageDecoder for FfmpegImageDecoder {
    fn decode(
        &self,
        path: &Path,
        target_size: ThumbnailSize,
    ) -> Result<DecodedFrame, CommandError> {
        validate_image_source_size(path)?;
        let media = self.backend.probe(path)?;
        self.backend.decode_frame(path, media, target_size, None)
    }
}

/// Video representative-frame adapter backed by FFmpeg/FFprobe. It performs
/// one fast seek near 10% when duration is available and otherwise asks for
/// the first decodable frame.
#[derive(Clone)]
pub struct FfmpegVideoDecoder {
    backend: FfmpegFrameDecoder,
}

impl FfmpegVideoDecoder {
    pub fn new(ffmpeg_program: impl Into<PathBuf>, ffprobe_program: impl Into<PathBuf>) -> Self {
        Self {
            backend: FfmpegFrameDecoder::new(ffmpeg_program, ffprobe_program),
        }
    }

    pub fn from_system() -> Self {
        Self::new(DEFAULT_FFMPEG_PROGRAM, DEFAULT_FFPROBE_PROGRAM)
    }
}

impl Default for FfmpegVideoDecoder {
    fn default() -> Self {
        Self::from_system()
    }
}

impl VideoRepresentativeDecoder for FfmpegVideoDecoder {
    fn decode_representative(
        &self,
        path: &Path,
        request: &VideoFrameRequest,
    ) -> Result<DecodedFrame, CommandError> {
        let media = self.backend.probe(path)?;
        let target_position_ms = request
            .target_position_ms
            .or_else(|| media.duration_ms.map(|duration| duration / 10));
        match self
            .backend
            .decode_frame(path, media, request.target_size, target_position_ms)
        {
            Err(error)
                if error.code == CommandErrorCode::ThumbnailUnavailable
                    && target_position_ms.is_some_and(|position| position > 0) =>
            {
                self.backend
                    .decode_frame(path, media, request.target_size, None)
            }
            result => result,
        }
    }
}

/// Adapter boundary for a Windows-compatible still-image decoder.
pub trait StillImageDecoder: Send + Sync {
    fn decode(&self, path: &Path, target_size: ThumbnailSize)
        -> Result<DecodedFrame, CommandError>;
}

/// Adapter boundary for the approved native/video extraction path. The
/// backend should seek once near 10% when duration is known and fall back to
/// its first decodable frame when that seek is unavailable.
pub trait VideoRepresentativeDecoder: Send + Sync {
    fn decode_representative(
        &self,
        path: &Path,
        request: &VideoFrameRequest,
    ) -> Result<DecodedFrame, CommandError>;
}

/// Backend-neutral frame extraction boundary used by the cache service.
pub trait FrameExtractor: Send + Sync {
    fn extract(
        &self,
        path: &Path,
        kind: MediaKind,
        target_size: ThumbnailSize,
        duration_ms: Option<u64>,
    ) -> Result<DecodedFrame, CommandError>;
}

pub struct ImageFrameExtractor {
    decoder: Arc<dyn StillImageDecoder>,
}

impl ImageFrameExtractor {
    pub fn new(decoder: Arc<dyn StillImageDecoder>) -> Self {
        Self { decoder }
    }
}

impl FrameExtractor for ImageFrameExtractor {
    fn extract(
        &self,
        path: &Path,
        kind: MediaKind,
        target_size: ThumbnailSize,
        _duration_ms: Option<u64>,
    ) -> Result<DecodedFrame, CommandError> {
        if kind != MediaKind::Image {
            return Err(error::new(
                CommandErrorCode::UnsupportedMedia,
                "the image extractor received a non-image source",
            ));
        }
        self.decoder.decode(path, target_size)
    }
}

pub struct VideoFrameExtractor {
    decoder: Arc<dyn VideoRepresentativeDecoder>,
}

impl VideoFrameExtractor {
    pub fn new(decoder: Arc<dyn VideoRepresentativeDecoder>) -> Self {
        Self { decoder }
    }
}

impl FrameExtractor for VideoFrameExtractor {
    fn extract(
        &self,
        path: &Path,
        kind: MediaKind,
        target_size: ThumbnailSize,
        duration_ms: Option<u64>,
    ) -> Result<DecodedFrame, CommandError> {
        if kind != MediaKind::Video {
            return Err(error::new(
                CommandErrorCode::UnsupportedMedia,
                "the video extractor received a non-video source",
            ));
        }
        self.decoder.decode_representative(
            path,
            &VideoFrameRequest {
                target_size,
                target_position_ms: duration_ms.map(|duration| duration / 10),
            },
        )
    }
}

pub struct CompositeFrameExtractor {
    image: ImageFrameExtractor,
    video: VideoFrameExtractor,
}

impl CompositeFrameExtractor {
    pub fn new(image: ImageFrameExtractor, video: VideoFrameExtractor) -> Self {
        Self { image, video }
    }

    pub fn with_ffmpeg(
        ffmpeg_program: impl Into<PathBuf>,
        ffprobe_program: impl Into<PathBuf>,
    ) -> Self {
        let ffmpeg_program = ffmpeg_program.into();
        let ffprobe_program = ffprobe_program.into();
        Self::new(
            ImageFrameExtractor::new(Arc::new(FallbackImageDecoder {
                primary: FfmpegImageDecoder::new(ffmpeg_program.clone(), ffprobe_program.clone()),
                fallback: BmpImageDecoder,
            })),
            VideoFrameExtractor::new(Arc::new(FfmpegVideoDecoder::new(
                ffmpeg_program,
                ffprobe_program,
            ))),
        )
    }

    pub fn with_system_ffmpeg() -> Self {
        Self::with_ffmpeg(DEFAULT_FFMPEG_PROGRAM, DEFAULT_FFPROBE_PROGRAM)
    }
}

impl Default for CompositeFrameExtractor {
    fn default() -> Self {
        Self::with_system_ffmpeg()
    }
}

impl FrameExtractor for CompositeFrameExtractor {
    fn extract(
        &self,
        path: &Path,
        kind: MediaKind,
        target_size: ThumbnailSize,
        duration_ms: Option<u64>,
    ) -> Result<DecodedFrame, CommandError> {
        match kind {
            MediaKind::Image => self.image.extract(path, kind, target_size, duration_ms),
            MediaKind::Video => self.video.extract(path, kind, target_size, duration_ms),
        }
    }
}

struct FallbackImageDecoder {
    primary: FfmpegImageDecoder,
    fallback: BmpImageDecoder,
}

impl StillImageDecoder for FallbackImageDecoder {
    fn decode(
        &self,
        path: &Path,
        target_size: ThumbnailSize,
    ) -> Result<DecodedFrame, CommandError> {
        match self.primary.decode(path, target_size) {
            Ok(frame) => Ok(frame),
            Err(primary_error) if MediaKind::from_path(path) == Some(MediaKind::Image) => {
                if path
                    .extension()
                    .is_some_and(|extension| extension.eq_ignore_ascii_case("bmp"))
                {
                    self.fallback
                        .decode(path, target_size)
                        .or(Err(primary_error))
                } else {
                    Err(primary_error)
                }
            }
            Err(error) => Err(error),
        }
    }
}

pub struct BmpImageDecoder;

impl StillImageDecoder for BmpImageDecoder {
    fn decode(
        &self,
        path: &Path,
        target_size: ThumbnailSize,
    ) -> Result<DecodedFrame, CommandError> {
        validate_image_source_size(path)?;
        let bytes = fs::read(path).map_err(|error| {
            error::with_path(
                CommandErrorCode::AccessDenied,
                format!("image source could not be read: {error}"),
                path.to_string_lossy(),
            )
        })?;
        let frame = decode_bmp(&bytes, MAX_DECODE_DIMENSION).map_err(|message| {
            error::with_path(
                CommandErrorCode::ThumbnailUnavailable,
                message,
                path.to_string_lossy(),
            )
        })?;
        resize_frame(frame, target_size)
    }
}

fn validate_image_source_size(path: &Path) -> Result<(), CommandError> {
    let metadata = fs::metadata(path).map_err(|error| {
        error::with_path(
            CommandErrorCode::NotFound,
            format!("media metadata could not be read: {error}"),
            path.to_string_lossy(),
        )
    })?;
    if !metadata.is_file() {
        return Err(error::with_path(
            CommandErrorCode::InvalidPath,
            "thumbnail source is not a regular file",
            path.to_string_lossy(),
        ));
    }
    if metadata.len() > MAX_SOURCE_BYTES {
        return Err(error::thumbnail_unavailable(
            "image source is too large to decode safely",
            path.to_string_lossy(),
        ));
    }
    Ok(())
}

fn parse_duration_ms(value: &str) -> Option<u64> {
    let seconds = value.parse::<f64>().ok()?;
    if !seconds.is_finite() || seconds < 0.0 {
        return None;
    }
    let milliseconds = (seconds * 1_000.0).round();
    if milliseconds > u64::MAX as f64 {
        None
    } else {
        Some(milliseconds as u64)
    }
}

fn run_helper(
    command: &mut Command,
    path: &Path,
    name: &str,
    timeout: Duration,
    stdout_limit: usize,
) -> Result<Output, CommandError> {
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| process_error(name, path, error))?;
    let stdout = child.stdout.take().expect("helper stdout is piped");
    let stderr = child.stderr.take().expect("helper stderr is piped");
    let deadline = Instant::now() + timeout;

    // A raw frame can exceed pipe capacity. Drain both pipes while the worker
    // watches the deadline, keeping at most one frame and a small diagnostic.
    let output = thread::scope(|scope| {
        let stdout = scope.spawn(move || read_helper_pipe(stdout, stdout_limit + 1));
        let stderr = scope.spawn(move || read_helper_pipe(stderr, 8 * 1024));
        let status = loop {
            match child.try_wait() {
                Ok(Some(status)) => break Ok(status),
                Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(10)),
                Ok(None) => {
                    break Err(io::Error::new(
                        io::ErrorKind::TimedOut,
                        "thumbnail helper timed out",
                    ))
                }
                Err(error) => break Err(error),
            }
        };
        if status.is_err() {
            let _ = child.kill();
            let _ = child.wait();
        }
        Ok::<_, io::Error>(Output {
            status: status?,
            stdout: stdout.join().expect("helper stdout reader panicked")?,
            stderr: stderr.join().expect("helper stderr reader panicked")?,
        })
    })
    .map_err(|error| {
        if error.kind() == io::ErrorKind::TimedOut {
            error::with_path(
                CommandErrorCode::ThumbnailTimeout,
                format!("{name} timed out"),
                path.to_string_lossy(),
            )
        } else {
            process_error(name, path, error)
        }
    })?;
    if output.stdout.len() > stdout_limit {
        return Err(error::thumbnail_unavailable(
            format!("{name} exceeded the thumbnail output limit"),
            path.to_string_lossy(),
        ));
    }
    Ok(output)
}

fn read_helper_pipe(pipe: impl Read, limit: usize) -> io::Result<Vec<u8>> {
    let mut bytes = Vec::with_capacity(limit);
    pipe.take(limit as u64).read_to_end(&mut bytes)?;
    Ok(bytes)
}

fn process_error(prefix: &str, path: &Path, error: std::io::Error) -> CommandError {
    error::with_path(
        CommandErrorCode::ThumbnailUnavailable,
        format!("{prefix}: {error}"),
        path.to_string_lossy(),
    )
}

fn process_output_error(prefix: &str, path: &Path, output: &Output) -> CommandError {
    let detail = String::from_utf8_lossy(&output.stderr)
        .trim()
        .chars()
        .take(512)
        .collect::<String>();
    let message = if detail.is_empty() {
        prefix.to_owned()
    } else {
        format!("{prefix}: {detail}")
    };
    error::with_path(
        CommandErrorCode::ThumbnailUnavailable,
        message,
        path.to_string_lossy(),
    )
}

pub fn fit_inside(source_width: u32, source_height: u32, target: ThumbnailSize) -> ThumbnailSize {
    if source_width == 0 || source_height == 0 {
        return ThumbnailSize::new(1, 1);
    }
    let scale = f64::min(
        target.width as f64 / source_width as f64,
        target.height as f64 / source_height as f64,
    )
    .min(1.0);
    let width = ((source_width as f64 * scale).round() as u32).max(1);
    let height = ((source_height as f64 * scale).round() as u32).max(1);
    ThumbnailSize::new(width, height)
}

pub fn resize_frame(
    frame: DecodedFrame,
    target: ThumbnailSize,
) -> Result<DecodedFrame, CommandError> {
    let output = fit_inside(frame.width, frame.height, target);
    if output.width == frame.width && output.height == frame.height {
        return Ok(frame);
    }

    let output_len = (output.width as usize)
        .checked_mul(output.height as usize)
        .and_then(|pixels| pixels.checked_mul(4))
        .ok_or_else(|| error::internal("resized thumbnail dimensions overflow"))?;
    let mut rgba = vec![0_u8; output_len];
    for output_y in 0..output.height {
        let source_y = (output_y as u64 * frame.height as u64 / output.height as u64) as u32;
        for output_x in 0..output.width {
            let source_x = (output_x as u64 * frame.width as u64 / output.width as u64) as u32;
            let source_index = ((source_y * frame.width + source_x) * 4) as usize;
            let output_index = ((output_y * output.width + output_x) * 4) as usize;
            rgba[output_index..output_index + 4]
                .copy_from_slice(&frame.rgba[source_index..source_index + 4]);
        }
    }
    DecodedFrame::new(output.width, output.height, rgba)
}

fn decode_bmp(bytes: &[u8], max_dimension: u32) -> Result<DecodedFrame, &'static str> {
    if bytes.len() < 54 || &bytes[..2] != b"BM" {
        return Err("unsupported image encoding; expected a Windows BMP");
    }
    let pixel_offset = read_u32(bytes, 10).ok_or("BMP pixel offset is truncated")? as usize;
    let dib_size = read_u32(bytes, 14).ok_or("BMP header is truncated")?;
    if dib_size < 40 {
        return Err("unsupported BMP header");
    }
    let width = read_i32(bytes, 18).ok_or("BMP width is truncated")?;
    let signed_height = read_i32(bytes, 22).ok_or("BMP height is truncated")?;
    let planes = read_u16(bytes, 26).ok_or("BMP planes are truncated")?;
    let bits_per_pixel = read_u16(bytes, 28).ok_or("BMP pixel depth is truncated")?;
    let compression = read_u32(bytes, 30).ok_or("BMP compression is truncated")?;
    if width <= 0
        || signed_height == 0
        || planes != 1
        || !matches!(bits_per_pixel, 24 | 32)
        || compression != 0
    {
        return Err("only uncompressed 24-bit or 32-bit BMP images are supported");
    }
    let height = signed_height.unsigned_abs();
    let width = width as u32;
    if width > max_dimension || height > max_dimension {
        return Err("BMP dimensions exceed the safe decode limit");
    }
    let bytes_per_pixel = (bits_per_pixel / 8) as usize;
    let row_stride = (width as usize * bytes_per_pixel).div_ceil(4) * 4;
    let required = row_stride
        .checked_mul(height as usize)
        .and_then(|size| pixel_offset.checked_add(size))
        .ok_or("BMP dimensions overflow")?;
    if required > bytes.len() {
        return Err("BMP pixel data is truncated");
    }

    let mut rgba = vec![0_u8; (width as usize) * (height as usize) * 4];
    let top_down = signed_height < 0;
    for output_y in 0..height as usize {
        let source_y = if top_down {
            output_y
        } else {
            height as usize - 1 - output_y
        };
        let row_start = pixel_offset + source_y * row_stride;
        for output_x in 0..width as usize {
            let source_index = row_start + output_x * bytes_per_pixel;
            let output_index = (output_y * width as usize + output_x) * 4;
            rgba[output_index] = bytes[source_index + 2];
            rgba[output_index + 1] = bytes[source_index + 1];
            rgba[output_index + 2] = bytes[source_index];
            rgba[output_index + 3] = if bytes_per_pixel == 4 {
                bytes[source_index + 3]
            } else {
                255
            };
        }
    }
    DecodedFrame::new(width, height, rgba).map_err(|_| "BMP pixels are invalid")
}

fn read_u16(bytes: &[u8], offset: usize) -> Option<u16> {
    Some(u16::from_le_bytes([
        *bytes.get(offset)?,
        *bytes.get(offset + 1)?,
    ]))
}

fn read_u32(bytes: &[u8], offset: usize) -> Option<u32> {
    Some(u32::from_le_bytes([
        *bytes.get(offset)?,
        *bytes.get(offset + 1)?,
        *bytes.get(offset + 2)?,
        *bytes.get(offset + 3)?,
    ]))
}

fn read_i32(bytes: &[u8], offset: usize) -> Option<i32> {
    Some(i32::from_le_bytes([
        *bytes.get(offset)?,
        *bytes.get(offset + 1)?,
        *bytes.get(offset + 2)?,
        *bytes.get(offset + 3)?,
    ]))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::sync::{Arc, Mutex};

    #[test]
    #[cfg(windows)]
    fn a_stalled_thumbnail_helper_times_out() {
        let mut command = hidden_command("powershell.exe");
        command.args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "Start-Sleep -Seconds 10",
        ]);
        let error = run_helper(
            &mut command,
            Path::new("fixture.mp4"),
            "test helper",
            Duration::from_millis(100),
            64,
        )
        .unwrap_err();
        assert_eq!(error.code, CommandErrorCode::ThumbnailTimeout);
    }

    #[test]
    fn fit_inside_preserves_aspect_ratio_without_upscaling() {
        assert_eq!(
            fit_inside(1920, 1080, ThumbnailSize::new(320, 320)),
            ThumbnailSize::new(320, 180)
        );
        assert_eq!(
            fit_inside(20, 10, ThumbnailSize::new(320, 320)),
            ThumbnailSize::new(20, 10)
        );
    }

    #[test]
    fn bmp_decoder_handles_bottom_up_bgr_pixels() {
        let bytes = tiny_red_bmp();
        let frame = decode_bmp(&bytes, MAX_DECODE_DIMENSION).unwrap();
        assert_eq!((frame.width, frame.height), (1, 1));
        assert_eq!(frame.rgba, vec![255, 0, 0, 255]);
    }

    #[test]
    fn video_extractor_requests_ten_percent_when_duration_is_known() {
        struct RecordingDecoder {
            position: Arc<Mutex<Option<u64>>>,
        }

        impl VideoRepresentativeDecoder for RecordingDecoder {
            fn decode_representative(
                &self,
                _path: &Path,
                request: &VideoFrameRequest,
            ) -> Result<DecodedFrame, CommandError> {
                *self.position.lock().unwrap() = request.target_position_ms;
                DecodedFrame::new(1, 1, vec![255, 0, 0, 255])
            }
        }

        let position = Arc::new(Mutex::new(None));
        let extractor = VideoFrameExtractor::new(Arc::new(RecordingDecoder {
            position: position.clone(),
        }));
        extractor
            .extract(
                Path::new("fixture.mp4"),
                MediaKind::Video,
                ThumbnailSize::new(128, 128),
                Some(12_345),
            )
            .unwrap();
        assert_eq!(*position.lock().unwrap(), Some(1_234));
    }

    #[test]
    fn ffmpeg_image_decoder_decodes_a_windows_fixture_when_available() {
        let ffmpeg_available = hidden_command(DEFAULT_FFMPEG_PROGRAM)
            .args(["-hide_banner", "-version"])
            .output()
            .is_ok();
        let ffprobe_available = hidden_command(DEFAULT_FFPROBE_PROGRAM)
            .args(["-hide_banner", "-version"])
            .output()
            .is_ok();
        if !ffmpeg_available || !ffprobe_available {
            return;
        }

        let root =
            std::env::temp_dir().join(format!("luna-thumbnail-ffmpeg-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        let path = root.join("fixture.bmp");
        fs::write(&path, tiny_red_bmp()).unwrap();

        let frame = FfmpegImageDecoder::default()
            .decode(&path, ThumbnailSize::new(64, 64))
            .unwrap();
        assert_eq!((frame.width, frame.height), (1, 1));
        assert_eq!(frame.rgba, vec![255, 0, 0, 255]);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn ffmpeg_video_decoder_extracts_from_a_large_file_and_recovers_from_a_bad_seek() {
        use std::io::{Seek, SeekFrom, Write};

        let ffmpeg_available = hidden_command(DEFAULT_FFMPEG_PROGRAM)
            .args(["-hide_banner", "-version"])
            .output()
            .is_ok();
        let ffprobe_available = hidden_command(DEFAULT_FFPROBE_PROGRAM)
            .args(["-hide_banner", "-version"])
            .output()
            .is_ok();
        if !ffmpeg_available || !ffprobe_available {
            return;
        }

        let root =
            std::env::temp_dir().join(format!("luna-thumbnail-video-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        let path = root.join("fixture.mp4");
        let status = hidden_command(DEFAULT_FFMPEG_PROGRAM)
            .args([
                "-hide_banner",
                "-loglevel",
                "error",
                "-y",
                "-f",
                "lavfi",
                "-i",
                "color=c=red:s=320x180:r=5:d=1",
                "-c:v",
                "mpeg4",
                "-pix_fmt",
                "yuv420p",
            ])
            .arg(&path)
            .status()
            .unwrap();
        assert!(status.success(), "could not create the video fixture");

        // Pad the MP4 with a valid free-space box. Its size exceeds the still
        // image limit without the decoder having to read that padding.
        let mut fixture = fs::OpenOptions::new().write(true).open(&path).unwrap();
        let original_length = fixture.seek(SeekFrom::End(0)).unwrap();
        let box_length = MAX_SOURCE_BYTES as u32;
        fixture.write_all(&box_length.to_be_bytes()).unwrap();
        fixture.write_all(b"free").unwrap();
        fixture
            .set_len(original_length + u64::from(box_length))
            .unwrap();
        drop(fixture);

        let frame = FfmpegVideoDecoder::default()
            .decode_representative(
                &path,
                &VideoFrameRequest {
                    target_size: ThumbnailSize::new(128, 128),
                    target_position_ms: None,
                },
            )
            .unwrap();
        assert_eq!((frame.width, frame.height), (128, 72));
        assert_eq!(frame.rgba.len(), 128 * 72 * 4);
        let recovered = FfmpegVideoDecoder::default()
            .decode_representative(
                &path,
                &VideoFrameRequest {
                    target_size: ThumbnailSize::new(128, 128),
                    target_position_ms: Some(10_000),
                },
            )
            .unwrap();
        assert_eq!(frame.rgba, recovered.rgba);
        fs::remove_dir_all(root).unwrap();
    }

    fn tiny_red_bmp() -> Vec<u8> {
        // 1x1, 24-bit BMP with one red pixel and a four-byte padded row.
        let mut bytes = vec![0_u8; 58];
        bytes[..2].copy_from_slice(b"BM");
        bytes[2..6].copy_from_slice(&58_u32.to_le_bytes());
        bytes[10..14].copy_from_slice(&54_u32.to_le_bytes());
        bytes[14..18].copy_from_slice(&40_u32.to_le_bytes());
        bytes[18..22].copy_from_slice(&1_i32.to_le_bytes());
        bytes[22..26].copy_from_slice(&1_i32.to_le_bytes());
        bytes[26..28].copy_from_slice(&1_u16.to_le_bytes());
        bytes[28..30].copy_from_slice(&24_u16.to_le_bytes());
        bytes[34..38].copy_from_slice(&4_u32.to_le_bytes());
        bytes[54..58].copy_from_slice(&[0, 0, 255, 0]);
        bytes
    }
}
