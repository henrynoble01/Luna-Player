//! Tauri command boundary for playback.
//!
//! Concrete engine calls stay in `player::engine` and its adapters.  This file
//! only validates command inputs, forwards them to the shared manager, and
//! serializes manager events into the webview.

use crate::contracts::{
    PlaybackAudioState, PlaybackErrorEvent, PlaybackUpscaleState, VideoUpscalePreset,
};
use crate::player::{
    MediaReference, PlaybackError, PlaybackEvent, PlaybackEventType, PlaybackInternalEvent,
    PlaybackManager, PlaybackSnapshot,
};
use std::thread;
use tauri::{AppHandle, Emitter, Manager, State};

fn prepare_native_surface(app: &AppHandle, playback: &PlaybackManager) {
    #[cfg(windows)]
    if let Some(window) = app.get_webview_window("main") {
        if let Ok(hwnd) = window.hwnd() {
            // Surface creation is best-effort during startup and teardown;
            // libmpv returns a structured error when it cannot render and the
            // manager may then use the explicit WebView2 compatibility backend.
            let _ = playback.attach_native_surface(hwnd.0 as usize);
        }
    }
}

fn ensure_event_forwarder(app: &AppHandle, playback: &PlaybackManager) {
    let Some(events) = playback.take_event_receiver() else {
        return;
    };

    let app = app.clone();
    let _ = thread::Builder::new()
        .name("luna-playback-events".to_owned())
        .spawn(move || {
            while let Ok(event) = events.recv() {
                match event {
                    PlaybackInternalEvent::Playback(event) => {
                        if app.emit("playback_event", &event).is_err() {
                            // The window may have closed while the native
                            // worker was tearing down.  Dropping the event
                            // forwarder is safe; the worker remains owned by
                            // PlaybackManager and is closed by application
                            // shutdown.
                            break;
                        }

                        if event.event_type == PlaybackEventType::Error {
                            if let Some(error) = event.error.clone() {
                                let payload = PlaybackErrorEvent {
                                    media_id: event.media_id.clone(),
                                    error,
                                };
                                let _ = app.emit("playback_error", payload);
                            }
                        }
                    }
                    PlaybackInternalEvent::Shutdown => break,
                    PlaybackInternalEvent::Audio(audio) => {
                        let _ = app.emit("playback_audio_changed", audio);
                    }
                    PlaybackInternalEvent::Upscale(upscale) => {
                        let _ = app.emit("playback_upscale_changed", upscale);
                    }
                    PlaybackInternalEvent::PointerActivity(activity) => {
                        let _ = app.emit("playback_pointer_activity", activity);
                    }
                }
            }
        });
}

#[tauri::command(rename_all = "camelCase")]
pub fn playback_open(
    app: AppHandle,
    playback: State<'_, PlaybackManager>,
    media_reference: MediaReference,
    initial_position_ms: Option<u64>,
) -> Result<PlaybackSnapshot, PlaybackError> {
    prepare_native_surface(&app, &playback);
    ensure_event_forwarder(&app, &playback);
    playback.open_at(media_reference, initial_position_ms.unwrap_or(0))
}

#[tauri::command]
pub fn playback_prepare(
    app: AppHandle,
    playback: State<'_, PlaybackManager>,
) -> Result<(), PlaybackError> {
    prepare_native_surface(&app, &playback);
    ensure_event_forwarder(&app, &playback);
    playback.prepare()
}

#[tauri::command(async)]
pub fn playback_play(
    app: AppHandle,
    playback: State<'_, PlaybackManager>,
) -> Result<PlaybackSnapshot, PlaybackError> {
    ensure_event_forwarder(&app, &playback);
    playback.play()
}

#[tauri::command(async)]
pub fn playback_pause(
    app: AppHandle,
    playback: State<'_, PlaybackManager>,
) -> Result<PlaybackSnapshot, PlaybackError> {
    ensure_event_forwarder(&app, &playback);
    playback.pause()
}

#[tauri::command(rename_all = "camelCase", async)]
pub fn playback_seek(
    app: AppHandle,
    playback: State<'_, PlaybackManager>,
    position_ms: u64,
) -> Result<PlaybackSnapshot, PlaybackError> {
    ensure_event_forwarder(&app, &playback);
    playback.seek(position_ms)
}

#[tauri::command(rename_all = "camelCase", async)]
pub fn playback_set_volume(
    app: AppHandle,
    playback: State<'_, PlaybackManager>,
    value: f32,
) -> Result<PlaybackSnapshot, PlaybackError> {
    ensure_event_forwarder(&app, &playback);
    playback.set_volume(value)
}

#[tauri::command(rename_all = "camelCase", async)]
pub fn playback_adjust_volume(
    app: AppHandle,
    playback: State<'_, PlaybackManager>,
    delta: f32,
) -> Result<PlaybackSnapshot, PlaybackError> {
    ensure_event_forwarder(&app, &playback);
    playback.adjust_volume(delta)
}

#[tauri::command(async)]
pub fn playback_toggle_mute(
    app: AppHandle,
    playback: State<'_, PlaybackManager>,
) -> Result<PlaybackSnapshot, PlaybackError> {
    ensure_event_forwarder(&app, &playback);
    playback.toggle_mute()
}

#[tauri::command]
pub fn playback_get_audio_state(
    app: AppHandle,
    playback: State<'_, PlaybackManager>,
) -> PlaybackAudioState {
    ensure_event_forwarder(&app, &playback);
    playback.register_audio_client();
    playback.audio_state()
}

#[tauri::command]
pub fn playback_audio_flush_complete(playback: State<'_, PlaybackManager>) {
    playback.audio_flush_complete();
}

#[tauri::command(async)]
pub fn playback_retry_audio_save(
    app: AppHandle,
    playback: State<'_, PlaybackManager>,
) -> Result<PlaybackSnapshot, PlaybackError> {
    ensure_event_forwarder(&app, &playback);
    playback.retry_audio_save()
}

#[tauri::command(rename_all = "camelCase", async)]
pub fn playback_set_speed(
    app: AppHandle,
    playback: State<'_, PlaybackManager>,
    value: f32,
) -> Result<PlaybackSnapshot, PlaybackError> {
    ensure_event_forwarder(&app, &playback);
    playback.set_speed(value)
}

#[tauri::command(rename_all = "camelCase", async)]
pub fn playback_select_audio_track(
    app: AppHandle,
    playback: State<'_, PlaybackManager>,
    id: Option<i32>,
) -> Result<PlaybackSnapshot, PlaybackError> {
    ensure_event_forwarder(&app, &playback);
    playback.select_audio_track(id)
}

#[tauri::command(rename_all = "camelCase", async)]
pub fn playback_set_equalizer(
    playback: State<'_, PlaybackManager>,
    gains: [f32; 5],
) -> Result<PlaybackSnapshot, PlaybackError> {
    playback.set_equalizer(gains)
}

#[tauri::command(rename_all = "camelCase", async)]
pub fn playback_set_audio_cleanup(
    playback: State<'_, PlaybackManager>,
    noise_reduction: bool,
    dialogue_clarity: bool,
) -> Result<PlaybackSnapshot, PlaybackError> {
    playback.set_audio_cleanup(noise_reduction, dialogue_clarity)
}

#[tauri::command(rename_all = "camelCase", async)]
pub fn playback_select_subtitle_track(
    app: AppHandle,
    playback: State<'_, PlaybackManager>,
    id: Option<i32>,
    subtitle_session_id: String,
) -> Result<PlaybackSnapshot, PlaybackError> {
    ensure_event_forwarder(&app, &playback);
    playback.select_subtitle_track_for_session(id, subtitle_session_id)
}

#[tauri::command(rename_all = "camelCase", async)]
pub fn playback_load_subtitle(
    app: AppHandle,
    playback: State<'_, PlaybackManager>,
    path: String,
    subtitle_session_id: String,
) -> Result<PlaybackSnapshot, PlaybackError> {
    ensure_event_forwarder(&app, &playback);
    playback.load_subtitle(path, subtitle_session_id)
}

#[tauri::command(rename_all = "camelCase", async)]
pub fn playback_set_subtitle_automatic(
    app: AppHandle,
    playback: State<'_, PlaybackManager>,
    subtitle_session_id: String,
) -> Result<PlaybackSnapshot, PlaybackError> {
    ensure_event_forwarder(&app, &playback);
    playback.set_subtitle_automatic(subtitle_session_id)
}

#[tauri::command(rename_all = "camelCase", async)]
pub fn playback_resize(
    app: AppHandle,
    playback: State<'_, PlaybackManager>,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<PlaybackSnapshot, PlaybackError> {
    ensure_event_forwarder(&app, &playback);
    playback.resize_surface(x, y, width, height)
}

#[tauri::command(rename_all = "camelCase", async)]
pub fn playback_set_fullscreen(
    app: AppHandle,
    playback: State<'_, PlaybackManager>,
    enabled: bool,
) -> Result<PlaybackSnapshot, PlaybackError> {
    ensure_event_forwarder(&app, &playback);
    playback.set_fullscreen(enabled)
}

#[tauri::command(rename_all = "camelCase", async)]
pub fn playback_set_video_sizing(
    playback: State<'_, PlaybackManager>,
    mode: crate::player::surface::VideoSizingMode,
) -> Result<PlaybackSnapshot, PlaybackError> {
    playback.set_video_sizing(mode)
}

#[tauri::command(rename_all = "camelCase", async)]
pub fn playback_set_upscale_preset(
    app: AppHandle,
    playback: State<'_, PlaybackManager>,
    preset: VideoUpscalePreset,
) -> Result<PlaybackSnapshot, PlaybackError> {
    ensure_event_forwarder(&app, &playback);
    playback.set_upscale_preset(preset)
}

#[tauri::command(rename_all = "camelCase")]
pub fn playback_get_upscale_state(playback: State<'_, PlaybackManager>) -> PlaybackUpscaleState {
    playback.upscale_state()
}

// Region/cursor changes belong to the UI thread that owns the native host.
#[tauri::command]
pub fn playback_set_presentation(
    app: AppHandle,
    playback: State<'_, PlaybackManager>,
    presentation: crate::player::surface::SurfacePresentation,
) -> Result<(), PlaybackError> {
    prepare_native_surface(&app, &playback);
    ensure_event_forwarder(&app, &playback);
    playback.set_presentation(presentation)
}

// Keep pumping native window messages while the worker stops this file.
// The native player stays initialized until application shutdown.
#[tauri::command(async)]
pub fn playback_close(
    app: AppHandle,
    playback: State<'_, PlaybackManager>,
) -> Result<PlaybackSnapshot, PlaybackError> {
    ensure_event_forwarder(&app, &playback);
    playback.close()
}

#[tauri::command]
pub fn playback_get_state(playback: State<'_, PlaybackManager>) -> PlaybackSnapshot {
    playback.state()
}

/// Composition owns the application shutdown hook.  It can call this helper
/// without exposing a second state owner or registering a frontend command.
pub fn shutdown_playback_manager(playback: &PlaybackManager) {
    playback.shutdown();
}

// Keep the event shape visible at this seam for Agent 11 and compile-time
// consumers that need to build a typed event fixture.
#[allow(dead_code)]
fn _event_shape_check(event: PlaybackEvent) -> PlaybackEvent {
    event
}
