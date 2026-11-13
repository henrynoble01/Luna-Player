use super::{database_error, DatabaseState};
use crate::contracts::PlaybackAudioState;

pub(crate) fn load(
    state: &DatabaseState,
) -> Result<PlaybackAudioState, crate::contracts::CommandError> {
    let connection = state.connection()?;
    let (volume, last_non_zero_volume): (u16, u16) = connection
        .query_row(
            "SELECT volume, last_non_zero_volume FROM playback_audio_preferences WHERE id = 1",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .map_err(|_| database_error("Saved volume could not be loaded."))?;
    if volume > 200 || !(1..=200).contains(&last_non_zero_volume) {
        return Err(database_error("Saved volume is invalid."));
    }
    Ok(PlaybackAudioState {
        volume,
        last_non_zero_volume,
        ..Default::default()
    })
}

pub(crate) fn save(
    state: &DatabaseState,
    audio: &PlaybackAudioState,
) -> Result<(), crate::contracts::CommandError> {
    if audio.volume > 200 || !(1..=200).contains(&audio.last_non_zero_volume) {
        return Err(database_error("Volume must be between 0 and 200%."));
    }
    state.transaction(|transaction| {
        transaction.execute(
            "INSERT INTO playback_audio_preferences (id, volume, last_non_zero_volume) VALUES (1, ?1, ?2)
             ON CONFLICT(id) DO UPDATE SET volume = excluded.volume, last_non_zero_volume = excluded.last_non_zero_volume",
            rusqlite::params![audio.volume, audio.last_non_zero_volume],
        ).map_err(|_| database_error("Volume could not be saved. Retry to remember it after restart."))?;
        Ok(())
    })
}
