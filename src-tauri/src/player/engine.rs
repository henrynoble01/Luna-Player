//! Backend-neutral playback lifecycle and serialized engine worker.
//!
//! `PlaybackManager` is the single state owner.  The command layer sends
//! small messages to its worker, while the worker is the only code allowed to
//! touch a concrete backend.  In particular, opening/probing a file never
//! happens on the Tauri command thread.

use super::surface::{NativeSurfaceTarget, SurfacePresentation, VideoSizingMode};
use super::types::{
    event_from_snapshot, failed_snapshot, idle_snapshot, invalid_argument, loading_snapshot,
    no_media_error, validate_media_shape, worker_error, MediaReference, PlaybackError,
    PlaybackEvent, PlaybackEventType, PlaybackSnapshot, PlaybackStatus,
};
use crate::contracts::{
    EffectiveUpscaleProfile, PlaybackAudioState, PlaybackUpscaleState, UpscaleStatusCode,
    VideoUpscalePreset,
};
use crate::database::{audio_preferences_repository, DatabaseState};
use crate::diagnostics::PlaybackStartupTrace;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Condvar, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

pub const MAX_VOLUME: f32 = 200.0;
pub const VOLUME_STEP: f32 = 5.0;

#[derive(Clone, Copy)]
enum VolumeChange {
    Set(f32),
    Adjust(f32),
    ToggleMute,
    RetrySave,
}

#[derive(Clone, Copy, serde::Deserialize)]
pub struct PlaybackSkipFeedback {
    pub seconds: i16,
    pub animate: bool,
}

pub trait PlaybackEngine: Send {
    fn prepare(&mut self) -> Result<(), PlaybackError> {
        Ok(())
    }
    fn begin_open(&mut self, _started: Instant, _trace: PlaybackStartupTrace) {}
    fn reusable(&self) -> bool {
        false
    }
    /// Release this file while retaining the native runtime, if supported.
    fn stop(&mut self) -> Result<(), PlaybackError> {
        self.close()
    }
    /// Implementations may do file probing and native initialization here.
    /// The manager invokes this only on its worker thread.
    fn open(&mut self, media: &MediaReference) -> Result<(), PlaybackError>;
    fn open_at(&mut self, media: &MediaReference, position_ms: u64) -> Result<(), PlaybackError> {
        self.open(media)?;
        if position_ms > 0 {
            self.seek(position_ms)?;
        }
        Ok(())
    }

    fn play(&mut self) -> Result<(), PlaybackError>;
    fn pause(&mut self) -> Result<(), PlaybackError>;
    fn seek(&mut self, position_ms: u64) -> Result<(), PlaybackError>;
    fn show_skip_feedback(&mut self, _feedback: PlaybackSkipFeedback) {}
    fn update_playback_feedback(&mut self) {}
    fn set_volume(&mut self, value: f32) -> Result<(), PlaybackError>;
    fn set_speed(&mut self, value: f32) -> Result<(), PlaybackError>;
    fn set_equalizer(&mut self, _gains: [f32; 5]) -> Result<(), PlaybackError> {
        Err(invalid_argument(
            "Equalizer is available with native playback.",
        ))
    }
    fn set_audio_cleanup(
        &mut self,
        _noise_reduction: bool,
        _dialogue_clarity: bool,
    ) -> Result<(), PlaybackError> {
        Err(invalid_argument(
            "Audio cleanup is available with native playback.",
        ))
    }
    /// The HTML compatibility renderer applies the same mode in CSS.
    fn set_video_sizing(
        &mut self,
        _mode: VideoSizingMode,
        _animate_feedback: Option<bool>,
    ) -> Result<(), PlaybackError> {
        Ok(())
    }
    fn select_audio_track(&mut self, id: Option<i32>) -> Result<(), PlaybackError>;
    fn select_subtitle_track(&mut self, id: Option<i32>) -> Result<(), PlaybackError>;
    fn load_subtitle(&mut self, _path: &str) -> Result<(), PlaybackError> {
        Err(invalid_argument(
            "Subtitle loading is unavailable in compatibility mode.",
        ))
    }
    fn set_subtitle_automatic(&mut self) -> Result<(), PlaybackError> {
        Err(invalid_argument(
            "Subtitle loading is unavailable in compatibility mode.",
        ))
    }
    fn resize(&mut self, width: u32, height: u32) -> Result<(), PlaybackError>;
    fn set_surface_target(&mut self, _target: NativeSurfaceTarget) -> Result<(), PlaybackError> {
        Ok(())
    }
    fn resize_surface(&mut self, target: NativeSurfaceTarget) -> Result<(), PlaybackError> {
        self.resize(target.width, target.height)
    }
    fn set_fullscreen(&mut self, enabled: bool) -> Result<(), PlaybackError>;
    fn set_subtitle_bottom_inset(&mut self, _inset: f64) -> Result<(), PlaybackError> {
        Ok(())
    }
    fn set_subtitle_layout(&mut self, inset: f64, _animate: bool) -> Result<(), PlaybackError> {
        self.set_subtitle_bottom_inset(inset)
    }
    fn update_subtitle_animation(&mut self) {}
    fn poll_interval(&self) -> Duration {
        Duration::from_millis(50)
    }
    fn set_upscale_preset(&mut self, _preset: VideoUpscalePreset) -> Result<(), PlaybackError> {
        Ok(())
    }
    fn upscale_state(&self) -> Option<PlaybackUpscaleState> {
        None
    }
    fn state(&self) -> PlaybackSnapshot;
    fn has_media(&self) -> bool {
        self.state().media_id.is_some()
    }

    /// Returns an event type when polling changed state.  Native backends use
    /// this hook to translate their event queue into the stable event model.
    fn poll(&mut self) -> Result<Option<PlaybackEventType>, PlaybackError> {
        Ok(None)
    }

    fn close(&mut self) -> Result<(), PlaybackError>;
}

pub trait PlaybackBackendFactory: Send + Sync {
    fn create(&self) -> Box<dyn PlaybackEngine>;
}

pub enum PlaybackInternalEvent {
    Playback(PlaybackEvent),
    Audio(PlaybackAudioState),
    Upscale(PlaybackUpscaleState),
    PointerActivity(super::surface::PointerActivity),
    Shutdown,
}

type PlaybackResponse = Sender<Result<PlaybackSnapshot, PlaybackError>>;

enum SubtitleOperation {
    Select(Option<i32>),
    Load(String),
    Automatic,
}

#[derive(Clone, Copy, Default, PartialEq)]
struct SubtitleLayout {
    inset: f64,
    animate: bool,
}

enum WorkerCommand {
    Prepare(Instant),
    Open {
        generation: u64,
        media: MediaReference,
        position_ms: u64,
        requested_at: Instant,
    },
    Play(PlaybackResponse),
    Pause(PlaybackResponse),
    Seek {
        position_ms: u64,
        skip_feedback: Option<PlaybackSkipFeedback>,
        response: PlaybackResponse,
    },
    UpdateVolume {
        change: VolumeChange,
        response: PlaybackResponse,
    },
    SetSpeed {
        value: f32,
        response: PlaybackResponse,
    },
    SetVideoSizing {
        mode: VideoSizingMode,
        animate_feedback: Option<bool>,
        response: PlaybackResponse,
    },
    SetEqualizer {
        gains: [f32; 5],
        response: PlaybackResponse,
    },
    SetAudioCleanup {
        noise_reduction: bool,
        dialogue_clarity: bool,
        response: PlaybackResponse,
    },
    SelectAudioTrack {
        id: Option<i32>,
        response: PlaybackResponse,
    },
    Subtitle {
        operation: SubtitleOperation,
        session_id: String,
        response: PlaybackResponse,
    },
    Resize {
        target: NativeSurfaceTarget,
        response: PlaybackResponse,
    },
    SetFullscreen {
        enabled: bool,
        response: PlaybackResponse,
    },
    UpdateSubtitleLayout,
    SetUpscalePreset {
        preset: VideoUpscalePreset,
        response: PlaybackResponse,
    },
    Close(PlaybackResponse),
    Shutdown,
}

impl WorkerCommand {
    fn name(&self) -> &'static str {
        match self {
            Self::Prepare(_) => "prepare",
            Self::Open { .. } => "open",
            Self::Play(_) => "play",
            Self::Pause(_) => "pause",
            Self::Seek { .. } => "seek",
            Self::UpdateVolume { .. } => "volume",
            Self::SetSpeed { .. } => "speed",
            Self::SetVideoSizing { .. } => "video_sizing",
            Self::SetEqualizer { .. } => "equalizer",
            Self::SetAudioCleanup { .. } => "audio_cleanup",
            Self::SelectAudioTrack { .. } => "audio_track",
            Self::Subtitle { .. } => "subtitle",
            Self::Resize { .. } => "resize",
            Self::SetFullscreen { .. } => "fullscreen",
            Self::UpdateSubtitleLayout => "subtitle_layout",
            Self::SetUpscalePreset { .. } => "upscale",
            Self::Close(_) => "close",
            Self::Shutdown => "shutdown",
        }
    }
}

struct WorkerHandle {
    sender: Sender<WorkerCommand>,
    join: Option<JoinHandle<()>>,
}

struct SharedPlaybackState {
    audio: Mutex<PlaybackAudioState>,
    audio_database: Mutex<Option<DatabaseState>>,
    upscale_preset: Mutex<VideoUpscalePreset>,
    upscale: Mutex<PlaybackUpscaleState>,
    snapshot: Mutex<PlaybackSnapshot>,
    events: Sender<PlaybackInternalEvent>,
    event_receiver: Mutex<Option<Receiver<PlaybackInternalEvent>>>,
    generation: AtomicU64,
    active_generation: AtomicU64,
    surface: Mutex<NativeSurfaceTarget>,
    subtitle_layout: Mutex<SubtitleLayout>,
    /// Records which backend served a media open. A silent downgrade to the
    /// WebView2 backend is indistinguishable from working playback at
    /// runtime, so the decision is always written to the diagnostics log.
    logger: Mutex<Option<crate::diagnostics::DiagnosticLogger>>,
}

impl SharedPlaybackState {
    fn startup_trace(&self, session: Option<u64>) -> PlaybackStartupTrace {
        PlaybackStartupTrace {
            logger: self.logger.lock().ok().and_then(|logger| logger.clone()),
            session,
        }
    }

    fn audio_state(&self) -> PlaybackAudioState {
        self.audio.lock().expect("audio state poisoned").clone()
    }

    fn upscale_preset_value(&self) -> VideoUpscalePreset {
        *self.upscale_preset.lock().expect("upscale preset poisoned")
    }

    fn upscale_state(&self) -> PlaybackUpscaleState {
        self.upscale.lock().expect("upscale state poisoned").clone()
    }

    fn idle_upscale_state(preset: VideoUpscalePreset, revision: u64) -> PlaybackUpscaleState {
        let (status, reason) = match preset {
            VideoUpscalePreset::Off => (UpscaleStatusCode::Off, "Enhancement off."),
            VideoUpscalePreset::Balanced | VideoUpscalePreset::Auto => (
                UpscaleStatusCode::CheckingPerformance,
                "Ready when video starts playing.",
            ),
        };
        PlaybackUpscaleState {
            requested_preset: preset,
            effective_profile: EffectiveUpscaleProfile::Off,
            status,
            reason: reason.to_owned(),
            error: None,
            revision,
        }
    }

    fn update_idle_upscale(&self, preset: VideoUpscalePreset) -> PlaybackUpscaleState {
        let next = self.reset_upscale_to_idle_with_preset(preset);
        let _ = self
            .events
            .send(PlaybackInternalEvent::Upscale(next.clone()));
        next
    }

    fn reset_upscale_to_idle_with_preset(
        &self,
        preset: VideoUpscalePreset,
    ) -> PlaybackUpscaleState {
        *self.upscale_preset.lock().expect("upscale preset poisoned") = preset;
        let mut guard = self.upscale.lock().expect("upscale state poisoned");
        let next = Self::idle_upscale_state(preset, guard.revision.saturating_add(1));
        *guard = next.clone();
        next
    }

    fn with_audio(&self, mut snapshot: PlaybackSnapshot) -> PlaybackSnapshot {
        if snapshot.media_id.is_some() && snapshot.subtitle_session_id.is_none() {
            snapshot.subtitle_session_id =
                Some(self.active_generation.load(Ordering::SeqCst).to_string());
        }
        if snapshot.media_id.is_some() && snapshot.upscale_state.is_none() {
            snapshot.upscale_state = Some(self.upscale_state());
        }
        let audio = self.audio_state();
        snapshot.volume = f32::from(audio.volume);
        snapshot.audio_state = Some(audio);
        snapshot
    }

    fn log(&self, event: &str, message: &str) {
        if let Ok(logger) = self.logger.lock() {
            if let Some(logger) = logger.as_ref() {
                logger.record(event, message);
            }
        }
    }
}

pub struct PlaybackManager {
    audio_client_ready: AtomicBool,
    audio_flushed: (Mutex<bool>, Condvar),
    factory: Arc<dyn PlaybackBackendFactory>,
    fallback_factory: Option<Arc<dyn PlaybackBackendFactory>>,
    shared: Arc<SharedPlaybackState>,
    worker: Mutex<Option<WorkerHandle>>,
    shutdown: AtomicBool,
}

impl PlaybackManager {
    #[cfg(test)]
    pub fn new_with_factory(factory: Arc<dyn PlaybackBackendFactory>) -> Self {
        Self::new_with_factories(factory, None)
    }

    pub fn new_with_factories(
        factory: Arc<dyn PlaybackBackendFactory>,
        fallback_factory: Option<Arc<dyn PlaybackBackendFactory>>,
    ) -> Self {
        let (events, event_receiver) = mpsc::channel();
        let shared = SharedPlaybackState {
            audio: Mutex::new(PlaybackAudioState::default()),
            audio_database: Mutex::new(None),
            upscale_preset: Mutex::new(VideoUpscalePreset::Off),
            upscale: Mutex::new(SharedPlaybackState::idle_upscale_state(
                VideoUpscalePreset::Off,
                0,
            )),
            snapshot: Mutex::new(idle_snapshot()),
            events,
            event_receiver: Mutex::new(Some(event_receiver)),
            generation: AtomicU64::new(0),
            active_generation: AtomicU64::new(0),
            surface: Mutex::new(NativeSurfaceTarget::default()),
            subtitle_layout: Mutex::new(SubtitleLayout::default()),
            logger: Mutex::new(None),
        };

        Self {
            audio_client_ready: AtomicBool::new(false),
            audio_flushed: (Mutex::new(false), Condvar::new()),
            factory,
            fallback_factory,
            shared: Arc::new(shared),
            worker: Mutex::new(None),
            shutdown: AtomicBool::new(false),
        }
    }

    /// Attaches the application diagnostics log. Separate from construction so
    /// the manager stays usable in tests that have no app data directory.
    pub fn set_logger(&self, logger: crate::diagnostics::DiagnosticLogger) {
        if let Ok(mut slot) = self.shared.logger.lock() {
            *slot = Some(logger);
        }
    }

    pub fn state(&self) -> PlaybackSnapshot {
        let snapshot = self
            .shared
            .snapshot
            .lock()
            .map(|snapshot| snapshot.clone())
            .unwrap_or_else(|_| idle_snapshot());
        self.shared.with_audio(snapshot)
    }

    /// Called once at startup, before the manager accepts commands.
    pub fn initialize_audio_preferences(&self, database: DatabaseState) {
        let audio = audio_preferences_repository::load(&database).unwrap_or_else(|error| {
            self.shared.log("playback.audio", &error.message);
            PlaybackAudioState {
                save_error: Some(error.message),
                ..Default::default()
            }
        });
        *self.shared.audio.lock().expect("audio state poisoned") = audio;
        *self
            .shared
            .audio_database
            .lock()
            .expect("audio database poisoned") = Some(database);
    }

    pub fn audio_state(&self) -> PlaybackAudioState {
        self.shared.audio_state()
    }

    /// Called once at startup after loading persisted application settings.
    pub fn initialize_upscale_preset(&self, preset: VideoUpscalePreset) {
        self.shared.update_idle_upscale(preset);
    }

    pub fn upscale_state(&self) -> PlaybackUpscaleState {
        self.shared.upscale_state()
    }

    pub fn set_upscale_preset(
        &self,
        preset: VideoUpscalePreset,
    ) -> Result<PlaybackSnapshot, PlaybackError> {
        if self.worker_is_missing() {
            self.shared.update_idle_upscale(preset);
            return Ok(self.state());
        }
        self.request(|response| WorkerCommand::SetUpscalePreset { preset, response })
    }

    pub fn register_audio_client(&self) {
        self.audio_client_ready.store(true, Ordering::SeqCst);
    }

    pub fn has_audio_client(&self) -> bool {
        self.audio_client_ready.load(Ordering::SeqCst)
    }

    pub fn audio_flush_complete(&self) {
        let (lock, ready) = &self.audio_flushed;
        *lock.lock().expect("audio flush state poisoned") = true;
        ready.notify_all();
    }

    pub fn wait_for_audio_flush(&self) {
        let (lock, ready) = &self.audio_flushed;
        let state = lock.lock().expect("audio flush state poisoned");
        // A crashed/unresponsive webview must not prevent application exit.
        let _ = ready.wait_timeout_while(state, Duration::from_secs(10), |complete| !*complete);
    }

    pub fn take_event_receiver(&self) -> Option<Receiver<PlaybackInternalEvent>> {
        self.shared
            .event_receiver
            .lock()
            .ok()
            .and_then(|mut receiver| receiver.take())
    }

    /// Creates the native child window used by libmpv. This is deliberately
    /// called by the Tauri command thread, where the parent window's message
    /// pump is already active.
    pub fn attach_native_surface(&self, parent: usize) -> Result<(), PlaybackError> {
        if parent == 0 {
            return Err(worker_error(
                "The native playback parent window is unavailable.",
            ));
        }

        let current = self
            .shared
            .surface
            .lock()
            .map(|target| *target)
            .map_err(|_| worker_error("Native playback surface state was poisoned."))?;
        if current.parent == parent && super::surface::is_valid(current.child) {
            return Ok(());
        }

        if current.child != 0 {
            super::surface::destroy(current.child);
        }
        let child = super::surface::create(parent).map_err(worker_error)?;
        let target = NativeSurfaceTarget {
            parent,
            child,
            ..current
        };
        if let Ok(mut surface) = self.shared.surface.lock() {
            *surface = target;
        }
        Ok(())
    }

    pub fn resize_surface(
        &self,
        x: f64,
        y: f64,
        width: f64,
        height: f64,
    ) -> Result<PlaybackSnapshot, PlaybackError> {
        let current = self
            .shared
            .surface
            .lock()
            .map(|target| *target)
            .map_err(|_| worker_error("Native playback surface state was poisoned."))?;
        let mut target = super::surface::scale_css_bounds(current.parent, x, y, width, height);
        target.child = current.child;
        if let Ok(mut surface) = self.shared.surface.lock() {
            *surface = target;
        }

        if target.width == 0 || target.height == 0 || self.worker_is_missing() {
            return Ok(self.state());
        }
        self.request(|response| WorkerCommand::Resize { target, response })
    }

    /// Test convenience for opening at the beginning. Production uses `open_at`.
    #[cfg(test)]
    pub fn open(&self, media: MediaReference) -> Result<PlaybackSnapshot, PlaybackError> {
        self.open_at(media, 0)
    }

    /// Queue initialization while the frontend reads saved progress.
    pub fn prepare(&self) -> Result<(), PlaybackError> {
        self.ensure_worker()?
            .send(WorkerCommand::Prepare(Instant::now()))
            .map_err(|_| worker_error("The playback worker is unavailable."))
    }

    /// Opens asynchronously. The returned `Loading` snapshot is followed by
    /// `loaded` or `error` on the playback event stream.
    pub fn open_at(
        &self,
        media: MediaReference,
        position_ms: u64,
    ) -> Result<PlaybackSnapshot, PlaybackError> {
        validate_media_shape(&media)?;
        self.ensure_not_shutdown()?;

        let sender = self.ensure_worker()?;
        let generation = self.shared.generation.fetch_add(1, Ordering::SeqCst) + 1;
        self.shared.startup_trace(Some(generation)).record(
            "open",
            format_args!("phase=queued requested_ms={position_ms}"),
        );
        let mut opening = self.shared.with_audio(loading_snapshot(&media));
        opening.subtitle_session_id = Some(generation.to_string());
        opening.position_ms = position_ms;
        self.publish_snapshot(opening.clone(), PlaybackEventType::Buffering);

        if sender
            .send(WorkerCommand::Open {
                generation,
                media: media.clone(),
                position_ms,
                requested_at: Instant::now(),
            })
            .is_err()
        {
            let error =
                worker_error("The playback worker stopped before the media could be opened.");
            let failed = failed_snapshot(&media, error.clone());
            self.publish_snapshot(failed, PlaybackEventType::Error);
            return Err(error);
        }

        Ok(opening)
    }

    pub fn play(&self) -> Result<PlaybackSnapshot, PlaybackError> {
        self.request(WorkerCommand::Play)
    }

    pub fn pause(&self) -> Result<PlaybackSnapshot, PlaybackError> {
        self.request(WorkerCommand::Pause)
    }

    pub fn seek(
        &self,
        position_ms: u64,
        skip_feedback: Option<PlaybackSkipFeedback>,
    ) -> Result<PlaybackSnapshot, PlaybackError> {
        self.request(|response| WorkerCommand::Seek {
            position_ms,
            skip_feedback,
            response,
        })
    }

    pub fn set_volume(&self, value: f32) -> Result<PlaybackSnapshot, PlaybackError> {
        if !value.is_finite() || !(0.0..=MAX_VOLUME).contains(&value) {
            return Err(invalid_argument(
                "Volume must be a finite value between 0 and 200.",
            ));
        }
        self.update_volume(VolumeChange::Set(value))
    }

    pub fn adjust_volume(&self, delta: f32) -> Result<PlaybackSnapshot, PlaybackError> {
        if !delta.is_finite() || delta.abs() > MAX_VOLUME {
            return Err(invalid_argument(
                "Volume adjustment must be finite and between -200 and 200.",
            ));
        }
        self.update_volume(VolumeChange::Adjust(delta))
    }

    pub fn toggle_mute(&self) -> Result<PlaybackSnapshot, PlaybackError> {
        self.update_volume(VolumeChange::ToggleMute)
    }

    pub fn retry_audio_save(&self) -> Result<PlaybackSnapshot, PlaybackError> {
        self.update_volume(VolumeChange::RetrySave)
    }

    fn update_volume(&self, change: VolumeChange) -> Result<PlaybackSnapshot, PlaybackError> {
        self.ensure_worker()?;
        self.request(|response| WorkerCommand::UpdateVolume { change, response })
    }

    pub fn set_speed(&self, value: f32) -> Result<PlaybackSnapshot, PlaybackError> {
        if !value.is_finite() || !(0.25..=4.0).contains(&value) {
            return Err(invalid_argument(
                "Playback speed must be a finite value between 0.25 and 4.",
            ));
        }
        self.request(|response| WorkerCommand::SetSpeed { value, response })
    }

    pub fn set_equalizer(&self, gains: [f32; 5]) -> Result<PlaybackSnapshot, PlaybackError> {
        if gains
            .iter()
            .any(|gain| !gain.is_finite() || !(-12.0..=12.0).contains(gain))
        {
            return Err(invalid_argument(
                "Equalizer gains must be finite values between -12 and 12 dB.",
            ));
        }
        self.request(|response| WorkerCommand::SetEqualizer { gains, response })
    }

    pub fn set_audio_cleanup(
        &self,
        noise_reduction: bool,
        dialogue_clarity: bool,
    ) -> Result<PlaybackSnapshot, PlaybackError> {
        self.request(|response| WorkerCommand::SetAudioCleanup {
            noise_reduction,
            dialogue_clarity,
            response,
        })
    }

    pub fn set_video_sizing(
        &self,
        mode: VideoSizingMode,
        animate_feedback: Option<bool>,
    ) -> Result<PlaybackSnapshot, PlaybackError> {
        self.request(|response| WorkerCommand::SetVideoSizing {
            mode,
            animate_feedback,
            response,
        })
    }

    pub fn set_presentation(&self, presentation: SurfacePresentation) -> Result<(), PlaybackError> {
        presentation.validate().map_err(worker_error)?;
        let inset = if !presentation.controls_hidden {
            presentation.subtitle_bottom_inset
        } else {
            0.0
        };
        let layout = SubtitleLayout {
            inset,
            animate: presentation.animate_subtitle_position,
        };
        let target = self
            .shared
            .surface
            .lock()
            .map(|target| *target)
            .map_err(|_| worker_error("Native playback surface state was poisoned."))?;
        super::surface::set_presentation(target, presentation).map_err(worker_error)?;
        let changed = {
            let mut current = self
                .shared
                .subtitle_layout
                .lock()
                .map_err(|_| worker_error("Subtitle layout state was poisoned."))?;
            let changed = *current != layout;
            *current = layout;
            changed
        };
        if changed && !self.worker_is_missing() {
            // Region changes stay on the UI thread; libmpv remains on its worker.
            // Do not block the UI while a video is still opening.
            self.ensure_worker()?
                .send(WorkerCommand::UpdateSubtitleLayout)
                .map_err(|_| worker_error("The playback worker is unavailable."))?;
        }
        Ok(())
    }

    pub fn select_audio_track(&self, id: Option<i32>) -> Result<PlaybackSnapshot, PlaybackError> {
        if id.is_some_and(|value| value <= 0) {
            return Err(invalid_argument(
                "Audio track IDs must be positive or null.",
            ));
        }
        self.request(|response| WorkerCommand::SelectAudioTrack { id, response })
    }

    #[cfg(test)]
    pub fn select_subtitle_track(
        &self,
        id: Option<i32>,
    ) -> Result<PlaybackSnapshot, PlaybackError> {
        self.select_subtitle_track_for_session(
            id,
            self.shared.generation.load(Ordering::SeqCst).to_string(),
        )
    }

    pub fn select_subtitle_track_for_session(
        &self,
        id: Option<i32>,
        session_id: String,
    ) -> Result<PlaybackSnapshot, PlaybackError> {
        if id.is_some_and(|value| value <= 0) {
            return Err(invalid_argument(
                "Subtitle track IDs must be positive or null.",
            ));
        }
        self.subtitle_request(SubtitleOperation::Select(id), session_id)
    }

    pub fn load_subtitle(
        &self,
        path: String,
        session_id: String,
    ) -> Result<PlaybackSnapshot, PlaybackError> {
        self.subtitle_request(SubtitleOperation::Load(path), session_id)
    }

    pub fn set_subtitle_automatic(
        &self,
        session_id: String,
    ) -> Result<PlaybackSnapshot, PlaybackError> {
        self.subtitle_request(SubtitleOperation::Automatic, session_id)
    }

    fn subtitle_request(
        &self,
        operation: SubtitleOperation,
        session_id: String,
    ) -> Result<PlaybackSnapshot, PlaybackError> {
        self.request(|response| WorkerCommand::Subtitle {
            operation,
            session_id,
            response,
        })
    }

    /// A zero-sized resize is treated as a closed/detached window.  Returning
    /// the last snapshot makes teardown idempotent when the native window
    /// disappears in the middle of a transition.
    #[cfg(test)]
    pub fn resize(&self, width: u32, height: u32) -> Result<PlaybackSnapshot, PlaybackError> {
        if width == 0 || height == 0 {
            return Ok(self.state());
        }
        let mut target = self
            .shared
            .surface
            .lock()
            .map(|target| *target)
            .unwrap_or_default();
        target.width = width;
        target.height = height;
        if let Ok(mut surface) = self.shared.surface.lock() {
            *surface = target;
        }
        self.request(|response| WorkerCommand::Resize { target, response })
    }

    pub fn set_fullscreen(&self, enabled: bool) -> Result<PlaybackSnapshot, PlaybackError> {
        if self.worker_is_missing() {
            return Ok(self.state());
        }
        self.request(|response| WorkerCommand::SetFullscreen { enabled, response })
    }

    pub fn close(&self) -> Result<PlaybackSnapshot, PlaybackError> {
        let Some(sender) = self.worker_sender() else {
            let snapshot = self.shared.with_audio(idle_snapshot());
            self.replace_snapshot(snapshot.clone());
            return Ok(snapshot);
        };

        let generation = self.shared.generation.fetch_add(1, Ordering::SeqCst);
        let (response_sender, response_receiver) = mpsc::channel();
        if sender.send(WorkerCommand::Close(response_sender)).is_err() {
            self.join_worker();
            let error = worker_error("The playback worker stopped while closing.");
            self.replace_snapshot(idle_snapshot());
            return Err(error);
        }

        let result = receive_response(response_receiver, &self.shared, "close", generation);
        // The child surface is deliberately NOT destroyed here. `DestroyWindow`
        // only succeeds on the thread that created the window, and tearing the
        // window down between media also forces libmpv to rebuild its D3D11
        // output on every switch. `attach_native_surface` reuses the existing
        // child, and `shutdown` owns the single destroy.
        result
    }

    /// Called from application shutdown.  The worker owns the backend, so the
    /// close operation and its native resources are released before this
    /// method returns.
    pub fn shutdown(&self) {
        self.shutdown_worker();
        // DestroyWindow must run on the UI thread which created the host.
        self.destroy_native_surface();
    }

    /// Join off the UI thread: D3D11 teardown can send window messages.
    pub fn shutdown_worker(&self) {
        if self.shutdown.swap(true, Ordering::SeqCst) {
            return;
        }

        if let Some(sender) = self.worker_sender() {
            let _ = sender.send(WorkerCommand::Shutdown);
            self.join_worker();
        }

        self.replace_snapshot(idle_snapshot());
        // The manager emits this only after the worker has joined.  Keeping
        // shutdown notification ownership here avoids duplicate termination
        // events when the worker receives `Shutdown` successfully.
        let _ = self.shared.events.send(PlaybackInternalEvent::Shutdown);
    }

    fn request<F>(&self, command: F) -> Result<PlaybackSnapshot, PlaybackError>
    where
        F: FnOnce(PlaybackResponse) -> WorkerCommand,
    {
        self.ensure_not_shutdown()?;
        let sender = self.worker_sender().ok_or_else(no_media_error)?;
        let (response_sender, response_receiver) = mpsc::channel();
        let command = command(response_sender);
        let name = command.name();
        let generation = self.shared.generation.load(Ordering::SeqCst);
        sender
            .send(command)
            .map_err(|_| worker_error("The playback worker is unavailable."))?;
        receive_response(response_receiver, &self.shared, name, generation)
    }

    fn ensure_not_shutdown(&self) -> Result<(), PlaybackError> {
        if self.shutdown.load(Ordering::SeqCst) {
            return Err(worker_error("The playback manager has already shut down."));
        }
        Ok(())
    }

    fn ensure_worker(&self) -> Result<Sender<WorkerCommand>, PlaybackError> {
        self.ensure_not_shutdown()?;

        let mut worker = self
            .worker
            .lock()
            .map_err(|_| worker_error("Playback worker state was poisoned."))?;
        if let Some(handle) = worker.as_ref() {
            return Ok(handle.sender.clone());
        }

        let (sender, receiver) = mpsc::channel();
        let shared = Arc::clone(&self.shared);
        let factory = Arc::clone(&self.factory);
        let fallback_factory = self.fallback_factory.clone();
        let join = thread::Builder::new()
            .name("luna-playback-worker".to_owned())
            .spawn(move || run_worker(receiver, factory, fallback_factory, shared))
            .map_err(|error| worker_error(format!("Unable to start playback worker: {error}")))?;

        let result = sender.clone();
        *worker = Some(WorkerHandle {
            sender,
            join: Some(join),
        });
        Ok(result)
    }

    fn worker_sender(&self) -> Option<Sender<WorkerCommand>> {
        self.worker
            .lock()
            .ok()
            .and_then(|worker| worker.as_ref().map(|handle| handle.sender.clone()))
    }

    fn worker_is_missing(&self) -> bool {
        self.worker_sender().is_none()
    }

    fn replace_snapshot(&self, snapshot: PlaybackSnapshot) {
        let snapshot = self.shared.with_audio(snapshot);
        if let Ok(mut current) = self.shared.snapshot.lock() {
            *current = snapshot;
        }
    }

    fn publish_snapshot(&self, snapshot: PlaybackSnapshot, event_type: PlaybackEventType) {
        publish_snapshot(&self.shared, snapshot, Some(event_type));
    }

    fn join_worker(&self) {
        let handle = self.worker.lock().ok().and_then(|mut worker| worker.take());
        if let Some(mut handle) = handle {
            if let Some(join) = handle.join.take() {
                let _ = join.join();
            }
        }
    }

    fn destroy_native_surface(&self) {
        if let Ok(mut surface) = self.shared.surface.lock() {
            if surface.child != 0 {
                super::surface::destroy(surface.child);
            }
            *surface = NativeSurfaceTarget::default();
        }
    }
}

impl Drop for PlaybackManager {
    fn drop(&mut self) {
        self.shutdown();
    }
}

fn receive_response(
    receiver: Receiver<Result<PlaybackSnapshot, PlaybackError>>,
    shared: &SharedPlaybackState,
    command: &str,
    generation: u64,
) -> Result<PlaybackSnapshot, PlaybackError> {
    receiver
        .recv_timeout(Duration::from_secs(30))
        .map_err(|error| {
            let active = shared.active_generation.load(Ordering::SeqCst);
            shared.startup_trace(Some(generation)).record(
                command,
                format_args!("phase=wait_failed reason={error:?} active_session={active}"),
            );
            match error {
                RecvTimeoutError::Timeout => {
                    worker_error("The playback engine did not respond in time.")
                }
                RecvTimeoutError::Disconnected => worker_error("The playback engine disconnected."),
            }
        })?
}

fn run_worker(
    receiver: Receiver<WorkerCommand>,
    factory: Arc<dyn PlaybackBackendFactory>,
    fallback_factory: Option<Arc<dyn PlaybackBackendFactory>>,
    shared: Arc<SharedPlaybackState>,
) {
    let mut engine: Option<Box<dyn PlaybackEngine>> = None;
    let mut prepared_at = None;
    let mut last_poll = Instant::now();

    loop {
        // Tick even during command bursts, without blocking or flooding UI IPC.
        if let Some(engine) = engine.as_mut() {
            engine.update_subtitle_animation();
            engine.update_playback_feedback();
        }
        let interval = engine
            .as_ref()
            .map_or(Duration::from_millis(50), |engine| engine.poll_interval());
        // Commands wake the worker immediately. Keep a deadline across wakes
        // so a continuous resize or volume drag can't starve native events.
        let command = receiver.recv_timeout(interval.saturating_sub(last_poll.elapsed()));
        // Drain native input even before Close/Shutdown, so the final wheel
        // adjustment is durable when the window closes immediately afterward.
        apply_native_volume_input(&mut engine, &shared);
        match command {
            Ok(command) => match command {
                WorkerCommand::Prepare(started) => {
                    prepared_at = Some(started);
                    if engine.is_none() {
                        let trace = shared.startup_trace(None);
                        let mut candidate = factory.create();
                        let surface = shared
                            .surface
                            .lock()
                            .map(|target| *target)
                            .unwrap_or_default();
                        candidate.begin_open(started, trace.clone());
                        match trace.step("prepare", || {
                            candidate
                                .set_surface_target(surface)
                                .and_then(|_| candidate.prepare())
                        }) {
                            Ok(()) => engine = Some(candidate),
                            Err(error) => {
                                shared.log("playback.prepare", &error.message);
                                let _ = candidate.close();
                            }
                        }
                    }
                }
                WorkerCommand::Open {
                    generation,
                    media,
                    position_ms,
                    requested_at,
                } => {
                    handle_open(
                        &mut engine,
                        &factory,
                        fallback_factory.as_ref(),
                        &shared,
                        generation,
                        media,
                        position_ms,
                        prepared_at.take().unwrap_or(requested_at),
                    );
                }
                WorkerCommand::Play(response) => execute_engine_command(
                    &mut engine,
                    &shared,
                    response,
                    Some(PlaybackEventType::Playing),
                    |engine| engine.play(),
                ),
                WorkerCommand::Pause(response) => execute_engine_command(
                    &mut engine,
                    &shared,
                    response,
                    Some(PlaybackEventType::Paused),
                    |engine| engine.pause(),
                ),
                WorkerCommand::Seek {
                    position_ms,
                    skip_feedback,
                    response,
                } => execute_engine_command(
                    &mut engine,
                    &shared,
                    response,
                    Some(PlaybackEventType::TimeUpdated),
                    move |engine| {
                        engine.seek(position_ms)?;
                        if let Some(feedback) = skip_feedback {
                            engine.show_skip_feedback(feedback);
                        }
                        Ok(())
                    },
                ),
                WorkerCommand::UpdateVolume { change, response } => {
                    let _ = response.send(apply_volume_change(&mut engine, &shared, change));
                }
                WorkerCommand::SetSpeed { value, response } => {
                    execute_engine_command(&mut engine, &shared, response, None, move |engine| {
                        engine.set_speed(value)
                    })
                }
                WorkerCommand::SetVideoSizing {
                    mode,
                    animate_feedback,
                    response,
                } => execute_engine_command(&mut engine, &shared, response, None, move |engine| {
                    engine.set_video_sizing(mode, animate_feedback)
                }),
                WorkerCommand::SetEqualizer { gains, response } => {
                    // Audio settings failures belong to their popover. They
                    // must not turn otherwise healthy playback into an error.
                    let result = engine
                        .as_mut()
                        .ok_or_else(no_media_error)
                        .and_then(|engine| engine.set_equalizer(gains).map(|()| engine.state()));
                    let _ = response.send(result);
                }
                WorkerCommand::SetAudioCleanup {
                    noise_reduction,
                    dialogue_clarity,
                    response,
                } => {
                    let result = engine
                        .as_mut()
                        .ok_or_else(no_media_error)
                        .and_then(|engine| {
                            engine
                                .set_audio_cleanup(noise_reduction, dialogue_clarity)
                                .map(|()| engine.state())
                        });
                    let _ = response.send(result);
                }
                WorkerCommand::SelectAudioTrack { id, response } => execute_engine_command(
                    &mut engine,
                    &shared,
                    response,
                    Some(PlaybackEventType::TracksChanged),
                    move |engine| engine.select_audio_track(id),
                ),
                WorkerCommand::Subtitle {
                    operation,
                    session_id,
                    response,
                } => {
                    // Subtitle errors belong to the popup, never the video error stream.
                    let result = (|| {
                        let generation = session_id.parse::<u64>().map_err(|_| no_media_error())?;
                        if generation == 0
                            || generation != shared.generation.load(Ordering::SeqCst)
                            || generation != shared.active_generation.load(Ordering::SeqCst)
                        {
                            return Err(invalid_argument("The active video has changed."));
                        }
                        let engine = engine.as_mut().ok_or_else(no_media_error)?;
                        if engine.state().media_id.is_none() {
                            return Err(no_media_error());
                        }
                        match operation {
                            SubtitleOperation::Select(id) => engine.select_subtitle_track(id)?,
                            SubtitleOperation::Load(path) => engine.load_subtitle(&path)?,
                            SubtitleOperation::Automatic => engine.set_subtitle_automatic()?,
                        }
                        let snapshot = shared.with_audio(engine.state());
                        if generation != shared.generation.load(Ordering::SeqCst) {
                            return Err(invalid_argument("The active video has changed."));
                        }
                        publish_snapshot(
                            &shared,
                            snapshot.clone(),
                            Some(PlaybackEventType::TracksChanged),
                        );
                        Ok(snapshot)
                    })();
                    let _ = response.send(result);
                }
                WorkerCommand::Resize { target, response } => {
                    execute_engine_command(&mut engine, &shared, response, None, move |engine| {
                        engine.resize_surface(target)
                    })
                }
                WorkerCommand::SetFullscreen { enabled, response } => {
                    execute_engine_command(&mut engine, &shared, response, None, move |engine| {
                        engine.set_fullscreen(enabled)
                    })
                }
                WorkerCommand::SetUpscalePreset { preset, response } => {
                    if let Some(engine) = engine.as_mut() {
                        *shared
                            .upscale_preset
                            .lock()
                            .expect("upscale preset poisoned") = preset;
                        match engine.set_upscale_preset(preset) {
                            Ok(()) => {
                                sync_upscale_state(engine.as_ref(), &shared);
                                let snapshot = shared.with_audio(engine.state());
                                replace_shared_snapshot(&shared, snapshot.clone());
                                let _ = response.send(Ok(snapshot));
                            }
                            Err(error) => {
                                let _ = response.send(Err(error));
                            }
                        }
                    } else {
                        shared.update_idle_upscale(preset);
                        let snapshot = shared.with_audio(idle_snapshot());
                        replace_shared_snapshot(&shared, snapshot.clone());
                        let _ = response.send(Ok(snapshot));
                    }
                }
                WorkerCommand::Close(response) => {
                    prepared_at = None;
                    let trace =
                        shared.startup_trace(Some(shared.active_generation.load(Ordering::SeqCst)));
                    let result = trace.step("close", || stop_engine(&mut engine, &shared));
                    let _ = response.send(result);
                }
                WorkerCommand::UpdateSubtitleLayout => {
                    if let Some(engine) = engine.as_mut() {
                        apply_subtitle_layout(engine.as_mut(), &shared, true);
                    }
                }
                WorkerCommand::Shutdown => {
                    let _ = close_engine(&mut engine, &shared);
                    break;
                }
            },
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => {
                let _ = close_engine(&mut engine, &shared);
                break;
            }
        }
        if last_poll.elapsed() >= interval {
            last_poll = Instant::now();
            if let Some(engine) = engine.as_mut().filter(|engine| engine.has_media()) {
                match engine.poll() {
                    Ok(Some(event_type)) => {
                        sync_upscale_state(engine.as_ref(), &shared);
                        publish_snapshot(&shared, engine.state(), Some(event_type));
                    }
                    Ok(None) => {
                        if sync_upscale_state(engine.as_ref(), &shared) {
                            replace_shared_snapshot(&shared, engine.state());
                        }
                    }
                    Err(error) => {
                        let mut snapshot = engine.state();
                        snapshot.error = Some(error);
                        publish_snapshot(&shared, snapshot, Some(PlaybackEventType::Error));
                    }
                }
            }
        }
        let child = shared
            .surface
            .lock()
            .map(|surface| surface.child)
            .unwrap_or(0);
        if let Some(activity) = super::surface::take_activity(child) {
            let _ = shared
                .events
                .send(PlaybackInternalEvent::PointerActivity(activity));
        }
    }
}

fn apply_subtitle_layout(
    engine: &mut dyn PlaybackEngine,
    shared: &SharedPlaybackState,
    allow_animation: bool,
) {
    let layout = *shared
        .subtitle_layout
        .lock()
        .expect("subtitle layout poisoned");
    if let Err(error) = engine.set_subtitle_layout(layout.inset, allow_animation && layout.animate)
    {
        // A layout adjustment must never interrupt the playing video.
        shared.log("playback.subtitle_layout", &error.message);
    }
}

fn handle_open(
    engine: &mut Option<Box<dyn PlaybackEngine>>,
    factory: &Arc<dyn PlaybackBackendFactory>,
    fallback_factory: Option<&Arc<dyn PlaybackBackendFactory>>,
    shared: &Arc<SharedPlaybackState>,
    generation: u64,
    media: MediaReference,
    position_ms: u64,
    started: Instant,
) {
    let trace = shared.startup_trace(Some(generation));
    if shared.generation.load(Ordering::SeqCst) != generation {
        trace.record("open", format_args!("phase=superseded"));
        return;
    }
    shared.active_generation.store(generation, Ordering::SeqCst);
    trace.record(
        "open",
        format_args!("phase=worker_started requested_ms={position_ms}"),
    );

    let mut candidate = trace.step("select_backend", || match engine.take() {
        Some(mut previous) if previous.reusable() => {
            if let Err(error) = previous.stop() {
                shared.log("playback.stop", &error.message);
                let _ = previous.close();
                factory.create()
            } else {
                previous
            }
        }
        Some(mut previous) => {
            let _ = previous.close();
            factory.create()
        }
        None => factory.create(),
    });

    if shared.generation.load(Ordering::SeqCst) != generation {
        trace.record("open", format_args!("phase=superseded"));
        let _ = candidate.close();
        return;
    }

    candidate.begin_open(started, trace.clone());
    let surface = shared
        .surface
        .lock()
        .map(|target| *target)
        .unwrap_or_default();
    if let Err(error) = trace.step("set_surface_target", || {
        candidate.set_surface_target(surface)
    }) {
        let snapshot = failed_snapshot(&media, error);
        publish_snapshot(shared, snapshot, Some(PlaybackEventType::Error));
        let _ = candidate.close();
        return;
    }
    match trace
        .step("native_open", || candidate.open_at(&media, position_ms))
        .and_then(|()| {
            trace.step("apply_volume", || {
                candidate.set_volume(f32::from(shared.audio_state().volume))
            })
        })
        .and_then(|()| {
            trace.step("apply_upscale_preset", || {
                candidate.set_upscale_preset(shared.upscale_preset_value())
            })
        }) {
        Ok(()) => {
            if shared.generation.load(Ordering::SeqCst) != generation {
                trace.record("open", format_args!("phase=superseded"));
                let _ = candidate.close();
                return;
            }
            shared.log("playback.backend", "native libmpv backend opened the media");
            // Start a new video at its final position, rather than animate an unseen frame.
            trace.step("apply_subtitle_layout", || {
                apply_subtitle_layout(candidate.as_mut(), shared, false)
            });
            shared.log(
                "playback.timing",
                &format!(
                    "open_ready_ms={} resume_ms={position_ms}",
                    started.elapsed().as_millis()
                ),
            );
            trace.step("publish_loaded", || {
                sync_upscale_state(candidate.as_ref(), shared);
                let snapshot = candidate.state();
                *engine = Some(candidate);
                publish_snapshot(shared, snapshot, Some(PlaybackEventType::Loaded));
            });
        }
        Err(error) => {
            shared.log(
                "playback.backend",
                &format!(
                    "native libmpv backend could not open the media ({:?}): {}",
                    error.code, error.message
                ),
            );
            if shared.generation.load(Ordering::SeqCst) != generation {
                let _ = candidate.close();
                return;
            }

            // A failed native open must release/hide its child surface before
            // the bounded WebView2 fallback is allowed to claim the frame.
            let _ = candidate.close();

            // Native initialization failures are recoverable only for the
            // explicitly bounded WebView2 fallback. The fallback receives
            // the same validated reference and returns an app-owned token;
            // it never receives a raw URL from the frontend.
            if error.code == crate::contracts::CommandErrorCode::Playback {
                let Some(fallback_factory) = fallback_factory else {
                    let snapshot = failed_snapshot(&media, error);
                    publish_snapshot(shared, snapshot, Some(PlaybackEventType::Error));
                    return;
                };
                let mut fallback = fallback_factory.create();
                if fallback
                    .open_at(&media, position_ms)
                    .and_then(|()| fallback.set_volume(f32::from(shared.audio_state().volume)))
                    .and_then(|()| fallback.set_upscale_preset(shared.upscale_preset_value()))
                    .is_ok()
                {
                    if shared.generation.load(Ordering::SeqCst) != generation {
                        let _ = fallback.close();
                        return;
                    }
                    shared.log(
                        "playback.backend",
                        "DEGRADED: using the WebView2 compatibility backend. Audio and \
                         container support are limited; provision the libmpv runtime with \
                         `npm run runtime:libmpv`.",
                    );
                    sync_upscale_state(fallback.as_ref(), shared);
                    let snapshot = fallback.state();
                    *engine = Some(fallback);
                    publish_snapshot(shared, snapshot, Some(PlaybackEventType::Loaded));
                    return;
                }
            }
            let snapshot = failed_snapshot(&media, error);
            publish_snapshot(shared, snapshot, Some(PlaybackEventType::Error));
        }
    }
}

fn execute_engine_command<F>(
    engine: &mut Option<Box<dyn PlaybackEngine>>,
    shared: &Arc<SharedPlaybackState>,
    response: PlaybackResponse,
    event_type: Option<PlaybackEventType>,
    operation: F,
) where
    F: FnOnce(&mut dyn PlaybackEngine) -> Result<(), PlaybackError>,
{
    let Some(engine) = engine.as_mut() else {
        let _ = response.send(Err(no_media_error()));
        return;
    };

    match operation(engine.as_mut()) {
        Ok(()) => {
            sync_upscale_state(engine.as_ref(), shared);
            let snapshot = shared.with_audio(engine.state());
            if let Some(event_type) = event_type {
                publish_snapshot(shared, snapshot.clone(), Some(event_type));
            } else {
                replace_shared_snapshot(shared, snapshot.clone());
            }
            let _ = response.send(Ok(snapshot));
        }
        Err(error) => {
            let mut snapshot = engine.state();
            snapshot.error = Some(error.clone());
            publish_snapshot(shared, snapshot, Some(PlaybackEventType::Error));
            let _ = response.send(Err(error));
        }
    }
}

fn sync_upscale_state(engine: &dyn PlaybackEngine, shared: &Arc<SharedPlaybackState>) -> bool {
    let Some(next) = engine.upscale_state() else {
        return false;
    };
    let changed = {
        let mut current = shared.upscale.lock().expect("upscale state poisoned");
        let changed = current.revision != next.revision
            || current.requested_preset != next.requested_preset
            || current.effective_profile != next.effective_profile
            || current.status != next.status
            || current.reason != next.reason
            || current.error != next.error;
        if changed {
            *current = next.clone();
        }
        changed
    };
    if changed {
        let _ = shared.events.send(PlaybackInternalEvent::Upscale(next));
    }
    changed
}

fn close_engine(
    engine: &mut Option<Box<dyn PlaybackEngine>>,
    shared: &Arc<SharedPlaybackState>,
) -> Result<PlaybackSnapshot, PlaybackError> {
    let close_result = engine.as_mut().map(|engine| engine.close());
    *engine = None;

    if let Some(Err(error)) = close_result {
        let mut snapshot = idle_snapshot();
        snapshot.status = PlaybackStatus::Error;
        snapshot.error = Some(error.clone());
        publish_snapshot(shared, snapshot, Some(PlaybackEventType::Error));
        return Err(error);
    }

    shared.reset_upscale_to_idle_with_preset(shared.upscale_preset_value());
    let snapshot = shared.with_audio(idle_snapshot());
    replace_shared_snapshot(shared, snapshot.clone());
    Ok(snapshot)
}

fn stop_engine(
    engine: &mut Option<Box<dyn PlaybackEngine>>,
    shared: &Arc<SharedPlaybackState>,
) -> Result<PlaybackSnapshot, PlaybackError> {
    if engine.as_ref().is_some_and(|engine| engine.reusable()) {
        if let Err(error) = engine.as_mut().unwrap().stop() {
            let _ = close_engine(engine, shared);
            return Err(error);
        }
        shared.reset_upscale_to_idle_with_preset(shared.upscale_preset_value());
        let snapshot = shared.with_audio(idle_snapshot());
        replace_shared_snapshot(shared, snapshot.clone());
        Ok(snapshot)
    } else {
        close_engine(engine, shared)
    }
}

fn replace_shared_snapshot(shared: &Arc<SharedPlaybackState>, snapshot: PlaybackSnapshot) {
    let snapshot = shared.with_audio(snapshot);
    if let Ok(mut current) = shared.snapshot.lock() {
        *current = snapshot;
    }
}

fn publish_snapshot(
    shared: &Arc<SharedPlaybackState>,
    snapshot: PlaybackSnapshot,
    event_type: Option<PlaybackEventType>,
) {
    let snapshot = shared.with_audio(snapshot);
    let event = event_type.map(|kind| event_from_snapshot(kind, &snapshot));
    if let Ok(mut current) = shared.snapshot.lock() {
        *current = snapshot;
    }
    if let Some(event) = event {
        let _ = shared.events.send(PlaybackInternalEvent::Playback(event));
    }
}

fn apply_native_volume_input(
    engine: &mut Option<Box<dyn PlaybackEngine>>,
    shared: &Arc<SharedPlaybackState>,
) {
    let child = shared
        .surface
        .lock()
        .map(|surface| surface.child)
        .unwrap_or(0);
    if child == 0 {
        return;
    }
    let steps = super::surface::take_wheel_steps(child);
    apply_native_volume_steps(engine, shared, &steps);
}

fn apply_native_volume_steps(
    engine: &mut Option<Box<dyn PlaybackEngine>>,
    shared: &Arc<SharedPlaybackState>,
    steps: &[i32],
) {
    if steps.is_empty()
        || !engine
            .as_ref()
            .is_some_and(|e| e.state().media_id.is_some())
    {
        return;
    }
    let value = steps
        .iter()
        .fold(f32::from(shared.audio_state().volume), |value, steps| {
            (value + *steps as f32 * VOLUME_STEP).clamp(0.0, MAX_VOLUME)
        });
    if let Err(error) = apply_volume_change(engine, shared, VolumeChange::Set(value)) {
        shared.log("playback.audio", &error.message);
    }
}

fn apply_volume_change(
    engine: &mut Option<Box<dyn PlaybackEngine>>,
    shared: &Arc<SharedPlaybackState>,
    change: VolumeChange,
) -> Result<PlaybackSnapshot, PlaybackError> {
    let previous = shared.audio_state();
    let value = match change {
        VolumeChange::Set(value) => value,
        VolumeChange::Adjust(delta) => f32::from(previous.volume) + delta,
        VolumeChange::ToggleMute => {
            if previous.volume == 0 {
                f32::from(previous.last_non_zero_volume)
            } else {
                0.0
            }
        }
        VolumeChange::RetrySave => f32::from(previous.volume),
    }
    .clamp(0.0, MAX_VOLUME)
    .round() as u16;
    if let Some(engine) = engine
        .as_mut()
        .filter(|engine| engine.state().media_id.is_some())
    {
        // Failures are local to the volume controls, not fatal playback events.
        engine.set_volume(f32::from(value))?;
    }
    let mut audio = PlaybackAudioState {
        volume: value,
        last_non_zero_volume: if value > 0 {
            value
        } else {
            previous.last_non_zero_volume
        },
        revision: previous.revision + 1,
        save_error: previous.save_error.clone(),
    };
    if audio.volume != previous.volume
        || audio.last_non_zero_volume != previous.last_non_zero_volume
        || audio.save_error.is_some()
        || matches!(change, VolumeChange::RetrySave)
    {
        if let Some(database) = shared
            .audio_database
            .lock()
            .expect("audio database poisoned")
            .as_ref()
        {
            audio.save_error = audio_preferences_repository::save(database, &audio)
                .err()
                .map(|error| error.message);
        }
    }
    *shared.audio.lock().expect("audio state poisoned") = audio.clone();
    let snapshot = shared.with_audio(
        engine
            .as_ref()
            .map(|engine| engine.state())
            .unwrap_or_else(idle_snapshot),
    );
    replace_shared_snapshot(shared, snapshot.clone());
    let _ = shared.events.send(PlaybackInternalEvent::Audio(audio));
    Ok(snapshot)
}

#[cfg(test)]
mod tests {
    use super::{PlaybackBackendFactory, PlaybackEngine, PlaybackInternalEvent, PlaybackManager};
    use crate::contracts::{
        EffectiveUpscaleProfile, PlaybackUpscaleState, UpscaleStatusCode, VideoUpscalePreset,
    };
    use crate::player::fallback::{
        FallbackFactory, FallbackMediaRegistry, WebView2FallbackBackend,
    };
    use crate::player::types::{
        idle_snapshot, CommandErrorCode, MediaReference, PlaybackError, PlaybackEventType,
        PlaybackSnapshot, PlaybackStatus,
    };
    use std::sync::Arc;
    use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

    #[derive(Default)]
    struct WarmCounts {
        polls: std::sync::atomic::AtomicUsize,
        created: std::sync::atomic::AtomicUsize,
        closed: std::sync::atomic::AtomicUsize,
        played_volumes: std::sync::Mutex<Vec<f32>>,
        reject_volume: std::sync::atomic::AtomicBool,
        subtitle_insets: std::sync::Mutex<Vec<f64>>,
        subtitle_layout_requests: std::sync::Mutex<Vec<(f64, bool)>>,
    }
    struct WarmFactory(Arc<WarmCounts>);
    struct WarmEngine {
        inner: WebView2FallbackBackend,
        counts: Arc<WarmCounts>,
    }
    impl PlaybackBackendFactory for WarmFactory {
        fn create(&self) -> Box<dyn PlaybackEngine> {
            self.0
                .created
                .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            Box::new(WarmEngine {
                inner: WebView2FallbackBackend::new(FallbackMediaRegistry::new()),
                counts: self.0.clone(),
            })
        }
    }
    impl PlaybackEngine for WarmEngine {
        fn poll(&mut self) -> Result<Option<PlaybackEventType>, PlaybackError> {
            self.counts
                .polls
                .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            Ok(None)
        }

        fn reusable(&self) -> bool {
            true
        }
        fn stop(&mut self) -> Result<(), super::PlaybackError> {
            self.inner.close()
        }
        fn close(&mut self) -> Result<(), super::PlaybackError> {
            self.counts
                .closed
                .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            self.inner.close()
        }
        fn open(&mut self, media: &MediaReference) -> Result<(), super::PlaybackError> {
            self.inner.open(media)
        }
        fn play(&mut self) -> Result<(), super::PlaybackError> {
            self.counts
                .played_volumes
                .lock()
                .unwrap()
                .push(self.inner.state().volume);
            self.inner.play()
        }
        fn pause(&mut self) -> Result<(), super::PlaybackError> {
            self.inner.pause()
        }
        fn seek(&mut self, ms: u64) -> Result<(), super::PlaybackError> {
            self.inner.seek(ms)
        }
        fn set_volume(&mut self, value: f32) -> Result<(), super::PlaybackError> {
            if self
                .counts
                .reject_volume
                .load(std::sync::atomic::Ordering::SeqCst)
            {
                return Err(super::invalid_argument("Test audio device failure"));
            }
            self.inner.set_volume(value)
        }
        fn set_speed(&mut self, value: f32) -> Result<(), super::PlaybackError> {
            self.inner.set_speed(value)
        }
        fn select_audio_track(&mut self, id: Option<i32>) -> Result<(), super::PlaybackError> {
            self.inner.select_audio_track(id)
        }
        fn select_subtitle_track(&mut self, id: Option<i32>) -> Result<(), super::PlaybackError> {
            self.inner.select_subtitle_track(id)
        }
        fn resize(&mut self, w: u32, h: u32) -> Result<(), super::PlaybackError> {
            self.inner.resize(w, h)
        }
        fn set_fullscreen(&mut self, enabled: bool) -> Result<(), super::PlaybackError> {
            self.inner.set_fullscreen(enabled)
        }
        fn set_subtitle_bottom_inset(&mut self, inset: f64) -> Result<(), super::PlaybackError> {
            self.counts.subtitle_insets.lock().unwrap().push(inset);
            Ok(())
        }
        fn set_subtitle_layout(
            &mut self,
            inset: f64,
            animate: bool,
        ) -> Result<(), super::PlaybackError> {
            self.counts
                .subtitle_layout_requests
                .lock()
                .unwrap()
                .push((inset, animate));
            self.set_subtitle_bottom_inset(inset)
        }
        fn state(&self) -> PlaybackSnapshot {
            self.inner.state()
        }
    }

    #[test]
    fn native_events_are_polled_during_continuous_resize_commands() {
        use std::sync::atomic::Ordering;
        let counts = Arc::new(WarmCounts::default());
        let manager = PlaybackManager::new_with_factory(Arc::new(WarmFactory(counts.clone())));
        let (path, reference) = media_fixture("mp4", b"test");
        manager.open(reference).unwrap();
        manager.play().unwrap();
        let initial_polls = counts.polls.load(Ordering::SeqCst);
        let started = Instant::now();
        while started.elapsed() < Duration::from_millis(180) {
            manager.resize(640, 360).unwrap();
            std::thread::sleep(Duration::from_millis(5));
        }
        assert!(counts.polls.load(Ordering::SeqCst) > initial_polls);
        manager.close().unwrap();
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn warm_player_survives_close_and_resets_each_files_start_position() {
        use std::sync::atomic::Ordering;
        let counts = Arc::new(WarmCounts::default());
        let manager = PlaybackManager::new_with_factory(Arc::new(WarmFactory(counts.clone())));
        let (path, reference) = media_fixture("mp4", b"test");
        for position in [12_000, 0, 23_000] {
            manager.prepare().unwrap();
            let opening = manager.open_at(reference.clone(), position).unwrap();
            assert_eq!(opening.position_ms, position);
            // Play is queued behind open, so the returned position is ready.
            assert_eq!(manager.play().unwrap().position_ms, position);
            manager.close().unwrap();
            assert_eq!(manager.state().status, PlaybackStatus::Idle);
            assert_eq!(counts.created.load(Ordering::SeqCst), 1);
            assert_eq!(counts.closed.load(Ordering::SeqCst), 0);
        }
        manager.shutdown_worker();
        assert_eq!(counts.closed.load(Ordering::SeqCst), 1);
        // The later UI-thread phase must not terminate the runtime twice.
        manager.shutdown();
        assert_eq!(counts.closed.load(Ordering::SeqCst), 1);
        assert!(manager.play().is_err());
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn resume_startup_trace_reports_request_steps_and_response_failures() {
        let root =
            std::env::temp_dir().join(format!("luna-playback-trace-{}", uuid::Uuid::new_v4()));
        let logger = crate::diagnostics::DiagnosticLogger::initialize(&root).unwrap();
        let counts = Arc::new(WarmCounts::default());
        let manager = PlaybackManager::new_with_factory(Arc::new(WarmFactory(counts)));
        manager.set_logger(logger.clone());
        let path = root.join("private-resume-video.mp4");
        std::fs::write(&path, b"test").unwrap();
        let reference = MediaReference {
            id: "resume-diagnostics-fixture".into(),
            canonical_path: path.to_string_lossy().into_owned(),
            size_bytes: 4,
            modified_at: "test".into(),
        };

        let opening = manager.open_at(reference, 12_417).unwrap();
        let session = opening.subtitle_session_id.unwrap().parse().unwrap();
        assert_eq!(manager.play().unwrap().position_ms, 12_417);
        let (sender, receiver) = std::sync::mpsc::channel();
        drop(sender);
        assert!(super::receive_response(receiver, &manager.shared, "play", session).is_err());
        manager.close().unwrap();
        manager.shutdown();

        let log = std::fs::read_to_string(logger.path()).unwrap();
        let mut previous = 0;
        for record in [
            "stage=open phase=queued requested_ms=12417",
            "stage=open phase=worker_started requested_ms=12417",
            "stage=native_open phase=begin",
            "stage=native_open phase=end",
            "stage=apply_volume phase=begin",
            "stage=apply_upscale_preset phase=end",
            "stage=publish_loaded phase=end",
            "stage=play phase=wait_failed reason=Disconnected",
            "stage=close phase=end",
        ] {
            let offset = log[previous..]
                .find(&format!("[playback.startup] session={session} {record}"))
                .unwrap_or_else(|| panic!("Missing ordered trace record {record}\n{log}"));
            previous += offset + 1;
        }
        assert!(!log.contains("private-resume-video.mp4"));
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn subtitle_layout_is_replayed_on_open_and_restored_when_chrome_hides_or_exits() {
        let counts = Arc::new(WarmCounts::default());
        let manager = PlaybackManager::new_with_factory(Arc::new(WarmFactory(counts.clone())));
        let presentation = |fullscreen, controls_hidden, inset| super::SurfacePresentation {
            fullscreen,
            controls_hidden,
            subtitle_bottom_inset: inset,
            animate_subtitle_position: true,
            ..Default::default()
        };
        manager
            .set_presentation(presentation(true, false, 0.2))
            .unwrap();
        assert!(counts.subtitle_insets.lock().unwrap().is_empty());
        let (path, reference) = media_fixture("mp4", b"test");
        manager.open(reference.clone()).unwrap();
        manager.play().unwrap();
        assert_eq!(counts.subtitle_insets.lock().unwrap().as_slice(), &[0.2]);
        assert_eq!(
            counts.subtitle_layout_requests.lock().unwrap().last(),
            Some(&(0.2, false))
        );
        manager
            .set_presentation(presentation(true, true, 0.2))
            .unwrap();
        assert_eq!(manager.play().unwrap().status, PlaybackStatus::Playing);
        assert_eq!(counts.subtitle_insets.lock().unwrap().last(), Some(&0.0));
        manager
            .set_presentation(presentation(true, false, 0.3))
            .unwrap();
        manager.play().unwrap();
        assert_eq!(counts.subtitle_insets.lock().unwrap().last(), Some(&0.3));
        assert_eq!(
            counts.subtitle_layout_requests.lock().unwrap().last(),
            Some(&(0.3, true))
        );
        let mut reduced = presentation(true, false, 0.3);
        reduced.animate_subtitle_position = false;
        manager.set_presentation(reduced).unwrap();
        manager.play().unwrap();
        assert_eq!(
            counts.subtitle_layout_requests.lock().unwrap().last(),
            Some(&(0.3, false))
        );
        manager.close().unwrap();
        manager.open(reference).unwrap();
        manager.play().unwrap();
        assert_eq!(counts.subtitle_insets.lock().unwrap().last(), Some(&0.3));
        manager
            .set_presentation(presentation(false, false, 0.25))
            .unwrap();
        manager.play().unwrap();
        assert_eq!(counts.subtitle_insets.lock().unwrap().last(), Some(&0.25));
        manager
            .set_presentation(presentation(false, true, 0.25))
            .unwrap();
        manager.play().unwrap();
        assert_eq!(counts.subtitle_insets.lock().unwrap().last(), Some(&0.0));
        manager.close().unwrap();
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn warm_player_recovers_after_an_invalid_file() {
        use std::sync::atomic::Ordering;
        let counts = Arc::new(WarmCounts::default());
        let manager = PlaybackManager::new_with_factory(Arc::new(WarmFactory(counts.clone())));
        manager.prepare().unwrap();
        manager.open_at(missing_media_reference(), 12_000).unwrap();
        wait_for_status(&manager, PlaybackStatus::Error);
        assert_eq!(counts.closed.load(Ordering::SeqCst), 1);
        let (path, reference) = media_fixture("mp4", b"test");
        manager.open_at(reference, 6_000).unwrap();
        assert_eq!(manager.play().unwrap().position_ms, 6_000);
        manager.shutdown();
        assert_eq!(counts.created.load(Ordering::SeqCst), 2);
        assert_eq!(counts.closed.load(Ordering::SeqCst), 2);
        let _ = std::fs::remove_file(path);
    }

    fn media_fixture(extension: &str, contents: &[u8]) -> (std::path::PathBuf, MediaReference) {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock should be after unix epoch")
            .as_nanos();
        let path = std::env::temp_dir().join(format!("luna-playback-{unique}.{extension}"));
        std::fs::write(&path, contents).expect("test file should be writable");
        let reference = MediaReference {
            id: format!("test-media-{unique}"),
            canonical_path: path.to_string_lossy().into_owned(),
            size_bytes: contents.len() as u64,
            modified_at: "test".into(),
        };
        (path, reference)
    }

    fn missing_media_reference() -> MediaReference {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock should be after unix epoch")
            .as_nanos();
        let path = std::env::temp_dir().join(format!("luna-playback-missing-{unique}.mp4"));
        MediaReference {
            id: format!("missing-media-{unique}"),
            canonical_path: path.to_string_lossy().into_owned(),
            size_bytes: 0,
            modified_at: "test".into(),
        }
    }

    fn wait_for_status(manager: &PlaybackManager, expected: PlaybackStatus) -> PlaybackSnapshot {
        let deadline = Instant::now() + Duration::from_secs(2);
        loop {
            let snapshot = manager.state();
            if snapshot.status == expected {
                return snapshot;
            }
            assert!(
                Instant::now() < deadline,
                "timed out waiting for {expected:?}; last state was {snapshot:?}"
            );
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    fn wait_for_event(
        receiver: &std::sync::mpsc::Receiver<PlaybackInternalEvent>,
        expected: PlaybackEventType,
    ) {
        let deadline = Instant::now() + Duration::from_secs(2);
        loop {
            let remaining = deadline.saturating_duration_since(Instant::now());
            let event = receiver
                .recv_timeout(remaining)
                .expect("playback event should arrive before timeout");
            match event {
                PlaybackInternalEvent::Playback(event) if event.event_type == expected => return,
                PlaybackInternalEvent::Playback(_)
                | PlaybackInternalEvent::PointerActivity(_)
                | PlaybackInternalEvent::Audio(_)
                | PlaybackInternalEvent::Upscale(_) => {}
                PlaybackInternalEvent::Shutdown => {
                    panic!("playback worker shut down before {expected:?} event")
                }
            }
        }
    }

    #[test]
    fn manager_keeps_open_close_serialized_with_fallback_backend() {
        let manager = PlaybackManager::new_with_factory(Arc::new(FallbackFactory::new(
            FallbackMediaRegistry::new(),
        )));
        let (path, reference) = media_fixture("mp4", b"test");

        let opening = manager.open(reference).expect("open should queue");
        assert_eq!(opening.status, PlaybackStatus::Loading);
        wait_for_status(&manager, PlaybackStatus::Loaded);
        manager.play().expect("play should reach worker");
        manager.close().expect("close should stop worker");
        assert_eq!(manager.state().status, PlaybackStatus::Idle);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn subtitle_requests_reject_stale_openings_and_fail_without_video_errors() {
        let manager = PlaybackManager::new_with_factory(Arc::new(FallbackFactory::new(
            FallbackMediaRegistry::new(),
        )));
        let events = manager.take_event_receiver().unwrap();
        let (path, reference) = media_fixture("mp4", b"test");
        let first = manager.open(reference.clone()).unwrap();
        let first_session = first.subtitle_session_id.unwrap();
        let loaded = wait_for_status(&manager, PlaybackStatus::Loaded);
        assert_eq!(
            loaded.subtitle_session_id.as_deref(),
            Some(first_session.as_str())
        );
        manager.close().unwrap();
        let second = manager.open(reference).unwrap();
        let session = second.subtitle_session_id.unwrap();
        assert_ne!(session, first_session);
        wait_for_status(&manager, PlaybackStatus::Loaded);
        manager.play().unwrap();
        let before = manager.state();
        let stale = manager
            .load_subtitle("old.srt".into(), first_session.clone())
            .unwrap_err();
        assert_eq!(stale.message, "The active video has changed.");
        assert!(manager
            .select_subtitle_track_for_session(None, first_session)
            .is_err());
        assert!(manager.set_subtitle_automatic("invalid".into()).is_err());
        for error in [
            manager
                .load_subtitle("chosen.srt".into(), session.clone())
                .unwrap_err(),
            manager.set_subtitle_automatic(session.clone()).unwrap_err(),
            manager
                .select_subtitle_track_for_session(None, session)
                .unwrap_err(),
        ] {
            assert!(error.message.contains("compatibility mode"));
        }
        assert_eq!(manager.state(), before);
        for event in events.try_iter() {
            if let PlaybackInternalEvent::Playback(event) = event {
                assert_ne!(event.event_type, PlaybackEventType::Error);
            }
        }
        manager.close().unwrap();
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn equalizer_validates_gains_and_does_not_interrupt_unsupported_playback() {
        let manager = PlaybackManager::new_with_factory(Arc::new(FallbackFactory::new(
            FallbackMediaRegistry::new(),
        )));
        for invalid in [f32::NAN, f32::INFINITY, -13.0, 13.0] {
            let error = manager
                .set_equalizer([invalid, 0.0, 0.0, 0.0, 0.0])
                .unwrap_err();
            assert!(error.message.contains("between -12 and 12"));
        }
        let (path, reference) = media_fixture("mp4", b"test");
        manager.open(reference).unwrap();
        wait_for_status(&manager, PlaybackStatus::Loaded);
        manager.play().unwrap();
        assert!(manager.set_equalizer([0.0; 5]).is_err());
        assert_eq!(manager.state().status, PlaybackStatus::Playing);
        assert!(manager.state().error.is_none());
        manager.close().unwrap();
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn manager_revalidates_missing_unsupported_and_changed_files() {
        let manager = PlaybackManager::new_with_factory(Arc::new(FallbackFactory::new(
            FallbackMediaRegistry::new(),
        )));

        let missing = missing_media_reference();
        manager.open(missing).expect("missing open should queue");
        let snapshot = wait_for_status(&manager, PlaybackStatus::Error);
        assert_eq!(
            snapshot.error.as_ref().map(|error| error.code),
            Some(CommandErrorCode::NotFound)
        );

        let (unsupported_path, unsupported) = media_fixture("txt", b"test");
        manager
            .open(unsupported)
            .expect("unsupported open should queue");
        let snapshot = wait_for_status(&manager, PlaybackStatus::Error);
        assert_eq!(
            snapshot.error.as_ref().map(|error| error.code),
            Some(CommandErrorCode::UnsupportedMedia)
        );

        let (changed_path, mut changed) = media_fixture("mkv", b"test");
        changed.size_bytes = 5;
        std::fs::write(&changed_path, b"test").expect("test file should be writable");
        manager.open(changed).expect("changed open should queue");
        let snapshot = wait_for_status(&manager, PlaybackStatus::Error);
        assert_eq!(
            snapshot.error.as_ref().map(|error| error.code),
            Some(CommandErrorCode::Playback)
        );

        manager
            .close()
            .expect("close should be idempotent after errors");
        let _ = std::fs::remove_file(unsupported_path);
        let _ = std::fs::remove_file(changed_path);
    }

    #[test]
    fn manager_serializes_typed_playback_events() {
        let manager = PlaybackManager::new_with_factory(Arc::new(FallbackFactory::new(
            FallbackMediaRegistry::new(),
        )));
        let events = manager
            .take_event_receiver()
            .expect("event receiver should be available once");
        let (path, reference) = media_fixture("mov", b"test");

        manager.open(reference).expect("open should queue");
        wait_for_event(&events, PlaybackEventType::Buffering);
        wait_for_event(&events, PlaybackEventType::Loaded);
        manager.play().expect("play should succeed");
        wait_for_event(&events, PlaybackEventType::Playing);
        manager.seek(500, None).expect("seek should succeed");
        wait_for_event(&events, PlaybackEventType::TimeUpdated);
        manager.pause().expect("pause should succeed");
        wait_for_event(&events, PlaybackEventType::Paused);
        manager
            .select_audio_track(Some(1))
            .expect("audio track selection should succeed");
        wait_for_event(&events, PlaybackEventType::TracksChanged);
        manager
            .select_subtitle_track(Some(2))
            .expect_err("compatibility playback cannot render subtitles");
        assert!(manager.state().error.is_none());

        manager.close().expect("close should succeed");
        manager.shutdown();
        assert!(matches!(
            events.recv_timeout(Duration::from_secs(2)),
            Ok(PlaybackInternalEvent::Shutdown)
        ));
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn fallback_controls_are_serialized_and_resize_teardown_is_safe() {
        let manager = PlaybackManager::new_with_factory(Arc::new(FallbackFactory::new(
            FallbackMediaRegistry::new(),
        )));
        let (path, reference) = media_fixture("webm", b"test");
        manager.open(reference).expect("open should queue");
        wait_for_status(&manager, PlaybackStatus::Loaded);

        manager.play().expect("play should succeed");
        manager.seek(1_000, None).expect("seek should succeed");
        manager.pause().expect("pause should succeed");
        assert_eq!(manager.set_volume(0.0).unwrap().volume, 0.0);
        assert_eq!(manager.set_volume(100.0).unwrap().volume, 100.0);
        assert_eq!(manager.set_speed(0.5).unwrap().speed, 0.5);
        assert_eq!(manager.set_speed(2.0).unwrap().speed, 2.0);
        assert_eq!(
            manager.select_audio_track(Some(2)).unwrap().audio_track,
            Some(2)
        );
        assert!(manager.select_subtitle_track(Some(3)).is_err());
        assert_eq!(manager.state().subtitle_track, None);
        manager.resize(1_920, 1_080).expect("resize should succeed");
        manager
            .set_fullscreen(true)
            .expect("fullscreen should succeed");
        manager
            .set_fullscreen(true)
            .expect("repeated fullscreen should be idempotent");
        let before_teardown = manager.state();
        assert_eq!(manager.resize(0, 0).unwrap(), before_teardown);

        manager.close().expect("close should succeed");
        assert_eq!(manager.resize(0, 0).unwrap().status, PlaybackStatus::Idle);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn invalid_control_values_return_structured_playback_errors() {
        let manager = PlaybackManager::new_with_factory(Arc::new(FallbackFactory::new(
            FallbackMediaRegistry::new(),
        )));
        let volume_error = manager
            .set_volume(f32::NAN)
            .expect_err("NaN volume must fail");
        assert_eq!(volume_error.code, CommandErrorCode::Playback);
        assert!(manager.set_volume(-1.0).is_err());
        assert!(manager.set_volume(201.0).is_err());
        assert!(manager.select_audio_track(Some(-1)).is_err());
        assert!(manager.select_subtitle_track(Some(-1)).is_err());
        assert!(manager.select_audio_track(None).is_err());
        let speed_error = manager.set_speed(0.0).expect_err("zero speed must fail");
        assert_eq!(speed_error.code, CommandErrorCode::Playback);
    }

    #[test]
    fn boosted_audio_and_mute_survive_file_changes_and_database_restart() {
        let root = std::env::temp_dir().join(format!("luna-audio-{}", uuid::Uuid::new_v4()));
        let (path, reference) = media_fixture("mp4", b"test");
        let counts = Arc::new(WarmCounts::default());
        {
            let database = crate::database::DatabaseState::initialize(&root).unwrap();
            let manager = PlaybackManager::new_with_factory(Arc::new(WarmFactory(counts.clone())));
            manager.initialize_audio_preferences(database.clone());
            assert_eq!(manager.audio_state().volume, 100);
            manager.set_volume(160.0).unwrap();
            for _ in 0..2 {
                assert_eq!(manager.open(reference.clone()).unwrap().volume, 160.0);
                assert_eq!(manager.play().unwrap().volume, 160.0);
                assert_eq!(manager.close().unwrap().volume, 160.0);
            }
            assert_eq!(*counts.played_volumes.lock().unwrap(), vec![160.0, 160.0]);
            crate::database::save_preferences(&database, &Default::default()).unwrap();
            manager.toggle_mute().unwrap();
            assert_eq!(manager.audio_state().last_non_zero_volume, 160);
            manager.shutdown();
        }
        {
            let manager = PlaybackManager::new_with_factory(Arc::new(WarmFactory(counts.clone())));
            manager.initialize_audio_preferences(
                crate::database::DatabaseState::initialize(&root).unwrap(),
            );
            assert_eq!(manager.audio_state().volume, 0);
            manager.open(reference.clone()).unwrap();
            assert_eq!(manager.play().unwrap().volume, 0.0);
            assert_eq!(manager.toggle_mute().unwrap().volume, 160.0);
            assert_eq!(manager.adjust_volume(100.0).unwrap().volume, 200.0);
            assert_eq!(manager.adjust_volume(5.0).unwrap().volume, 200.0);
            assert_eq!(manager.adjust_volume(-200.0).unwrap().volume, 0.0);
            assert_eq!(manager.toggle_mute().unwrap().volume, 200.0);
            manager.shutdown();
        }
        let reopened = crate::database::DatabaseState::initialize(&root).unwrap();
        assert_eq!(
            crate::database::audio_preferences_repository::load(&reopened)
                .unwrap()
                .volume,
            200
        );
        drop(reopened);
        std::fs::remove_file(path).unwrap();
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn audio_write_failure_is_retryable_without_stopping_playback() {
        use std::sync::atomic::Ordering;
        let root = std::env::temp_dir().join(format!("luna-audio-errors-{}", uuid::Uuid::new_v4()));
        let database = crate::database::DatabaseState::initialize(&root).unwrap();
        let counts = Arc::new(WarmCounts::default());
        let manager = PlaybackManager::new_with_factory(Arc::new(WarmFactory(counts.clone())));
        manager.initialize_audio_preferences(database.clone());
        let (path, reference) = media_fixture("mp4", b"test");
        manager.open(reference).unwrap();
        manager.play().unwrap();
        manager.set_volume(160.0).unwrap();
        database.connection().unwrap().execute_batch("CREATE TRIGGER fail_audio BEFORE UPDATE ON playback_audio_preferences BEGIN SELECT RAISE(FAIL, 'test'); END;").unwrap();
        let result = manager.set_volume(180.0).unwrap();
        assert_eq!(result.status, PlaybackStatus::Playing);
        assert_eq!(result.volume, 180.0);
        assert!(result.error.is_none());
        assert!(manager.audio_state().save_error.is_some());
        assert_eq!(
            crate::database::audio_preferences_repository::load(&database)
                .unwrap()
                .volume,
            160
        );
        database
            .connection()
            .unwrap()
            .execute_batch("DROP TRIGGER fail_audio;")
            .unwrap();
        manager.retry_audio_save().unwrap();
        assert!(manager.audio_state().save_error.is_none());
        counts.reject_volume.store(true, Ordering::SeqCst);
        assert!(manager.set_volume(200.0).is_err());
        assert_eq!(manager.audio_state().volume, 180);
        assert_eq!(manager.state().status, PlaybackStatus::Playing);
        assert_eq!(
            crate::database::audio_preferences_repository::load(&database)
                .unwrap()
                .volume,
            180
        );
        manager.shutdown();
        drop(manager);
        drop(database);
        std::fs::remove_file(path).unwrap();
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn native_wheel_uses_global_audio_and_persists_without_a_frontend() {
        let root = std::env::temp_dir().join(format!("luna-wheel-audio-{}", uuid::Uuid::new_v4()));
        let database = crate::database::DatabaseState::initialize(&root).unwrap();
        let factory = Arc::new(WarmFactory(Arc::new(WarmCounts::default())));
        let manager = PlaybackManager::new_with_factory(factory.clone());
        manager.initialize_audio_preferences(database.clone());
        let (path, reference) = media_fixture("mp4", b"test");
        let mut engine = Some(factory.create());
        engine.as_mut().unwrap().open(&reference).unwrap();
        super::apply_native_volume_steps(&mut engine, &manager.shared, &[12]);
        assert_eq!(manager.audio_state().volume, 160);
        assert_eq!(
            crate::database::audio_preferences_repository::load(&database)
                .unwrap()
                .volume,
            160
        );
        super::apply_native_volume_steps(&mut engine, &manager.shared, &[20, -1]);
        assert_eq!(manager.audio_state().volume, 195);
        super::apply_native_volume_steps(&mut engine, &manager.shared, &[-100]);
        let saved = crate::database::audio_preferences_repository::load(&database).unwrap();
        assert_eq!((saved.volume, saved.last_non_zero_volume), (0, 195));
        engine.as_mut().unwrap().close().unwrap();
        drop(engine);
        drop(manager);
        drop(database);
        std::fs::remove_file(path).unwrap();
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn upscale_preset_applies_on_open_and_reports_unavailable_in_compatibility_mode() {
        let registry = FallbackMediaRegistry::new();
        let manager = PlaybackManager::new_with_factory(Arc::new(FallbackFactory::new(registry)));
        manager.initialize_upscale_preset(VideoUpscalePreset::Balanced);
        assert_eq!(
            manager.upscale_state().requested_preset,
            VideoUpscalePreset::Balanced
        );
        assert_eq!(
            manager.upscale_state().effective_profile,
            EffectiveUpscaleProfile::Off
        );

        let (path, reference) = media_fixture("mp4", b"test");
        manager.open(reference).expect("fallback open should queue");
        wait_for_status(&manager, PlaybackStatus::Loaded);

        let state = manager.upscale_state();
        assert_eq!(state.requested_preset, VideoUpscalePreset::Balanced);
        assert_eq!(
            state.effective_profile,
            EffectiveUpscaleProfile::Unavailable
        );
        assert_eq!(state.status, UpscaleStatusCode::Unavailable);

        let updated = manager
            .set_upscale_preset(VideoUpscalePreset::Auto)
            .expect("upscale update should not fail fallback");
        let snapshot_upscale = updated.upscale_state.expect("upscale state should exist");
        assert_eq!(snapshot_upscale.requested_preset, VideoUpscalePreset::Auto);
        assert_eq!(
            snapshot_upscale.effective_profile,
            EffectiveUpscaleProfile::Unavailable
        );

        manager.close().expect("close should succeed");
        manager.shutdown();
        let _ = std::fs::remove_file(path);
    }

    struct UpscaleTestBackend {
        snapshot: PlaybackSnapshot,
        requested: VideoUpscalePreset,
        revision: u64,
        fail_balanced: bool,
    }

    impl UpscaleTestBackend {
        fn new(fail_balanced: bool) -> Self {
            Self {
                snapshot: idle_snapshot(),
                requested: VideoUpscalePreset::Off,
                revision: 0,
                fail_balanced,
            }
        }
    }

    impl PlaybackEngine for UpscaleTestBackend {
        fn open(&mut self, media: &MediaReference) -> Result<(), PlaybackError> {
            self.snapshot = crate::player::types::loaded_snapshot(media);
            Ok(())
        }
        fn play(&mut self) -> Result<(), PlaybackError> {
            self.snapshot.status = PlaybackStatus::Playing;
            Ok(())
        }
        fn pause(&mut self) -> Result<(), PlaybackError> {
            self.snapshot.status = PlaybackStatus::Paused;
            Ok(())
        }
        fn seek(&mut self, position_ms: u64) -> Result<(), PlaybackError> {
            self.snapshot.position_ms = position_ms;
            Ok(())
        }
        fn set_volume(&mut self, value: f32) -> Result<(), PlaybackError> {
            self.snapshot.volume = value;
            Ok(())
        }
        fn set_speed(&mut self, value: f32) -> Result<(), PlaybackError> {
            self.snapshot.speed = value;
            Ok(())
        }
        fn select_audio_track(&mut self, id: Option<i32>) -> Result<(), PlaybackError> {
            self.snapshot.audio_track = id;
            Ok(())
        }
        fn select_subtitle_track(&mut self, id: Option<i32>) -> Result<(), PlaybackError> {
            self.snapshot.subtitle_track = id;
            Ok(())
        }
        fn resize(&mut self, _w: u32, _h: u32) -> Result<(), PlaybackError> {
            Ok(())
        }
        fn set_fullscreen(&mut self, _enabled: bool) -> Result<(), PlaybackError> {
            Ok(())
        }
        fn set_upscale_preset(&mut self, preset: VideoUpscalePreset) -> Result<(), PlaybackError> {
            self.requested = preset;
            self.revision += 1;
            let state = match preset {
                VideoUpscalePreset::Balanced if self.fail_balanced => PlaybackUpscaleState {
                    requested_preset: preset,
                    effective_profile: EffectiveUpscaleProfile::Off,
                    status: UpscaleStatusCode::Failed,
                    reason: "Enhancement failed to activate; kept original settings.".into(),
                    error: Some("Unable to apply ewa_lanczossharp".into()),
                    revision: self.revision,
                },
                VideoUpscalePreset::Balanced => PlaybackUpscaleState {
                    requested_preset: preset,
                    effective_profile: EffectiveUpscaleProfile::Balanced,
                    status: UpscaleStatusCode::Active,
                    reason: "Balanced enhancement active.".into(),
                    error: None,
                    revision: self.revision,
                },
                VideoUpscalePreset::Auto => PlaybackUpscaleState {
                    requested_preset: preset,
                    effective_profile: EffectiveUpscaleProfile::Off,
                    status: UpscaleStatusCode::CheckingPerformance,
                    reason: "Checking playback stability.".into(),
                    error: None,
                    revision: self.revision,
                },
                VideoUpscalePreset::Off => PlaybackUpscaleState {
                    requested_preset: preset,
                    effective_profile: EffectiveUpscaleProfile::Off,
                    status: UpscaleStatusCode::Off,
                    reason: "Enhancement off.".into(),
                    error: None,
                    revision: self.revision,
                },
            };
            self.snapshot.upscale_state = Some(state);
            Ok(())
        }
        fn upscale_state(&self) -> Option<PlaybackUpscaleState> {
            self.snapshot.upscale_state.clone()
        }
        fn state(&self) -> PlaybackSnapshot {
            self.snapshot.clone()
        }
        fn close(&mut self) -> Result<(), PlaybackError> {
            self.snapshot = idle_snapshot();
            Ok(())
        }
    }

    struct UpscaleTestFactory {
        fail_balanced: bool,
    }

    impl PlaybackBackendFactory for UpscaleTestFactory {
        fn create(&self) -> Box<dyn PlaybackEngine> {
            Box::new(UpscaleTestBackend::new(self.fail_balanced))
        }
    }

    #[test]
    fn upscale_failure_keeps_playback_running_and_emits_structured_warning() {
        let manager = PlaybackManager::new_with_factory(Arc::new(UpscaleTestFactory {
            fail_balanced: true,
        }));
        let events = manager
            .take_event_receiver()
            .expect("event receiver should be available");
        let (path, reference) = media_fixture("mp4", b"test");
        manager.open(reference).unwrap();
        wait_for_status(&manager, PlaybackStatus::Loaded);
        manager.play().unwrap();

        let snapshot = manager
            .set_upscale_preset(VideoUpscalePreset::Balanced)
            .expect("upscale failure must stay nonfatal");
        assert_eq!(snapshot.status, PlaybackStatus::Playing);
        assert!(snapshot.error.is_none());
        let upscale = snapshot.upscale_state.expect("upscale state missing");
        assert_eq!(upscale.requested_preset, VideoUpscalePreset::Balanced);
        assert_eq!(upscale.effective_profile, EffectiveUpscaleProfile::Off);
        assert_eq!(upscale.status, UpscaleStatusCode::Failed);
        assert!(upscale.error.is_some());

        let deadline = Instant::now() + Duration::from_secs(2);
        let mut saw_upscale_warning = false;
        while Instant::now() < deadline {
            if let Ok(PlaybackInternalEvent::Upscale(state)) =
                events.recv_timeout(Duration::from_millis(50))
            {
                if state.status == UpscaleStatusCode::Failed {
                    saw_upscale_warning = true;
                    break;
                }
            }
        }
        assert!(saw_upscale_warning, "expected Upscale event on failure");

        manager.close().unwrap();
        assert_eq!(
            manager.upscale_state().requested_preset,
            VideoUpscalePreset::Balanced
        );
        assert_ne!(manager.upscale_state().status, UpscaleStatusCode::Failed);
        manager.shutdown();
        let _ = std::fs::remove_file(path);
    }
}
