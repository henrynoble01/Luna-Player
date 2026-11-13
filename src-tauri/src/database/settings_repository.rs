use rusqlite::{params, OptionalExtension, Transaction};
use serde::Serialize;
use serde_json::json;

use crate::contracts::{AppSettings, CommandError};

use super::{
    connection::DatabaseState,
    database_error, invalid_settings_error,
    models::{self, SettingsRow},
};

const MIN_THUMBNAIL_SIZE: i64 = 80;
const MAX_THUMBNAIL_SIZE: i64 = 640;

pub(crate) fn get(state: &DatabaseState) -> Result<AppSettings, CommandError> {
    let row = state.transaction(|transaction| {
        ensure_default_row(transaction)?;
        query_row(transaction)
    })?;

    row.to_contract()
}

pub(crate) fn save(
    state: &DatabaseState,
    settings: &AppSettings,
) -> Result<AppSettings, CommandError> {
    let row = SettingsRow::from_contract(settings)?;

    let saved = state.transaction(|transaction| {
        transaction
            .execute(
                "INSERT INTO app_settings
                    (id, last_folder, last_opened_media, view_mode, density,
                     thumbnail_size, sort_field, sort_direction, theme, library_browse_mode, equalizer_gains)
                 VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
                 ON CONFLICT(id) DO UPDATE SET
                    last_folder = excluded.last_folder,
                    last_opened_media = excluded.last_opened_media,
                    view_mode = excluded.view_mode,
                    density = excluded.density,
                    thumbnail_size = excluded.thumbnail_size,
                    sort_field = excluded.sort_field,
                    sort_direction = excluded.sort_direction,
                    theme = excluded.theme,
                    library_browse_mode = excluded.library_browse_mode,
                    equalizer_gains = excluded.equalizer_gains",
                params![
                    row.last_folder,
                    row.last_opened_media,
                    row.view_mode,
                    row.density,
                    row.thumbnail_size,
                    row.sort_field,
                    row.sort_direction,
                    row.theme,
                    row.library_browse_mode,
                    row.equalizer_gains,
                ],
            )
            .map_err(|_| database_error("The application preferences could not be saved."))?;

        query_row(transaction)
    })?;

    saved.to_contract()
}

impl SettingsRow {
    fn from_contract(settings: &AppSettings) -> Result<Self, CommandError> {
        let view_mode = enum_string(&settings.view_mode, "viewMode")?;
        let density = enum_string(&settings.density, "density")?;
        let sort_field = enum_string(&settings.sort_field, "sortField")?;
        let sort_direction = enum_string(&settings.sort_direction, "sortDirection")?;
        let theme = enum_string(&settings.theme, "theme")?;
        let library_browse_mode = enum_string(&settings.library_browse_mode, "libraryBrowseMode")?;
        if settings
            .equalizer_gains
            .iter()
            .any(|gain| !(-12..=12).contains(gain))
        {
            return Err(invalid_settings_error(
                "Equalizer gains must be between -12 and 12 dB.",
            ));
        }
        let equalizer_gains = serde_json::to_string(&settings.equalizer_gains)
            .map_err(|_| invalid_settings_error("The equalizer settings are invalid."))?;
        let thumbnail_size =
            models::to_non_negative_integer(settings.thumbnail_size, "thumbnailSize")?;

        if !(MIN_THUMBNAIL_SIZE..=MAX_THUMBNAIL_SIZE).contains(&thumbnail_size) {
            return Err(invalid_settings_error(format!(
                "Thumbnail size must be between {MIN_THUMBNAIL_SIZE} and {MAX_THUMBNAIL_SIZE}."
            )));
        }

        if !matches!(view_mode.as_str(), "grid" | "list") {
            return Err(invalid_settings_error("The selected view mode is invalid."));
        }
        if !matches!(density.as_str(), "compact" | "comfortable" | "large") {
            return Err(invalid_settings_error("The selected density is invalid."));
        }
        if !matches!(
            sort_field.as_str(),
            "name" | "date" | "size" | "duration" | "type"
        ) {
            return Err(invalid_settings_error(
                "The selected sort field is invalid.",
            ));
        }
        if !matches!(sort_direction.as_str(), "asc" | "desc") {
            return Err(invalid_settings_error(
                "The selected sort direction is invalid.",
            ));
        }
        if !matches!(theme.as_str(), "system" | "light" | "dark") {
            return Err(invalid_settings_error("The selected theme is invalid."));
        }
        if settings
            .last_folder
            .as_deref()
            .is_some_and(|path| path.trim().is_empty())
            || settings
                .last_opened_media
                .as_deref()
                .is_some_and(|path| path.trim().is_empty())
        {
            return Err(invalid_settings_error("Saved paths cannot be empty."));
        }

        Ok(Self {
            last_folder: settings.last_folder.clone(),
            last_opened_media: settings.last_opened_media.clone(),
            view_mode,
            density,
            thumbnail_size,
            sort_field,
            sort_direction,
            theme,
            library_browse_mode,
            equalizer_gains,
        })
    }
}

fn enum_string<T: Serialize>(value: &T, field: &str) -> Result<String, CommandError> {
    let value = serde_json::to_value(value)
        .map_err(|_| invalid_settings_error(format!("The {field} value is invalid.")))?;
    value
        .as_str()
        .map(str::to_ascii_lowercase)
        .ok_or_else(|| invalid_settings_error(format!("The {field} value is invalid.")))
}

fn ensure_default_row(transaction: &Transaction<'_>) -> Result<(), CommandError> {
    transaction
        .execute("INSERT OR IGNORE INTO app_settings (id) VALUES (1)", [])
        .map_err(|_| database_error("The default application preferences could not be created."))?;
    Ok(())
}

fn query_row(transaction: &Transaction<'_>) -> Result<SettingsRow, CommandError> {
    transaction
        .query_row(
            "SELECT last_folder, last_opened_media, view_mode, density,
                    thumbnail_size, sort_field, sort_direction, theme, library_browse_mode, equalizer_gains
               FROM app_settings WHERE id = 1",
            [],
            SettingsRow::from_row,
        )
        .optional()
        .map_err(|_| database_error("The application preferences could not be read."))?
        .ok_or_else(|| database_error("The application preferences are missing."))
}

#[allow(dead_code)]
fn _settings_json_shape(row: &SettingsRow) -> serde_json::Value {
    json!({
        "lastFolder": row.last_folder,
        "lastOpenedMedia": row.last_opened_media,
        "viewMode": row.view_mode,
        "libraryBrowseMode": row.library_browse_mode,
        "equalizerGains": serde_json::from_str::<serde_json::Value>(&row.equalizer_gains).ok(),
        "density": row.density,
        "thumbnailSize": row.thumbnail_size,
        "sortField": row.sort_field,
        "sortDirection": row.sort_direction,
        "theme": row.theme,
    })
}
