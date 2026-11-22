use crate::contracts::{CommandError, HomeSections};
use serde_json::json;

use super::{connection::DatabaseState, database_error, history_repository, settings_repository};

pub(crate) fn get(state: &DatabaseState) -> Result<HomeSections, CommandError> {
    let continue_watching = history_repository::continue_watching(state)?;
    let recently_played = history_repository::recently_played(state)?;
    let settings = settings_repository::get(state)?;
    let last_folder = settings.last_folder.filter(|path| {
        crate::library::RecycleBinEntry::classify(path).visible(settings.include_recycle_bin)
    });

    serde_json::from_value(json!({
        "continueWatching": continue_watching,
        "recentlyPlayed": recently_played,
        "lastOpenedFolder": last_folder,
    }))
    .map_err(|_| database_error("The home sections contain invalid stored data."))
}
