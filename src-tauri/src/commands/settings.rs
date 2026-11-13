use tauri::State;

use crate::{
    contracts::{AppSettings, CommandError},
    database::{self, DatabaseState},
    player::PlaybackManager,
};

#[tauri::command(rename_all = "camelCase")]
pub fn get_preferences(state: State<'_, DatabaseState>) -> Result<AppSettings, CommandError> {
    database::load_preferences(state.inner())
}

#[tauri::command(rename_all = "camelCase")]
pub fn save_preferences(
    state: State<'_, DatabaseState>,
    playback: State<'_, PlaybackManager>,
    settings: AppSettings,
) -> Result<AppSettings, CommandError> {
    let saved = database::save_preferences(state.inner(), &settings)?;
    if saved.upscale_preset != playback.upscale_state().requested_preset {
        let _ = playback.set_upscale_preset(saved.upscale_preset);
    }
    Ok(saved)
}
