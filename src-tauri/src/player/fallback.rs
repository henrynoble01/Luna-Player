//! Explicit WebView2 fallback backend.
//!
//! This backend is a lifecycle/state adapter, not a decoder.  It exists so
//! command and event integration can be exercised without native DLLs.  A
//! production fallback still needs the player view to own an HTML5 `<video>`
//! element and mirror its media events; this module intentionally does not
//! turn an opaque path into a frontend URL.

use super::engine::{PlaybackBackendFactory, PlaybackEngine};
use super::types::{
    idle_snapshot, loaded_snapshot, no_media_error, validate_media_file, MediaReference,
    PlaybackError, PlaybackEventType, PlaybackSnapshot, PlaybackStatus, PlaybackUpscaleState,
    VideoUpscalePreset,
};
use super::upscale::compatibility_upscale_state;
use http::{Request, Response, StatusCode};
use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::sync::{Arc, Mutex};
use uuid::Uuid;

pub const FALLBACK_URI_SCHEME: &str = "luna-media";
const FALLBACK_URI_HOST: &str = "localhost";
const TOKEN_TTL_SECONDS: u64 = 15 * 60;
const MAX_FALLBACK_RESPONSE_BYTES: u64 = 8 * 1024 * 1024;

#[derive(Clone)]
struct MediaToken {
    media: MediaReference,
    expires_at: std::time::SystemTime,
}

/// App-owned capability registry for the HTML media fallback. A token grants
/// access to one validated media fingerprint only; it is not a filesystem
/// path and cannot be used to walk a directory.
#[derive(Clone, Default)]
pub struct FallbackMediaRegistry {
    tokens: Arc<Mutex<HashMap<String, MediaToken>>>,
}

impl FallbackMediaRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn register(&self, media: &MediaReference) -> Result<String, PlaybackError> {
        let _ = validate_media_file(media)?;
        let token = Uuid::new_v4().simple().to_string();
        self.tokens
            .lock()
            .map_err(|_| {
                crate::contracts::CommandError::new(
                    crate::contracts::CommandErrorCode::Internal,
                    "The fallback media registry is unavailable.",
                )
            })?
            .insert(
                token.clone(),
                MediaToken {
                    media: media.clone(),
                    expires_at: std::time::SystemTime::now()
                        + std::time::Duration::from_secs(TOKEN_TTL_SECONDS),
                },
            );
        // Tauri exposes registered protocols through a localhost origin on
        // Windows/WebView2. The `scheme://localhost` form is not a reliable
        // HTML media source there, even though the protocol handler receives
        // the same request shape.
        Ok(format!(
            "http://{FALLBACK_URI_SCHEME}.{FALLBACK_URI_HOST}/{token}"
        ))
    }

    pub fn revoke_media(&self, media_id: &str) {
        if let Ok(mut tokens) = self.tokens.lock() {
            tokens.retain(|_, token| token.media.id != media_id);
        }
    }

    /// Serve one opaque token with HTML-media byte-range semantics.
    pub fn serve(&self, request: Request<Vec<u8>>) -> Response<Vec<u8>> {
        let token = request.uri().path().trim_matches('/');
        if token.is_empty() || token.contains('/') {
            return response(StatusCode::NOT_FOUND, Vec::new(), &[]);
        }

        let entry = self.tokens.lock().ok().and_then(|mut tokens| {
            let expired = tokens
                .get(token)
                .is_some_and(|entry| entry.expires_at <= std::time::SystemTime::now());
            if expired {
                tokens.remove(token);
                None
            } else {
                tokens.get(token).cloned()
            }
        });
        let Some(entry) = entry else {
            return response(StatusCode::NOT_FOUND, Vec::new(), &[]);
        };

        let path = std::path::Path::new(&entry.media.canonical_path);
        let Ok(metadata) = std::fs::metadata(path) else {
            return response(StatusCode::GONE, Vec::new(), &[]);
        };
        if !metadata.is_file()
            || metadata.len() != entry.media.size_bytes
            || !modified_matches(metadata.modified().ok(), &entry.media.modified_at)
        {
            self.revoke_media(&entry.media.id);
            return response(StatusCode::GONE, Vec::new(), &[]);
        }

        let length = metadata.len();
        let (start, requested_end, requested_partial) =
            match parse_range(request.headers().get("range"), length) {
                Ok(value) => value,
                Err(()) => {
                    return Response::builder()
                        .status(StatusCode::RANGE_NOT_SATISFIABLE)
                        .header("Access-Control-Allow-Origin", "*")
                        .header("Content-Range", format!("bytes */{length}"))
                        .body(Vec::new())
                        .unwrap_or_else(|_| Response::new(Vec::new()));
                }
            };

        // The synchronous Tauri protocol handler must not read an entire
        // multi-gigabyte movie into one response. Returning a bounded partial
        // response lets WebView2 request the next range while keeping decode
        // and seek latency predictable.
        let end =
            requested_end.min(start.saturating_add(MAX_FALLBACK_RESPONSE_BYTES.saturating_sub(1)));
        let partial = requested_partial || end < length.saturating_sub(1);

        let body_len = end.saturating_sub(start).saturating_add(1);
        let Ok(body_len_usize) = usize::try_from(body_len) else {
            return response(StatusCode::RANGE_NOT_SATISFIABLE, Vec::new(), &[]);
        };
        let Ok(mut file) = File::open(path) else {
            return response(StatusCode::GONE, Vec::new(), &[]);
        };
        if file.seek(SeekFrom::Start(start)).is_err() {
            return response(StatusCode::GONE, Vec::new(), &[]);
        }
        let mut body = vec![0; body_len_usize];
        if file.read_exact(&mut body).is_err() {
            return response(StatusCode::GONE, Vec::new(), &[]);
        }

        let status = if partial {
            StatusCode::PARTIAL_CONTENT
        } else {
            StatusCode::OK
        };
        let mut builder = Response::builder()
            .status(status)
            // Anonymous access is authorized by the unguessable capability
            // token. Web Audio requires CORS for this separate media origin.
            .header("Access-Control-Allow-Origin", "*")
            .header("Accept-Ranges", "bytes")
            .header("Content-Length", body.len().to_string())
            .header("Content-Type", content_type(path));
        if partial {
            builder = builder.header("Content-Range", format!("bytes {start}-{end}/{length}"));
        }
        builder
            .body(body)
            .unwrap_or_else(|_| Response::new(Vec::new()))
    }
}

fn response(status: StatusCode, body: Vec<u8>, headers: &[(&str, &str)]) -> Response<Vec<u8>> {
    let mut builder = Response::builder()
        .status(status)
        .header("Access-Control-Allow-Origin", "*");
    for (name, value) in headers {
        builder = builder.header(*name, *value);
    }
    builder
        .body(body)
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

fn parse_range(value: Option<&http::HeaderValue>, length: u64) -> Result<(u64, u64, bool), ()> {
    if length == 0 {
        return Ok((0, 0, false));
    }
    let Some(value) = value else {
        return Ok((0, length - 1, false));
    };
    let value = value.to_str().map_err(|_| ())?;
    let range = value
        .strip_prefix("bytes=")
        .ok_or(())?
        .split(',')
        .next()
        .ok_or(())?;
    let (start, end) = range.split_once('-').ok_or(())?;
    if start.is_empty() {
        let suffix = end.parse::<u64>().map_err(|_| ())?;
        if suffix == 0 {
            return Err(());
        }
        return Ok((length.saturating_sub(suffix), length - 1, true));
    }
    let start = start.parse::<u64>().map_err(|_| ())?;
    if start >= length {
        return Err(());
    }
    let end = if end.is_empty() {
        length - 1
    } else {
        end.parse::<u64>().map_err(|_| ())?.min(length - 1)
    };
    if end < start {
        return Err(());
    }
    Ok((start, end, true))
}

fn modified_matches(actual: Option<std::time::SystemTime>, expected: &str) -> bool {
    let Some(actual) = actual else {
        return false;
    };
    let Some(expected) = chrono::DateTime::parse_from_rfc3339(expected).ok() else {
        return false;
    };
    expected.timestamp_nanos_opt()
        == chrono::DateTime::<chrono::Utc>::from(actual).timestamp_nanos_opt()
}

fn content_type(path: &std::path::Path) -> &'static str {
    match path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase()
        .as_str()
    {
        "mp4" | "m4v" => "video/mp4",
        "webm" => "video/webm",
        "mov" => "video/quicktime",
        "avi" => "video/x-msvideo",
        "mkv" => "video/x-matroska",
        "ts" | "m2ts" => "video/mp2t",
        "3gp" => "video/3gpp",
        "wmv" => "video/x-ms-wmv",
        _ => "application/octet-stream",
    }
}

pub struct FallbackFactory {
    pub registry: FallbackMediaRegistry,
}

impl FallbackFactory {
    pub fn new(registry: FallbackMediaRegistry) -> Self {
        Self { registry }
    }
}

impl PlaybackBackendFactory for FallbackFactory {
    fn create(&self) -> Box<dyn PlaybackEngine> {
        Box::new(WebView2FallbackBackend::new(self.registry.clone()))
    }
}

pub struct WebView2FallbackBackend {
    snapshot: PlaybackSnapshot,
    viewport_width: u32,
    viewport_height: u32,
    fullscreen: bool,
    registry: FallbackMediaRegistry,
    media_id: Option<String>,
    requested_upscale: VideoUpscalePreset,
    upscale_revision: u64,
}

impl WebView2FallbackBackend {
    pub fn new(registry: FallbackMediaRegistry) -> Self {
        Self {
            snapshot: idle_snapshot(),
            viewport_width: 0,
            viewport_height: 0,
            fullscreen: false,
            registry,
            media_id: None,
            requested_upscale: VideoUpscalePreset::Off,
            upscale_revision: 0,
        }
    }

    fn require_media(&self) -> Result<(), PlaybackError> {
        if self.snapshot.media_id.is_none() {
            return Err(no_media_error());
        }
        Ok(())
    }
}

impl Default for WebView2FallbackBackend {
    fn default() -> Self {
        Self::new(FallbackMediaRegistry::new())
    }
}

impl PlaybackEngine for WebView2FallbackBackend {
    fn open(&mut self, media: &MediaReference) -> Result<(), PlaybackError> {
        let _ = validate_media_file(media)?;
        self.snapshot = loaded_snapshot(media);
        self.snapshot.media_source = Some(self.registry.register(media)?);
        self.upscale_revision += 1;
        self.snapshot.upscale_state = Some(compatibility_upscale_state(
            self.requested_upscale,
            self.upscale_revision,
        ));
        self.media_id = Some(media.id.clone());
        Ok(())
    }

    fn play(&mut self) -> Result<(), PlaybackError> {
        self.require_media()?;
        self.snapshot.status = PlaybackStatus::Playing;
        self.snapshot.error = None;
        Ok(())
    }

    fn pause(&mut self) -> Result<(), PlaybackError> {
        self.require_media()?;
        self.snapshot.status = PlaybackStatus::Paused;
        self.snapshot.error = None;
        Ok(())
    }

    fn seek(&mut self, position_ms: u64) -> Result<(), PlaybackError> {
        self.require_media()?;
        self.snapshot.position_ms = if self.snapshot.duration_ms == 0 {
            position_ms
        } else {
            position_ms.min(self.snapshot.duration_ms)
        };
        self.snapshot.status = if self.snapshot.status == PlaybackStatus::Ended {
            PlaybackStatus::Paused
        } else {
            self.snapshot.status
        };
        self.snapshot.error = None;
        Ok(())
    }

    fn set_volume(&mut self, value: f32) -> Result<(), PlaybackError> {
        self.require_media()?;
        self.snapshot.volume = value;
        self.snapshot.error = None;
        Ok(())
    }

    fn set_speed(&mut self, value: f32) -> Result<(), PlaybackError> {
        self.require_media()?;
        self.snapshot.speed = value;
        self.snapshot.error = None;
        Ok(())
    }

    fn select_audio_track(&mut self, id: Option<i32>) -> Result<(), PlaybackError> {
        self.require_media()?;
        self.snapshot.audio_track = id;
        self.snapshot.error = None;
        Ok(())
    }

    fn select_subtitle_track(&mut self, _id: Option<i32>) -> Result<(), PlaybackError> {
        Err(super::types::invalid_argument(
            "Subtitle loading is unavailable in compatibility mode.",
        ))
    }

    fn resize(&mut self, width: u32, height: u32) -> Result<(), PlaybackError> {
        self.viewport_width = width;
        self.viewport_height = height;
        Ok(())
    }

    fn set_fullscreen(&mut self, enabled: bool) -> Result<(), PlaybackError> {
        self.fullscreen = enabled;
        Ok(())
    }

    fn set_upscale_preset(&mut self, preset: VideoUpscalePreset) -> Result<(), PlaybackError> {
        self.requested_upscale = preset;
        self.upscale_revision += 1;
        let state = compatibility_upscale_state(preset, self.upscale_revision);
        if self.snapshot.media_id.is_some() {
            self.snapshot.upscale_state = Some(state);
        }
        Ok(())
    }

    fn upscale_state(&self) -> Option<PlaybackUpscaleState> {
        Some(compatibility_upscale_state(
            self.requested_upscale,
            self.upscale_revision,
        ))
    }

    fn state(&self) -> PlaybackSnapshot {
        self.snapshot.clone()
    }

    fn poll(&mut self) -> Result<Option<PlaybackEventType>, PlaybackError> {
        // The HTML video element is the real decoder and clock in the WebView2
        // compatibility path. Advancing a second synthetic clock here causes
        // Rust time events and browser time events to fight over the seek bar,
        // and it also makes every seek look like a fresh buffer operation.
        Ok(None)
    }

    fn close(&mut self) -> Result<(), PlaybackError> {
        self.snapshot = idle_snapshot();
        if let Some(media_id) = self.media_id.take() {
            self.registry.revoke_media(&media_id);
        }
        self.viewport_width = 0;
        self.viewport_height = 0;
        self.fullscreen = false;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn media_fixture() -> (std::path::PathBuf, MediaReference) {
        let path = std::env::temp_dir().join(format!("luna-fallback-{}.mp4", Uuid::new_v4()));
        fs::write(&path, b"0123456789").unwrap();
        let canonical = fs::canonicalize(&path).unwrap();
        let metadata = fs::metadata(&canonical).unwrap();
        let modified = metadata.modified().unwrap();
        let id = crate::contracts::media_identity(
            &canonical,
            metadata.len(),
            chrono::DateTime::<chrono::Utc>::from(modified),
        )
        .unwrap();
        (
            path,
            MediaReference {
                id,
                canonical_path: canonical.to_string_lossy().into_owned(),
                size_bytes: metadata.len(),
                modified_at: crate::thumbnails::types::modified_at_string(modified),
            },
        )
    }

    #[test]
    fn token_serves_full_and_partial_content_without_exposing_path() {
        let (path, media) = media_fixture();
        let registry = FallbackMediaRegistry::new();
        let source = registry.register(&media).unwrap();
        assert!(source.starts_with("http://luna-media.localhost/"));
        assert!(!source.contains(&media.canonical_path));

        let full = registry.serve(Request::builder().uri(&source).body(Vec::new()).unwrap());
        assert_eq!(full.status(), StatusCode::OK);
        assert_eq!(
            full.headers().get("Access-Control-Allow-Origin").unwrap(),
            "*"
        );
        assert_eq!(full.body(), b"0123456789");

        let partial = registry.serve(
            Request::builder()
                .uri(&source)
                .header("Range", "bytes=2-5")
                .body(Vec::new())
                .unwrap(),
        );
        assert_eq!(partial.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(
            partial
                .headers()
                .get("Access-Control-Allow-Origin")
                .unwrap(),
            "*"
        );
        assert_eq!(partial.body(), b"2345");
        assert_eq!(
            partial.headers().get("Content-Range").unwrap(),
            "bytes 2-5/10"
        );

        fs::write(&path, b"changed").unwrap();
        let changed = registry.serve(Request::builder().uri(&source).body(Vec::new()).unwrap());
        assert_eq!(changed.status(), StatusCode::GONE);

        registry.revoke_media(&media.id);
        let revoked = registry.serve(Request::builder().uri(&source).body(Vec::new()).unwrap());
        assert_eq!(revoked.status(), StatusCode::NOT_FOUND);
        fs::remove_file(path).unwrap();
    }
}
