use tauri::State;

use crate::{
    contracts::{CommandError, HomeSections},
    database::{self, DatabaseState},
};

#[tauri::command(rename_all = "camelCase")]
pub fn get_home_sections(state: State<'_, DatabaseState>) -> Result<HomeSections, CommandError> {
    database::load_home_sections(state.inner())
}
