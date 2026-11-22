use rusqlite::{params, OptionalExtension, Transaction};

use crate::contracts::{CommandError, MediaItem};

use super::{
    connection::DatabaseState,
    database_error,
    models::{current_timestamp, file_matches_fingerprint, MediaRow},
    VISIBLE_MEDIA,
};

const MEDIA_COLUMNS: &str = "id, canonical_path, file_name, extension, media_type, \
    size_bytes, modified_at, duration_ms, width, height, thumbnail_key, available, updated_at";

pub(crate) fn upsert(transaction: &Transaction<'_>, media: &MediaRow) -> Result<(), CommandError> {
    let path_owner: Option<String> = transaction
        .query_row(
            "SELECT id FROM media_items WHERE canonical_path = ?1",
            [&media.canonical_path],
            |row| row.get(0),
        )
        .optional()
        .map_err(|_| database_error("The media catalog could not be read."))?;

    if let Some(old_id) = path_owner {
        if old_id != media.id {
            // A changed fingerprint creates a new media identity. Deleting the
            // old row lets the foreign-key cascades discard its stale resume
            // state and sessions instead of attaching them to the new file.
            transaction
                .execute(
                    "DELETE FROM media_items WHERE canonical_path = ?1",
                    [&media.canonical_path],
                )
                .map_err(|_| {
                    database_error("The stale media catalog entry could not be replaced.")
                })?;
        }
    }

    let id_owner: Option<String> = transaction
        .query_row(
            "SELECT canonical_path FROM media_items WHERE id = ?1",
            [&media.id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|_| database_error("The media catalog could not be read."))?;

    if id_owner
        .as_deref()
        .is_some_and(|existing_path| existing_path != media.canonical_path)
    {
        return Err(database_error(
            "The media identity conflicts with another catalog entry.",
        ));
    }

    let sql = format!(
        "INSERT INTO media_items ({MEDIA_COLUMNS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
         ON CONFLICT(id) DO UPDATE SET
            canonical_path = excluded.canonical_path,
            file_name = excluded.file_name,
            extension = excluded.extension,
            media_type = excluded.media_type,
            size_bytes = excluded.size_bytes,
            modified_at = excluded.modified_at,
            duration_ms = excluded.duration_ms,
            width = excluded.width,
            height = excluded.height,
            thumbnail_key = excluded.thumbnail_key,
            available = excluded.available,
            updated_at = excluded.updated_at"
    );

    transaction
        .execute(
            &sql,
            params![
                &media.id,
                &media.canonical_path,
                &media.file_name,
                &media.extension,
                &media.media_type,
                media.size_bytes,
                &media.modified_at,
                media.duration_ms,
                media.width,
                media.height,
                &media.thumbnail_key,
                if media.available { 1_i64 } else { 0_i64 },
                &media.updated_at,
            ],
        )
        .map_err(|_| database_error("The media catalog could not be saved."))?;

    Ok(())
}

#[cfg(test)]
pub(crate) fn save_many(
    state: &DatabaseState,
    media_items: &[MediaItem],
) -> Result<(), CommandError> {
    state.transaction(|transaction| {
        for media in media_items {
            let row = MediaRow::from_contract(media, media.updated_at.clone())?;
            upsert(transaction, &row)?;
        }
        Ok(())
    })
}

pub(crate) struct IndexedVideos {
    pub published: Vec<MediaItem>,
    pub needs_probe: Vec<MediaItem>,
    pub recognized_count: usize,
}

pub(crate) fn index_videos(
    state: &DatabaseState,
    candidates: Vec<MediaItem>,
) -> Result<IndexedVideos, CommandError> {
    state.transaction(|transaction| {
        let mut result = IndexedVideos {
            published: Vec::new(),
            needs_probe: Vec::new(),
            recognized_count: 0,
        };
        let sql = format!("SELECT {MEDIA_COLUMNS} FROM media_items WHERE id = ?1");
        let mut lookup = transaction
            .prepare_cached(&sql)
            .map_err(|_| database_error("The media catalog could not be read."))?;
        for candidate in candidates {
            let existing = lookup
                .query_row([&candidate.id], |row| MediaRow::from_row_at(row, 0))
                .optional()
                .map_err(|_| database_error("The media catalog could not be read."))?;
            let probe = read_probe_result(transaction, &candidate)?;
            if candidate.extension == "ts" && probe != Some(true) {
                if probe.is_none() {
                    result.needs_probe.push(candidate);
                }
                continue;
            }
            result.recognized_count += 1;

            // Metadata already present in a pre-cache catalog can be reused.
            let has_metadata = existing.as_ref().is_some_and(|row| {
                row.duration_ms.is_some() || row.width.is_some() || row.height.is_some()
            });
            if probe.is_none() && !has_metadata {
                result.needs_probe.push(candidate.clone());
            }
            if existing.as_ref().is_some_and(|row| row.available) {
                continue;
            }
            let mut row = match existing {
                Some(row) => row,
                None => MediaRow::from_contract(&candidate, candidate.updated_at.clone())?,
            };
            row.available = true;
            row.updated_at = candidate.updated_at;
            upsert(transaction, &row)?;
            result.published.push(row.to_contract()?);
        }
        Ok(result)
    })
}

pub(crate) fn read_probe_result(
    connection: &rusqlite::Connection,
    media: &MediaItem,
) -> Result<Option<bool>, CommandError> {
    connection.prepare_cached(
        "SELECT recognized_video FROM library_probe_cache WHERE canonical_path = ?1 AND media_id = ?2",
    ).and_then(|mut query| query.query_row(params![media.canonical_path, media.id], |row| row.get(0)).optional())
        .map_err(|_| database_error("The video probe cache could not be read."))
}

pub(crate) fn record_probe_result(
    state: &DatabaseState,
    media: &MediaItem,
    recognized: bool,
) -> Result<Option<MediaItem>, CommandError> {
    state.transaction(|transaction| {
        let row = MediaRow::from_contract(media, current_timestamp())?;
        let mut published = None;
        if recognized && media.extension.eq_ignore_ascii_case("ts") {
            upsert(transaction, &row)?;
            published = Some(row.to_contract()?);
        } else if media.extension.eq_ignore_ascii_case("ts") {
            transaction
                .execute(
                    "UPDATE media_items SET available = 0, updated_at = ?1 WHERE id = ?2",
                    params![row.updated_at, row.id],
                )
                .map_err(|_| database_error("The media availability could not be updated."))?;
        } else if recognized
            && (row.duration_ms.is_some() || row.width.is_some() || row.height.is_some())
        {
            // Update the same file identity only. A replacement may already
            // have a new row, and playback can have populated optional fields.
            let sql = format!(
                "UPDATE media_items SET duration_ms = COALESCE(?1, duration_ms),
                     width = COALESCE(?2, width), height = COALESCE(?3, height), updated_at = ?4
                 WHERE id = ?5 AND available = 1 RETURNING {MEDIA_COLUMNS}"
            );
            published = transaction
                .query_row(
                    &sql,
                    params![
                        row.duration_ms,
                        row.width,
                        row.height,
                        row.updated_at,
                        row.id
                    ],
                    |row| MediaRow::from_row_at(row, 0),
                )
                .optional()
                .map_err(|_| database_error("Video metadata could not be updated."))?
                .map(|row| row.to_contract())
                .transpose()?;
        }
        transaction
            .execute(
                "INSERT INTO library_probe_cache (canonical_path, media_id, recognized_video)
             VALUES (?1, ?2, ?3) ON CONFLICT(canonical_path) DO UPDATE SET
                 media_id = excluded.media_id, recognized_video = excluded.recognized_video",
                params![media.canonical_path, media.id, recognized],
            )
            .map_err(|_| database_error("The video probe cache could not be saved."))?;
        Ok(published)
    })
}

pub(crate) fn list_videos(state: &DatabaseState) -> Result<Vec<MediaItem>, CommandError> {
    let mut rows = {
        let connection = state.connection()?;
        // Include unavailable rows so restored files can reappear without a full scan.
        let sql = format!(
            "SELECT {MEDIA_COLUMNS} FROM media_items WHERE media_type = 'video' AND {VISIBLE_MEDIA} AND NOT EXISTS (
                SELECT 1 FROM library_probe_cache AS probe
                WHERE media_items.extension = 'ts' COLLATE NOCASE AND probe.canonical_path = media_items.canonical_path
                    AND probe.media_id = media_items.id AND probe.recognized_video = 0
            )"
        );
        let mut statement = connection
            .prepare(&sql)
            .map_err(|_| database_error("The media catalog could not be read."))?;
        let rows = statement
            .query_map([], |row| MediaRow::from_row_at(row, 0))
            .map_err(|_| database_error("The media catalog could not be read."))?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|_| database_error("The media catalog could not be read."))?
    };

    // Release the database lock before touching the filesystem. Missing/moved
    // files must stop producing Library folders, but keep their history rows.
    let timestamp = current_timestamp();
    let mut changes = Vec::new();
    for row in &mut rows {
        let available = file_matches_fingerprint(row);
        if row.available != available {
            row.available = available;
            row.updated_at = timestamp.clone();
            changes.push((&row.id, available));
        }
    }
    if !changes.is_empty() {
        state.transaction(|transaction| {
            for (media_id, available) in &changes {
                transaction
                    .execute(
                        "UPDATE media_items SET available = ?1, updated_at = ?2 WHERE id = ?3",
                        params![if *available { 1_i64 } else { 0_i64 }, &timestamp, media_id],
                    )
                    .map_err(|_| database_error("The media availability could not be updated."))?;
            }
            Ok(())
        })?;
    }

    rows.iter()
        .filter(|row| row.available)
        .map(MediaRow::to_contract)
        .collect()
}

/// Hide unplayable catalog entries without deleting their playback history or
/// sessions, including files that disappear while a catalog refresh is running.
#[cfg(test)]
pub(crate) fn mark_unavailable(
    state: &DatabaseState,
    media_ids: &[String],
) -> Result<(), CommandError> {
    if media_ids.is_empty() {
        return Ok(());
    }

    let timestamp = current_timestamp();
    state.transaction(|transaction| {
        for media_id in media_ids {
            transaction
                .execute(
                    "UPDATE media_items SET available = 0, updated_at = ?1 WHERE id = ?2",
                    params![&timestamp, media_id],
                )
                .map_err(|_| database_error("The media availability could not be updated."))?;
        }
        Ok(())
    })
}

pub(crate) fn set_available(
    state: &DatabaseState,
    media_id: &str,
    available: bool,
) -> Result<(), CommandError> {
    let connection = state.connection()?;
    connection
        .execute(
            "UPDATE media_items SET available = ?1, updated_at = ?2 WHERE id = ?3",
            params![
                if available { 1_i64 } else { 0_i64 },
                super::models::current_timestamp(),
                media_id
            ],
        )
        .map_err(|_| database_error("The media availability could not be updated."))?;
    Ok(())
}

#[cfg(test)]
pub(crate) fn count(state: &DatabaseState) -> Result<i64, CommandError> {
    let connection = state.connection()?;
    connection
        .query_row("SELECT COUNT(*) FROM media_items", [], |row| row.get(0))
        .map_err(|_| database_error("The media catalog could not be counted."))
}
