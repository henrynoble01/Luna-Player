use rusqlite::{params, Connection, OptionalExtension};

use crate::contracts::{CommandError, HistoryItem};

use super::{
    connection::DatabaseState,
    database_error,
    models::{file_matches_fingerprint, HistoryRow},
    playback_repository::joined_select_sql,
};

const HOME_SECTION_LIMIT: i64 = 20;

pub(crate) fn get_history(state: &DatabaseState) -> Result<Vec<HistoryItem>, CommandError> {
    let mut rows = query_rows(
        state,
        &joined_select_sql(
            "WHERE p.last_played_at IS NOT NULL OR p.play_count > 0
             ORDER BY (p.last_played_at IS NULL) ASC,
                      p.last_played_at DESC,
                      lower(m.file_name) ASC,
                      m.file_name ASC,
                      m.canonical_path ASC",
        ),
        None,
    )?;

    refresh_availability(state, &mut rows)?;
    rows.iter().map(HistoryRow::to_contract).collect()
}

pub(crate) fn recently_played(state: &DatabaseState) -> Result<Vec<HistoryItem>, CommandError> {
    let mut rows = query_rows(
        state,
        &joined_select_sql(
            "WHERE p.last_played_at IS NOT NULL OR p.play_count > 0
             ORDER BY (p.last_played_at IS NULL) ASC,
                      p.last_played_at DESC,
                      lower(m.file_name) ASC,
                      m.file_name ASC,
                      m.canonical_path ASC
             LIMIT ?1",
        ),
        Some(HOME_SECTION_LIMIT),
    )?;

    refresh_availability(state, &mut rows)?;
    rows.iter().map(HistoryRow::to_contract).collect()
}

pub(crate) fn continue_watching(state: &DatabaseState) -> Result<Vec<HistoryItem>, CommandError> {
    let mut rows = query_rows(
        state,
        &joined_select_sql(
            "WHERE p.completed = 0 AND p.last_played_at IS NOT NULL
             ORDER BY p.last_played_at DESC,
                      lower(m.file_name) ASC,
                      m.file_name ASC,
                      m.canonical_path ASC
             LIMIT ?1",
        ),
        Some(HOME_SECTION_LIMIT),
    )?;

    refresh_availability(state, &mut rows)?;
    rows.iter().map(HistoryRow::to_contract).collect()
}

pub(crate) fn remove(state: &DatabaseState, media_id: &str) -> Result<(), CommandError> {
    if media_id.trim().is_empty() {
        return Err(database_error("A media identity is required."));
    }

    state.transaction(|transaction| {
        transaction
            .execute("DELETE FROM play_sessions WHERE media_id = ?1", [media_id])
            .map_err(|_| database_error("The playback sessions could not be removed."))?;
        transaction
            .execute("DELETE FROM playback_state WHERE media_id = ?1", [media_id])
            .map_err(|_| database_error("The playback history could not be removed."))?;
        Ok(())
    })
}

pub(crate) fn clear(state: &DatabaseState) -> Result<(), CommandError> {
    state.transaction(|transaction| {
        transaction
            .execute("DELETE FROM play_sessions", [])
            .map_err(|_| database_error("The playback sessions could not be cleared."))?;
        transaction
            .execute("DELETE FROM playback_state", [])
            .map_err(|_| database_error("The playback history could not be cleared."))?;
        Ok(())
    })
}

fn query_rows(
    state: &DatabaseState,
    sql: &str,
    limit: Option<i64>,
) -> Result<Vec<HistoryRow>, CommandError> {
    let connection = state.connection()?;
    let mut statement = connection
        .prepare(sql)
        .map_err(|_| database_error("The playback history query could not be prepared."))?;
    let mapped = match limit {
        Some(limit) => statement
            .query_map(params![limit], HistoryRow::from_joined_row)
            .map_err(|_| database_error("The playback history could not be read."))?,
        None => statement
            .query_map([], HistoryRow::from_joined_row)
            .map_err(|_| database_error("The playback history could not be read."))?,
    };

    mapped
        .collect::<Result<Vec<_>, _>>()
        .map_err(|_| database_error("The playback history contains invalid data."))
}

/// Probe files after the SQL guard has been released, then persist only the
/// small availability changes. This keeps media I/O out of a database lock.
fn refresh_availability(
    state: &DatabaseState,
    rows: &mut [HistoryRow],
) -> Result<(), CommandError> {
    let changes = rows
        .iter_mut()
        .map(|row| {
            let available = file_matches_fingerprint(&row.media);
            let changed = row.media.available != available;
            row.media.available = available;
            (row.media.id.clone(), available, changed)
        })
        .filter(|(_, _, changed)| *changed)
        .collect::<Vec<_>>();

    if changes.is_empty() {
        return Ok(());
    }

    let connection = state.connection()?;
    let timestamp = super::models::current_timestamp();
    for (media_id, available, _) in changes {
        connection
            .execute(
                "UPDATE media_items SET available = ?1, updated_at = ?2 WHERE id = ?3",
                params![if available { 1_i64 } else { 0_i64 }, &timestamp, media_id],
            )
            .map_err(|_| database_error("The media availability could not be updated."))?;
    }

    Ok(())
}

#[allow(dead_code)]
fn _connection_is_usable(connection: &Connection) -> Result<(), CommandError> {
    connection
        .query_row("SELECT 1", [], |row| row.get::<_, i64>(0))
        .optional()
        .map_err(|_| database_error("The local database could not be queried."))?;
    Ok(())
}
