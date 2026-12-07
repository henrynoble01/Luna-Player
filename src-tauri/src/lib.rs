mod commands;
mod contracts;
mod database;
mod diagnostics;
mod library;
pub mod media_tools;
mod player;
pub use player::runtime as playback_runtime;
mod thumbnails;
mod windows;

use player::fallback::{FallbackMediaRegistry, FALLBACK_URI_SCHEME};
use tauri::{webview::PageLoadEvent, Emitter, Manager, RunEvent, WindowEvent};
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};
use tauri_plugin_window_state::{StateFlags, WindowExt};

fn emit_external_request(app: &tauri::AppHandle, request: &contracts::ExternalFileOpenedEvent) {
    let _ = app.emit("external_file_opened", request);
}

fn enqueue_external_paths<I>(app: &tauri::AppHandle, paths: I)
where
    I: IntoIterator<Item = windows::ExternalPath>,
{
    let broker = app.state::<windows::ExternalOpenBroker>();
    for path in paths {
        let request = broker.enqueue(&path);
        if broker.should_deliver_immediately() {
            emit_external_request(app, &request);
        }
    }
}

fn initialize_external_file_forwarding(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let app_handle = app.clone();
        window.on_window_event(move |event| {
            if let WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event {
                enqueue_external_paths(&app_handle, windows::normalize_drop_paths(paths.clone()));
            }
        });
    }
}

fn emit_initial_external_path(app: &tauri::AppHandle) {
    let broker = app.state::<windows::ExternalOpenBroker>();
    let requests = broker.enqueue_initial(windows::external_paths_from_args(std::env::args()));
    if broker.should_deliver_immediately() {
        for request in requests {
            emit_external_request(app, &request);
        }
    }
}

fn initialize_application_state(
    app: &mut tauri::App,
    fallback_registry: FallbackMediaRegistry,
) -> Result<(), Box<dyn std::error::Error>> {
    let app_data_dir = app.path().app_data_dir()?;
    let logger = diagnostics::DiagnosticLogger::initialize(&app_data_dir)?;
    logger.record("startup", "application state initialization started");
    diagnostics::install_panic_hook(logger.clone());
    let database = database::initialize_from_app(app.handle())
        .map_err(|error| std::io::Error::other(error.message))?;
    let cache_dir = app.path().app_cache_dir().map_err(|error| {
        std::io::Error::other(format!(
            "thumbnail cache directory could not be resolved: {error}"
        ))
    })?;
    let resource_dir = app.path().resource_dir().ok();
    player::runtime::prewarm(resource_dir.clone(), logger.clone());
    let media_tools =
        media_tools::MediaTools::for_application(resource_dir.as_deref()).map_err(|error| {
            std::io::Error::other(format!("media tools are not release-ready: {error}"))
        })?;
    let thumbnails = thumbnails::ThumbnailService::with_ffmpeg(
        cache_dir.clone(),
        &media_tools.ffmpeg,
        &media_tools.ffprobe,
    )
    .map_err(|error| std::io::Error::other(error.message))?;

    let initial_settings = database::load_preferences(&database).ok();
    let scan_app = app.handle().clone();
    app.manage(library::LibraryScanState::new(
        database.clone(),
        media_tools.ffprobe.clone(),
        move |videos| {
            let _ = scan_app.emit("library_catalog_batch", videos);
        },
    )?);
    app.manage(database.clone());
    app.manage(logger.clone());
    app.manage(thumbnails);
    app.manage(media_tools);
    app.manage(windows::ExternalOpenBroker::new());
    app.manage(library::DirectoryWatchers::default());
    let playback = player::PlaybackManager::new_with_registry_and_paths(
        fallback_registry,
        resource_dir,
        Some(cache_dir),
    );
    playback.set_logger(logger.clone());
    if let Some(settings) = initial_settings {
        playback.initialize_upscale_preset(settings.upscale_preset);
    }
    playback.initialize_audio_preferences(database);
    app.manage(playback);
    windows::initialize().map_err(std::io::Error::other)?;
    initialize_external_file_forwarding(app.handle());
    logger.record("startup", "application state initialization completed");
    let app_handle = app.handle().clone();
    tauri::async_runtime::spawn_blocking(move || refresh_database_backup(&app_handle, true));
    Ok(())
}

fn refresh_database_backup(app: &tauri::AppHandle, only_if_missing: bool) {
    if let Ok(app_data) = app.path().app_data_dir() {
        if let Err(error) = database::save_backup(&app_data, only_if_missing) {
            if let Some(logger) = app.try_state::<diagnostics::DiagnosticLogger>() {
                logger.record("database.backup", &error.message);
            }
        }
    }
}

fn shutdown_application(app: &tauri::AppHandle) {
    if let Some(logger) = app.try_state::<diagnostics::DiagnosticLogger>() {
        logger.record("shutdown", "application shutdown requested");
    }
    if let Some(playback) = app.try_state::<player::PlaybackManager>() {
        commands::playback::shutdown_playback_manager(playback.inner());
    }
    // Persistence writes are synchronous and serialized by DatabaseState; no
    // second flush owner is created here. The window-state plugin receives the
    // same exit lifecycle and persists its managed window state.
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    use std::sync::{
        atomic::{AtomicU8, Ordering},
        Arc,
    };
    // 0 = running, 1 = releasing native resources, 2 = ready to exit.
    let exit_stage = Arc::new(AtomicU8::new(0));
    let fallback_registry = FallbackMediaRegistry::new();
    let protocol_registry = fallback_registry.clone();
    tauri::Builder::default()
        .register_asynchronous_uri_scheme_protocol(
            FALLBACK_URI_SCHEME,
            move |_context, request, responder| {
                let registry = protocol_registry.clone();
                let _ = std::thread::Builder::new()
                    .name("luna-media-range".to_owned())
                    .spawn(move || responder.respond(registry.serve(request)));
            },
        )
        // The single-instance plugin must be registered before plugins that
        // create windows so a second launch is forwarded to the existing app.
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            enqueue_external_paths(app, windows::external_paths_from_args(args));
            if let Some(window) = app
                .get_webview_window("main")
                .filter(|window| window.is_visible().unwrap_or(false))
            {
                if window.is_minimized().unwrap_or(false) {
                    let _ = window.unminimize();
                }
                let _ = window.set_focus();
            }
        }))
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .skip_initial_state("main")
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(move |app| initialize_application_state(app, fallback_registry.clone()))
        .on_page_load(|webview, payload| {
            if webview.label() == "main" && matches!(payload.event(), PageLoadEvent::Finished) {
                emit_initial_external_path(webview.app_handle());
                let window = webview.window();
                if !window.is_visible().unwrap_or(false) {
                    // Restoring a maximized window can itself show it on Windows.
                    let _ = window.restore_state(StateFlags::all() - StateFlags::VISIBLE);
                    let _ = window.show();
                    let _ = window.set_focus();
                }
                let app = webview.app_handle();
                if let Some(recovery) = app
                    .try_state::<database::DatabaseState>()
                    .and_then(|database| database.take_recovery())
                {
                    let message = recovery.message();
                    if let Some(logger) = app.try_state::<diagnostics::DiagnosticLogger>() {
                        logger.record("database.recovered", message);
                    }
                    app.dialog()
                        .message(message)
                        .title("Luna Player database recovery")
                        .kind(MessageDialogKind::Warning)
                        .parent(&window)
                        .show(|_| {});
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::library::list_directory,
            commands::library::list_library_videos,
            commands::library::start_library_scan,
            commands::library::read_media_metadata,
            commands::library::recycle_media,
            commands::library::get_folder_info,
            commands::library::recycle_folder,
            commands::library::watch_directory,
            commands::thumbnails::get_thumbnail,
            commands::media::get_resume_state,
            commands::media::save_playback_state,
            commands::home::get_home_sections,
            commands::history::get_history,
            commands::history::remove_history,
            commands::history::clear_history,
            commands::settings::get_preferences,
            commands::settings::save_preferences,
            commands::playback::playback_open,
            commands::playback::playback_prepare,
            commands::playback::playback_play,
            commands::playback::playback_pause,
            commands::playback::playback_seek,
            commands::playback::playback_set_volume,
            commands::playback::playback_adjust_volume,
            commands::playback::playback_toggle_mute,
            commands::playback::playback_get_audio_state,
            commands::playback::playback_retry_audio_save,
            commands::playback::playback_audio_flush_complete,
            commands::playback::playback_set_speed,
            commands::playback::playback_set_equalizer,
            commands::playback::playback_set_audio_cleanup,
            commands::playback::playback_select_audio_track,
            commands::playback::playback_select_subtitle_track,
            commands::playback::playback_load_subtitle,
            commands::playback::playback_set_subtitle_automatic,
            commands::playback::playback_resize,
            commands::playback::playback_set_fullscreen,
            commands::playback::playback_set_video_sizing,
            commands::playback::playback_set_upscale_preset,
            commands::playback::playback_get_upscale_state,
            commands::playback::playback_set_presentation,
            commands::playback::playback_close,
            commands::playback::playback_get_state,
            commands::system::open_containing_folder,
            commands::system::get_default_media_folder,
            commands::system::ready_external_file_open,
            commands::system::ack_external_file_open,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Luna Player")
        .run(move |app, event| match event {
            RunEvent::WindowEvent {
                label,
                event: WindowEvent::CloseRequested { api, .. },
                ..
            } if label == "main" => {
                // Keep the host HWND and its message pump alive for teardown.
                api.prevent_close();
                app.exit(0);
            }
            RunEvent::ExitRequested { api, code, .. } => {
                if exit_stage.load(Ordering::SeqCst) == 2 {
                    shutdown_application(app);
                } else {
                    api.prevent_exit();
                    if exit_stage
                        .compare_exchange(0, 1, Ordering::SeqCst, Ordering::SeqCst)
                        .is_ok()
                    {
                        let app = app.clone();
                        let exit_stage = exit_stage.clone();
                        tauri::async_runtime::spawn_blocking(move || {
                            if let Some(playback) = app.try_state::<player::PlaybackManager>() {
                                // Keep accepting audio commands until the frontend
                                // has sent its final coalesced slider adjustment.
                                if playback.has_audio_client()
                                    && app.emit("playback_flush_audio", ()).is_ok()
                                {
                                    playback.wait_for_audio_flush();
                                }
                                playback.shutdown_worker();
                            }
                            refresh_database_backup(&app, false);
                            exit_stage.store(2, Ordering::SeqCst);
                            app.exit(code.unwrap_or(0));
                        });
                    }
                }
            }
            RunEvent::Exit => shutdown_application(app),
            _ => {}
        })
}
