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
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

pub trait PlaybackEngine: Send {
    fn prepare(&mut self) -> Result<(), PlaybackError> {
        Ok(())
    }
    fn begin_open(
        &mut self,
        _started: Instant,
        _logger: Option<crate::diagnostics::DiagnosticLogger>,
    ) {
    }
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
    fn set_volume(&mut self, value: f32) -> Result<(), PlaybackError>;
    fn set_speed(&mut self, value: f32) -> Result<(), PlaybackError>;
    fn set_equalizer(&mut self, _gains: [f32; 5]) -> Result<(), PlaybackError> {
        Err(invalid_argument(
            "Equalizer is available with native playback.",
        ))
    }
    /// The HTML compatibility renderer applies the same mode in CSS.
    fn set_video_sizing(&mut self, _mode: VideoSizingMode) -> Result<(), PlaybackError> {
        Ok(())
    }
    fn select_audio_track(&mut self, id: Option<i32>) -> Result<(), PlaybackError>;
    fn select_subtitle_track(&mut self, id: Option<i32>) -> Result<(), PlaybackError>;
    fn resize(&mut self, width: u32, height: u32) -> Result<(), PlaybackError>;
    fn set_surface_target(&mut self, _target: NativeSurfaceTarget) -> Result<(), PlaybackError> {
        Ok(())
    }
    fn resize_surface(&mut self, target: NativeSurfaceTarget) -> Result<(), PlaybackError> {
        self.resize(target.width, target.height)
    }
    fn set_fullscreen(&mut self, enabled: bool) -> Result<(), PlaybackError>;
    fn state(&self) -> PlaybackSnapshot;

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
    PointerActivity(super::surface::PointerActivity),
    Shutdown,
}

type PlaybackResponse = Sender<Result<PlaybackSnapshot, PlaybackError>>;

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
        response: PlaybackResponse,
    },
    SetVolume {
        value: f32,
        response: PlaybackResponse,
    },
    SetSpeed {
        value: f32,
        response: PlaybackResponse,
    },
    SetVideoSizing {
        mode: VideoSizingMode,
        response: PlaybackResponse,
    },
    SetEqualizer {
        gains: [f32; 5],
        response: PlaybackResponse,
    },
    SelectAudioTrack {
        id: Option<i32>,
        response: PlaybackResponse,
    },
    SelectSubtitleTrack {
        id: Option<i32>,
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
    Close(PlaybackResponse),
    Shutdown,
}

struct WorkerHandle {
    sender: Sender<WorkerCommand>,
    join: Option<JoinHandle<()>>,
}

struct SharedPlaybackState {
    snapshot: Mutex<PlaybackSnapshot>,
    events: Sender<PlaybackInternalEvent>,
    event_receiver: Mutex<Option<Receiver<PlaybackInternalEvent>>>,
    generation: AtomicU64,
    surface: Mutex<NativeSurfaceTarget>,
    /// Records which backend served a media open. A silent downgrade to the
    /// WebView2 backend is indistinguishable from working playback at
    /// runtime, so the decision is always written to the diagnostics log.
    logger: Mutex<Option<crate::diagnostics::DiagnosticLogger>>,
}

impl SharedPlaybackState {
    fn log(&self, event: &str, message: &str) {
        if let Ok(logger) = self.logger.lock() {
            if let Some(logger) = logger.as_ref() {
                logger.record(event, message);
            }
        }
    }
}

pub struct PlaybackManager {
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
            snapshot: Mutex::new(idle_snapshot()),
            events,
            event_receiver: Mutex::new(Some(event_receiver)),
            generation: AtomicU64::new(0),
            surface: Mutex::new(NativeSurfaceTarget::default()),
            logger: Mutex::new(None),
        };

        Self {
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
        self.shared
            .snapshot
            .lock()
            .map(|snapshot| snapshot.clone())
            .unwrap_or_else(|_| idle_snapshot())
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
        let mut opening = loading_snapshot(&media);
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

    pub fn seek(&self, position_ms: u64) -> Result<PlaybackSnapshot, PlaybackError> {
        self.request(|response| WorkerCommand::Seek {
            position_ms,
            response,
        })
    }

    pub fn set_volume(&self, value: f32) -> Result<PlaybackSnapshot, PlaybackError> {
        if !value.is_finite() || !(0.0..=100.0).contains(&value) {
            return Err(invalid_argument(
                "Volume must be a finite value between 0 and 100.",
            ));
        }
        self.request(|response| WorkerCommand::SetVolume { value, response })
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

    pub fn set_video_sizing(
        &self,
        mode: VideoSizingMode,
    ) -> Result<PlaybackSnapshot, PlaybackError> {
        self.request(|response| WorkerCommand::SetVideoSizing { mode, response })
    }

    pub fn set_presentation(&self, presentation: SurfacePresentation) -> Result<(), PlaybackError> {
        let target = self
            .shared
            .surface
            .lock()
            .map(|target| *target)
            .map_err(|_| worker_error("Native playback surface state was poisoned."))?;
        super::surface::set_presentation(target, presentation).map_err(worker_error)
    }

    pub fn select_audio_track(&self, id: Option<i32>) -> Result<PlaybackSnapshot, PlaybackError> {
        if id.is_some_and(|value| value <= 0) {
            return Err(invalid_argument(
                "Audio track IDs must be positive or null.",
            ));
        }
        self.request(|response| WorkerCommand::SelectAudioTrack { id, response })
    }

    pub fn select_subtitle_track(
        &self,
        id: Option<i32>,
    ) -> Result<PlaybackSnapshot, PlaybackError> {
        if id.is_some_and(|value| value <= 0) {
            return Err(invalid_argument(
                "Subtitle track IDs must be positive or null.",
            ));
        }
        self.request(|response| WorkerCommand::SelectSubtitleTrack { id, response })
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
            let snapshot = idle_snapshot();
            self.replace_snapshot(snapshot.clone());
            return Ok(snapshot);
        };

        self.shared.generation.fetch_add(1, Ordering::SeqCst);
        let (response_sender, response_receiver) = mpsc::channel();
        if sender.send(WorkerCommand::Close(response_sender)).is_err() {
            self.join_worker();
            let error = worker_error("The playback worker stopped while closing.");
            self.replace_snapshot(idle_snapshot());
            return Err(error);
        }

        let result = receive_response(response_receiver);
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
        sender
            .send(command(response_sender))
            .map_err(|_| worker_error("The playback worker is unavailable."))?;
        receive_response(response_receiver)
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
) -> Result<PlaybackSnapshot, PlaybackError> {
    receiver
        .recv_timeout(Duration::from_secs(30))
        .map_err(|error| match error {
            RecvTimeoutError::Timeout => {
                worker_error("The playback engine did not respond in time.")
            }
            RecvTimeoutError::Disconnected => worker_error("The playback engine disconnected."),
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

    loop {
        match receiver.recv_timeout(Duration::from_millis(50)) {
            Ok(command) => match command {
                WorkerCommand::Prepare(started) => {
                    prepared_at = Some(started);
                    if engine.is_none() {
                        let mut candidate = factory.create();
                        let surface = shared
                            .surface
                            .lock()
                            .map(|target| *target)
                            .unwrap_or_default();
                        candidate.begin_open(
                            started,
                            shared.logger.lock().ok().and_then(|logger| logger.clone()),
                        );
                        match candidate
                            .set_surface_target(surface)
                            .and_then(|_| candidate.prepare())
                        {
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
                    response,
                } => execute_engine_command(
                    &mut engine,
                    &shared,
                    response,
                    Some(PlaybackEventType::TimeUpdated),
                    move |engine| engine.seek(position_ms),
                ),
                WorkerCommand::SetVolume { value, response } => {
                    execute_engine_command(&mut engine, &shared, response, None, move |engine| {
                        engine.set_volume(value)
                    })
                }
                WorkerCommand::SetSpeed { value, response } => {
                    execute_engine_command(&mut engine, &shared, response, None, move |engine| {
                        engine.set_speed(value)
                    })
                }
                WorkerCommand::SetVideoSizing { mode, response } => {
                    execute_engine_command(&mut engine, &shared, response, None, move |engine| {
                        engine.set_video_sizing(mode)
                    })
                }
                WorkerCommand::SetEqualizer { gains, response } => {
                    // Audio settings failures belong to their popover. They
                    // must not turn otherwise healthy playback into an error.
                    let result = engine
                        .as_mut()
                        .ok_or_else(no_media_error)
                        .and_then(|engine| engine.set_equalizer(gains).map(|()| engine.state()));
                    let _ = response.send(result);
                }
                WorkerCommand::SelectAudioTrack { id, response } => execute_engine_command(
                    &mut engine,
                    &shared,
                    response,
                    Some(PlaybackEventType::TracksChanged),
                    move |engine| engine.select_audio_track(id),
                ),
                WorkerCommand::SelectSubtitleTrack { id, response } => execute_engine_command(
                    &mut engine,
                    &shared,
                    response,
                    Some(PlaybackEventType::TracksChanged),
                    move |engine| engine.select_subtitle_track(id),
                ),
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
                WorkerCommand::Close(response) => {
                    prepared_at = None;
                    let result = stop_engine(&mut engine, &shared);
                    let _ = response.send(result);
                }
                WorkerCommand::Shutdown => {
                    let _ = close_engine(&mut engine, &shared);
                    break;
                }
            },
            Err(RecvTimeoutError::Timeout) => {
                if let Some(engine) = engine
                    .as_mut()
                    .filter(|engine| engine.state().media_id.is_some())
                {
                    match engine.poll() {
                        Ok(Some(event_type)) => {
                            let snapshot = engine.state();
                            publish_snapshot(&shared, snapshot, Some(event_type));
                        }
                        Ok(None) => {}
                        Err(error) => {
                            let mut snapshot = engine.state();
                            snapshot.error = Some(error);
                            publish_snapshot(&shared, snapshot, Some(PlaybackEventType::Error));
                        }
                    }
                }
            }
            Err(RecvTimeoutError::Disconnected) => {
                let _ = close_engine(&mut engine, &shared);
                break;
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
    if shared.generation.load(Ordering::SeqCst) != generation {
        return;
    }

    let mut candidate = match engine.take() {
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
    };

    if shared.generation.load(Ordering::SeqCst) != generation {
        let _ = candidate.close();
        return;
    }

    candidate.begin_open(
        started,
        shared.logger.lock().ok().and_then(|logger| logger.clone()),
    );
    let surface = shared
        .surface
        .lock()
        .map(|target| *target)
        .unwrap_or_default();
    if let Err(error) = candidate.set_surface_target(surface) {
        let snapshot = failed_snapshot(&media, error);
        publish_snapshot(shared, snapshot, Some(PlaybackEventType::Error));
        let _ = candidate.close();
        return;
    }
    match candidate.open_at(&media, position_ms) {
        Ok(()) => {
            if shared.generation.load(Ordering::SeqCst) != generation {
                let _ = candidate.close();
                return;
            }
            shared.log("playback.backend", "native libmpv backend opened the media");
            shared.log(
                "playback.timing",
                &format!(
                    "open_ready_ms={} resume_ms={position_ms}",
                    started.elapsed().as_millis()
                ),
            );
            let snapshot = candidate.state();
            *engine = Some(candidate);
            publish_snapshot(shared, snapshot, Some(PlaybackEventType::Loaded));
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
                if fallback.open_at(&media, position_ms).is_ok() {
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
            let snapshot = engine.state();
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

    let snapshot = idle_snapshot();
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
        let snapshot = idle_snapshot();
        replace_shared_snapshot(shared, snapshot.clone());
        Ok(snapshot)
    } else {
        close_engine(engine, shared)
    }
}

fn replace_shared_snapshot(shared: &Arc<SharedPlaybackState>, snapshot: PlaybackSnapshot) {
    if let Ok(mut current) = shared.snapshot.lock() {
        *current = snapshot;
    }
}

fn publish_snapshot(
    shared: &Arc<SharedPlaybackState>,
    snapshot: PlaybackSnapshot,
    event_type: Option<PlaybackEventType>,
) {
    replace_shared_snapshot(shared, snapshot.clone());
    if let Some(event_type) = event_type {
        let event = event_from_snapshot(event_type, &snapshot);
        let _ = shared.events.send(PlaybackInternalEvent::Playback(event));
    }
}

#[cfg(test)]
mod tests {
    use super::{PlaybackBackendFactory, PlaybackEngine, PlaybackInternalEvent, PlaybackManager};
    use crate::player::fallback::{
        FallbackFactory, FallbackMediaRegistry, WebView2FallbackBackend,
    };
    use crate::player::types::{
        CommandErrorCode, MediaReference, PlaybackEventType, PlaybackSnapshot, PlaybackStatus,
    };
    use std::sync::Arc;
    use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

    #[derive(Default)]
    struct WarmCounts {
        created: std::sync::atomic::AtomicUsize,
        closed: std::sync::atomic::AtomicUsize,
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
            self.inner.play()
        }
        fn pause(&mut self) -> Result<(), super::PlaybackError> {
            self.inner.pause()
        }
        fn seek(&mut self, ms: u64) -> Result<(), super::PlaybackError> {
            self.inner.seek(ms)
        }
        fn set_volume(&mut self, value: f32) -> Result<(), super::PlaybackError> {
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
        fn state(&self) -> PlaybackSnapshot {
            self.inner.state()
        }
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
                PlaybackInternalEvent::Playback(_) | PlaybackInternalEvent::PointerActivity(_) => {}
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
        manager.seek(500).expect("seek should succeed");
        wait_for_event(&events, PlaybackEventType::TimeUpdated);
        manager.pause().expect("pause should succeed");
        wait_for_event(&events, PlaybackEventType::Paused);
        manager
            .select_audio_track(Some(1))
            .expect("audio track selection should succeed");
        wait_for_event(&events, PlaybackEventType::TracksChanged);
        manager
            .select_subtitle_track(Some(2))
            .expect("subtitle track selection should succeed");
        wait_for_event(&events, PlaybackEventType::TracksChanged);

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
        manager.seek(1_000).expect("seek should succeed");
        manager.pause().expect("pause should succeed");
        assert_eq!(manager.set_volume(0.0).unwrap().volume, 0.0);
        assert_eq!(manager.set_volume(100.0).unwrap().volume, 100.0);
        assert_eq!(manager.set_speed(0.5).unwrap().speed, 0.5);
        assert_eq!(manager.set_speed(2.0).unwrap().speed, 2.0);
        assert_eq!(
            manager.select_audio_track(Some(2)).unwrap().audio_track,
            Some(2)
        );
        assert_eq!(
            manager
                .select_subtitle_track(Some(3))
                .unwrap()
                .subtitle_track,
            Some(3)
        );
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
        assert!(manager.set_volume(101.0).is_err());
        assert!(manager.select_audio_track(Some(-1)).is_err());
        assert!(manager.select_subtitle_track(Some(-1)).is_err());
        assert!(manager.select_audio_track(None).is_err());
        let speed_error = manager.set_speed(0.0).expect_err("zero speed must fail");
        assert_eq!(speed_error.code, CommandErrorCode::Playback);
    }

    #[allow(dead_code)]
    struct _FactoryShapeCheck;

    #[allow(dead_code)]
    fn _trait_shape_is_object_safe(
        _factory: &dyn PlaybackBackendFactory,
        _engine: &dyn PlaybackEngine,
        _snapshot: PlaybackSnapshot,
    ) {
    }

    #[allow(dead_code)]
    fn _backend_type_is_named() {
        let _ = WebView2FallbackBackend::new(FallbackMediaRegistry::new());
    }
}
