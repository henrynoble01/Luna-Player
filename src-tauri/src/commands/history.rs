use tauri::State;

use crate::{
    contracts::{CommandError, HistoryItem},
    database::{self, DatabaseState},
};

#[tauri::command(rename_all = "camelCase")]
pub fn get_history(state: State<'_, DatabaseState>) -> Result<Vec<HistoryItem>, CommandError> {
    database::load_history(state.inner())
}

#[tauri::command(rename_all = "camelCase")]
pub fn remove_history(
    state: State<'_, DatabaseState>,
    media_id: String,
) -> Result<(), CommandError> {
    database::remove_history(state.inner(), &media_id)
}

#[tauri::command(rename_all = "camelCase")]
pub fn clear_history(state: State<'_, DatabaseState>) -> Result<(), CommandError> {
    database::clear_history(state.inner())
}
