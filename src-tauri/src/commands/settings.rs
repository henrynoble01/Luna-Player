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
    scan: State<'_, crate::library::LibraryScanState>,
    settings: AppSettings,
) -> Result<AppSettings, CommandError> {
    #[cfg(windows)]
    let discover_bins =
        settings.include_recycle_bin && !database::include_recycle_bin(state.inner())?;
    let saved = database::save_preferences(state.inner(), &settings)?;
    #[cfg(windows)]
    if discover_bins {
        let scan = scan.inner().clone();
        tauri::async_runtime::spawn_blocking(move || scan.scan_recycle_bins());
    }
    #[cfg(not(windows))]
    let _ = scan;
    if saved.upscale_preset != playback.upscale_state().requested_preset {
        let _ = playback.set_upscale_preset(saved.upscale_preset);
    }
    Ok(saved)
}
