//! Playback helpers around the shared Rust command contracts.
//!
//! Serialized playback models live in `crate::contracts`.  This module only
//! adds validation and backend-neutral lifecycle helpers so engine adapters do
//! not duplicate or subtly change the application contract.

use crate::contracts::validate_media_reference as validate_contract_media_reference;
pub use crate::contracts::{
    CommandError, CommandErrorCode, EffectiveUpscaleProfile, MediaReference, PlaybackEvent,
    PlaybackEventType, PlaybackSnapshot, PlaybackStatus, PlaybackTrack, PlaybackTrackKind,
    PlaybackUpscaleState, UpscaleStatusCode, VideoUpscalePreset,
};
use std::fs;
use std::io;
use std::path::Path;

const SUPPORTED_EXTENSIONS: &[&str] = &[
    "mp4", "mkv", "avi", "mov", "webm", "m4v", "wmv", "ts", "m2ts", "3gp",
];

pub type PlaybackError = CommandError;

pub fn idle_snapshot() -> PlaybackSnapshot {
    PlaybackSnapshot {
        media_id: None,
        subtitle_session_id: None,
        position_ms: 0,
        duration_ms: 0,
        volume: 100.0,
        audio_state: None,
        speed: 1.0,
        audio_tracks: Vec::new(),
        subtitle_tracks: Vec::new(),
        audio_track: None,
        subtitle_track: None,
        media_source: None,
        upscale_state: None,
        status: PlaybackStatus::Idle,
        error: None,
    }
}

pub fn loading_snapshot(media: &MediaReference) -> PlaybackSnapshot {
    let mut snapshot = idle_snapshot();
    snapshot.media_id = Some(media.id.clone());
    snapshot.status = PlaybackStatus::Loading;
    snapshot
}

pub fn loaded_snapshot(media: &MediaReference) -> PlaybackSnapshot {
    let mut snapshot = loading_snapshot(media);
    snapshot.status = PlaybackStatus::Loaded;
    snapshot
}

pub fn failed_snapshot(media: &MediaReference, error: CommandError) -> PlaybackSnapshot {
    let mut snapshot = loading_snapshot(media);
    snapshot.status = PlaybackStatus::Error;
    snapshot.error = Some(error);
    snapshot
}

pub fn event_from_snapshot(
    event_type: PlaybackEventType,
    snapshot: &PlaybackSnapshot,
) -> PlaybackEvent {
    let progress = event_type == PlaybackEventType::TimeUpdated;
    PlaybackEvent {
        event_type,
        media_id: snapshot.media_id.clone(),
        subtitle_session_id: snapshot.subtitle_session_id.clone(),
        position_ms: snapshot.position_ms,
        sampled_at_ms: (progress && snapshot.status == PlaybackStatus::Playing)
            .then(|| chrono::Utc::now().timestamp_millis()),
        duration_ms: snapshot.duration_ms,
        volume: snapshot.volume,
        speed: snapshot.speed,
        audio_tracks: (!progress).then(|| snapshot.audio_tracks.clone()),
        subtitle_tracks: (!progress).then(|| snapshot.subtitle_tracks.clone()),
        audio_track: snapshot.audio_track,
        subtitle_track: snapshot.subtitle_track,
        media_source: snapshot.media_source.clone(),
        upscale_state: if progress {
            None
        } else {
            snapshot.upscale_state.clone()
        },
        error: snapshot.error.clone(),
    }
}

pub fn invalid_argument(message: impl Into<String>) -> CommandError {
    // The frozen contract has no separate invalid-argument code. Playback
    // parameter validation is an operation failure, not a path failure.
    CommandError::new(CommandErrorCode::Playback, message)
}

pub fn no_media_error() -> CommandError {
    CommandError::new(CommandErrorCode::Playback, "No media is currently open.")
}

pub fn worker_error(message: impl Into<String>) -> CommandError {
    CommandError::new(CommandErrorCode::Playback, message)
}

pub fn validate_media_shape(media: &MediaReference) -> Result<(), CommandError> {
    validate_contract_media_reference(media)
}

pub fn is_supported_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .map(|extension| {
            SUPPORTED_EXTENSIONS
                .iter()
                .any(|supported| extension.eq_ignore_ascii_case(supported))
        })
        .unwrap_or(false)
}

/// Revalidate the opaque path at open time. Selection and open are separate
/// operations, so the drive can disappear or permissions can change between
/// them. Unicode and UNC paths remain `Path` values throughout this check.
pub fn validate_media_file(media: &MediaReference) -> Result<fs::Metadata, CommandError> {
    validate_media_shape(media)?;

    let path = Path::new(&media.canonical_path);
    let metadata = fs::metadata(path).map_err(|error| map_io_error(error, path))?;
    if !metadata.is_file() {
        return Err(CommandError::with_path(
            CommandErrorCode::UnsupportedMedia,
            "The selected path is not a media file.",
            media.canonical_path.clone(),
        ));
    }

    if metadata.len() != media.size_bytes {
        return Err(CommandError::with_path(
            CommandErrorCode::Playback,
            "The media file changed after it was selected.",
            media.canonical_path.clone(),
        ));
    }

    if !is_supported_extension(path) {
        return Err(CommandError::with_path(
            CommandErrorCode::UnsupportedMedia,
            "The playback backend does not support this media extension.",
            media.canonical_path.clone(),
        ));
    }

    Ok(metadata)
}

fn map_io_error(error: io::Error, path: &Path) -> CommandError {
    let path = path.to_string_lossy().into_owned();
    match error.kind() {
        io::ErrorKind::NotFound => CommandError::with_path(
            CommandErrorCode::NotFound,
            "The media file could not be found.",
            path,
        ),
        io::ErrorKind::PermissionDenied => CommandError::with_path(
            CommandErrorCode::AccessDenied,
            "The media file could not be read.",
            path,
        ),
        _ => CommandError::with_path(
            CommandErrorCode::Playback,
            format!("Unable to inspect the media file: {error}"),
            path,
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::{
        event_from_snapshot, idle_snapshot, is_supported_extension, validate_media_shape,
        PlaybackEventType, PlaybackStatus, PlaybackTrack, PlaybackTrackKind,
    };
    use crate::contracts::MediaReference;
    use std::path::Path;

    #[test]
    fn progress_omits_track_lists_without_clearing_the_session_or_selected_track() {
        let mut snapshot = idle_snapshot();
        snapshot.media_id = Some("movie".into());
        snapshot.status = PlaybackStatus::Playing;
        snapshot.subtitle_session_id = Some("42".into());
        snapshot.position_ms = 1_234;
        snapshot.subtitle_track = Some(7);
        snapshot.subtitle_tracks.push(PlaybackTrack {
            id: 7,
            kind: PlaybackTrackKind::Subtitle,
            selected: true,
            external: false,
            label: "English".into(),
            language: None,
            codec: None,
        });
        let encode = |kind| serde_json::to_value(event_from_snapshot(kind, &snapshot)).unwrap();
        let progress = encode(PlaybackEventType::TimeUpdated);
        assert_eq!(progress["positionMs"], 1_234);
        assert!(progress["sampledAtMs"].is_i64());
        assert_eq!(progress["subtitleSessionId"], "42");
        assert_eq!(progress["subtitleTrack"], 7);
        assert!(progress.get("audioTracks").is_none());
        assert!(progress.get("subtitleTracks").is_none());
        let tracks = encode(PlaybackEventType::TracksChanged);
        assert_eq!(tracks["subtitleTracks"][0]["label"], "English");
        assert_eq!(tracks["audioTracks"], serde_json::json!([]));
        assert!(tracks.get("sampledAtMs").is_none());
    }

    #[test]
    fn extension_matching_is_case_insensitive() {
        assert!(is_supported_extension(Path::new("clip.MKV")));
        assert!(is_supported_extension(Path::new("clip.webm")));
        assert!(!is_supported_extension(Path::new("clip.txt")));
    }

    #[test]
    fn contract_validation_rejects_relative_and_empty_paths() {
        let empty = MediaReference {
            id: "media".into(),
            canonical_path: "".into(),
            size_bytes: 0,
            modified_at: "timestamp".into(),
        };
        assert!(matches!(
            validate_media_shape(&empty).unwrap_err().code,
            crate::contracts::CommandErrorCode::InvalidPath
        ));

        let relative = MediaReference {
            id: "media".into(),
            canonical_path: "clip.mp4".into(),
            size_bytes: 0,
            modified_at: "timestamp".into(),
        };
        assert!(matches!(
            validate_media_shape(&relative).unwrap_err().code,
            crate::contracts::CommandErrorCode::InvalidPath
        ));
    }
}
