//! Dynamic libmpv backend for the Windows x64 native surface.
//!
//! libmpv is loaded at runtime so the Rust crate remains buildable on CI and
//! the installer can carry the approved DLL set without linking against a
//! developer machine's PATH. The backend uses mpv's native `wid` video output
//! with D3D11 GPU output; React remains the command/event owner.

use super::engine::{PlaybackBackendFactory, PlaybackEngine};
use super::runtime::NativeRuntimeLocator;
use super::surface::{NativeSurfaceTarget, VideoSizingMode};
use super::types::{
    idle_snapshot, loaded_snapshot, no_media_error, validate_media_file, CommandErrorCode,
    MediaReference, PlaybackError, PlaybackEventType, PlaybackSnapshot, PlaybackStatus,
    PlaybackTrack, PlaybackTrackKind,
};
use std::path::PathBuf;
#[cfg(windows)]
use std::time::Duration;
use std::time::Instant;

#[derive(Clone, Copy, Debug, Default)]
pub struct MpvFactory;

#[derive(Clone, Debug, Default)]
pub struct MpvFactoryWithResource {
    resource_dir: Option<PathBuf>,
}

impl MpvFactory {
    pub fn with_resource_dir(resource_dir: Option<PathBuf>) -> MpvFactoryWithResource {
        MpvFactoryWithResource { resource_dir }
    }
}

impl PlaybackBackendFactory for MpvFactory {
    fn create(&self) -> Box<dyn PlaybackEngine> {
        Box::new(MpvBackend::new())
    }
}

impl PlaybackBackendFactory for MpvFactoryWithResource {
    fn create(&self) -> Box<dyn PlaybackEngine> {
        Box::new(MpvBackend::with_runtime_locator(NativeRuntimeLocator::new(
            self.resource_dir.clone(),
        )))
    }
}

pub struct MpvBackend {
    snapshot: PlaybackSnapshot,
    runtime_locator: NativeRuntimeLocator,
    surface: NativeSurfaceTarget,
    path: Option<String>,
    gpu_validated: bool,
    equalizer_active: bool,
    logger: Option<crate::diagnostics::DiagnosticLogger>,
    open_started: Option<Instant>,
    #[cfg(windows)]
    runtime: Option<MpvRuntime>,
    #[cfg(windows)]
    handle: Option<MpvHandle>,
}

// libmpv is created and consumed by the serialized playback worker. The raw
// handle is never shared concurrently; the Send implementation allows the
// backend trait object to be owned by that worker on Windows.
#[cfg(windows)]
unsafe impl Send for MpvBackend {}

impl MpvBackend {
    pub fn new() -> Self {
        Self::with_runtime_locator(NativeRuntimeLocator::default())
    }

    pub fn with_runtime_locator(runtime_locator: NativeRuntimeLocator) -> Self {
        Self {
            snapshot: idle_snapshot(),
            runtime_locator,
            surface: NativeSurfaceTarget::default(),
            path: None,
            gpu_validated: false,
            equalizer_active: false,
            logger: None,
            open_started: None,
            #[cfg(windows)]
            runtime: None,
            #[cfg(windows)]
            handle: None,
        }
    }

    fn error(&self, message: impl Into<String>) -> PlaybackError {
        let message = message.into();
        match &self.path {
            Some(path) => crate::contracts::CommandError::with_path(
                CommandErrorCode::Playback,
                message,
                path.clone(),
            ),
            None => crate::contracts::CommandError::new(CommandErrorCode::Playback, message),
        }
    }

    fn require_media(&self) -> Result<(), PlaybackError> {
        if self.snapshot.media_id.is_none() {
            return Err(no_media_error());
        }
        Ok(())
    }

    fn log_timing(&self, stage: &str, started: Instant) {
        if let Some(logger) = &self.logger {
            logger.record(
                "playback.timing",
                &format!("{stage}={}", started.elapsed().as_millis()),
            );
        }
    }
}

impl Default for MpvBackend {
    fn default() -> Self {
        Self::new()
    }
}

impl PlaybackEngine for MpvBackend {
    fn set_surface_target(&mut self, target: NativeSurfaceTarget) -> Result<(), PlaybackError> {
        if self.surface.child != 0 && self.surface.child != target.child {
            self.close()?;
        }
        self.surface = target;
        Ok(())
    }

    fn begin_open(
        &mut self,
        started: Instant,
        logger: Option<crate::diagnostics::DiagnosticLogger>,
    ) {
        self.open_started = Some(started);
        self.logger = logger;
    }

    fn reusable(&self) -> bool {
        true
    }

    fn prepare(&mut self) -> Result<(), PlaybackError> {
        #[cfg(windows)]
        {
            if self.handle.is_some() {
                return Ok(());
            }
            if self.surface.child == 0 || !super::surface::is_valid(self.surface.child) {
                return Err(self.error("The native playback rendering surface was not created."));
            }
            let validation_started = Instant::now();
            let runtime_path = self
                .runtime_locator
                .libmpv_path()
                .map_err(|message| self.error(message))?;
            self.log_timing("runtime_validation_ms", validation_started);
            let runtime_started = Instant::now();
            let runtime = MpvRuntime::load(&runtime_path)
                .map_err(|message| self.error(format!("Unable to load libmpv: {message}")))?;
            let handle = runtime
                .create()
                .map_err(|message| self.error(format!("Unable to create libmpv: {message}")))?;
            self.log_timing("runtime_load_ms", runtime_started);
            let init_started = Instant::now();
            let configure_result = (|| {
                runtime.set_option(handle, "terminal", "no")?;
                runtime.set_option(handle, "msg-level", "all=error")?;
                runtime.set_option(handle, "vo", "gpu")?;
                runtime.set_option(handle, "gpu-api", "d3d11")?;
                runtime.set_option(handle, "hwdec", "auto-safe")?;
                // Keep a read-ahead window for high-bitrate local files. This
                // prevents decoder starvation during normal playback and
                // gives seeks room to settle without repeatedly entering a
                // buffering state.
                runtime.set_option(handle, "cache", "yes")?;
                runtime.set_option(handle, "cache-secs", "20")?;
                runtime.set_option(handle, "demuxer-readahead-secs", "20")?;
                runtime.set_option(handle, "demuxer-thread", "yes")?;
                runtime.set_option(handle, "wid", &self.surface.child.to_string())?;
                runtime.set_option(handle, "pause", "yes")?;
                runtime.set_option(handle, "keep-open", "yes")?;
                runtime.set_option(handle, "idle", "yes")?;
                runtime.set_option(handle, "force-window", "yes")?;
                runtime.set_option(handle, "config", "no")?;
                runtime.set_option(handle, "resume-playback", "no")?;
                runtime.set_option(handle, "osc", "no")?;
                runtime.set_option(handle, "input-default-bindings", "no")?;
                runtime.initialize(handle)?;
                runtime.observe(handle, "time-pos", MPV_FORMAT_DOUBLE)?;
                runtime.observe(handle, "duration", MPV_FORMAT_DOUBLE)?;
                runtime.observe(handle, "pause", MPV_FORMAT_FLAG)?;
                runtime.observe(handle, "volume", MPV_FORMAT_DOUBLE)?;
                runtime.observe(handle, "speed", MPV_FORMAT_DOUBLE)?;
                Ok::<(), String>(())
            })();

            if let Err(message) = configure_result {
                runtime.terminate(handle);
                return Err(self.error(message));
            }

            self.log_timing("engine_init_ms", init_started);
            self.runtime = Some(runtime);
            self.handle = Some(handle);
        }
        Ok(())
    }

    fn open(&mut self, media: &MediaReference) -> Result<(), PlaybackError> {
        self.open_at(media, 0)
    }

    fn open_at(&mut self, media: &MediaReference, position_ms: u64) -> Result<(), PlaybackError> {
        let _ = validate_media_file(media)?;
        self.path = Some(media.canonical_path.clone());
        #[cfg(not(windows))]
        {
            return Err(
                self.error("Native libmpv playback is available only in the Windows x64 build.")
            );
        }
        #[cfg(windows)]
        {
            self.prepare()?;
            if self.surface.width > 0 && self.surface.height > 0 {
                super::surface::apply(self.surface).map_err(|message| self.error(message))?;
            }
            let load_started = Instant::now();
            let runtime = self.runtime.as_ref().unwrap();
            let handle = self.handle.unwrap();
            runtime
                .set_property(handle, "pause", "yes")
                .map_err(|message| self.error(message))?;
            // Set before loadfile, and reset for every file. This avoids a
            // decode at zero followed by a separate seek to saved progress.
            runtime
                .set_property(handle, "start", &(position_ms as f64 / 1000.0).to_string())
                .map_err(|message| self.error(message))?;
            runtime
                .load_file(handle, &media.canonical_path)
                .map_err(|message| self.error(message))?;
            Self::wait_for_file_loaded(runtime, handle).map_err(|message| self.error(message))?;
            self.log_timing("file_load_ms", load_started);
            self.snapshot = loaded_snapshot(media);
            self.snapshot.position_ms = position_ms;
            self.snapshot.status = PlaybackStatus::Paused;
            self.snapshot.error = None;
            self.gpu_validated = false;
            // Ignore clicks from a previous file or while this file loaded.
            super::surface::take_clicks(self.surface.child);
            self.refresh_state()?;
            self.refresh_tracks();
            Ok(())
        }
    }

    fn play(&mut self) -> Result<(), PlaybackError> {
        self.require_media()?;
        #[cfg(windows)]
        self.set_property("pause", "no")?;
        self.snapshot.status = PlaybackStatus::Playing;
        self.snapshot.error = None;
        Ok(())
    }

    fn pause(&mut self) -> Result<(), PlaybackError> {
        self.require_media()?;
        #[cfg(windows)]
        self.set_property("pause", "yes")?;
        self.snapshot.status = PlaybackStatus::Paused;
        self.snapshot.error = None;
        Ok(())
    }

    fn seek(&mut self, position_ms: u64) -> Result<(), PlaybackError> {
        self.require_media()?;
        let position_ms = if self.snapshot.duration_ms > 0 {
            position_ms.min(self.snapshot.duration_ms)
        } else {
            position_ms
        };
        #[cfg(windows)]
        self.set_property("time-pos", &(position_ms as f64 / 1000.0).to_string())?;
        self.snapshot.position_ms = position_ms;
        self.snapshot.error = None;
        if self.snapshot.status == PlaybackStatus::Ended {
            self.snapshot.status = PlaybackStatus::Paused;
        }
        Ok(())
    }

    fn set_volume(&mut self, value: f32) -> Result<(), PlaybackError> {
        self.require_media()?;
        #[cfg(windows)]
        self.set_property("volume", &value.to_string())?;
        self.snapshot.volume = value;
        self.snapshot.error = None;
        Ok(())
    }

    fn set_speed(&mut self, value: f32) -> Result<(), PlaybackError> {
        self.require_media()?;
        #[cfg(windows)]
        self.set_property("speed", &value.to_string())?;
        self.snapshot.speed = value;
        self.snapshot.error = None;
        Ok(())
    }

    fn set_video_sizing(&mut self, mode: VideoSizingMode) -> Result<(), PlaybackError> {
        self.require_media()?;
        #[cfg(windows)]
        {
            self.set_property("video-unscaled", "no")?;
            self.set_property("video-zoom", "0")?;
            self.set_property(
                "keepaspect",
                if matches!(mode, VideoSizingMode::Stretch) {
                    "no"
                } else {
                    "yes"
                },
            )?;
            self.set_property(
                "panscan",
                if matches!(mode, VideoSizingMode::Fill) {
                    "1"
                } else {
                    "0"
                },
            )?;
        }
        Ok(())
    }

    fn set_equalizer(&mut self, gains: [f32; 5]) -> Result<(), PlaybackError> {
        self.require_media()?;
        #[cfg(windows)]
        {
            let runtime = self
                .runtime
                .as_ref()
                .ok_or_else(|| self.error("libmpv is not initialized."))?;
            let handle = self
                .handle
                .ok_or_else(|| self.error("libmpv has no active player."))?;
            if gains.iter().all(|gain| *gain == 0.0) {
                if self.equalizer_active {
                    runtime
                        .run_command(handle, &["af", "remove", "@luna-equalizer"])
                        .map_err(|message| self.error(message))?;
                    self.equalizer_active = false;
                }
                return Ok(());
            }
            let filters = [100, 300, 1000, 3000, 10000]
                .iter()
                .zip(gains)
                .map(|(frequency, gain)| format!("equalizer=f={frequency}:t=o:w=1:g={gain}"))
                .collect::<Vec<_>>()
                .join(",");
            // A labeled add replaces only our EQ, preserving other audio filters.
            let filter = format!("@luna-equalizer:lavfi=[{filters}]");
            runtime
                .run_command(handle, &["af", "add", &filter])
                .map_err(|message| self.error(message))?;
            self.equalizer_active = true;
        }
        #[cfg(not(windows))]
        let _ = gains;
        Ok(())
    }

    fn select_audio_track(&mut self, id: Option<i32>) -> Result<(), PlaybackError> {
        self.require_media()?;
        #[cfg(windows)]
        self.set_property(
            "aid",
            id.map_or_else(|| "auto".to_owned(), |id| id.to_string())
                .as_str(),
        )?;
        self.snapshot.audio_track = id;
        self.refresh_tracks();
        Ok(())
    }

    fn select_subtitle_track(&mut self, id: Option<i32>) -> Result<(), PlaybackError> {
        self.require_media()?;
        #[cfg(windows)]
        self.set_property(
            "sid",
            id.map_or_else(|| "no".to_owned(), |id| id.to_string())
                .as_str(),
        )?;
        self.snapshot.subtitle_track = id;
        self.refresh_tracks();
        Ok(())
    }

    fn resize(&mut self, width: u32, height: u32) -> Result<(), PlaybackError> {
        let mut target = self.surface;
        target.width = width;
        target.height = height;
        self.resize_surface(target)
    }

    fn resize_surface(&mut self, target: NativeSurfaceTarget) -> Result<(), PlaybackError> {
        self.surface = target;
        #[cfg(windows)]
        if self.snapshot.media_id.is_some()
            && target.child != 0
            && target.width > 0
            && target.height > 0
        {
            super::surface::apply(target).map_err(|message| self.error(message))?;
        }
        Ok(())
    }

    fn set_fullscreen(&mut self, enabled: bool) -> Result<(), PlaybackError> {
        #[cfg(windows)]
        if self.snapshot.media_id.is_some() && enabled && self.surface.child != 0 {
            super::surface::apply(self.surface).map_err(|message| self.error(message))?;
        }
        if self.snapshot.media_id.is_some() {
            self.snapshot.error = None;
        }
        Ok(())
    }

    fn state(&self) -> PlaybackSnapshot {
        self.snapshot.clone()
    }

    fn poll(&mut self) -> Result<Option<PlaybackEventType>, PlaybackError> {
        self.require_media()?;

        #[cfg(not(windows))]
        {
            return Ok(None);
        }

        #[cfg(windows)]
        {
            // The embedded mpv HWND is disabled for input on Windows. Its
            // parent host queues clicks for this serialized playback worker.
            let clicks = super::surface::take_clicks(self.surface.child);
            if clicks > 0 {
                if let (Some(runtime), Some(handle)) = (self.runtime.as_ref(), self.handle) {
                    for _ in 0..clicks {
                        if runtime.property_string(handle, "eof-reached").as_deref() == Some("yes")
                        {
                            runtime
                                .run_command(handle, &["seek", "0", "absolute+exact"])
                                .map_err(|message| self.error(message))?;
                            runtime
                                .set_property(handle, "pause", "no")
                                .map_err(|message| self.error(message))?;
                        } else {
                            runtime
                                .run_command(handle, &["cycle", "pause"])
                                .map_err(|message| self.error(message))?;
                        }
                    }
                }
            }
            let mut ended = false;
            let mut loaded = false;
            let mut video_reconfigured = false;
            // Property notifications often arrive in a burst. Reading one per
            // 50 ms worker tick makes readiness and end events visibly late.
            if let (Some(runtime), Some(handle)) = (self.runtime.as_ref(), self.handle) {
                for _ in 0..256 {
                    let Some(event) = runtime.poll(handle) else {
                        break;
                    };
                    match event {
                        MPV_EVENT_END_FILE => ended = true,
                        MPV_EVENT_FILE_LOADED => loaded = true,
                        MPV_EVENT_VIDEO_RECONFIG => video_reconfigured = true,
                        MPV_EVENT_PLAYBACK_RESTART => {
                            if let Some(started) = self.open_started.take() {
                                self.log_timing("first_frame_ready_ms", started);
                            }
                        }
                        _ => {}
                    }
                }
            }
            let previous_status = self.snapshot.status;
            let previous_position = self.snapshot.position_ms;
            self.refresh_state()?;

            if ended {
                self.snapshot.status = PlaybackStatus::Ended;
                return Ok(Some(PlaybackEventType::Ended));
            }
            if loaded {
                self.refresh_tracks();
                return Ok(Some(PlaybackEventType::Loaded));
            }
            if video_reconfigured && self.gpu_validated {
                self.refresh_tracks();
                return Ok(Some(PlaybackEventType::Loaded));
            }
            if video_reconfigured && self.snapshot.duration_ms > 0 && !self.gpu_validated {
                return Err(self.error(
                    "libmpv opened the file without a validated D3D11 GPU output surface.",
                ));
            }
            if self.snapshot.status != previous_status {
                return Ok(Some(match self.snapshot.status {
                    PlaybackStatus::Playing => PlaybackEventType::Playing,
                    PlaybackStatus::Paused => PlaybackEventType::Paused,
                    PlaybackStatus::Buffering => PlaybackEventType::Buffering,
                    PlaybackStatus::Ended => PlaybackEventType::Ended,
                    _ => PlaybackEventType::TimeUpdated,
                }));
            }
            if self.snapshot.position_ms != previous_position {
                return Ok(Some(PlaybackEventType::TimeUpdated));
            }
            Ok(None)
        }
    }

    fn stop(&mut self) -> Result<(), PlaybackError> {
        #[cfg(windows)]
        if self.snapshot.media_id.is_some() {
            if let (Some(runtime), Some(handle)) = (self.runtime.as_ref(), self.handle) {
                runtime
                    .set_property(handle, "pause", "yes")
                    .map_err(|message| self.error(message))?;
                runtime
                    .run_command(handle, &["stop"])
                    .map_err(|message| self.error(message))?;
                // The warm engine outlives the controls. A new player view
                // starts flat; its selected curve is reapplied after opening.
                if self.equalizer_active {
                    runtime
                        .run_command(handle, &["af", "remove", "@luna-equalizer"])
                        .map_err(|message| self.error(message))?;
                    self.equalizer_active = false;
                }
            }
        }
        if self.surface.child != 0 {
            super::surface::hide(self.surface.child);
        }
        self.snapshot = idle_snapshot();
        self.path = None;
        self.open_started = None;
        self.gpu_validated = false;
        Ok(())
    }

    fn close(&mut self) -> Result<(), PlaybackError> {
        #[cfg(windows)]
        if let (Some(runtime), Some(handle)) = (self.runtime.take(), self.handle.take()) {
            runtime.terminate(handle);
        }
        self.equalizer_active = false;
        if self.surface.child != 0 {
            super::surface::hide(self.surface.child);
        }
        self.snapshot = idle_snapshot();
        self.path = None;
        self.surface = NativeSurfaceTarget::default();
        self.gpu_validated = false;
        self.open_started = None;
        Ok(())
    }
}

#[cfg(windows)]
impl MpvBackend {
    fn wait_for_file_loaded(runtime: &MpvRuntime, handle: MpvHandle) -> Result<(), String> {
        const OPEN_TIMEOUT: Duration = Duration::from_secs(30);
        let deadline = Instant::now() + OPEN_TIMEOUT;
        let mut started = false;

        loop {
            if Instant::now() >= deadline {
                return Err("libmpv did not finish loading the media in time.".to_owned());
            }
            match runtime.wait_event(handle, 0.1) {
                // A reused player can still have END_FILE queued for the old
                // file. Only events after this load's START_FILE belong to it.
                Some(MPV_EVENT_START_FILE) => started = true,
                Some(MPV_EVENT_FILE_LOADED) if started => return Ok(()),
                Some(MPV_EVENT_END_FILE) if started => {
                    return Err("libmpv ended the media before it finished loading.".to_owned())
                }
                Some(_) => {}
                None if Instant::now() >= deadline => {
                    return Err("libmpv did not finish loading the media in time.".to_owned())
                }
                None => {}
            }
        }
    }

    fn set_property(&mut self, name: &str, value: &str) -> Result<(), PlaybackError> {
        let runtime = self
            .runtime
            .as_ref()
            .ok_or_else(|| self.error("libmpv is not initialized."))?;
        let handle = self
            .handle
            .ok_or_else(|| self.error("libmpv has no active player."))?;
        runtime
            .set_property(handle, name, value)
            .map_err(|message| self.error(message))
    }

    fn refresh_state(&mut self) -> Result<(), PlaybackError> {
        let (Some(runtime), Some(handle)) = (self.runtime.as_ref(), self.handle) else {
            return Ok(());
        };
        if let Some(value) = runtime.property_f64(handle, "duration") {
            if value.is_finite() && value >= 0.0 {
                self.snapshot.duration_ms = (value * 1000.0).round() as u64;
            }
        }
        if let Some(value) = runtime.property_f64(handle, "time-pos") {
            if value.is_finite() && value >= 0.0 {
                self.snapshot.position_ms = (value * 1000.0).round() as u64;
            }
        }
        if let Some(value) = runtime.property_f64(handle, "volume") {
            if value.is_finite() {
                self.snapshot.volume = value.clamp(0.0, 100.0) as f32;
            }
        }
        if let Some(value) = runtime.property_f64(handle, "speed") {
            if value.is_finite() {
                self.snapshot.speed = value.clamp(0.25, 4.0) as f32;
            }
        }
        let paused = runtime.property_string(handle, "pause").as_deref() == Some("yes");
        let paused_for_cache = runtime
            .property_string(handle, "paused-for-cache")
            .as_deref()
            == Some("yes");
        let ended = runtime.property_string(handle, "eof-reached").as_deref() == Some("yes");
        if ended {
            self.snapshot.status = PlaybackStatus::Ended;
        } else if paused_for_cache {
            self.snapshot.status = PlaybackStatus::Buffering;
        } else if paused {
            self.snapshot.status = PlaybackStatus::Paused;
        } else if self.snapshot.status != PlaybackStatus::Loading {
            self.snapshot.status = PlaybackStatus::Playing;
        }

        let current_vo = runtime.property_string(handle, "current-vo");
        self.gpu_validated = current_vo
            .as_deref()
            .is_some_and(|value| value == "gpu" || value == "gpu-next");
        Ok(())
    }

    fn refresh_tracks(&mut self) {
        let (Some(runtime), Some(handle)) = (self.runtime.as_ref(), self.handle) else {
            return;
        };
        let count = runtime
            .property_string(handle, "track-list/count")
            .and_then(|value| value.parse::<usize>().ok())
            .unwrap_or(0)
            .min(64);
        let mut audio_tracks = Vec::new();
        let mut subtitle_tracks = Vec::new();
        for index in 0..count {
            let prefix = format!("track-list/{index}");
            let kind = runtime.property_string(handle, &format!("{prefix}/type"));
            let Some(kind) = kind else { continue };
            let id = runtime
                .property_string(handle, &format!("{prefix}/id"))
                .and_then(|value| value.parse::<i32>().ok())
                .unwrap_or(0);
            if id <= 0 {
                continue;
            }
            let label = runtime
                .property_string(handle, &format!("{prefix}/title"))
                .filter(|value| !value.is_empty())
                .unwrap_or_else(|| format!("Track {id}"));
            let language = runtime.property_string(handle, &format!("{prefix}/lang"));
            let codec = runtime.property_string(handle, &format!("{prefix}/codec"));
            let selected = runtime
                .property_string(handle, &format!("{prefix}/selected"))
                .as_deref()
                == Some("yes");
            let external = runtime
                .property_string(handle, &format!("{prefix}/external"))
                .as_deref()
                == Some("yes");
            let track = PlaybackTrack {
                id,
                kind: if kind == "audio" {
                    PlaybackTrackKind::Audio
                } else if kind == "sub" {
                    PlaybackTrackKind::Subtitle
                } else {
                    continue;
                },
                label,
                language,
                codec,
                selected,
                external,
            };
            match track.kind {
                PlaybackTrackKind::Audio => audio_tracks.push(track),
                PlaybackTrackKind::Subtitle => subtitle_tracks.push(track),
            }
        }
        self.snapshot.audio_track = audio_tracks
            .iter()
            .find(|track| track.selected)
            .map(|track| track.id);
        self.snapshot.subtitle_track = subtitle_tracks
            .iter()
            .find(|track| track.selected)
            .map(|track| track.id);
        self.snapshot.audio_tracks = audio_tracks;
        self.snapshot.subtitle_tracks = subtitle_tracks;
    }
}

#[cfg(not(windows))]
impl MpvBackend {
    fn refresh_tracks(&mut self) {}
}

#[cfg(windows)]
const MPV_FORMAT_FLAG: i32 = 3;
#[cfg(windows)]
const MPV_FORMAT_DOUBLE: i32 = 5;
#[cfg(windows)]
const MPV_EVENT_FILE_LOADED: i32 = 8;
#[cfg(windows)]
const MPV_EVENT_START_FILE: i32 = 6;
#[cfg(windows)]
const MPV_EVENT_PLAYBACK_RESTART: i32 = 21;
#[cfg(windows)]
const MPV_EVENT_END_FILE: i32 = 7;
#[cfg(windows)]
const MPV_EVENT_VIDEO_RECONFIG: i32 = 17;

#[cfg(windows)]
type MpvHandle = *mut std::ffi::c_void;

#[cfg(windows)]
#[repr(C)]
struct MpvEvent {
    event_id: i32,
    error: i32,
    reply_userdata: u64,
    data: *mut std::ffi::c_void,
}

#[cfg(windows)]
type MpvCreate = unsafe extern "C" fn() -> MpvHandle;
#[cfg(windows)]
type MpvSetOptionString = unsafe extern "C" fn(MpvHandle, *const i8, *const i8) -> i32;
#[cfg(windows)]
type MpvInitialize = unsafe extern "C" fn(MpvHandle) -> i32;
#[cfg(windows)]
type MpvCommand = unsafe extern "C" fn(MpvHandle, *const *const i8) -> i32;
#[cfg(windows)]
type MpvSetPropertyString = unsafe extern "C" fn(MpvHandle, *const i8, *const i8) -> i32;
#[cfg(windows)]
type MpvGetPropertyString = unsafe extern "C" fn(MpvHandle, *const i8) -> *mut i8;
#[cfg(windows)]
type MpvObserveProperty = unsafe extern "C" fn(MpvHandle, u64, *const i8, i32) -> i32;
#[cfg(windows)]
type MpvWaitEvent = unsafe extern "C" fn(MpvHandle, f64) -> *const MpvEvent;
#[cfg(windows)]
type MpvFree = unsafe extern "C" fn(*mut std::ffi::c_void);
#[cfg(windows)]
type MpvTerminateDestroy = unsafe extern "C" fn(MpvHandle);

#[cfg(windows)]
struct MpvRuntime {
    module: *mut std::ffi::c_void,
    create: MpvCreate,
    set_option_string: MpvSetOptionString,
    initialize: MpvInitialize,
    command: MpvCommand,
    set_property_string: MpvSetPropertyString,
    get_property_string: MpvGetPropertyString,
    observe_property: MpvObserveProperty,
    wait_event: MpvWaitEvent,
    free: MpvFree,
    terminate_destroy: MpvTerminateDestroy,
}

#[cfg(windows)]
unsafe impl Send for MpvRuntime {}

#[cfg(windows)]
impl MpvRuntime {
    fn load(path: &std::path::Path) -> Result<Self, String> {
        use std::ffi::c_void;
        let absolute = path
            .canonicalize()
            .map_err(|error| format!("Unable to resolve {}: {error}", path.display()))?;
        let wide: Vec<u16> = absolute
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        // Resolve transitive FFmpeg DLLs beside libmpv, never through the working
        // directory or global PATH. The runtime manifest has verified this set.
        const LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR: u32 = 0x00000100;
        const LOAD_LIBRARY_SEARCH_DEFAULT_DIRS: u32 = 0x00001000;
        let module = unsafe {
            LoadLibraryExW(
                wide.as_ptr(),
                std::ptr::null_mut(),
                LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_DEFAULT_DIRS,
            )
        };
        if module.is_null() {
            return Err(format!(
                "Windows could not load {}: {}.",
                path.display(),
                std::io::Error::last_os_error()
            ));
        }

        macro_rules! symbol {
            ($name:literal, $type:ty) => {{
                let name = concat!($name, "\0");
                let address = unsafe { GetProcAddress(module, name.as_ptr() as *const u8) };
                if address.is_null() {
                    unsafe { FreeLibrary(module) };
                    return Err(format!("libmpv is missing export {}.", $name));
                }
                unsafe { std::mem::transmute::<*mut c_void, $type>(address) }
            }};
        }

        Ok(Self {
            module,
            create: symbol!("mpv_create", MpvCreate),
            set_option_string: symbol!("mpv_set_option_string", MpvSetOptionString),
            initialize: symbol!("mpv_initialize", MpvInitialize),
            command: symbol!("mpv_command", MpvCommand),
            set_property_string: symbol!("mpv_set_property_string", MpvSetPropertyString),
            get_property_string: symbol!("mpv_get_property_string", MpvGetPropertyString),
            observe_property: symbol!("mpv_observe_property", MpvObserveProperty),
            wait_event: symbol!("mpv_wait_event", MpvWaitEvent),
            free: symbol!("mpv_free", MpvFree),
            terminate_destroy: symbol!("mpv_terminate_destroy", MpvTerminateDestroy),
        })
    }

    fn create(&self) -> Result<MpvHandle, String> {
        let handle = unsafe { (self.create)() };
        if handle.is_null() {
            Err("mpv_create returned a null handle.".into())
        } else {
            Ok(handle)
        }
    }

    fn set_option(&self, handle: MpvHandle, name: &str, value: &str) -> Result<(), String> {
        let name =
            std::ffi::CString::new(name).map_err(|_| "Invalid libmpv option name.".to_owned())?;
        let value =
            std::ffi::CString::new(value).map_err(|_| "Invalid libmpv option value.".to_owned())?;
        let result = unsafe { (self.set_option_string)(handle, name.as_ptr(), value.as_ptr()) };
        if result < 0 {
            Err(format!("mpv option {name:?} failed with code {result}."))
        } else {
            Ok(())
        }
    }

    fn initialize(&self, handle: MpvHandle) -> Result<(), String> {
        let result = unsafe { (self.initialize)(handle) };
        if result < 0 {
            Err(format!("mpv_initialize failed with code {result}."))
        } else {
            Ok(())
        }
    }

    fn observe(&self, handle: MpvHandle, name: &str, format: i32) -> Result<(), String> {
        let name =
            std::ffi::CString::new(name).map_err(|_| "Invalid observed property.".to_owned())?;
        let result = unsafe { (self.observe_property)(handle, 1, name.as_ptr(), format) };
        if result < 0 {
            Err(format!(
                "mpv_observe_property failed for {name:?} with code {result}."
            ))
        } else {
            Ok(())
        }
    }

    fn load_file(&self, handle: MpvHandle, path: &str) -> Result<(), String> {
        let command =
            std::ffi::CString::new("loadfile").map_err(|_| "Invalid command.".to_owned())?;
        let path = std::ffi::CString::new(path)
            .map_err(|_| "The media path contains a NUL byte.".to_owned())?;
        let replace = std::ffi::CString::new("replace").unwrap();
        let args = [
            command.as_ptr(),
            path.as_ptr(),
            replace.as_ptr(),
            std::ptr::null(),
        ];
        let result = unsafe { (self.command)(handle, args.as_ptr()) };
        if result < 0 {
            Err(format!("mpv could not open the media (code {result})."))
        } else {
            Ok(())
        }
    }

    fn run_command(&self, handle: MpvHandle, args: &[&str]) -> Result<(), String> {
        let strings = args
            .iter()
            .map(|arg| std::ffi::CString::new(*arg))
            .collect::<Result<Vec<_>, _>>()
            .map_err(|_| "The mpv command contains a NUL byte.".to_owned())?;
        let mut pointers: Vec<_> = strings.iter().map(|arg| arg.as_ptr()).collect();
        pointers.push(std::ptr::null());
        let result = unsafe { (self.command)(handle, pointers.as_ptr()) };
        if result < 0 {
            Err(format!(
                "mpv command {:?} failed with code {result}.",
                args.first()
            ))
        } else {
            Ok(())
        }
    }

    fn set_property(&self, handle: MpvHandle, name: &str, value: &str) -> Result<(), String> {
        let name = std::ffi::CString::new(name).map_err(|_| "Invalid property name.".to_owned())?;
        let value =
            std::ffi::CString::new(value).map_err(|_| "Invalid property value.".to_owned())?;
        let result = unsafe { (self.set_property_string)(handle, name.as_ptr(), value.as_ptr()) };
        if result < 0 {
            Err(format!("mpv property update failed with code {result}."))
        } else {
            Ok(())
        }
    }

    fn property_string(&self, handle: MpvHandle, name: &str) -> Option<String> {
        let name = std::ffi::CString::new(name).ok()?;
        let value = unsafe { (self.get_property_string)(handle, name.as_ptr()) };
        if value.is_null() {
            return None;
        }
        let text = unsafe { std::ffi::CStr::from_ptr(value) }
            .to_string_lossy()
            .into_owned();
        unsafe { (self.free)(value as *mut std::ffi::c_void) };
        Some(text)
    }

    fn property_f64(&self, handle: MpvHandle, name: &str) -> Option<f64> {
        self.property_string(handle, name)?.parse().ok()
    }

    fn wait_event(&self, handle: MpvHandle, timeout_seconds: f64) -> Option<i32> {
        let event = unsafe { (self.wait_event)(handle, timeout_seconds) };
        if event.is_null() {
            return None;
        }
        let event = unsafe { &*event };
        if event.event_id == 0 {
            None
        } else {
            Some(event.event_id)
        }
    }

    fn poll(&self, handle: MpvHandle) -> Option<i32> {
        self.wait_event(handle, 0.0)
    }

    fn terminate(self, handle: MpvHandle) {
        unsafe { (self.terminate_destroy)(handle) };
    }
}

#[cfg(windows)]
impl Drop for MpvRuntime {
    fn drop(&mut self) {
        unsafe {
            FreeLibrary(self.module);
        }
    }
}

#[cfg(windows)]
#[link(name = "kernel32")]
extern "system" {
    fn LoadLibraryExW(
        name: *const u16,
        file: *mut std::ffi::c_void,
        flags: u32,
    ) -> *mut std::ffi::c_void;
    fn GetProcAddress(module: *mut std::ffi::c_void, name: *const u8) -> *mut std::ffi::c_void;
    fn FreeLibrary(module: *mut std::ffi::c_void) -> i32;
}

#[cfg(windows)]
use std::os::windows::ffi::OsStrExt;

#[cfg(all(test, windows))]
mod startup_tests {
    use super::*;
    use std::os::windows::process::CommandExt;

    /// Exercises the bundled decoder without opening a desktop window. Run
    /// explicitly on Windows with the provisioned libmpv and FFmpeg runtimes.
    /// Set LUNA_TEST_FFMPEG to a full FFmpeg build for fixture generation;
    /// production core packages intentionally omit the H.264 encoder.
    #[test]
    #[ignore = "requires bundled Windows libmpv and FFmpeg"]
    fn real_runtime_resumes_and_reopens_without_reinitializing() {
        let resources = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources");
        let path = std::env::temp_dir().join(format!("luna-startup-{}.mp4", uuid::Uuid::new_v4()));
        let fixture_ffmpeg = std::env::var_os("LUNA_TEST_FFMPEG")
            .map(PathBuf::from)
            .unwrap_or_else(|| resources.join("media-tools/ffmpeg.exe"));
        let output = std::process::Command::new(fixture_ffmpeg)
            .creation_flags(0x08000000)
            .args([
                "-hide_banner",
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                "color=c=blue:s=160x90:r=24",
                "-t",
                "30",
                "-c:v",
                "libx264",
                "-preset",
                "ultrafast",
                "-g",
                "48",
                "-pix_fmt",
                "yuv420p",
            ])
            .arg(&path)
            .output()
            .expect("FFmpeg must generate the seek fixture");
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        let dll = NativeRuntimeLocator::new(Some(resources))
            .libmpv_path()
            .unwrap();
        let runtime = MpvRuntime::load(&dll).unwrap();
        let handle = runtime.create().unwrap();
        let result = (|| -> Result<(), String> {
            for (key, value) in [
                ("config", "no"),
                ("vo", "null"),
                ("ao", "null"),
                ("pause", "yes"),
                ("idle", "yes"),
                ("keep-open", "yes"),
                ("resume-playback", "no"),
                ("terminal", "no"),
            ] {
                runtime.set_option(handle, key, value)?;
            }
            runtime.initialize(handle)?;
            for target in [12.0, 0.0, 5.25, 22.0] {
                let started = Instant::now();
                runtime.set_property(handle, "pause", "yes")?;
                runtime.set_property(handle, "start", &target.to_string())?;
                runtime.load_file(handle, &path.to_string_lossy())?;
                MpvBackend::wait_for_file_loaded(&runtime, handle)?;
                let deadline = Instant::now() + Duration::from_secs(5);
                loop {
                    if runtime.wait_event(handle, 0.05) == Some(MPV_EVENT_PLAYBACK_RESTART) {
                        break;
                    }
                    if Instant::now() > deadline {
                        return Err("No first frame after initial seek".into());
                    }
                }
                let actual = runtime
                    .property_f64(handle, "time-pos")
                    .ok_or("No resumed position")?;
                if (actual - target).abs() > 0.1 {
                    return Err(format!(
                        "Requested {target}s but decoder started at {actual}s"
                    ));
                }
                eprintln!(
                    "resume_s={target} first_frame_ready_ms={}",
                    started.elapsed().as_millis()
                );
                runtime.set_property(handle, "pause", "no")?;
                runtime.run_command(handle, &["stop"])?;
                // Deliberately do not drain END_FILE: the next open must
                // distinguish old-file events from its own startup events.
            }
            Ok(())
        })();
        runtime.terminate(handle);
        let _ = std::fs::remove_file(path);
        result.unwrap();
    }
}
