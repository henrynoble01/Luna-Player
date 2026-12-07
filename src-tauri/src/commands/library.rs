use std::path::Path;

use tauri::{AppHandle, Emitter, Manager, State};

use crate::contracts::{
    CommandError, CommandErrorCode, DirectoryEntry, DirectoryEntryKind, DirectorySnapshot,
    LibraryScanProgressEvent, MediaEntry, MetadataUpdatedEvent, ScanProgressEvent,
};
use crate::database;
use crate::database::DatabaseState;
use crate::library::{self, DirectoryOptions, DirectoryWatchers, MediaItem};
use crate::media_tools::MediaTools;

// Rebuild older snapshots to retain the directory entry path for folder actions.
const DIRECTORY_CACHE_SCHEMA_VERSION: u32 = 3;

/// Enumerate one directory without recursively traversing it. The filesystem
/// work is moved to Tauri's blocking pool; `AppHandle` is only used to forward
/// progress events back to the UI.
#[tauri::command(rename_all = "camelCase")]
pub async fn list_directory(
    app: AppHandle,
    database: State<'_, DatabaseState>,
    state: State<'_, MediaTools>,
    path: String,
    options: DirectoryOptions,
) -> Result<DirectorySnapshot, CommandError> {
    emit_scan_progress(
        &app,
        ScanProgressEvent {
            path: path.clone(),
            scanned: 0,
            total: None,
            completed: false,
            error: None,
        },
    );

    let worker_path = path.clone();
    let ffprobe = state.ffprobe.clone();
    let database = database.inner().clone();
    let worker_app = app.clone();
    let scan_result = tauri::async_runtime::spawn_blocking(
        move || -> Result<(DirectorySnapshot, usize), CommandError> {
            let include_recycle_bin = database::include_recycle_bin(&database)?;
            let options_json = serde_json::to_string(&(
                DIRECTORY_CACHE_SCHEMA_VERSION,
                &options,
                include_recycle_bin,
            ))
            .map_err(|_| {
                CommandError::new(
                    CommandErrorCode::Internal,
                    "directory options could not be serialized",
                )
            })?;
            let (canonical_path, fingerprint) = library::directory_fingerprint(&worker_path)?;
            if let Some(snapshot) = database::get_directory_cache(
                &database,
                &canonical_path,
                &options_json,
                &fingerprint,
            )? {
                return Ok((snapshot, 0usize));
            }

            let probe = library::FfprobeMediaProbe::new(ffprobe);
            let result = library::scan_directory_with_probe(
                &worker_path,
                &options,
                include_recycle_bin,
                &probe,
                |update| {
                    // Avoid an event per child in very large directories, while still
                    // forwarding every actionable failure immediately.
                    if update.processed % 128 == 0 || update.diagnostic.is_some() {
                        let error = update.diagnostic.as_ref().map(|diagnostic| {
                            match diagnostic.path.clone() {
                                Some(path) => CommandError::with_path(
                                    diagnostic.code,
                                    diagnostic.message.clone(),
                                    path,
                                ),
                                None => {
                                    CommandError::new(diagnostic.code, diagnostic.message.clone())
                                }
                            }
                        });
                        emit_scan_progress(
                            &worker_app,
                            ScanProgressEvent {
                                path: worker_path.clone(),
                                scanned: update.processed,
                                total: None,
                                completed: false,
                                error,
                            },
                        );
                    }
                },
            )?;
            database::save_directory_cache(
                &database,
                &result.snapshot.canonical_path,
                &options_json,
                &fingerprint,
                &result.snapshot,
            )?;
            Ok((result.snapshot, result.scanned))
        },
    )
    .await;

    match scan_result {
        Ok(Ok((snapshot, scanned))) => {
            emit_scan_progress(
                &app,
                ScanProgressEvent {
                    path,
                    scanned,
                    total: Some(scanned),
                    completed: true,
                    error: None,
                },
            );
            Ok(snapshot)
        }
        Ok(Err(error)) => {
            emit_scan_progress(
                &app,
                ScanProgressEvent {
                    path: path.clone(),
                    scanned: 0,
                    total: None,
                    completed: true,
                    error: Some(error.clone()),
                },
            );
            Err(error)
        }
        Err(error) => {
            let command_error = CommandError::with_path(
                CommandErrorCode::Internal,
                format!("directory scan worker failed: {error}"),
                path.clone(),
            );
            emit_scan_progress(
                &app,
                ScanProgressEvent {
                    path,
                    scanned: 0,
                    total: None,
                    completed: true,
                    error: Some(command_error.clone()),
                },
            );
            Err(command_error)
        }
    }
}

/// Return the globally indexed video catalog. The catalog is populated by the
/// background scan command and can be read while that scan is still running.
#[tauri::command(rename_all = "camelCase")]
pub async fn list_library_videos(
    database: State<'_, DatabaseState>,
    state: State<'_, MediaTools>,
) -> Result<DirectorySnapshot, CommandError> {
    let database = database.inner().clone();
    let ffprobe = state.ffprobe.clone();
    // Availability checks can touch slow or disconnected drives. Keep them off
    // the UI thread, and validate the catalog only once per request.
    let media = tauri::async_runtime::spawn_blocking(move || {
        let media = database::load_library_videos(&database)?;
        filter_invalid_ts_catalog(&database, &ffprobe, media)
    })
    .await
    .map_err(|error| {
        CommandError::new(
            CommandErrorCode::Internal,
            format!("library catalog worker failed: {error}"),
        )
    })??;
    let total_entries = media.len();
    let entries = media
        .into_iter()
        .map(|media| {
            DirectoryEntry::Media(MediaEntry {
                kind: DirectoryEntryKind::Media,
                media,
            })
        })
        .collect();

    Ok(DirectorySnapshot {
        canonical_path: "luna://all-videos".to_owned(),
        parent_path: None,
        breadcrumbs: Vec::new(),
        entries,
        total_entries,
        scanned_at: database::current_timestamp(),
    })
}

/// Hide `.ts` rows created by an older extension-only scanner. Real MPEG
/// transport streams survive because they pass the same FFprobe-backed
/// predicate used by fresh scans. Rejected rows retain their playback history.
fn filter_invalid_ts_catalog(
    database: &DatabaseState,
    ffprobe_path: &Path,
    media: Vec<MediaItem>,
) -> Result<Vec<MediaItem>, CommandError> {
    let probe = library::FfprobeMediaProbe::new(ffprobe_path.to_owned());
    let mut visible = Vec::with_capacity(media.len());
    for video in media {
        if !video.extension.eq_ignore_ascii_case("ts") {
            visible.push(video);
            continue;
        }
        match database::library_probe_result(database, &video)? {
            Some(true) => visible.push(video),
            Some(false) => {}
            None => {
                if let Some(validated) =
                    library::probe_indexed_video(database, &probe, video.clone())?
                {
                    visible.push(validated);
                } else if database::library_probe_result(database, &video)? == Some(true) {
                    visible.push(video);
                }
            }
        }
    }
    Ok(visible)
}

/// Start one detached, blocking-pool worker for all mounted drive roots. A
/// second request while a scan is active is intentionally a no-op.
#[tauri::command(rename_all = "camelCase")]
pub fn start_library_scan(
    app: AppHandle,
    scan_state: State<'_, library::LibraryScanState>,
) -> Result<(), CommandError> {
    if !scan_state.try_start() {
        return Ok(());
    }

    let app = app.clone();
    let scan_state = scan_state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let result = scan_state.scan_all_drives(|progress| {
            emit_library_scan_progress(
                &app,
                LibraryScanProgressEvent {
                    scanned_entries: progress.scanned_entries,
                    media_found: progress.media_found,
                    roots_scanned: progress.roots_scanned,
                    roots_total: progress.roots_total,
                    current_root: progress.current_root,
                    completed: progress.completed,
                    error: progress.error,
                },
            );
        });

        if let Err(error) = result {
            emit_library_scan_progress(
                &app,
                LibraryScanProgressEvent {
                    scanned_entries: 0,
                    media_found: 0,
                    roots_scanned: 0,
                    roots_total: 0,
                    current_root: None,
                    completed: true,
                    error: Some(error),
                },
            );
        }
        scan_state.finish();
    });

    Ok(())
}

/// Read filesystem identity and optional media metadata for one supported
/// file. Probe failures leave optional values unset and never turn a valid
/// file into a failed directory scan.
#[tauri::command(rename_all = "camelCase")]
pub async fn read_media_metadata(
    app: AppHandle,
    state: State<'_, MediaTools>,
    path: String,
) -> Result<MediaItem, CommandError> {
    let worker_path = path.clone();
    let ffprobe = state.ffprobe.clone();
    match tauri::async_runtime::spawn_blocking(move || {
        let probe = library::FfprobeMediaProbe::new(ffprobe);
        library::read_media_metadata_with_probe(&worker_path, &probe).map(|result| result.media)
    })
    .await
    {
        Ok(Ok(media)) => {
            emit_metadata_updated(&app, media.clone());
            Ok(media)
        }
        Ok(Err(error)) => Err(error),
        Err(error) => Err(CommandError::with_path(
            CommandErrorCode::Internal,
            format!("metadata worker failed: {error}"),
            path,
        )),
    }
}

fn emit_metadata_updated(app: &AppHandle, payload: MetadataUpdatedEvent) {
    let _ = app.emit("metadata_updated", payload);
}

#[tauri::command(rename_all = "camelCase")]
pub async fn get_folder_info(
    path: String,
    include_size: Option<bool>,
) -> Result<crate::contracts::FolderInfo, CommandError> {
    tauri::async_runtime::spawn_blocking(move || {
        library::folder_info(&path, include_size.unwrap_or(true))
    })
    .await
    .map_err(|error| CommandError::new(CommandErrorCode::Internal, error.to_string()))?
}

#[tauri::command(rename_all = "camelCase")]
pub async fn recycle_folder(
    app: AppHandle,
    folder_reference: crate::contracts::FolderReference,
) -> Result<Option<String>, CommandError> {
    tauri::async_runtime::spawn_blocking(move || {
        library::recycle_folder(&folder_reference)?;
        let parent = Path::new(&folder_reference.canonical_path).parent();
        if let Some(parent) = parent {
            let _ = app.emit(
                "directory_invalidated",
                crate::contracts::DirectoryInvalidatedEvent {
                    path: parent.to_string_lossy().into_owned(),
                },
            );
        }
        Ok(parent
            .filter(|path| path.read_dir().is_ok())
            .map(|path| path.to_string_lossy().into_owned()))
    })
    .await
    .map_err(|error| CommandError::new(CommandErrorCode::Internal, error.to_string()))?
}

#[tauri::command(rename_all = "camelCase")]
pub async fn recycle_media(
    app: AppHandle,
    media_reference: crate::contracts::MediaReference,
) -> Result<(), CommandError> {
    let parent = Path::new(&media_reference.canonical_path)
        .parent()
        .map(|path| path.to_string_lossy().into_owned());
    tauri::async_runtime::spawn_blocking(move || library::recycle_media(&media_reference))
        .await
        .map_err(|error| {
            CommandError::new(
                CommandErrorCode::Internal,
                format!("Recycle Bin worker failed: {error}"),
            )
        })??;
    if let Some(path) = parent {
        let _ = app.emit(
            "directory_invalidated",
            crate::contracts::DirectoryInvalidatedEvent { path },
        );
    }
    Ok(())
}

fn emit_scan_progress(app: &AppHandle, payload: ScanProgressEvent) {
    let _ = app.emit("scan_progress", payload);
}

fn emit_library_scan_progress(app: &AppHandle, payload: LibraryScanProgressEvent) {
    let _ = app.emit("library_scan_progress", payload);
}

#[tauri::command(rename_all = "camelCase")]
pub async fn watch_directory(
    app: AppHandle,
    scan_state: State<'_, library::LibraryScanState>,
    path: String,
) -> Result<(), CommandError> {
    let scan_state = scan_state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<DirectoryWatchers>()
            .watch(&app, path, move |path| {
                let _ = scan_state.scan_folder(path);
            })
    })
    .await
    .map_err(|error| {
        CommandError::new(
            CommandErrorCode::Internal,
            format!("directory watcher failed: {error}"),
        )
    })?
}
