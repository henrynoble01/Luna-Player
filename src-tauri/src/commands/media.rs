use tauri::State;

use crate::{
    contracts::{CommandError, PlaybackState, SavePlaybackStateInput},
    database::{self, DatabaseState},
};

#[tauri::command(rename_all = "camelCase")]
pub fn get_resume_state(
    state: State<'_, DatabaseState>,
    media_id: String,
) -> Result<Option<PlaybackState>, CommandError> {
    database::load_resume_state(state.inner(), &media_id)
}

#[tauri::command(rename_all = "camelCase")]
pub fn save_playback_state(
    state: State<'_, DatabaseState>,
    input: SavePlaybackStateInput,
) -> Result<PlaybackState, CommandError> {
    database::save_playback_state(state.inner(), &input)
}
