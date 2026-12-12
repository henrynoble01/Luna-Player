use tauri::State;

use crate::{
    contracts::{CommandError, PlaybackState, SavePlaybackStateInput},
    database::{self, DatabaseState},
    diagnostics::{DiagnosticLogger, PlaybackStartupTrace},
};

#[tauri::command(rename_all = "camelCase", async)]
pub fn get_resume_state(
    state: State<'_, DatabaseState>,
    logger: State<'_, DiagnosticLogger>,
    media_id: String,
) -> Result<Option<PlaybackState>, CommandError> {
    let trace = PlaybackStartupTrace {
        logger: Some(logger.inner().clone()),
        session: None,
    };
    let result = trace.step("resume_lookup", || {
        database::load_resume_state(state.inner(), &media_id)
    });
    match &result {
        Ok(Some(saved)) => trace.record(
            "resume_lookup",
            format_args!(
                "result=found saved_ms={} saved_duration_ms={} completed={}",
                saved.position_ms, saved.duration_ms, saved.completed,
            ),
        ),
        Ok(None) => trace.record("resume_lookup", format_args!("result=missing")),
        Err(error) => trace.record(
            "resume_lookup",
            format_args!("result=error code={:?}", error.code),
        ),
    }
    result
}

#[tauri::command(rename_all = "camelCase", async)]
pub fn save_playback_state(
    state: State<'_, DatabaseState>,
    input: SavePlaybackStateInput,
) -> Result<PlaybackState, CommandError> {
    database::save_playback_state(state.inner(), &input)
}
