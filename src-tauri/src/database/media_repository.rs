use rusqlite::{params, OptionalExtension, Transaction};

use crate::contracts::{CommandError, MediaItem};

use super::{connection::DatabaseState, database_error, models::MediaRow};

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

pub(crate) fn list_videos(state: &DatabaseState) -> Result<Vec<MediaItem>, CommandError> {
    let connection = state.connection()?;
    let sql = format!(
        "SELECT {MEDIA_COLUMNS} FROM media_items
         WHERE media_type = 'video' AND available = 1"
    );
    let mut statement = connection
        .prepare(&sql)
        .map_err(|_| database_error("The media catalog could not be read."))?;
    let rows = statement
        .query_map([], |row| MediaRow::from_row_at(row, 0))
        .map_err(|_| database_error("The media catalog could not be read."))?;

    rows.map(|row| {
        row.map_err(|_| database_error("The media catalog could not be read."))?
            .to_contract()
    })
    .collect()
}

/// Remove catalog rows that no longer qualify as playable media. This is used
/// for repairing entries written by older scanners; foreign-key cascades also
/// remove playback state that belongs to a rejected file.
pub(crate) fn delete_by_ids(
    state: &DatabaseState,
    media_ids: &[String],
) -> Result<(), CommandError> {
    if media_ids.is_empty() {
        return Ok(());
    }

    state.transaction(|transaction| {
        for media_id in media_ids {
            transaction
                .execute("DELETE FROM media_items WHERE id = ?1", [media_id])
                .map_err(|_| {
                    database_error("The stale media catalog entry could not be removed.")
                })?;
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
