use tauri::State;

use crate::{
    contracts::{AppSettings, CommandError},
    database::{self, DatabaseState},
};

#[tauri::command(rename_all = "camelCase")]
pub fn get_preferences(state: State<'_, DatabaseState>) -> Result<AppSettings, CommandError> {
    database::load_preferences(state.inner())
}

#[tauri::command(rename_all = "camelCase")]
pub fn save_preferences(
    state: State<'_, DatabaseState>,
    settings: AppSettings,
) -> Result<AppSettings, CommandError> {
    database::save_preferences(state.inner(), &settings)
}
