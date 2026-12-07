use std::{fs, path::Path, time::SystemTime};

use chrono::{SecondsFormat, Utc};
use rusqlite::Row;
use serde::{de::DeserializeOwned, Serialize};
use serde_json::{json, Value};

use crate::contracts::{AppSettings, HistoryItem, MediaItem, PlaybackState};

use super::{database_error, internal_database_error, invalid_path_error};

pub(crate) const MEDIA_COLUMN_COUNT: usize = 13;

#[derive(Debug, Clone)]
pub(crate) struct MediaRow {
    pub(crate) id: String,
    pub(crate) canonical_path: String,
    pub(crate) file_name: String,
    pub(crate) extension: String,
    pub(crate) media_type: String,
    pub(crate) size_bytes: i64,
    pub(crate) modified_at: String,
    pub(crate) duration_ms: Option<i64>,
    pub(crate) width: Option<i64>,
    pub(crate) height: Option<i64>,
    pub(crate) thumbnail_key: Option<String>,
    pub(crate) available: bool,
    pub(crate) updated_at: String,
}

#[derive(Debug, Clone)]
pub(crate) struct PlaybackRow {
    pub(crate) media_id: String,
    pub(crate) position_ms: i64,
    pub(crate) duration_ms: i64,
    pub(crate) completed: bool,
    pub(crate) last_played_at: Option<String>,
    pub(crate) play_count: i64,
    pub(crate) last_audio_track: Option<i64>,
    pub(crate) last_subtitle_track: Option<i64>,
}

#[derive(Debug, Clone)]
pub(crate) struct HistoryRow {
    pub(crate) media: MediaRow,
    pub(crate) playback: PlaybackRow,
}

#[derive(Debug, Clone)]
pub(crate) struct SettingsRow {
    pub(crate) last_folder: Option<String>,
    pub(crate) last_opened_media: Option<String>,
    pub(crate) view_mode: String,
    pub(crate) density: String,
    pub(crate) thumbnail_size: i64,
    pub(crate) sort_field: String,
    pub(crate) sort_direction: String,
    pub(crate) theme: String,
    pub(crate) library_browse_mode: String,
    pub(crate) include_recycle_bin: bool,
    pub(crate) equalizer_gains: String,
    pub(crate) upscale_preset: String,
    pub(crate) audio_noise_reduction: bool,
    pub(crate) audio_dialogue_clarity: bool,
    pub(crate) skip_animation: bool,
}

impl MediaRow {
    pub(crate) fn from_contract(
        media: &MediaItem,
        updated_at: String,
    ) -> Result<Self, crate::contracts::CommandError> {
        if media.id.trim().is_empty() {
            return Err(invalid_path_error("Media identity is required."));
        }
        if media.canonical_path.trim().is_empty() {
            return Err(invalid_path_error("A canonical media path is required."));
        }
        crate::contracts::validate_path(&media.canonical_path)?;
        if media.modified_at.trim().is_empty() {
            return Err(invalid_path_error(
                "A media modified timestamp is required.",
            ));
        }

        let size_bytes = to_db_integer(media.size_bytes, "sizeBytes")?;
        if size_bytes < 0 {
            return Err(invalid_path_error("Media size cannot be negative."));
        }

        let duration_ms = media
            .duration_ms
            .map(|value| to_non_negative_integer(value, "durationMs"))
            .transpose()?;
        let width = media
            .width
            .map(|value| to_non_negative_integer(value, "width"))
            .transpose()?;
        let height = media
            .height
            .map(|value| to_non_negative_integer(value, "height"))
            .transpose()?;

        Ok(Self {
            id: media.id.clone(),
            canonical_path: media.canonical_path.clone(),
            file_name: media.file_name.clone(),
            extension: media.extension.clone(),
            media_type: media_type_to_db(&media.media_type)?,
            size_bytes,
            modified_at: media.modified_at.clone(),
            duration_ms,
            width,
            height,
            thumbnail_key: media.thumbnail_key.clone(),
            available: media.available,
            updated_at,
        })
    }

    pub(crate) fn from_row_at(row: &Row<'_>, offset: usize) -> rusqlite::Result<Self> {
        Ok(Self {
            id: row.get(offset)?,
            canonical_path: row.get(offset + 1)?,
            file_name: row.get(offset + 2)?,
            extension: row.get(offset + 3)?,
            media_type: row.get(offset + 4)?,
            size_bytes: row.get(offset + 5)?,
            modified_at: row.get(offset + 6)?,
            duration_ms: row.get(offset + 7)?,
            width: row.get(offset + 8)?,
            height: row.get(offset + 9)?,
            thumbnail_key: row.get(offset + 10)?,
            available: row.get::<_, i64>(offset + 11)? != 0,
            updated_at: row.get(offset + 12)?,
        })
    }

    pub(crate) fn to_contract(&self) -> Result<MediaItem, crate::contracts::CommandError> {
        from_json(json!({
            "id": self.id,
            "canonicalPath": self.canonical_path,
            "fileName": self.file_name,
            "extension": self.extension,
            "mediaType": self.media_type,
            "sizeBytes": self.size_bytes,
            "modifiedAt": self.modified_at,
            "durationMs": self.duration_ms,
            "width": self.width,
            "height": self.height,
            "thumbnailKey": self.thumbnail_key,
            "available": self.available,
            "updatedAt": self.updated_at,
        }))
    }
}

impl PlaybackRow {
    pub(crate) fn from_row_at(row: &Row<'_>, offset: usize) -> rusqlite::Result<Self> {
        Ok(Self {
            media_id: row.get(offset)?,
            position_ms: row.get(offset + 1)?,
            duration_ms: row.get(offset + 2)?,
            completed: row.get::<_, i64>(offset + 3)? != 0,
            last_played_at: row.get(offset + 4)?,
            play_count: row.get(offset + 5)?,
            last_audio_track: row.get(offset + 6)?,
            last_subtitle_track: row.get(offset + 7)?,
        })
    }

    pub(crate) fn to_contract(&self) -> Result<PlaybackState, crate::contracts::CommandError> {
        if self.position_ms < 0
            || self.duration_ms < 0
            || self.play_count < 0
            || self.last_audio_track.is_some_and(|value| value < 0)
            || self.last_subtitle_track.is_some_and(|value| value < 0)
        {
            return Err(internal_database_error());
        }

        from_json(json!({
            "mediaId": self.media_id,
            "positionMs": self.position_ms,
            "durationMs": self.duration_ms,
            "completed": self.completed,
            "lastPlayedAt": self.last_played_at,
            "playCount": self.play_count,
            "lastAudioTrack": self.last_audio_track,
            "lastSubtitleTrack": self.last_subtitle_track,
        }))
    }
}

impl HistoryRow {
    pub(crate) fn from_joined_row(row: &Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            media: MediaRow::from_row_at(row, 0)?,
            playback: PlaybackRow::from_row_at(row, MEDIA_COLUMN_COUNT)?,
        })
    }

    pub(crate) fn to_contract(&self) -> Result<HistoryItem, crate::contracts::CommandError> {
        let media = self.media.to_contract()?;
        let playback = self.playback.to_contract()?;
        from_json(json!({
            "media": to_json(media)?,
            "playback": to_json(playback)?,
        }))
    }
}

impl SettingsRow {
    pub(crate) fn from_row(row: &Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            last_folder: row.get(0)?,
            last_opened_media: row.get(1)?,
            view_mode: row.get(2)?,
            density: row.get(3)?,
            thumbnail_size: row.get(4)?,
            sort_field: row.get(5)?,
            sort_direction: row.get(6)?,
            theme: row.get(7)?,
            library_browse_mode: row.get(8)?,
            equalizer_gains: row.get(9)?,
            upscale_preset: row.get(10)?,
            audio_noise_reduction: row.get::<_, i64>(11)? != 0,
            audio_dialogue_clarity: row.get::<_, i64>(12)? != 0,
            include_recycle_bin: row.get(13)?,
            skip_animation: row.get(14)?,
        })
    }

    pub(crate) fn to_contract(&self) -> Result<AppSettings, crate::contracts::CommandError> {
        if self.thumbnail_size < 0 {
            return Err(internal_database_error());
        }

        let gains: [i8; 5] =
            serde_json::from_str(&self.equalizer_gains).map_err(|_| internal_database_error())?;
        if gains.iter().any(|gain| !(-12..=12).contains(gain)) {
            return Err(internal_database_error());
        }

        let upscale_preset = match self.upscale_preset.as_str() {
            "off" | "balanced" | "auto" => self.upscale_preset.as_str(),
            other => {
                eprintln!(
                    "database.settings: invalid persisted upscale_preset {:?}; falling back to 'off'",
                    other
                );
                "off"
            }
        };

        from_json(json!({
            "lastFolder": self.last_folder,
            "lastOpenedMedia": self.last_opened_media,
            "viewMode": self.view_mode,
            "libraryBrowseMode": self.library_browse_mode,
            "includeRecycleBin": self.include_recycle_bin,
            "equalizerGains": gains,
            "density": self.density,
            "thumbnailSize": self.thumbnail_size,
            "sortField": self.sort_field,
            "sortDirection": self.sort_direction,
            "theme": self.theme,
            "upscalePreset": upscale_preset,
            "audioNoiseReduction": self.audio_noise_reduction,
            "audioDialogueClarity": self.audio_dialogue_clarity,
            "skipAnimation": self.skip_animation,
        }))
    }
}

pub(crate) fn current_timestamp() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Nanos, true)
}

pub(crate) fn system_time_to_timestamp(time: SystemTime) -> Option<String> {
    Some(chrono::DateTime::<Utc>::from(time).to_rfc3339_opts(SecondsFormat::Nanos, true))
}

pub(crate) fn file_matches_fingerprint(media: &MediaRow) -> bool {
    let metadata = match fs::metadata(Path::new(&media.canonical_path)) {
        Ok(metadata) => metadata,
        Err(_) => return false,
    };

    let size_matches = i64::try_from(metadata.len())
        .map(|size| size == media.size_bytes)
        .unwrap_or(false);
    let modified_matches = metadata
        .modified()
        .ok()
        .and_then(system_time_to_timestamp)
        .map(|modified| modified == media.modified_at)
        .unwrap_or(false);

    metadata.is_file() && size_matches && modified_matches
}

pub(crate) fn to_db_integer<T>(value: T, field: &str) -> Result<i64, crate::contracts::CommandError>
where
    T: TryInto<i64>,
{
    value
        .try_into()
        .map_err(|_| invalid_path_error(format!("The {field} value is out of range.")))
}

pub(crate) fn to_non_negative_integer<T>(
    value: T,
    field: &str,
) -> Result<i64, crate::contracts::CommandError>
where
    T: TryInto<i64>,
{
    let value = to_db_integer(value, field)?;
    if value < 0 {
        return Err(invalid_path_error(format!(
            "The {field} value cannot be negative."
        )));
    }
    Ok(value)
}

fn media_type_to_db(media_type: &impl Serialize) -> Result<String, crate::contracts::CommandError> {
    let value = serde_json::to_value(media_type).map_err(|_| internal_database_error())?;
    let value = value
        .as_str()
        .map(str::to_ascii_lowercase)
        .ok_or_else(internal_database_error)?;

    match value.as_str() {
        "video" | "image" => Ok(value),
        _ => Err(invalid_path_error("Unsupported media type.")),
    }
}

fn to_json<T: Serialize>(value: T) -> Result<Value, crate::contracts::CommandError> {
    serde_json::to_value(value).map_err(|_| internal_database_error())
}

fn from_json<T: DeserializeOwned>(value: Value) -> Result<T, crate::contracts::CommandError> {
    serde_json::from_value(value).map_err(|_| database_error("Stored database data is invalid."))
}
