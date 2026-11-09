use std::cmp::min;

use rusqlite::{params, Connection, OptionalExtension};
use uuid::Uuid;

use crate::contracts::{CommandError, PlaybackLifecycle, PlaybackState, SavePlaybackStateInput};

use super::{
    connection::DatabaseState,
    current_timestamp, database_error, invalid_path_error, media_repository,
    models::{self, HistoryRow, MediaRow, PlaybackRow},
};

const START_OVER_TOLERANCE_MS: i64 = 1_000;

#[derive(Debug, Clone)]
pub(crate) struct ResumeRow {
    pub(crate) media: MediaRow,
    pub(crate) playback: PlaybackRow,
}

pub(crate) fn get_resume_state(
    state: &DatabaseState,
    media_id: &str,
) -> Result<Option<PlaybackState>, CommandError> {
    if media_id.trim().is_empty() {
        return Err(invalid_path_error("A media identity is required."));
    }

    let candidate = get_resume_row(state, media_id)?;
    let Some(candidate) = candidate else {
        return Ok(None);
    };

    let available = models::file_matches_fingerprint(&candidate.media);
    if !available {
        media_repository::set_available(state, media_id, false)?;
        return Ok(None);
    }

    if !candidate.media.available {
        media_repository::set_available(state, media_id, true)?;
    }

    candidate.playback.to_contract().map(Some)
}

pub(crate) fn get_resume_row(
    state: &DatabaseState,
    media_id: &str,
) -> Result<Option<ResumeRow>, CommandError> {
    let connection = state.connection()?;
    let sql = joined_select_sql("WHERE m.id = ?1");
    let row = connection
        .query_row(&sql, [media_id], HistoryRow::from_joined_row)
        .optional()
        .map_err(|_| database_error("The playback history could not be read."))?;

    Ok(row.map(|row| ResumeRow {
        media: row.media,
        playback: row.playback,
    }))
}

pub(crate) fn save(
    state: &DatabaseState,
    input: &SavePlaybackStateInput,
) -> Result<PlaybackState, CommandError> {
    let now = current_timestamp();
    let media = MediaRow::from_contract(&input.media, now.clone())?;
    let requested_position = models::to_non_negative_integer(input.position_ms, "positionMs")?;
    let requested_duration = models::to_non_negative_integer(input.duration_ms, "durationMs")?;
    let position_ms = if requested_duration > 0 {
        min(requested_position, requested_duration)
    } else {
        requested_position
    };
    let duration_ms = if requested_duration > 0 {
        requested_duration
    } else {
        media.duration_ms.unwrap_or(0)
    };
    let last_audio_track = input
        .last_audio_track
        .map(|value| models::to_non_negative_integer(value, "lastAudioTrack"))
        .transpose()?;
    let last_subtitle_track = input
        .last_subtitle_track
        .map(|value| models::to_non_negative_integer(value, "lastSubtitleTrack"))
        .transpose()?;

    let threshold_completed = is_completion_position(position_ms, duration_ms);
    let session_is_active = matches!(input.lifecycle, PlaybackLifecycle::Active);

    state.transaction(|transaction| {
        media_repository::upsert(transaction, &media)?;

        let previous = query_playback(transaction, &media.id)?;
        let active_session = query_active_session(transaction, &media.id)?;
        let start_over = previous.as_ref().is_some_and(|row| {
            row.completed
                && !threshold_completed
                && position_ms <= START_OVER_TOLERANCE_MS
                && row.position_ms > START_OVER_TOLERANCE_MS
        });

        // Rewatching changes the resume point, not whether this video has
        // already been watched. Even an explicit restart keeps that marker.
        let completed = input.completed
            || threshold_completed
            || previous.as_ref().is_some_and(|row| row.completed);

        let start_new_session = if start_over {
            session_is_active
        } else if previous.as_ref().is_some_and(|row| row.completed) && completed {
            false
        } else {
            session_is_active && active_session.is_none()
        };

        let previous_play_count = previous
            .as_ref()
            .map(|row| row.play_count.max(0))
            .unwrap_or(0);
        let play_count = if start_new_session {
            previous_play_count
                .checked_add(1)
                .ok_or_else(|| database_error("The playback count is out of range."))?
        } else {
            previous_play_count
        };

        if start_new_session {
            let session_id = Uuid::new_v4().to_string();
            transaction
                .execute(
                    "INSERT INTO play_sessions
                        (id, media_id, started_at, ended_at, last_position_ms, completed)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                    params![
                        &session_id,
                        &media.id,
                        &now,
                        if session_is_active {
                            None
                        } else {
                            Some(now.as_str())
                        },
                        position_ms,
                        if completed { 1_i64 } else { 0_i64 },
                    ],
                )
                .map_err(|_| database_error("The playback session could not be saved."))?;
        } else if let Some(session_id) = active_session {
            transaction
                .execute(
                    "UPDATE play_sessions
                        SET ended_at = ?1, last_position_ms = ?2, completed = ?3
                      WHERE id = ?4",
                    params![
                        if session_is_active && !completed {
                            None
                        } else {
                            Some(now.as_str())
                        },
                        position_ms,
                        if completed { 1_i64 } else { 0_i64 },
                        session_id,
                    ],
                )
                .map_err(|_| database_error("The playback session could not be updated."))?;
        }

        transaction
            .execute(
                "INSERT INTO playback_state
                    (media_id, position_ms, duration_ms, completed, last_played_at,
                     play_count, last_audio_track, last_subtitle_track)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
                 ON CONFLICT(media_id) DO UPDATE SET
                    position_ms = excluded.position_ms,
                    duration_ms = excluded.duration_ms,
                    completed = excluded.completed,
                    last_played_at = excluded.last_played_at,
                    play_count = excluded.play_count,
                    last_audio_track = excluded.last_audio_track,
                    last_subtitle_track = excluded.last_subtitle_track",
                params![
                    &media.id,
                    position_ms,
                    duration_ms,
                    if completed { 1_i64 } else { 0_i64 },
                    &now,
                    play_count,
                    last_audio_track,
                    last_subtitle_track,
                ],
            )
            .map_err(|_| database_error("The playback state could not be saved."))?;

        query_playback(transaction, &media.id)?
            .ok_or_else(|| database_error("The saved playback state could not be read."))?
            .to_contract()
    })
}

pub(crate) fn is_completion_position(position_ms: i64, duration_ms: i64) -> bool {
    if duration_ms <= 0 || position_ms < 0 {
        return false;
    }

    let threshold_ms = completion_threshold_ms(duration_ms);
    position_ms >= duration_ms.saturating_sub(threshold_ms)
}

pub(crate) fn completion_threshold_ms(duration_ms: i64) -> i64 {
    if duration_ms <= 0 {
        return 0;
    }

    // Very short clips use the percentage threshold only; a fixed 30-second
    // grace period would mark a short clip complete far too early.
    if duration_ms <= 120_000 {
        return (duration_ms.saturating_add(19) / 20).max(1_000);
    }

    (duration_ms / 20).clamp(30_000, 60_000)
}

fn query_playback(
    connection: &Connection,
    media_id: &str,
) -> Result<Option<PlaybackRow>, CommandError> {
    connection
        .query_row(
            "SELECT media_id, position_ms, duration_ms, completed, last_played_at,
                    play_count, last_audio_track, last_subtitle_track
               FROM playback_state
              WHERE media_id = ?1",
            [media_id],
            |row| PlaybackRow::from_row_at(row, 0),
        )
        .optional()
        .map_err(|_| database_error("The playback state could not be read."))
}

fn query_active_session(
    connection: &Connection,
    media_id: &str,
) -> Result<Option<String>, CommandError> {
    connection
        .query_row(
            "SELECT id FROM play_sessions
              WHERE media_id = ?1 AND ended_at IS NULL
              ORDER BY started_at DESC, id DESC LIMIT 1",
            [media_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|_| database_error("The playback session could not be read."))
}

pub(crate) fn joined_select_sql(predicate: &str) -> String {
    format!(
        "SELECT m.id, m.canonical_path, m.file_name, m.extension, m.media_type,
                m.size_bytes, m.modified_at, m.duration_ms, m.width, m.height,
                m.thumbnail_key, m.available, m.updated_at,
                p.media_id, p.position_ms, p.duration_ms, p.completed,
                p.last_played_at, p.play_count, p.last_audio_track,
                p.last_subtitle_track
           FROM media_items m
           JOIN playback_state p ON p.media_id = m.id
          {predicate}"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn completion_threshold_uses_a_safe_short_media_case() {
        assert_eq!(completion_threshold_ms(60_000), 3_000);
        assert!(!is_completion_position(56_999, 60_000));
        assert!(is_completion_position(57_000, 60_000));
        assert_eq!(completion_threshold_ms(600_000), 30_000);
        assert_eq!(completion_threshold_ms(3_600_000), 60_000);
    }
}
