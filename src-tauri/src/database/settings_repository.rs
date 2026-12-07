use rusqlite::{params, OptionalExtension, Transaction};
use serde::Serialize;

use crate::contracts::{AppSettings, CommandError};

use super::{
    connection::DatabaseState,
    database_error, invalid_settings_error,
    models::{self, SettingsRow},
};

const MIN_THUMBNAIL_SIZE: i64 = 80;
const MAX_THUMBNAIL_SIZE: i64 = 640;

pub(crate) fn include_recycle_bin(state: &DatabaseState) -> Result<bool, CommandError> {
    state
        .connection()?
        .query_row(
            "SELECT include_recycle_bin FROM app_settings WHERE id = 1",
            [],
            |row| row.get(0),
        )
        .map_err(|_| database_error("The Recycle Bin preference could not be read."))
}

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
                     thumbnail_size, sort_field, sort_direction, theme, library_browse_mode, equalizer_gains, upscale_preset,
                     audio_noise_reduction, audio_dialogue_clarity, include_recycle_bin, skip_animation)
                 VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)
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
                    equalizer_gains = excluded.equalizer_gains,
                    upscale_preset = excluded.upscale_preset,
                    audio_noise_reduction = excluded.audio_noise_reduction,
                    audio_dialogue_clarity = excluded.audio_dialogue_clarity,
                    include_recycle_bin = excluded.include_recycle_bin,
                    skip_animation = excluded.skip_animation",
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
                    row.upscale_preset,
                    i64::from(row.audio_noise_reduction),
                    i64::from(row.audio_dialogue_clarity),
                    row.include_recycle_bin,
                    row.skip_animation,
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
        let upscale_preset = enum_string(&settings.upscale_preset, "upscalePreset")?;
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
        if !matches!(upscale_preset.as_str(), "off" | "balanced" | "auto") {
            return Err(invalid_settings_error(
                "The selected upscaling preset is invalid.",
            ));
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
            include_recycle_bin: settings.include_recycle_bin,
            equalizer_gains,
            upscale_preset,
            audio_noise_reduction: settings.audio_noise_reduction,
            audio_dialogue_clarity: settings.audio_dialogue_clarity,
            skip_animation: settings.skip_animation,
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
                    thumbnail_size, sort_field, sort_direction, theme, library_browse_mode, equalizer_gains, upscale_preset,
                    audio_noise_reduction, audio_dialogue_clarity, include_recycle_bin, skip_animation
               FROM app_settings WHERE id = 1",
            [],
            SettingsRow::from_row,
        )
        .optional()
        .map_err(|_| database_error("The application preferences could not be read."))?
        .ok_or_else(|| database_error("The application preferences are missing."))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::contracts::VideoUpscalePreset;

    #[test]
    fn skip_animation_stays_off_after_reopening_settings() {
        let root =
            std::env::temp_dir().join(format!("luna-settings-skip-{}", uuid::Uuid::new_v4()));
        let db = DatabaseState::initialize(&root).unwrap();
        let mut settings = get(&db).unwrap();
        assert!(settings.skip_animation);
        settings.skip_animation = false;
        assert!(!save(&db, &settings).unwrap().skip_animation);
        drop(db);

        let db = DatabaseState::initialize(&root).unwrap();
        assert!(!get(&db).unwrap().skip_animation);
        drop(db);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn settings_repository_round_trips_upscale_presets_and_falls_back_on_corrupt_db_value() {
        let root =
            std::env::temp_dir().join(format!("luna-settings-upscale-{}", uuid::Uuid::new_v4()));
        let db = DatabaseState::initialize(&root).unwrap();

        assert_eq!(get(&db).unwrap().upscale_preset, VideoUpscalePreset::Off);

        for preset in [
            VideoUpscalePreset::Balanced,
            VideoUpscalePreset::Auto,
            VideoUpscalePreset::Off,
        ] {
            let mut next = get(&db).unwrap();
            next.upscale_preset = preset;
            let saved = save(&db, &next).unwrap();
            assert_eq!(saved.upscale_preset, preset);
            assert_eq!(get(&db).unwrap().upscale_preset, preset);
        }

        // Simulate a corrupt/legacy DB value bypassing CHECK constraint via raw table rebuild or check to_contract directly.
        let corrupt_row = SettingsRow {
            last_folder: None,
            last_opened_media: None,
            view_mode: "grid".into(),
            density: "comfortable".into(),
            thumbnail_size: 220,
            sort_field: "name".into(),
            sort_direction: "asc".into(),
            theme: "system".into(),
            library_browse_mode: "folders".into(),
            include_recycle_bin: false,
            equalizer_gains: "[0,0,0,0,0]".into(),
            upscale_preset: "bogus".into(),
            audio_noise_reduction: false,
            audio_dialogue_clarity: false,
            skip_animation: true,
        };
        assert_eq!(
            corrupt_row.to_contract().unwrap().upscale_preset,
            VideoUpscalePreset::Off
        );

        drop(db);
        let _ = std::fs::remove_dir_all(root);
    }
}
