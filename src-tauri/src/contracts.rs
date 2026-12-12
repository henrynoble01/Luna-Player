use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fmt::Write as _;
use std::path::Path;
use thiserror::Error;

pub type CommandResult<T> = Result<T, CommandError>;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MediaType {
    Video,
    Image,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ViewMode {
    Grid,
    List,
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum LibraryBrowseMode {
    #[default]
    Folders,
    All,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Density {
    Compact,
    Comfortable,
    Large,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SortField {
    Name,
    Date,
    Size,
    Duration,
    Type,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SortDirection {
    Asc,
    Desc,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Theme {
    System,
    Light,
    Dark,
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum VideoUpscalePreset {
    #[default]
    Off,
    Balanced,
    Auto,
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum EffectiveUpscaleProfile {
    #[default]
    Off,
    Balanced,
    Unavailable,
    Unknown,
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum UpscaleStatusCode {
    #[default]
    Off,
    CheckingPerformance,
    Active,
    NotEnlarging,
    ReducedForSmoothPlayback,
    IneligibleDecoder,
    Unavailable,
    Failed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackUpscaleState {
    pub requested_preset: VideoUpscalePreset,
    pub effective_profile: EffectiveUpscaleProfile,
    pub status: UpscaleStatusCode,
    pub reason: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    pub revision: u64,
}

impl Default for PlaybackUpscaleState {
    fn default() -> Self {
        Self {
            requested_preset: VideoUpscalePreset::Off,
            effective_profile: EffectiveUpscaleProfile::Off,
            status: UpscaleStatusCode::Off,
            reason: "Original playback settings.".to_owned(),
            error: None,
            revision: 0,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaItem {
    pub id: String,
    pub canonical_path: String,
    pub file_name: String,
    pub extension: String,
    pub media_type: MediaType,
    pub size_bytes: u64,
    pub modified_at: String,
    pub duration_ms: Option<u64>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub thumbnail_key: Option<String>,
    pub available: bool,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaReference {
    pub id: String,
    pub canonical_path: String,
    pub size_bytes: u64,
    pub modified_at: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DirectoryEntryKind {
    Folder,
    Media,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderItem {
    pub kind: DirectoryEntryKind,
    pub name: String,
    pub canonical_path: String,
    pub modified_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderReference {
    pub canonical_path: String,
    pub identity: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderInfo {
    pub canonical_path: String,
    pub modified_at: Option<String>,
    pub files: u64,
    pub folders: u64,
    pub size_bytes: Option<u64>,
    pub recycle_reference: Option<FolderReference>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaEntry {
    pub kind: DirectoryEntryKind,
    pub media: MediaItem,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum DirectoryEntry {
    Folder(FolderItem),
    Media(MediaEntry),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectoryOptions {
    pub query: String,
    pub sort_field: SortField,
    pub sort_direction: SortDirection,
    pub include_images: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BreadcrumbItem {
    pub name: String,
    pub path: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectorySnapshot {
    pub canonical_path: String,
    pub parent_path: Option<String>,
    pub breadcrumbs: Vec<BreadcrumbItem>,
    pub entries: Vec<DirectoryEntry>,
    pub total_entries: usize,
    pub scanned_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackState {
    pub media_id: String,
    pub position_ms: u64,
    pub duration_ms: u64,
    pub completed: bool,
    pub last_played_at: Option<String>,
    pub play_count: u64,
    pub last_audio_track: Option<i32>,
    pub last_subtitle_track: Option<i32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PlaybackLifecycle {
    Active,
    Paused,
    Ended,
    Closed,
    Failed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavePlaybackStateInput {
    pub media: MediaItem,
    pub position_ms: u64,
    pub duration_ms: u64,
    pub completed: bool,
    pub lifecycle: PlaybackLifecycle,
    pub last_audio_track: Option<i32>,
    pub last_subtitle_track: Option<i32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryItem {
    pub media: MediaItem,
    pub playback: PlaybackState,
}

pub type ContinueWatchingItem = HistoryItem;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HomeSections {
    pub continue_watching: Vec<ContinueWatchingItem>,
    pub recently_played: Vec<HistoryItem>,
    pub last_opened_folder: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThumbnailPayload {
    pub cache_key: String,
    pub media_id: Option<String>,
    pub src: String,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PlaybackEventType {
    Loaded,
    Playing,
    Paused,
    TimeUpdated,
    Buffering,
    Ended,
    TracksChanged,
    Error,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PlaybackStatus {
    Idle,
    Loading,
    Loaded,
    Playing,
    Paused,
    Buffering,
    Ended,
    Error,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PlaybackTrackKind {
    Audio,
    Subtitle,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackTrack {
    pub id: i32,
    pub kind: PlaybackTrackKind,
    pub label: String,
    pub language: Option<String>,
    pub codec: Option<String>,
    pub selected: bool,
    pub external: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
pub struct PlaybackValueArgs {
    pub value: f32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
pub struct PlaybackTrackSelectionArgs {
    pub id: Option<i32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CommandErrorCode {
    InvalidPath,
    NotFound,
    AccessDenied,
    UnsupportedMedia,
    ProbeFailed,
    Database,
    Playback,
    Internal,
    InvalidSettings,
    ThumbnailUnavailable,
    ThumbnailBusy,
    ThumbnailTimeout,
    BrowserPlayback,
}

impl PartialEq<&str> for CommandErrorCode {
    fn eq(&self, other: &&str) -> bool {
        let expected = match self {
            Self::InvalidPath => "invalid_path",
            Self::NotFound => "not_found",
            Self::AccessDenied => "access_denied",
            Self::UnsupportedMedia => "unsupported_media",
            Self::ProbeFailed => "probe_failed",
            Self::Database => "database",
            Self::Playback => "playback",
            Self::Internal => "internal",
            Self::InvalidSettings => "invalid_settings",
            Self::ThumbnailUnavailable => "thumbnail_unavailable",
            Self::ThumbnailBusy => "thumbnail_busy",
            Self::ThumbnailTimeout => "thumbnail_timeout",
            Self::BrowserPlayback => "browser_playback",
        };
        expected == *other
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Error)]
#[error("{message}")]
#[serde(rename_all = "camelCase")]
pub struct CommandError {
    pub code: CommandErrorCode,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
}

impl CommandError {
    pub fn new(code: CommandErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            path: None,
        }
    }

    pub fn with_path(
        code: CommandErrorCode,
        message: impl Into<String>,
        path: impl Into<String>,
    ) -> Self {
        Self {
            code,
            message: message.into(),
            path: Some(path.into()),
        }
    }

    pub fn not_found(path: impl Into<String>) -> Self {
        Self::with_path(CommandErrorCode::NotFound, "path was not found", path)
    }

    pub fn access_denied(message: impl Into<String>, path: Option<String>) -> Self {
        Self {
            code: CommandErrorCode::AccessDenied,
            message: message.into(),
            path,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackEvent {
    #[serde(rename = "type")]
    pub event_type: PlaybackEventType,
    pub media_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub subtitle_session_id: Option<String>,
    pub position_ms: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sampled_at_ms: Option<i64>,
    pub duration_ms: u64,
    pub volume: f32,
    pub speed: f32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub audio_tracks: Option<Vec<PlaybackTrack>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub subtitle_tracks: Option<Vec<PlaybackTrack>>,
    pub audio_track: Option<i32>,
    pub subtitle_track: Option<i32>,
    /// An app-owned media URI. This is present only for the bounded WebView2
    /// fallback and never contains the source filesystem path.
    pub media_source: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub upscale_state: Option<PlaybackUpscaleState>,
    pub error: Option<CommandError>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackSnapshot {
    pub media_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub subtitle_session_id: Option<String>,
    pub position_ms: u64,
    pub duration_ms: u64,
    pub volume: f32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub audio_state: Option<PlaybackAudioState>,
    pub speed: f32,
    pub audio_tracks: Vec<PlaybackTrack>,
    pub subtitle_tracks: Vec<PlaybackTrack>,
    pub audio_track: Option<i32>,
    pub subtitle_track: Option<i32>,
    /// An app-owned media URI. This is present only for the bounded WebView2
    /// fallback and never contains the source filesystem path.
    pub media_source: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub upscale_state: Option<PlaybackUpscaleState>,
    pub status: PlaybackStatus,
    pub error: Option<CommandError>,
}

/// Global audio preferences; independent of media identity and resume history.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackAudioState {
    pub volume: u16,
    pub last_non_zero_volume: u16,
    pub revision: u64,
    pub save_error: Option<String>,
}

impl Default for PlaybackAudioState {
    fn default() -> Self {
        Self {
            volume: 100,
            last_non_zero_volume: 100,
            revision: 0,
            save_error: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanProgressEvent {
    pub path: String,
    pub scanned: usize,
    pub total: Option<usize>,
    pub completed: bool,
    pub error: Option<CommandError>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryScanProgressEvent {
    pub scanned_entries: usize,
    pub media_found: usize,
    pub roots_scanned: usize,
    pub roots_total: usize,
    pub current_root: Option<String>,
    pub completed: bool,
    pub error: Option<CommandError>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectoryInvalidatedEvent {
    pub path: String,
}

pub type MetadataUpdatedEvent = MediaItem;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackErrorEvent {
    pub media_id: Option<String>,
    pub error: CommandError,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExternalFileOpenedEvent {
    pub id: u64,
    pub path: String,
    pub kind: ExternalFileKind,
    pub received_at: String,
    pub error: Option<CommandError>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ExternalFileKind {
    File,
    Directory,
    Unsupported,
    Missing,
    AccessDenied,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub last_folder: Option<String>,
    pub last_opened_media: Option<String>,
    pub view_mode: ViewMode,
    #[serde(default)]
    pub library_browse_mode: LibraryBrowseMode,
    #[serde(default)]
    pub include_recycle_bin: bool,
    #[serde(default)]
    pub equalizer_gains: [i8; 5],
    pub density: Density,
    pub thumbnail_size: u32,
    pub sort_field: SortField,
    pub sort_direction: SortDirection,
    pub theme: Theme,
    #[serde(default)]
    pub upscale_preset: VideoUpscalePreset,
    #[serde(default)]
    pub audio_noise_reduction: bool,
    #[serde(default)]
    pub audio_dialogue_clarity: bool,
    #[serde(default = "default_skip_animation")]
    pub skip_animation: bool,
}

fn default_skip_animation() -> bool {
    true
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            last_folder: None,
            last_opened_media: None,
            view_mode: ViewMode::Grid,
            library_browse_mode: LibraryBrowseMode::Folders,
            include_recycle_bin: false,
            equalizer_gains: [0; 5],
            density: Density::Comfortable,
            thumbnail_size: 220,
            sort_field: SortField::Name,
            sort_direction: SortDirection::Asc,
            theme: Theme::System,
            upscale_preset: VideoUpscalePreset::Off,
            audio_noise_reduction: false,
            audio_dialogue_clarity: false,
            skip_animation: default_skip_animation(),
        }
    }
}

/// Validate a path supplied by the frontend before a command performs I/O.
/// Existence and operation-specific checks belong to the command/module layer.
pub fn validate_path(path: &str) -> CommandResult<&Path> {
    if path.trim().is_empty() {
        return Err(CommandError::with_path(
            CommandErrorCode::InvalidPath,
            "A non-empty path is required.",
            path,
        ));
    }

    let path_ref = Path::new(path);
    if !path_ref.is_absolute() {
        return Err(CommandError::with_path(
            CommandErrorCode::InvalidPath,
            "The path must be absolute.",
            path,
        ));
    }

    Ok(path_ref)
}

pub fn validate_media_reference(reference: &MediaReference) -> CommandResult<()> {
    validate_path(&reference.canonical_path)?;
    if reference.id.trim().is_empty() || reference.modified_at.trim().is_empty() {
        return Err(CommandError::with_path(
            CommandErrorCode::InvalidPath,
            "The media reference is incomplete.",
            &reference.canonical_path,
        ));
    }

    Ok(())
}

///
/// Build the stable media identity from exactly these bytes:
///
/// `canonical UTF-8 path` + NUL + `decimal size` + NUL +
/// `UTC seconds followed by nine-digit nanoseconds`.
///
/// The caller must provide an already-canonical path; this function does not
/// touch the filesystem. The fixed-width nanoseconds keep the timestamp tuple
/// unambiguous while preserving the requested seconds-plus-nanoseconds form.
pub fn media_identity(
    canonical_path: &Path,
    size_bytes: u64,
    modified_at: DateTime<Utc>,
) -> CommandResult<String> {
    let canonical_utf8 = canonical_path.to_str().ok_or_else(|| {
        CommandError::new(
            CommandErrorCode::InvalidPath,
            "The canonical path is not valid UTF-8.",
        )
    })?;

    let timestamp = format!(
        "{}{nanoseconds:09}",
        modified_at.timestamp(),
        nanoseconds = modified_at.timestamp_subsec_nanos()
    );

    let mut bytes = Vec::with_capacity(canonical_utf8.len() + 1 + 20 + 1 + timestamp.len());
    bytes.extend_from_slice(canonical_utf8.as_bytes());
    bytes.push(0);
    bytes.extend_from_slice(size_bytes.to_string().as_bytes());
    bytes.push(0);
    bytes.extend_from_slice(timestamp.as_bytes());

    let digest = Sha256::digest(bytes);
    let mut identity = String::with_capacity(digest.len() * 2);
    for byte in digest {
        write!(&mut identity, "{byte:02x}").expect("writing to a String cannot fail");
    }

    Ok(identity)
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::{TimeZone, Utc};

    #[test]
    fn asynchronous_event_payloads_keep_identity_and_recovery_fields() {
        let external = ExternalFileOpenedEvent {
            id: 7,
            path: r"C:\Media\missing.mp4".into(),
            kind: ExternalFileKind::Missing,
            received_at: "2026-08-08T00:00:00Z".into(),
            error: Some(CommandError::with_path(
                CommandErrorCode::NotFound,
                "missing",
                r"C:\Media\missing.mp4",
            )),
        };
        let external_json =
            serde_json::to_value(external).expect("external event should serialize");
        assert_eq!(external_json["id"], 7);
        assert_eq!(external_json["kind"], "missing");
        assert_eq!(external_json["error"]["code"], "not_found");

        let thumbnail = ThumbnailPayload {
            cache_key: "cache".into(),
            media_id: Some("media".into()),
            src: "data:image/jpeg;base64,AA==".into(),
            width: 16,
            height: 9,
        };
        let thumbnail_json =
            serde_json::to_value(thumbnail).expect("thumbnail event should serialize");
        assert_eq!(thumbnail_json["mediaId"], "media");
    }

    #[test]
    fn playback_commands_use_frozen_argument_shapes() {
        let value: PlaybackValueArgs =
            serde_json::from_str(r#"{"value":100}"#).expect("value argument should deserialize");
        assert_eq!(value.value, 100.0);

        let clear: PlaybackTrackSelectionArgs = serde_json::from_str(r#"{"id":null}"#)
            .expect("nullable track argument should deserialize");
        assert_eq!(clear.id, None);

        let selected: PlaybackTrackSelectionArgs =
            serde_json::from_str(r#"{"id":7}"#).expect("track argument should deserialize");
        assert_eq!(selected.id, Some(7));
    }

    #[test]
    fn path_and_file_identity_contracts_are_stable() {
        assert!(validate_path(r"C:\\Media\clip.mp4").is_ok());
        assert!(validate_path("relative\\clip.mp4").is_err());

        let timestamp = Utc.timestamp_opt(1_725_000_000, 123_000_000).unwrap();
        let first = media_identity(Path::new(r"C:\\Media\clip.mp4"), 42, timestamp).unwrap();
        let same = media_identity(Path::new(r"C:\\Media\clip.mp4"), 42, timestamp).unwrap();
        let changed = media_identity(Path::new(r"C:\\Media\clip.mp4"), 43, timestamp).unwrap();
        assert_eq!(first, same);
        assert_ne!(first, changed);
    }

    #[test]
    fn settings_defaults_match_the_product_contract() {
        let settings = AppSettings::default();
        assert_eq!(settings.view_mode, ViewMode::Grid);
        assert_eq!(settings.density, Density::Comfortable);
        assert_eq!(settings.sort_field, SortField::Name);
        assert_eq!(settings.sort_direction, SortDirection::Asc);
        assert_eq!(settings.theme, Theme::System);
        assert_eq!(settings.upscale_preset, VideoUpscalePreset::Off);
    }
}
