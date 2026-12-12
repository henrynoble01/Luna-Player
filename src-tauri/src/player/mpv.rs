//! Dynamic libmpv backend for the Windows x64 native surface.
//!
//! libmpv is loaded at runtime so the Rust crate remains buildable on CI and
//! the installer can carry the approved DLL set without linking against a
//! developer machine's PATH. The backend uses mpv's native `wid` video output
//! with D3D11 GPU output; React remains the command/event owner.

#[cfg(windows)]
use super::engine::PlaybackSkipFeedback;
use super::engine::{PlaybackBackendFactory, PlaybackEngine};
use super::runtime::NativeRuntimeLocator;
use super::subtitles::{self, SubtitleFile};
use super::surface::{NativeSurfaceTarget, VideoSizingMode};
use super::types::{
    idle_snapshot, loaded_snapshot, no_media_error, validate_media_file, CommandErrorCode,
    EffectiveUpscaleProfile, MediaReference, PlaybackError, PlaybackEventType, PlaybackSnapshot,
    PlaybackStatus, PlaybackTrack, PlaybackTrackKind, PlaybackUpscaleState, UpscaleStatusCode,
    VideoUpscalePreset,
};
use super::upscale::{self, AutoMonitor, TargetUpscaleProfile, UpscaleProfileConfig};
use crate::diagnostics::PlaybackStartupTrace;
use std::collections::HashMap;
use std::path::PathBuf;
use std::time::{Duration, Instant};

#[cfg(windows)]
const FEEDBACK_OVERLAY_ID: &str = "1";
#[cfg(windows)]
const SKIP_DURATION: Duration = Duration::from_millis(650);
#[cfg(windows)]
const SIZING_FEEDBACK_DURATION: Duration = Duration::from_millis(900);
#[cfg(windows)]
const FEEDBACK_FRAME_INTERVAL: Duration = Duration::from_millis(16);
#[cfg(windows)]
const FILE_OPEN_TIMEOUT: Duration = Duration::from_secs(30);
const PLAYBACK_POLL_INTERVAL: Duration = Duration::from_millis(16);
// Drain status/input promptly, but send at most one clock sample per two ticks.
#[cfg(windows)]
const PROGRESS_INTERVAL: Duration = Duration::from_millis(32);

#[cfg(windows)]
enum ResumeSubtitleSelection {
    Pending,
    Waiting(u64),
}

#[cfg(windows)]
#[derive(Clone, Copy)]
enum FeedbackLabel {
    Skip(i16),
    Sizing(VideoSizingMode),
}

#[cfg(windows)]
struct FeedbackOverlay {
    label: FeedbackLabel,
    animate: bool,
    started_at: Instant,
    drawn_at: Option<Instant>,
}

#[cfg(windows)]
impl FeedbackOverlay {
    fn new(label: FeedbackLabel, animate: bool) -> Self {
        Self {
            label,
            animate,
            started_at: Instant::now(),
            drawn_at: None,
        }
    }
}

#[derive(Clone, Copy, Debug, Default)]
pub struct MpvFactory;

#[derive(Clone, Debug, Default)]
pub struct MpvFactoryWithResource {
    resource_dir: Option<PathBuf>,
    cache_dir: Option<PathBuf>,
}

impl MpvFactory {
    pub fn with_paths(
        resource_dir: Option<PathBuf>,
        cache_dir: Option<PathBuf>,
    ) -> MpvFactoryWithResource {
        MpvFactoryWithResource {
            resource_dir,
            cache_dir,
        }
    }
}

impl PlaybackBackendFactory for MpvFactory {
    fn create(&self) -> Box<dyn PlaybackEngine> {
        Box::new(MpvBackend::new())
    }
}

impl PlaybackBackendFactory for MpvFactoryWithResource {
    fn create(&self) -> Box<dyn PlaybackEngine> {
        Box::new(MpvBackend::with_runtime_locator_and_cache(
            NativeRuntimeLocator::new(self.resource_dir.clone()),
            self.cache_dir.clone(),
        ))
    }
}

pub struct MpvBackend {
    snapshot: PlaybackSnapshot,
    runtime_locator: NativeRuntimeLocator,
    cache_dir: Option<PathBuf>,
    surface: NativeSurfaceTarget,
    path: Option<String>,
    gpu_validated: bool,
    equalizer_active: bool,
    audio_cleanup_active: bool,
    subtitle_preference: String,
    subtitle_bottom_inset: f64,
    subtitle_transition: Option<subtitles::PositionTransition>,
    subtitle_frame_at: Option<Instant>,
    #[cfg(windows)]
    feedback_overlay: Option<FeedbackOverlay>,
    external_subtitles: HashMap<PathBuf, SubtitleFile>,
    #[cfg(windows)]
    resume_subtitle_selection: Option<ResumeSubtitleSelection>,
    #[cfg(windows)]
    subtitle_reply_id: u64,
    startup_trace: PlaybackStartupTrace,
    open_started: Option<Instant>,
    #[cfg(windows)]
    last_progress: Option<Instant>,
    requested_upscale: VideoUpscalePreset,
    baseline_upscale: Option<UpscaleProfileConfig>,
    applied_upscale: Option<UpscaleProfileConfig>,
    auto_monitor: AutoMonitor,
    upscale_reconfigured_pending: bool,
    upscale_session_latched: bool,
    upscale_state_current: PlaybackUpscaleState,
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
        Self::with_runtime_locator_and_cache(runtime_locator, None)
    }

    pub fn with_runtime_locator_and_cache(
        runtime_locator: NativeRuntimeLocator,
        cache_dir: Option<PathBuf>,
    ) -> Self {
        Self {
            snapshot: idle_snapshot(),
            runtime_locator,
            cache_dir,
            surface: NativeSurfaceTarget::default(),
            path: None,
            gpu_validated: false,
            equalizer_active: false,
            audio_cleanup_active: false,
            subtitle_preference: "auto".into(),
            subtitle_bottom_inset: 0.0,
            subtitle_transition: None,
            subtitle_frame_at: None,
            #[cfg(windows)]
            feedback_overlay: None,
            external_subtitles: HashMap::new(),
            #[cfg(windows)]
            resume_subtitle_selection: None,
            #[cfg(windows)]
            subtitle_reply_id: 0,
            startup_trace: PlaybackStartupTrace::default(),
            open_started: None,
            #[cfg(windows)]
            last_progress: None,
            requested_upscale: VideoUpscalePreset::Off,
            baseline_upscale: None,
            applied_upscale: None,
            auto_monitor: AutoMonitor::new(),
            upscale_reconfigured_pending: false,
            upscale_session_latched: false,
            upscale_state_current: PlaybackUpscaleState {
                requested_preset: VideoUpscalePreset::Off,
                effective_profile: EffectiveUpscaleProfile::Off,
                status: UpscaleStatusCode::Off,
                reason: "Enhancement off.".into(),
                error: None,
                revision: 0,
            },
            #[cfg(windows)]
            runtime: None,
            #[cfg(windows)]
            handle: None,
        }
    }

    fn apply_subtitle_inset(&mut self, inset: f64) -> Result<(), PlaybackError> {
        #[cfg(windows)]
        if self.runtime.is_some() {
            // Move normal ASS dialogue without replacing its fonts or styling.
            self.set_property("sub-pos", &(100.0 * (1.0 - inset)).to_string())?;
        }
        self.subtitle_bottom_inset = inset;
        Ok(())
    }

    fn advance_subtitle_animation(&mut self, now: Instant) -> Result<(), PlaybackError> {
        let Some(transition) = &self.subtitle_transition else {
            return Ok(());
        };
        let (inset, finished) = transition.sample(now);
        if !finished
            && self.subtitle_frame_at.is_some_and(|last| {
                now.saturating_duration_since(last) < subtitles::POSITION_FRAME_INTERVAL
            })
        {
            return Ok(());
        }
        if (inset - self.subtitle_bottom_inset).abs() > f64::EPSILON {
            self.apply_subtitle_inset(inset)?;
        }
        self.subtitle_frame_at = Some(now);
        if finished {
            self.subtitle_transition = None;
            self.subtitle_frame_at = None;
        }
        Ok(())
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
        if let Some(logger) = &self.startup_trace.logger {
            logger.record(
                "playback.timing",
                &format!("{stage}={}", started.elapsed().as_millis()),
            );
        }
    }

    fn log_upscale(&self, message: &str) {
        if let Some(logger) = &self.startup_trace.logger {
            logger.record("playback.upscale", message);
        }
    }

    fn set_upscale_state(
        &mut self,
        effective_profile: EffectiveUpscaleProfile,
        status: UpscaleStatusCode,
        reason: String,
        error: Option<String>,
    ) {
        let changed = self.upscale_state_current.requested_preset != self.requested_upscale
            || self.upscale_state_current.effective_profile != effective_profile
            || self.upscale_state_current.status != status
            || self.upscale_state_current.reason != reason
            || self.upscale_state_current.error != error;
        if changed {
            self.upscale_state_current = PlaybackUpscaleState {
                requested_preset: self.requested_upscale,
                effective_profile,
                status,
                reason,
                error,
                revision: self.upscale_state_current.revision.saturating_add(1),
            };
        }
        if self.snapshot.media_id.is_some() {
            self.snapshot.upscale_state = Some(self.upscale_state_current.clone());
        } else {
            self.snapshot.upscale_state = None;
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

    fn begin_open(&mut self, started: Instant, trace: PlaybackStartupTrace) {
        self.open_started = Some(started);
        self.startup_trace = trace;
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
                runtime.set_option(handle, "volume-max", &super::engine::MAX_VOLUME.to_string())?;
                runtime.set_option(handle, "keep-open", "yes")?;
                runtime.set_option(handle, "idle", "yes")?;
                runtime.set_option(handle, "force-window", "yes")?;
                runtime.set_option(handle, "config", "no")?;
                runtime.set_option(handle, "sub-auto", "exact")?;
                runtime.set_option(handle, "sub-auto-exts", subtitles::EXTENSIONS)?;
                runtime.set_option(handle, "sub-file-paths", "")?;
                runtime.set_option(
                    handle,
                    "sub-pos",
                    &(100.0 * (1.0 - self.subtitle_bottom_inset)).to_string(),
                )?;
                runtime.set_option(handle, "resume-playback", "no")?;
                runtime.set_option(handle, "osc", "no")?;
                runtime.set_option(handle, "input-default-bindings", "no")?;
                match upscale::prepare_shader_cache_dir(self.cache_dir.as_deref()) {
                    Ok(Some(cache_dir)) => {
                        if let Err(error) = runtime.set_option(
                            handle,
                            "gpu-shader-cache-dir",
                            &cache_dir.to_string_lossy(),
                        ) {
                            self.log_upscale(&format!("shader_cache_option_failed={error}"));
                        }
                    }
                    Ok(None) => {}
                    Err(error) => {
                        self.log_upscale(&format!("shader_cache_unwritable={error}"));
                    }
                }
                runtime.initialize(handle)?;
                runtime.observe_playback(handle)?;
                Ok::<(), String>(())
            })();

            if let Err(message) = configure_result {
                runtime.terminate(handle);
                return Err(self.error(message));
            }

            let baseline = Self::capture_upscale_baseline(&runtime, handle);
            self.baseline_upscale = Some(baseline.clone());
            self.applied_upscale = Some(baseline);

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
        let trace = self.startup_trace.clone();
        let _ = trace.step("validate_file", || validate_media_file(media))?;
        self.external_subtitles.clear();
        self.subtitle_preference = "auto".into();
        self.path = Some(media.canonical_path.clone());
        #[cfg(not(windows))]
        {
            return Err(
                self.error("Native libmpv playback is available only in the Windows x64 build.")
            );
        }
        #[cfg(windows)]
        {
            trace.step("prepare_native", || self.prepare())?;
            if self.surface.width > 0 && self.surface.height > 0 {
                trace
                    .step("apply_surface", || super::surface::apply(self.surface))
                    .map_err(|message| self.error(message))?;
            }
            let load_started = Instant::now();
            let resuming = position_ms > 0;
            self.resume_subtitle_selection = None;
            let runtime = self.runtime.as_ref().unwrap();
            let handle = self.handle.unwrap();
            trace
                .step("reset_subtitle_selection", || {
                    // Discover tracks as usual, but keep subtitle decoding
                    // out of the initial seek to saved progress.
                    runtime.set_property(handle, "sid", if resuming { "no" } else { "auto" })
                })
                .map_err(|message| self.error(message))?;
            trace
                .step("pause_before_load", || {
                    runtime.set_property(handle, "pause", "yes")
                })
                .map_err(|message| self.error(message))?;
            // Set before loadfile, and reset for every file. This avoids a
            // decode at zero followed by a separate seek to saved progress.
            trace
                .step("set_start_position", || {
                    runtime.set_property(
                        handle,
                        "start",
                        &(position_ms as f64 / 1000.0).to_string(),
                    )
                })
                .map_err(|message| self.error(message))?;
            trace
                .step("loadfile", || {
                    runtime.load_file(handle, &media.canonical_path)
                })
                .map_err(|message| self.error(message))?;
            trace
                .step("wait_file_loaded", || {
                    Self::wait_for_file_loaded(runtime, handle, load_started + FILE_OPEN_TIMEOUT)
                })
                .map_err(|message| self.error(message))?;
            self.log_timing("file_load_ms", load_started);
            let video_reconfigured = if resuming {
                trace
                    .step("wait_resume_frame", || {
                        Self::wait_for_resume_frame(
                            runtime,
                            handle,
                            load_started + FILE_OPEN_TIMEOUT,
                        )
                    })
                    .map_err(|message| self.error(message))?
            } else {
                false
            };
            let actual_path = trace
                .step("read_opened_path", || {
                    runtime.property_string(handle, "path")
                })
                .ok_or_else(|| self.error("libmpv did not report the opened file."))?;
            trace.step("verify_opened_path", || {
                let requested_file = std::fs::canonicalize(&media.canonical_path)
                    .map_err(|_| self.error("The requested video is no longer available."))?;
                if std::fs::canonicalize(&actual_path).ok().as_ref() != Some(&requested_file) {
                    return Err(
                        self.error("libmpv opened a different video than the selected file.")
                    );
                }
                Ok(())
            })?;
            if resuming {
                self.record_first_frame();
                self.resume_subtitle_selection = Some(ResumeSubtitleSelection::Pending);
            }
            self.snapshot = loaded_snapshot(media);
            self.last_progress = None;
            self.snapshot.position_ms = position_ms;
            self.snapshot.status = PlaybackStatus::Paused;
            self.snapshot.error = None;
            self.gpu_validated = false;
            self.auto_monitor.reset_session();
            self.upscale_session_latched = false;
            self.upscale_reconfigured_pending = false;
            // Ignore clicks from a previous file or while this file loaded.
            trace.step("clear_surface_input", || {
                super::surface::clear_pointer_presses(self.surface.child);
                super::surface::clear_wheel(self.surface.child);
            });
            trace.step("read_initial_state", || self.refresh_state(&trace))?;
            if video_reconfigured
                && self.surface.child != 0
                && self.snapshot.duration_ms > 0
                && !self.gpu_validated
            {
                return Err(self.invalid_video_output());
            }
            trace.step("read_tracks", || self.refresh_tracks());
            trace.step("evaluate_upscaling", || self.evaluate_upscale(true));
            Ok(())
        }
    }

    fn play(&mut self) -> Result<(), PlaybackError> {
        self.require_media()?;
        #[cfg(windows)]
        {
            self.set_property("pause", "no")?;
            self.last_progress = None;
            self.queue_resume_subtitle_selection();
        }
        self.snapshot.status = PlaybackStatus::Playing;
        self.snapshot.error = None;
        Ok(())
    }

    fn pause(&mut self) -> Result<(), PlaybackError> {
        self.require_media()?;
        #[cfg(windows)]
        {
            self.set_property("pause", "yes")?;
            // The pause response is also the resume point. Sample after the
            // command instead of returning the preceding progress tick.
            if let (Some(runtime), Some(handle)) = (&self.runtime, self.handle) {
                if let Some(ms) = runtime
                    .property_f64(handle, "time-pos")
                    .and_then(seconds_to_ms)
                {
                    self.snapshot.position_ms = ms;
                }
            }
            self.queue_resume_subtitle_selection();
        }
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

    fn set_video_sizing(
        &mut self,
        mode: VideoSizingMode,
        animate_feedback: Option<bool>,
    ) -> Result<(), PlaybackError> {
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
            self.upscale_reconfigured_pending = true;
            self.evaluate_upscale(false);
            if let Some(animate) = animate_feedback {
                self.feedback_overlay =
                    Some(FeedbackOverlay::new(FeedbackLabel::Sizing(mode), animate));
            }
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

    fn set_audio_cleanup(
        &mut self,
        noise_reduction: bool,
        dialogue_clarity: bool,
    ) -> Result<(), PlaybackError> {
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
            let Some(filter) = audio_cleanup_filter_spec(noise_reduction, dialogue_clarity) else {
                if self.audio_cleanup_active {
                    runtime
                        .run_command(handle, &["af", "remove", "@luna-audio-cleanup"])
                        .map_err(|message| self.error(message))?;
                    self.audio_cleanup_active = false;
                }
                return Ok(());
            };
            runtime
                .run_command(handle, &["af", "add", &filter])
                .map_err(|message| self.error(message))?;
            self.audio_cleanup_active = true;
        }
        #[cfg(not(windows))]
        let _ = (noise_reduction, dialogue_clarity);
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
        if id.is_some_and(|id| {
            !self
                .snapshot
                .subtitle_tracks
                .iter()
                .any(|track| track.id == id)
        }) {
            return Err(self.error("This subtitle track is no longer available."));
        }
        #[cfg(windows)]
        self.set_property(
            "sid",
            id.map_or_else(|| "no".to_owned(), |id| id.to_string())
                .as_str(),
        )?;
        self.snapshot.subtitle_track = id;
        self.subtitle_preference = id.map_or_else(|| "no".into(), |id| id.to_string());
        self.refresh_tracks();
        Ok(())
    }

    fn set_subtitle_automatic(&mut self) -> Result<(), PlaybackError> {
        self.require_media()?;
        #[cfg(windows)]
        self.set_property("sid", "auto")?;
        self.subtitle_preference = "auto".into();
        self.refresh_tracks();
        Ok(())
    }

    fn load_subtitle(&mut self, path: &str) -> Result<(), PlaybackError> {
        self.require_media()?;
        let file = subtitles::validate(std::path::Path::new(path))?;
        #[cfg(not(windows))]
        {
            let _ = file;
            return Err(self.error("Native subtitles require Windows."));
        }
        #[cfg(windows)]
        {
            let existing = self
                .external_subtitle_paths()
                .into_iter()
                .find(|(_, path)| path == &file.path)
                .map(|(id, _)| id);
            if let Some(id) = existing {
                if self.external_subtitles.get(&file.path) == Some(&file) {
                    return self.select_subtitle_track(Some(id));
                }
            }
            let previous_preference = self.subtitle_preference.clone();
            let previous_ids: Vec<_> = self
                .snapshot
                .subtitle_tracks
                .iter()
                .map(|track| track.id)
                .collect();
            let path = file.path.to_string_lossy();
            let title = file.path.file_name().unwrap_or_default().to_string_lossy();
            let runtime = self
                .runtime
                .as_ref()
                .ok_or_else(|| self.error("libmpv is not initialized."))?;
            let handle = self.handle.unwrap();
            let added = runtime.run_command(handle, &["sub-add", &path, "select", &title]);
            self.refresh_tracks();
            let new_id = self
                .external_subtitle_paths()
                .into_iter()
                .find(|(id, path)| path == &file.path && !previous_ids.contains(id))
                .map(|(id, _)| id);
            let result = added.and_then(|()| {
                new_id.ok_or_else(|| "The subtitle file did not produce a track.".into())
            });
            match result {
                Ok(id) => {
                    // Load the replacement before removing the old track, so a failed
                    // reload can leave the previous selection and cues intact.
                    if let Some(old_id) = existing {
                        if let Err(message) = self
                            .runtime
                            .as_ref()
                            .unwrap()
                            .run_command(handle, &["sub-remove", &old_id.to_string()])
                        {
                            let _ = self
                                .runtime
                                .as_ref()
                                .unwrap()
                                .run_command(handle, &["sub-remove", &id.to_string()]);
                            let _ = self.set_property("sid", &previous_preference);
                            self.refresh_tracks();
                            return Err(self.error(message));
                        }
                    }
                    self.subtitle_preference = id.to_string();
                    self.external_subtitles.insert(file.path.clone(), file);
                    self.refresh_tracks();
                    Ok(())
                }
                Err(message) => {
                    if let Some(id) = new_id {
                        let _ = self
                            .runtime
                            .as_ref()
                            .unwrap()
                            .run_command(handle, &["sub-remove", &id.to_string()]);
                    }
                    let _ = self.set_property("sid", &previous_preference);
                    self.refresh_tracks();
                    Err(self.error(message))
                }
            }
        }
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
            self.upscale_reconfigured_pending = true;
            self.evaluate_upscale(false);
        }
        Ok(())
    }

    fn set_subtitle_bottom_inset(&mut self, inset: f64) -> Result<(), PlaybackError> {
        if !inset.is_finite() || !(0.0..=1.0).contains(&inset) {
            return Err(self.error("Invalid subtitle bottom inset."));
        }
        self.subtitle_transition = None;
        self.subtitle_frame_at = None;
        self.apply_subtitle_inset(inset)
    }

    fn set_subtitle_layout(&mut self, inset: f64, animate: bool) -> Result<(), PlaybackError> {
        if !inset.is_finite() || !(0.0..=1.0).contains(&inset) {
            return Err(self.error("Invalid subtitle bottom inset."));
        }
        if !animate || self.snapshot.media_id.is_none() {
            return self.set_subtitle_bottom_inset(inset);
        }
        let now = Instant::now();
        self.advance_subtitle_animation(now)?;
        if self
            .subtitle_transition
            .as_ref()
            .is_some_and(|transition| transition.target == inset)
        {
            return Ok(());
        }
        if (self.subtitle_bottom_inset - inset).abs() < f64::EPSILON {
            return self.set_subtitle_bottom_inset(inset);
        }
        self.subtitle_transition = Some(subtitles::PositionTransition::new(
            self.subtitle_bottom_inset,
            inset,
            now,
        ));
        self.subtitle_frame_at = None;
        Ok(())
    }

    fn update_subtitle_animation(&mut self) {
        if let Err(error) = self.advance_subtitle_animation(Instant::now()) {
            self.subtitle_transition = None;
            if let Some(logger) = &self.startup_trace.logger {
                logger.record("playback.subtitle_layout", &error.message);
            }
        }
    }

    #[cfg(windows)]
    fn show_skip_feedback(&mut self, feedback: PlaybackSkipFeedback) {
        if feedback.seconds == 0 || feedback.seconds.unsigned_abs() > 600 {
            return;
        }
        self.feedback_overlay = Some(FeedbackOverlay::new(
            FeedbackLabel::Skip(feedback.seconds),
            feedback.animate,
        ));
    }

    #[cfg(windows)]
    fn update_playback_feedback(&mut self) {
        self.advance_playback_feedback(Instant::now());
    }

    fn poll_interval(&self) -> Duration {
        #[cfg(windows)]
        if self
            .feedback_overlay
            .as_ref()
            .is_some_and(|overlay| overlay.animate)
        {
            return FEEDBACK_FRAME_INTERVAL;
        }
        if self.subtitle_transition.is_some() {
            subtitles::POSITION_FRAME_INTERVAL
        } else if matches!(
            self.snapshot.status,
            PlaybackStatus::Playing | PlaybackStatus::Buffering
        ) {
            PLAYBACK_POLL_INTERVAL
        } else {
            Duration::from_millis(50)
        }
    }

    fn set_fullscreen(&mut self, _enabled: bool) -> Result<(), PlaybackError> {
        // The measured viewport drives the HWND resize. Reapplying the cached
        // rectangle here can move the video back to its windowed bounds.
        if self.snapshot.media_id.is_some() {
            self.snapshot.error = None;
            #[cfg(windows)]
            {
                self.upscale_reconfigured_pending = true;
                self.evaluate_upscale(false);
            }
        }
        Ok(())
    }

    fn set_upscale_preset(&mut self, preset: VideoUpscalePreset) -> Result<(), PlaybackError> {
        self.requested_upscale = preset;
        self.upscale_session_latched = false;
        if preset == VideoUpscalePreset::Auto {
            self.auto_monitor.retry_explicit();
        } else {
            self.auto_monitor.reset_session();
        }
        if self.snapshot.media_id.is_none() {
            let status = match preset {
                VideoUpscalePreset::Off => UpscaleStatusCode::Off,
                VideoUpscalePreset::Balanced => UpscaleStatusCode::CheckingPerformance,
                VideoUpscalePreset::Auto => UpscaleStatusCode::CheckingPerformance,
            };
            let reason = match preset {
                VideoUpscalePreset::Off => "Enhancement off.".to_owned(),
                _ => "Ready when video starts playing.".to_owned(),
            };
            self.set_upscale_state(EffectiveUpscaleProfile::Off, status, reason, None);
            return Ok(());
        }
        #[cfg(windows)]
        self.evaluate_upscale(true);
        #[cfg(not(windows))]
        self.set_upscale_state(
            EffectiveUpscaleProfile::Unavailable,
            UpscaleStatusCode::Unavailable,
            "Native GPU upscaling is unavailable on this platform.".into(),
            None,
        );
        Ok(())
    }

    fn upscale_state(&self) -> Option<PlaybackUpscaleState> {
        Some(self.upscale_state_current.clone())
    }

    fn state(&self) -> PlaybackSnapshot {
        self.snapshot.clone()
    }

    fn has_media(&self) -> bool {
        self.snapshot.media_id.is_some()
    }

    fn poll(&mut self) -> Result<Option<PlaybackEventType>, PlaybackError> {
        self.require_media()?;

        #[cfg(not(windows))]
        {
            return Ok(None);
        }

        #[cfg(windows)]
        {
            let mut ended = false;
            let mut loaded = false;
            let mut video_reconfigured = false;
            let mut playback_restarted = false;
            let mut subtitles_restored = false;
            let mut state_changed = false;
            let mut position = None;
            // Collapse a burst of clock samples. Other property notifications
            // invalidate the full state, including cache pauses and keep-open EOF.
            if let (Some(runtime), Some(handle)) = (self.runtime.as_ref(), self.handle) {
                for _ in 0..256 {
                    let Some(event) = runtime.poll(handle) else {
                        break;
                    };
                    match event.event_id {
                        MPV_EVENT_PROPERTY_CHANGE if event.reply_userdata == OBSERVE_POSITION => {
                            // SAFETY: copy the double before the next mpv_wait_event.
                            position = unsafe { event.position_ms() };
                        }
                        MPV_EVENT_PROPERTY_CHANGE => state_changed = true,
                        MPV_EVENT_QUEUE_OVERFLOW => {
                            state_changed = true;
                            // A pending subtitle reply may have been dropped.
                            subtitles_restored = self.resume_subtitle_selection.take().is_some();
                        }
                        MPV_EVENT_END_FILE => ended = true,
                        MPV_EVENT_FILE_LOADED => loaded = true,
                        MPV_EVENT_VIDEO_RECONFIG => video_reconfigured = true,
                        MPV_EVENT_PLAYBACK_RESTART => playback_restarted = true,
                        MPV_EVENT_SET_PROPERTY_REPLY
                            if matches!(
                                self.resume_subtitle_selection,
                                Some(ResumeSubtitleSelection::Waiting(id)) if id == event.reply_userdata
                            ) =>
                        {
                            self.resume_subtitle_selection = None;
                            self.startup_trace.record(
                                "restore_resume_subtitles",
                                format_args!("phase=replied mpv_code={}", event.error),
                            );
                            subtitles_restored = true;
                        }
                        _ => {}
                    }
                }
            }
            if playback_restarted {
                self.record_first_frame();
            }
            if video_reconfigured {
                self.upscale_reconfigured_pending = true;
            }
            if ended {
                self.resume_subtitle_selection = None;
            } else if matches!(
                self.resume_subtitle_selection,
                Some(ResumeSubtitleSelection::Waiting(_))
            ) {
                // A subtitle decoder opening on a slow drive must not block
                // worker polling with a synchronous property request.
                return Ok(None);
            }
            let previous_status = self.snapshot.status;
            let previous_position = self.snapshot.position_ms;
            if state_changed
                || loaded
                || ended
                || video_reconfigured
                || playback_restarted
                || subtitles_restored
            {
                self.refresh_state(&PlaybackStartupTrace::default())?;
            } else if let Some(position) = position {
                self.snapshot.position_ms = position;
            }

            if !ended {
                let should_evaluate_upscale = self.upscale_reconfigured_pending
                    || (self.requested_upscale == VideoUpscalePreset::Auto
                        && self.auto_monitor.should_poll(Instant::now()))
                    || (self.requested_upscale == VideoUpscalePreset::Balanced
                        && !self.upscale_session_latched
                        && self.upscale_state_current.status
                            == UpscaleStatusCode::CheckingPerformance);
                if should_evaluate_upscale {
                    self.evaluate_upscale(false);
                }
            }

            if ended
                || (self.snapshot.status == PlaybackStatus::Ended
                    && previous_status != PlaybackStatus::Ended)
            {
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
            if video_reconfigured
                && self.surface.child != 0
                && self.snapshot.duration_ms > 0
                && !self.gpu_validated
            {
                return Err(self.invalid_video_output());
            }
            if subtitles_restored {
                self.refresh_tracks();
                return Ok(Some(PlaybackEventType::TracksChanged));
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
                let now = Instant::now();
                if self.snapshot.status == PlaybackStatus::Playing
                    && self
                        .last_progress
                        .is_some_and(|last| now.duration_since(last) < PROGRESS_INTERVAL)
                {
                    return Ok(None);
                }
                self.last_progress = Some(now);
                return Ok(Some(PlaybackEventType::TimeUpdated));
            }
            Ok(None)
        }
    }

    fn stop(&mut self) -> Result<(), PlaybackError> {
        self.subtitle_transition = None;
        self.subtitle_frame_at = None;
        #[cfg(windows)]
        self.clear_playback_feedback();
        #[cfg(windows)]
        {
            self.resume_subtitle_selection = None;
        }
        #[cfg(windows)]
        if self.snapshot.media_id.is_some() {
            let _ = self.apply_upscale_profile(TargetUpscaleProfile::Off);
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
                if self.audio_cleanup_active {
                    runtime
                        .run_command(handle, &["af", "remove", "@luna-audio-cleanup"])
                        .map_err(|message| self.error(message))?;
                    self.audio_cleanup_active = false;
                }
            }
        }
        if self.surface.child != 0 {
            super::surface::hide(self.surface.child);
        }
        self.snapshot = idle_snapshot();
        self.path = None;
        self.external_subtitles.clear();
        self.subtitle_preference = "auto".into();
        self.open_started = None;
        self.gpu_validated = false;
        self.auto_monitor.reset_session();
        self.upscale_session_latched = false;
        self.upscale_reconfigured_pending = false;
        let idle_status = match self.requested_upscale {
            VideoUpscalePreset::Off => UpscaleStatusCode::Off,
            VideoUpscalePreset::Balanced | VideoUpscalePreset::Auto => {
                UpscaleStatusCode::CheckingPerformance
            }
        };
        let idle_reason = match self.requested_upscale {
            VideoUpscalePreset::Off => "Enhancement off.".to_owned(),
            _ => "Ready when video starts playing.".to_owned(),
        };
        self.set_upscale_state(EffectiveUpscaleProfile::Off, idle_status, idle_reason, None);
        Ok(())
    }

    fn close(&mut self) -> Result<(), PlaybackError> {
        self.subtitle_transition = None;
        self.subtitle_frame_at = None;
        #[cfg(windows)]
        {
            self.feedback_overlay.take();
            self.resume_subtitle_selection = None;
        }
        #[cfg(windows)]
        if let (Some(runtime), Some(handle)) = (self.runtime.take(), self.handle.take()) {
            runtime.terminate(handle);
        }
        self.equalizer_active = false;
        self.audio_cleanup_active = false;
        self.baseline_upscale = None;
        self.applied_upscale = None;
        self.auto_monitor.reset_session();
        self.upscale_session_latched = false;
        self.upscale_reconfigured_pending = false;
        self.external_subtitles.clear();
        self.subtitle_preference = "auto".into();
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
    fn record_first_frame(&mut self) {
        if let Some(started) = self.open_started.take() {
            self.startup_trace.record(
                "first_frame",
                format_args!(
                    "phase=observed elapsed_ms={}",
                    started.elapsed().as_millis()
                ),
            );
            self.log_timing("first_frame_ready_ms", started);
        }
    }

    fn invalid_video_output(&self) -> PlaybackError {
        self.error("libmpv opened the file without a validated D3D11 GPU output surface.")
    }

    fn queue_resume_subtitle_selection(&mut self) {
        // A subtitle read should never delay the initial play or pause command.
        if !matches!(
            self.resume_subtitle_selection,
            Some(ResumeSubtitleSelection::Pending)
        ) {
            return;
        }
        self.resume_subtitle_selection = None;
        if self.subtitle_preference != "auto" {
            return;
        }
        let (Some(runtime), Some(handle)) = (self.runtime.as_ref(), self.handle) else {
            return;
        };
        self.subtitle_reply_id = self.subtitle_reply_id.wrapping_add(1);
        let id = self.subtitle_reply_id;
        match runtime.set_property_async(handle, id, "sid", "auto") {
            Ok(()) => {
                self.resume_subtitle_selection = Some(ResumeSubtitleSelection::Waiting(id));
                self.startup_trace
                    .record("restore_resume_subtitles", format_args!("phase=queued"));
            }
            Err(error) => self.startup_trace.record(
                "restore_resume_subtitles",
                format_args!("phase=queue_failed error={error}"),
            ),
        }
    }

    fn advance_playback_feedback(&mut self, now: Instant) {
        let Some(overlay) = self.feedback_overlay.as_mut() else {
            return;
        };
        let elapsed = now.saturating_duration_since(overlay.started_at);
        let duration = match overlay.label {
            FeedbackLabel::Skip(_) => SKIP_DURATION,
            FeedbackLabel::Sizing(_) => SIZING_FEEDBACK_DURATION,
        };
        if elapsed >= duration {
            self.clear_playback_feedback();
            return;
        }
        if overlay.drawn_at.is_some_and(|drawn_at| {
            !overlay.animate || now.saturating_duration_since(drawn_at) < FEEDBACK_FRAME_INTERVAL
        }) {
            return;
        }
        let (Some(runtime), Some(handle)) = (self.runtime.as_ref(), self.handle) else {
            return;
        };
        let (width, height) = (self.surface.width, self.surface.height);
        if width == 0 || height == 0 {
            return;
        }
        overlay.drawn_at = Some(now);
        let text = match overlay.label {
            FeedbackLabel::Skip(seconds) => skip_overlay_text(
                PlaybackSkipFeedback {
                    seconds,
                    animate: overlay.animate,
                },
                elapsed,
                width,
                height,
            ),
            FeedbackLabel::Sizing(mode) => {
                sizing_overlay_text(mode, overlay.animate, elapsed, width, height)
            }
        };
        if let Err(error) = runtime.run_command(
            handle,
            &[
                "osd-overlay",
                FEEDBACK_OVERLAY_ID,
                "ass-events",
                &text,
                &width.to_string(),
                &height.to_string(),
            ],
        ) {
            self.clear_playback_feedback();
            if let Some(logger) = &self.startup_trace.logger {
                logger.record("playback.feedback", &error);
            }
        }
    }

    fn clear_playback_feedback(&mut self) {
        if self.feedback_overlay.take().is_some() {
            if let (Some(runtime), Some(handle)) = (&self.runtime, self.handle) {
                let _ =
                    runtime.run_command(handle, &["osd-overlay", FEEDBACK_OVERLAY_ID, "none", ""]);
            }
        }
    }

    fn external_subtitle_paths(&self) -> Vec<(i32, PathBuf)> {
        let (Some(runtime), Some(handle)) = (self.runtime.as_ref(), self.handle) else {
            return vec![];
        };
        let count = runtime
            .property_string(handle, "track-list/count")
            .and_then(|value| value.parse::<usize>().ok())
            .unwrap_or(0)
            .min(64);
        (0..count)
            .filter_map(|index| {
                let prefix = format!("track-list/{index}");
                if runtime
                    .property_string(handle, &format!("{prefix}/type"))
                    .as_deref()
                    != Some("sub")
                {
                    return None;
                }
                let path =
                    runtime.property_string(handle, &format!("{prefix}/external-filename"))?;
                let id = runtime
                    .property_string(handle, &format!("{prefix}/id"))?
                    .parse()
                    .ok()?;
                Some((id, std::fs::canonicalize(path).ok()?))
            })
            .collect()
    }

    fn wait_for_file_loaded(
        runtime: &MpvRuntime,
        handle: MpvHandle,
        deadline: Instant,
    ) -> Result<(), String> {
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

    fn wait_for_resume_frame(
        runtime: &MpvRuntime,
        handle: MpvHandle,
        deadline: Instant,
    ) -> Result<bool, String> {
        let mut video_reconfigured = false;
        while Instant::now() < deadline {
            match runtime.wait_event(handle, 0.1) {
                Some(MPV_EVENT_VIDEO_RECONFIG) => video_reconfigured = true,
                Some(MPV_EVENT_PLAYBACK_RESTART) => return Ok(video_reconfigured),
                Some(MPV_EVENT_END_FILE) => {
                    return Err("libmpv ended the media before decoding the saved position.".into())
                }
                _ => {}
            }
        }
        Err("libmpv did not finish seeking to the saved position in time.".into())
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

    fn refresh_state(&mut self, trace: &PlaybackStartupTrace) -> Result<(), PlaybackError> {
        let (Some(runtime), Some(handle)) = (self.runtime.as_ref(), self.handle) else {
            return Ok(());
        };
        let property = |name: &str| trace.step(name, || runtime.property_string(handle, name));
        let number = |name: &str| property(name)?.parse::<f64>().ok();
        if let Some(value) = number("duration") {
            if value.is_finite() && value >= 0.0 {
                self.snapshot.duration_ms = (value * 1000.0).round() as u64;
            }
        }
        let actual_ms = number("time-pos").and_then(seconds_to_ms);
        if let Some(position_ms) = actual_ms {
            self.snapshot.position_ms = position_ms;
        }
        trace.record(
            "initial_position",
            format_args!(
                "actual_ms={actual_ms:?} duration_ms={}",
                self.snapshot.duration_ms
            ),
        );
        if let Some(value) = number("volume") {
            if value.is_finite() {
                self.snapshot.volume =
                    value.clamp(0.0, f64::from(super::engine::MAX_VOLUME)) as f32;
            }
        }
        if let Some(value) = number("speed") {
            if value.is_finite() {
                self.snapshot.speed = value.clamp(0.25, 4.0) as f32;
            }
        }
        let paused = property("pause").as_deref() == Some("yes");
        let paused_for_cache = property("paused-for-cache").as_deref() == Some("yes");
        let ended = property("eof-reached").as_deref() == Some("yes");
        if ended {
            self.snapshot.status = PlaybackStatus::Ended;
        } else if paused_for_cache {
            self.snapshot.status = PlaybackStatus::Buffering;
        } else if paused {
            self.snapshot.status = PlaybackStatus::Paused;
        } else if self.snapshot.status != PlaybackStatus::Loading {
            self.snapshot.status = PlaybackStatus::Playing;
        }

        let current_vo = property("current-vo");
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
            let mut label = runtime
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
            if external {
                if let Some(path) =
                    runtime.property_string(handle, &format!("{prefix}/external-filename"))
                {
                    if let Some(filename) = std::path::Path::new(&path).file_name() {
                        let filename = filename.to_string_lossy();
                        label = if label == format!("Track {id}") || label == filename {
                            filename.into_owned()
                        } else {
                            format!("{label} · {filename}")
                        };
                    }
                }
            }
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

    fn capture_upscale_baseline(runtime: &MpvRuntime, handle: MpvHandle) -> UpscaleProfileConfig {
        UpscaleProfileConfig {
            scale: runtime.property_string(handle, "scale"),
            cscale: runtime.property_string(handle, "cscale"),
            dscale: runtime.property_string(handle, "dscale"),
            sigmoid_upscaling: runtime.property_string(handle, "sigmoid-upscaling"),
            correct_downscaling: runtime.property_string(handle, "correct-downscaling"),
            deband: runtime.property_string(handle, "deband"),
            deband_iterations: runtime.property_string(handle, "deband-iterations"),
            deband_threshold: runtime.property_string(handle, "deband-threshold"),
            glsl_shaders: runtime.property_string(handle, "glsl-shaders"),
        }
    }

    fn apply_upscale_profile(&mut self, target: TargetUpscaleProfile) -> Result<(), String> {
        let Some(baseline) = self.baseline_upscale.clone() else {
            return Ok(());
        };
        let desired = UpscaleProfileConfig::from_baseline(&baseline, target);
        let writes = desired.diff_writes(self.applied_upscale.as_ref());
        if writes.is_empty() {
            return Ok(());
        }
        let (Some(runtime), Some(handle)) = (self.runtime.as_ref(), self.handle) else {
            return Err("libmpv is not initialized.".to_owned());
        };
        let previous = self.applied_upscale.clone().unwrap_or(baseline);
        let mut applied_writes: Vec<&'static str> = Vec::new();
        for (name, value) in &writes {
            if let Err(error) = runtime.set_property(handle, name, value) {
                for written_name in applied_writes.iter().rev() {
                    let rollback_value = previous
                        .entries()
                        .into_iter()
                        .find(|(candidate, _)| candidate == written_name)
                        .and_then(|(_, val)| val.clone())
                        .unwrap_or_default();
                    let _ = runtime.set_property(handle, written_name, &rollback_value);
                }
                return Err(format!("Unable to update mpv property {name}: {error}"));
            }
            applied_writes.push(name);
        }
        self.applied_upscale = Some(desired);
        Ok(())
    }

    fn read_video_geometry(&self) -> Option<upscale::VideoGeometry> {
        let (Some(runtime), Some(handle)) = (self.runtime.as_ref(), self.handle) else {
            return None;
        };
        let read_i64 = |name: &str| {
            runtime
                .property_f64(handle, name)
                .filter(|v| v.is_finite())
                .map(|v| v.round() as i64)
        };
        let source_width = read_i64("video-out-params/dw")
            .or_else(|| read_i64("video-params/dw"))
            .or_else(|| read_i64("video-params/w"))?;
        let source_height = read_i64("video-out-params/dh")
            .or_else(|| read_i64("video-params/dh"))
            .or_else(|| read_i64("video-params/h"))?;
        let output_width = read_i64("osd-dimensions/w")?;
        let output_height = read_i64("osd-dimensions/h")?;
        let margin_left = read_i64("osd-dimensions/ml").unwrap_or(0).max(0);
        let margin_top = read_i64("osd-dimensions/mt").unwrap_or(0).max(0);
        let margin_right = read_i64("osd-dimensions/mr").unwrap_or(0).max(0);
        let margin_bottom = read_i64("osd-dimensions/mb").unwrap_or(0).max(0);
        Some(upscale::VideoGeometry {
            source_width,
            source_height,
            output_width,
            output_height,
            margin_left,
            margin_top,
            margin_right,
            margin_bottom,
        })
    }

    fn evaluate_upscale(&mut self, _explicit: bool) {
        if self.snapshot.media_id.is_none() {
            return;
        }
        match self.requested_upscale {
            VideoUpscalePreset::Off => {
                self.upscale_reconfigured_pending = false;
                if let Err(error) = self.apply_upscale_profile(TargetUpscaleProfile::Off) {
                    self.log_upscale(&format!("revert_failed={error}"));
                }
                self.set_upscale_state(
                    EffectiveUpscaleProfile::Off,
                    UpscaleStatusCode::Off,
                    "Enhancement off.".to_owned(),
                    None,
                );
            }
            VideoUpscalePreset::Balanced => {
                self.upscale_reconfigured_pending = false;
                if self.upscale_session_latched {
                    return;
                }
                if !self.gpu_validated {
                    let current_vo =
                        self.runtime
                            .as_ref()
                            .zip(self.handle)
                            .and_then(|(runtime, handle)| {
                                runtime.property_string(handle, "current-vo")
                            });
                    let _ = self.apply_upscale_profile(TargetUpscaleProfile::Off);
                    if current_vo.is_some() {
                        self.set_upscale_state(
                            EffectiveUpscaleProfile::Unavailable,
                            UpscaleStatusCode::Unavailable,
                            "Upscaling requires native GPU output.".to_owned(),
                            None,
                        );
                    } else {
                        self.set_upscale_state(
                            EffectiveUpscaleProfile::Off,
                            UpscaleStatusCode::CheckingPerformance,
                            "Checking GPU output.".to_owned(),
                            None,
                        );
                    }
                    return;
                }
                match self.read_video_geometry().and_then(|g| g.is_enlarging()) {
                    Some(true) => {
                        match self.apply_upscale_profile(TargetUpscaleProfile::Balanced) {
                            Ok(()) => {
                                self.set_upscale_state(
                                    EffectiveUpscaleProfile::Balanced,
                                    UpscaleStatusCode::Active,
                                    "Balanced enhancement active.".to_owned(),
                                    None,
                                );
                            }
                            Err(error) => {
                                self.upscale_session_latched = true;
                                let _ = self.apply_upscale_profile(TargetUpscaleProfile::Off);
                                self.log_upscale(&format!("balanced_apply_failed={error}"));
                                self.set_upscale_state(
                                    EffectiveUpscaleProfile::Off,
                                    UpscaleStatusCode::Failed,
                                    "Enhancement failed to activate; kept original settings."
                                        .to_owned(),
                                    Some(error),
                                );
                            }
                        }
                    }
                    Some(false) => {
                        let _ = self.apply_upscale_profile(TargetUpscaleProfile::Off);
                        self.set_upscale_state(
                            EffectiveUpscaleProfile::Off,
                            UpscaleStatusCode::NotEnlarging,
                            "Not enlarging video.".to_owned(),
                            None,
                        );
                    }
                    None => {
                        let _ = self.apply_upscale_profile(TargetUpscaleProfile::Off);
                        self.set_upscale_state(
                            EffectiveUpscaleProfile::Off,
                            UpscaleStatusCode::CheckingPerformance,
                            "Checking video dimensions.".to_owned(),
                            None,
                        );
                    }
                }
            }
            VideoUpscalePreset::Auto => {
                if self.upscale_session_latched {
                    self.upscale_reconfigured_pending = false;
                    return;
                }
                let (hwdec_current, frame_drop_count, decoder_frame_drop_count, avsync_ms, seeking) =
                    if let (Some(runtime), Some(handle)) = (self.runtime.as_ref(), self.handle) {
                        let hwdec = runtime
                            .property_string(handle, "hwdec-current")
                            .map(|value| value.trim().to_owned())
                            .filter(|value| !value.is_empty());
                        let output_drops = runtime
                            .property_f64(handle, "frame-drop-count")
                            .filter(|value| value.is_finite())
                            .map(|value| value.round() as i64);
                        let decoder_drops = runtime
                            .property_f64(handle, "decoder-frame-drop-count")
                            .filter(|value| value.is_finite())
                            .map(|value| value.round() as i64);
                        let avsync = runtime
                            .property_f64(handle, "avsync")
                            .filter(|value| value.is_finite())
                            .map(|seconds| seconds * 1000.0);
                        let seeking =
                            runtime.property_string(handle, "seeking").as_deref() == Some("yes");
                        (hwdec, output_drops, decoder_drops, avsync, seeking)
                    } else {
                        (None, None, None, None, false)
                    };
                let sample = upscale::AutoSample {
                    native_gpu: self.gpu_validated,
                    enlarging: self.read_video_geometry().and_then(|g| g.is_enlarging()),
                    hwdec_current,
                    frame_drop_count,
                    decoder_frame_drop_count,
                    avsync_ms,
                    paused_or_buffering_or_seeking: seeking
                        || matches!(
                            self.snapshot.status,
                            PlaybackStatus::Paused
                                | PlaybackStatus::Buffering
                                | PlaybackStatus::Loading
                                | PlaybackStatus::Ended
                        ),
                    speed: f64::from(self.snapshot.speed),
                    reconfigured: std::mem::take(&mut self.upscale_reconfigured_pending),
                };
                let decision = self.auto_monitor.step(Instant::now(), &sample);
                if let Some(diagnostic) = &decision.diagnostic_reason {
                    self.log_upscale(diagnostic);
                }
                match self.apply_upscale_profile(decision.target_profile) {
                    Ok(()) => {
                        self.set_upscale_state(
                            EffectiveUpscaleProfile::from(decision.target_profile),
                            decision.status,
                            decision.reason,
                            None,
                        );
                    }
                    Err(error) => {
                        self.upscale_session_latched = true;
                        let _ = self.apply_upscale_profile(TargetUpscaleProfile::Off);
                        let failed = self.auto_monitor.latch_failure(&error);
                        self.log_upscale(&format!("auto_apply_failed={error}"));
                        self.set_upscale_state(
                            EffectiveUpscaleProfile::Off,
                            failed.status,
                            failed.reason,
                            Some(error),
                        );
                    }
                }
            }
        }
    }
}

#[cfg(not(windows))]
impl MpvBackend {
    fn refresh_tracks(&mut self) {}
}

#[cfg(windows)]
fn skip_overlay_text(
    feedback: PlaybackSkipFeedback,
    elapsed: Duration,
    width: u32,
    height: u32,
) -> String {
    let progress = (elapsed.as_secs_f64() / SKIP_DURATION.as_secs_f64()).clamp(0.0, 1.0);
    let (offset, opacity) = if !feedback.animate {
        (0.0, 1.0)
    } else if progress < 0.22 {
        let remaining = (1.0 - progress / 0.22).powi(3);
        (-8.0 * remaining, 1.0 - remaining)
    } else if progress > 0.73 {
        let fade = (progress - 0.73) / 0.27;
        (8.0 * fade, 1.0 - fade)
    } else {
        (0.0, 1.0)
    };
    let backward = feedback.seconds < 0;
    let (alignment, inset, direction, label) = if backward {
        (
            4,
            0.13,
            -1.0,
            format!(r"‹\h−{}", feedback.seconds.unsigned_abs()),
        )
    } else {
        (6, 0.87, 1.0, format!(r"+{}\h›", feedback.seconds))
    };
    let x = f64::from(width) * inset + offset * direction;
    let y = f64::from(height) / 2.0;
    let alpha = ((1.0 - opacity) * 255.0).round() as u8;
    format!(
        r"{{\an{alignment}\pos({x:.2},{y:.2})\fnSegoe UI\fs25\b1\bord1.2\shad0\1c&HFFFFFF&\3c&H000000&\alpha&H{alpha:02X}&}}{label}"
    )
}

#[cfg(windows)]
fn sizing_overlay_text(
    mode: VideoSizingMode,
    animate: bool,
    elapsed: Duration,
    width: u32,
    height: u32,
) -> String {
    let label = match mode {
        VideoSizingMode::Fit => "Fit",
        VideoSizingMode::Fill => "Fill",
        VideoSizingMode::Stretch => "Stretch",
    };
    let (alpha, scale) = if animate {
        let progress =
            (elapsed.as_secs_f64() / SIZING_FEEDBACK_DURATION.as_secs_f64()).clamp(0.0, 1.0);
        let fade_in = 1.0 - (1.0 - (progress / 0.18).min(1.0)).powi(3);
        let fade_out = ((1.0 - progress) / 0.28).min(1.0);
        (
            ((1.0 - fade_in.min(fade_out)) * 255.0).round() as u8,
            92.0 + 8.0 * fade_in,
        )
    } else {
        (0, 100.0)
    };
    let x = f64::from(width) / 2.0;
    let y = f64::from(height) / 2.0;
    format!(
        r"{{\an5\pos({x:.2},{y:.2})\fnSegoe UI\fs28\b1\bord1.8\shad0\1c&HFFFFFF&\3c&H000000&\alpha&H{alpha:02X}&\fscx{scale:.2}\fscy{scale:.2}}}{label}"
    )
}

#[cfg(windows)]
const MPV_FORMAT_STRING: i32 = 1;
#[cfg(windows)]
const MPV_FORMAT_FLAG: i32 = 3;
#[cfg(windows)]
const MPV_FORMAT_DOUBLE: i32 = 5;
#[cfg(windows)]
const MPV_EVENT_FILE_LOADED: i32 = 8;
#[cfg(windows)]
const MPV_EVENT_SET_PROPERTY_REPLY: i32 = 4;
#[cfg(windows)]
const MPV_EVENT_START_FILE: i32 = 6;
#[cfg(windows)]
const MPV_EVENT_PLAYBACK_RESTART: i32 = 21;
#[cfg(windows)]
const MPV_EVENT_END_FILE: i32 = 7;
#[cfg(windows)]
const MPV_EVENT_VIDEO_RECONFIG: i32 = 17;
#[cfg(windows)]
const MPV_EVENT_PROPERTY_CHANGE: i32 = 22;
#[cfg(windows)]
const MPV_EVENT_QUEUE_OVERFLOW: i32 = 24;
#[cfg(windows)]
const OBSERVE_POSITION: u64 = 1;
#[cfg(windows)]
const OBSERVE_STATE: u64 = 2;

#[cfg(windows)]
type MpvHandle = *mut std::ffi::c_void;

#[cfg(windows)]
#[derive(Clone, Copy)]
#[repr(C)]
struct MpvEvent {
    event_id: i32,
    error: i32,
    reply_userdata: u64,
    data: *mut std::ffi::c_void,
}

#[cfg(windows)]
#[repr(C)]
struct MpvEventProperty {
    name: *const i8,
    format: i32,
    data: *const std::ffi::c_void,
}

#[cfg(windows)]
fn seconds_to_ms(seconds: f64) -> Option<u64> {
    (seconds.is_finite() && seconds >= 0.0).then(|| (seconds * 1000.0).round() as u64)
}

#[cfg(windows)]
impl MpvEvent {
    /// Only valid on a live MPV_EVENT_PROPERTY_CHANGE before the next wait.
    unsafe fn position_ms(&self) -> Option<u64> {
        let property = unsafe { self.data.cast::<MpvEventProperty>().as_ref()? };
        // Unavailable properties are delivered as MPV_FORMAT_NONE.
        if property.format != MPV_FORMAT_DOUBLE {
            return None;
        }
        seconds_to_ms(unsafe { *property.data.cast::<f64>().as_ref()? })
    }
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
type MpvSetPropertyAsync =
    unsafe extern "C" fn(MpvHandle, u64, *const i8, i32, *mut std::ffi::c_void) -> i32;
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
    set_property_async: MpvSetPropertyAsync,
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
            set_property_async: symbol!("mpv_set_property_async", MpvSetPropertyAsync),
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

    fn observe_playback(&self, handle: MpvHandle) -> Result<(), String> {
        self.observe(handle, OBSERVE_POSITION, "time-pos", MPV_FORMAT_DOUBLE)?;
        for name in ["duration", "volume", "speed"] {
            self.observe(handle, OBSERVE_STATE, name, MPV_FORMAT_DOUBLE)?;
        }
        for name in ["pause", "paused-for-cache", "eof-reached"] {
            self.observe(handle, OBSERVE_STATE, name, MPV_FORMAT_FLAG)?;
        }
        Ok(())
    }

    fn observe(&self, handle: MpvHandle, id: u64, name: &str, format: i32) -> Result<(), String> {
        let name =
            std::ffi::CString::new(name).map_err(|_| "Invalid observed property.".to_owned())?;
        let result = unsafe { (self.observe_property)(handle, id, name.as_ptr(), format) };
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

    fn set_property_async(
        &self,
        handle: MpvHandle,
        reply_id: u64,
        name: &str,
        value: &str,
    ) -> Result<(), String> {
        let name = std::ffi::CString::new(name).map_err(|_| "Invalid property name.".to_owned())?;
        let value =
            std::ffi::CString::new(value).map_err(|_| "Invalid property value.".to_owned())?;
        let mut value_ptr = value.as_ptr();
        // For MPV_FORMAT_STRING, data points to the string pointer. libmpv
        // copies the value before returning from the async API.
        let code = unsafe {
            (self.set_property_async)(
                handle,
                reply_id,
                name.as_ptr(),
                MPV_FORMAT_STRING,
                (&mut value_ptr as *mut *const i8).cast(),
            )
        };
        if code < 0 {
            Err(format!(
                "mpv could not queue the property update (code {code})."
            ))
        } else {
            Ok(())
        }
    }

    fn property_f64(&self, handle: MpvHandle, name: &str) -> Option<f64> {
        self.property_string(handle, name)?.parse().ok()
    }

    fn wait_event(&self, handle: MpvHandle, timeout_seconds: f64) -> Option<i32> {
        self.next_event(handle, timeout_seconds)
            .map(|event| event.event_id)
    }

    fn next_event(&self, handle: MpvHandle, timeout_seconds: f64) -> Option<MpvEvent> {
        let event = unsafe { (self.wait_event)(handle, timeout_seconds) };
        if event.is_null() {
            return None;
        }
        let event = unsafe { &*event };
        if event.event_id == 0 {
            None
        } else {
            Some(*event)
        }
    }

    fn poll(&self, handle: MpvHandle) -> Option<MpvEvent> {
        self.next_event(handle, 0.0)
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

fn audio_cleanup_filter_spec(noise_reduction: bool, dialogue_clarity: bool) -> Option<String> {
    let mut filters = Vec::new();
    if noise_reduction {
        filters.push("highpass=f=80,afftdn=nr=12:nf=-25:tn=1");
    }
    if dialogue_clarity {
        filters.push("dynaudnorm=f=150:g=15:p=0.9:m=10:s=0,acompressor=threshold=-20dB:ratio=3:attack=10:release=150:makeup=2");
    }
    if filters.is_empty() {
        None
    } else {
        Some(format!("@luna-audio-cleanup:lavfi=[{}]", filters.join(",")))
    }
}

#[cfg(all(test, windows))]
mod startup_tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn skip_overlay_moves_and_fades_on_the_correct_side() {
        let render = |seconds, animate, millis| {
            skip_overlay_text(
                PlaybackSkipFeedback { seconds, animate },
                Duration::from_millis(millis),
                800,
                480,
            )
        };
        let backward = render(-10, true, 250);
        assert!(backward.contains(r"\an4\pos(104.00,240.00)"));
        assert!(backward.ends_with(r"‹\h−10"));
        assert!(render(10, true, 0).contains(r"\pos(688.00,240.00)"));
        assert!(render(10, true, 0).contains(r"\alpha&HFF&"));
        assert!(render(10, true, 650).contains(r"\pos(704.00,240.00)"));
        let reduced_motion = render(10, false, 0);
        assert!(reduced_motion.contains(r"\an6\pos(696.00,240.00)"));
        assert!(reduced_motion.contains(r"\alpha&H00&"));
        assert!(reduced_motion.ends_with(r"+10\h›"));
    }

    #[test]
    fn sizing_overlay_centers_each_mode_and_respects_reduced_motion() {
        for (mode, label) in [
            (VideoSizingMode::Fit, "Fit"),
            (VideoSizingMode::Fill, "Fill"),
            (VideoSizingMode::Stretch, "Stretch"),
        ] {
            let render = |animate, millis| {
                sizing_overlay_text(mode, animate, Duration::from_millis(millis), 800, 480)
            };
            assert!(render(true, 0).contains(r"\an5\pos(400.00,240.00)"));
            assert!(render(true, 0).contains(r"\alpha&HFF&\fscx92.00\fscy92.00"));
            assert!(render(true, 400).contains(r"\alpha&H00&\fscx100.00\fscy100.00"));
            assert!(render(true, 900).contains(r"\alpha&HFF&"));
            assert!(render(false, 0).contains(r"\alpha&H00&\fscx100.00\fscy100.00"));
            assert!(render(false, 0).ends_with(label));
        }
    }

    #[test]
    #[ignore = "requires bundled Windows libmpv"]
    fn real_runtime_progress_pause_seek_and_end() {
        let resources = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources");
        let dll = NativeRuntimeLocator::new(Some(resources))
            .libmpv_path()
            .unwrap();
        let runtime = MpvRuntime::load(&dll).unwrap();
        let handle = runtime.create().unwrap();
        for (key, value) in [
            ("config", "no"),
            ("vo", "null"),
            ("ao", "null"),
            ("pause", "yes"),
            ("idle", "yes"),
            ("keep-open", "yes"),
            ("terminal", "no"),
        ] {
            runtime.set_option(handle, key, value).unwrap();
        }
        runtime.initialize(handle).unwrap();
        runtime.observe_playback(handle).unwrap();
        let mut backend = MpvBackend::new();
        backend.runtime = Some(runtime);
        backend.handle = Some(handle);
        let path = std::env::temp_dir().join(format!("luna-clock-{}.mkv", uuid::Uuid::new_v4()));
        {
            let mut out = std::io::BufWriter::new(std::fs::File::create(&path).unwrap());
            out.write_all(b"YUV4MPEG2 W160 H90 F60:1 Ip A1:1 C420jpeg\n")
                .unwrap();
            for _ in 0..300 {
                out.write_all(b"FRAME\n").unwrap();
                out.write_all(&[128; 160 * 90 * 3 / 2]).unwrap();
            }
        }
        let reference = MediaReference {
            id: "clock".into(),
            canonical_path: path.to_string_lossy().into_owned(),
            size_bytes: std::fs::metadata(&path).unwrap().len(),
            modified_at: "test".into(),
        };
        backend.open(&reference).unwrap();
        backend.play().unwrap();
        let started = Instant::now();
        let mut durations = Vec::new();
        let mut gaps = Vec::new();
        let mut last = started;
        while started.elapsed() < Duration::from_millis(1200) {
            std::thread::sleep(backend.poll_interval());
            let before = Instant::now();
            let event = backend.poll().unwrap();
            durations.push(before.elapsed().as_micros());
            if event == Some(PlaybackEventType::TimeUpdated) {
                gaps.push(last.elapsed().as_millis());
                last = Instant::now();
            }
        }
        assert!(backend.snapshot.position_ms > 800);
        assert!(gaps.len() > 5);
        gaps.sort_unstable();
        durations.sort_unstable();
        eprintln!(
            "progress_events={} median_gap_ms={} median_poll_us={} total_poll_us={}",
            gaps.len(),
            gaps[gaps.len() / 2],
            durations[durations.len() / 2],
            durations.iter().sum::<u128>()
        );

        backend.pause().unwrap();
        backend.seek(4_000).unwrap();
        std::thread::sleep(Duration::from_millis(100));
        backend.poll().unwrap();
        assert_eq!(backend.snapshot.status, PlaybackStatus::Paused);
        assert!(backend.snapshot.position_ms.abs_diff(4_000) < 50);
        backend.set_speed(2.0).unwrap();
        backend.play().unwrap();
        let deadline = Instant::now() + Duration::from_secs(3);
        while backend.poll().unwrap() != Some(PlaybackEventType::Ended) {
            assert!(
                Instant::now() < deadline,
                "missed EOF with keep-open enabled"
            );
            std::thread::sleep(backend.poll_interval());
        }
        assert_eq!(backend.snapshot.status, PlaybackStatus::Ended);
        backend.seek(0).unwrap();
        backend.play().unwrap();
        let deadline = Instant::now() + Duration::from_secs(2);
        while backend.snapshot.position_ms < 100 {
            std::thread::sleep(backend.poll_interval());
            backend.poll().unwrap();
            assert!(
                Instant::now() < deadline,
                "replay stayed on the final frame"
            );
        }
        assert_eq!(backend.snapshot.status, PlaybackStatus::Playing);
        assert!(backend.snapshot.position_ms < 2_000);
        backend.close().unwrap();
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    #[ignore = "requires approved Windows libmpv; writes subtitle screenshot evidence"]
    fn real_runtime_subtitle_loading_and_selection() {
        let resources = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target/release/resources");
        let dll = NativeRuntimeLocator::new(Some(resources))
            .libmpv_path()
            .unwrap();
        use sha2::Digest;
        eprintln!(
            "libmpv_sha256={:x}",
            sha2::Sha256::digest(std::fs::read(&dll).unwrap())
        );
        let root = std::env::temp_dir().join(format!("luna-subtitles-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let video = root.join("Movie.mkv");
        // libmpv sniffs this synthetic Y4M stream; the application-facing path
        // uses a supported video extension and needs no external media corpus.
        {
            let mut output = std::io::BufWriter::new(std::fs::File::create(&video).unwrap());
            output
                .write_all(b"YUV4MPEG2 W640 H360 F24:1 Ip A1:1 C420jpeg\n")
                .unwrap();
            let mut frame = vec![32; 640 * 360];
            frame.extend(vec![128; 320 * 180 * 2]);
            for _ in 0..120 {
                output.write_all(b"FRAME\n").unwrap();
                output.write_all(&frame).unwrap();
            }
        }
        let srt = "1\n00:00:00,000 --> 00:00:04,500\nAUTOMATIC SUBTITLE\n";
        std::fs::write(root.join("Movie.en.srt"), srt).unwrap();
        std::fs::write(root.join("Movie 2.srt"), srt).unwrap();
        let runtime = MpvRuntime::load(&dll).unwrap();
        let handle = runtime.create().unwrap();
        for (key, value) in [
            ("config", "no"),
            ("vo", "null"),
            ("ao", "null"),
            ("pause", "yes"),
            ("idle", "yes"),
            ("keep-open", "yes"),
            ("terminal", "no"),
            ("sub-auto", "exact"),
            ("sub-auto-exts", subtitles::EXTENSIONS),
            ("sub-file-paths", ""),
        ] {
            runtime.set_option(handle, key, value).unwrap();
        }
        runtime.initialize(handle).unwrap();
        runtime.observe_playback(handle).unwrap();
        let mut backend = MpvBackend::new();
        backend.runtime = Some(runtime);
        backend.handle = Some(handle);
        let reference = MediaReference {
            id: "subtitle-native".into(),
            canonical_path: video.to_string_lossy().into_owned(),
            size_bytes: std::fs::metadata(&video).unwrap().len(),
            modified_at: "test".into(),
        };
        backend.open_at(&reference, 1_000).unwrap();
        assert_eq!(
            backend.state().subtitle_tracks.len(),
            1,
            "Exact discovery must exclude Movie 2.srt"
        );
        backend.poll().unwrap();
        assert!(backend.state().subtitle_track.is_none());
        let resumed_ms = backend.state().position_ms;
        assert!(
            resumed_ms.abs_diff(1_000) < 100,
            "Unexpected resume position {resumed_ms}"
        );
        backend.play().unwrap();
        let deadline = Instant::now() + Duration::from_secs(5);
        while backend.state().subtitle_track.is_none() || backend.state().position_ms <= resumed_ms
        {
            backend.poll().unwrap();
            assert!(
                Instant::now() < deadline,
                "The saved position did not advance with the matched subtitle selected"
            );
            std::thread::sleep(Duration::from_millis(10));
        }
        backend.pause().unwrap();
        let evidence = std::env::var_os("LUNA_SUBTITLE_TEST_EVIDENCE_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|| {
                PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../artifacts/subtitle-validation")
            });
        std::fs::create_dir_all(&evidence).unwrap();
        let capture = |backend: &MpvBackend, name: &str| {
            let path = evidence.join(format!("{name}.png"));
            backend
                .runtime
                .as_ref()
                .unwrap()
                .run_command(
                    handle,
                    &["screenshot-to-file", &path.to_string_lossy(), "subtitles"],
                )
                .unwrap();
            assert!(path.is_file());
        };
        capture(&backend, "automatic");
        backend.select_subtitle_track(None).unwrap();
        assert_eq!(backend.state().subtitle_track, None);
        capture(&backend, "off");
        backend.set_subtitle_automatic().unwrap();
        assert!(backend.state().subtitle_track.is_some());
        backend.set_volume(80.0).unwrap();
        backend.set_speed(1.5).unwrap();
        let ass = "[Script Info]\nScriptType: v4.00+\nPlayResX: 640\nPlayResY: 360\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,Arial,30,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,2,10,10,20,1\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:00.00,0:00:04.50,Default,,0,0,0,,MANUAL ASS SUBTITLE\n";
        let ssa = "[Script Info]\nScriptType: v4.00\n[V4 Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, TertiaryColour, BackColour, Bold, Italic, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, AlphaLevel, Encoding\nStyle: Default,Arial,30,16777215,65535,65535,0,0,0,1,2,0,2,10,10,20,0,1\n[Events]\nFormat: Marked, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: Marked=0,0:00:00.00,0:00:04.50,Default,,0,0,0,,MANUAL SSA SUBTITLE\n";
        for (extension, text) in [
            ("SRT", srt),
            ("ass", ass),
            ("ssa", ssa),
            (
                "vtt",
                "WEBVTT\n\n00:00:00.000 --> 00:00:04.500\nMANUAL VTT SUBTITLE\n",
            ),
        ] {
            let path = root.join(format!("手動 captions.{extension}"));
            std::fs::write(&path, text).unwrap();
            let before = backend.state();
            backend.load_subtitle(&path.to_string_lossy()).unwrap();
            assert_eq!(
                backend.state().subtitle_tracks.len(),
                before.subtitle_tracks.len() + 1
            );
            assert_eq!(backend.state().position_ms, before.position_ms);
            assert_eq!(backend.state().status, before.status);
            assert_eq!(backend.state().volume, before.volume);
            assert_eq!(backend.state().speed, before.speed);
            let selected = backend.state().subtitle_track;
            backend.load_subtitle(&path.to_string_lossy()).unwrap();
            assert_eq!(backend.state().subtitle_track, selected);
            assert_eq!(
                backend.state().subtitle_tracks.len(),
                before.subtitle_tracks.len() + 1
            );
            capture(&backend, &format!("manual-{extension}"));
            let baseline = std::fs::read(evidence.join(format!("manual-{extension}.png"))).unwrap();
            let before_layout = backend.state();
            backend.set_subtitle_bottom_inset(0.25).unwrap();
            capture(&backend, &format!("above-controls-{extension}"));
            let raised =
                std::fs::read(evidence.join(format!("above-controls-{extension}.png"))).unwrap();
            assert_ne!(
                baseline, raised,
                "{extension} subtitles must visibly move above controls"
            );
            backend.set_subtitle_bottom_inset(0.0).unwrap();
            capture(&backend, &format!("restored-{extension}"));
            assert_eq!(
                baseline,
                std::fs::read(evidence.join(format!("restored-{extension}.png"))).unwrap(),
                "{extension} subtitles must return to their original position and styling"
            );
            backend.set_subtitle_layout(0.25, true).unwrap();
            let started = Instant::now();
            assert_eq!(backend.poll_interval(), subtitles::POSITION_FRAME_INTERVAL);
            let mut previous = 0.0;
            for milliseconds in [32, 64, 96, 128, 160, 192, 240] {
                backend
                    .advance_subtitle_animation(started + Duration::from_millis(milliseconds))
                    .unwrap();
                assert!(
                    backend.subtitle_bottom_inset >= previous
                        && backend.subtitle_bottom_inset <= 0.25
                );
                previous = backend.subtitle_bottom_inset;
                capture(
                    &backend,
                    &format!("motion-up-{extension}-{milliseconds:03}"),
                );
            }
            assert_eq!(backend.subtitle_bottom_inset, 0.25);
            assert_eq!(backend.poll_interval(), Duration::from_millis(50));
            assert_eq!(
                raised,
                std::fs::read(evidence.join(format!("motion-up-{extension}-240.png"))).unwrap()
            );
            assert_ne!(
                baseline,
                std::fs::read(evidence.join(format!("motion-up-{extension}-064.png"))).unwrap()
            );
            backend.set_subtitle_layout(0.0, true).unwrap();
            let started = Instant::now();
            let mut previous = 0.25;
            for milliseconds in [32, 96, 160, 240] {
                backend
                    .advance_subtitle_animation(started + Duration::from_millis(milliseconds))
                    .unwrap();
                assert!(
                    backend.subtitle_bottom_inset <= previous
                        && backend.subtitle_bottom_inset >= 0.0
                );
                previous = backend.subtitle_bottom_inset;
                capture(
                    &backend,
                    &format!("motion-down-{extension}-{milliseconds:03}"),
                );
            }
            assert_eq!(
                baseline,
                std::fs::read(evidence.join(format!("motion-down-{extension}-240.png"))).unwrap()
            );
            assert_eq!(
                backend.state(),
                before_layout,
                "Moving subtitles must not change playback state"
            );
            std::fs::write(&path, text.replace("SUBTITLE", "UPDATED SUBTITLE")).unwrap();
            backend.load_subtitle(&path.to_string_lossy()).unwrap();
            assert_eq!(
                backend.state().subtitle_tracks.len(),
                before.subtitle_tracks.len() + 1
            );
            let preserved = backend.state().subtitle_track;
            assert!(backend
                .load_subtitle(&root.join("missing.srt").to_string_lossy())
                .is_err());
            assert_eq!(backend.state().subtitle_track, preserved);
        }
        std::fs::write(root.join("broken.srt"), "not subtitle data").unwrap();
        let preserved = backend.state().subtitle_track;
        assert!(backend
            .load_subtitle(&root.join("broken.srt").to_string_lossy())
            .is_err());
        assert_eq!(backend.state().subtitle_track, preserved);
        backend.seek(2_000).unwrap();
        let deadline = Instant::now() + Duration::from_secs(5);
        while backend.runtime.as_ref().unwrap().wait_event(handle, 0.05)
            != Some(MPV_EVENT_PLAYBACK_RESTART)
        {
            assert!(Instant::now() < deadline, "No frame after seeking");
        }
        capture(&backend, "after-seek");
        backend.select_subtitle_track(None).unwrap();
        backend.open_at(&reference, 0).unwrap();
        assert_eq!(backend.state().subtitle_tracks.len(), 1);
        assert!(
            backend.state().subtitle_track.is_some(),
            "Reopen must reset Off to Automatic"
        );
        backend.open_at(&reference, 1_000).unwrap();
        backend.pause().unwrap();
        let deadline = Instant::now() + Duration::from_secs(5);
        while backend.state().subtitle_track.is_none() {
            backend.poll().unwrap();
            assert!(
                Instant::now() < deadline,
                "Missing subtitle on paused resume"
            );
            std::thread::sleep(Duration::from_millis(10));
        }
        assert_eq!(backend.state().status, PlaybackStatus::Paused);
        assert!(backend.state().position_ms.abs_diff(1_000) < 100);
        backend.close().unwrap();
        std::fs::remove_dir_all(root).unwrap();
        eprintln!("subtitle evidence: {}", evidence.display());
    }

    /// Measures decoded samples, without changing any speaker/system volume.
    #[test]
    #[ignore = "requires bundled Windows libmpv with PCM output"]
    fn real_runtime_software_volume_amplifies_pcm_up_to_200_percent() {
        let root = std::env::temp_dir().join(format!("luna-gain-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let input = root.join("quiet.wav");
        let samples: Vec<i16> = (0..48_000)
            .map(|i| ((i as f64 * std::f64::consts::TAU / 48.0).sin() * 1000.0).round() as i16)
            .collect();
        let size = (samples.len() * 2) as u32;
        let mut wav = b"RIFF".to_vec();
        wav.extend((36 + size).to_le_bytes());
        wav.extend(b"WAVEfmt ");
        wav.extend(16u32.to_le_bytes());
        wav.extend(1u16.to_le_bytes());
        wav.extend(1u16.to_le_bytes());
        wav.extend(48_000u32.to_le_bytes());
        wav.extend(96_000u32.to_le_bytes());
        wav.extend(2u16.to_le_bytes());
        wav.extend(16u16.to_le_bytes());
        wav.extend(b"data");
        wav.extend(size.to_le_bytes());
        for sample in samples {
            wav.extend(sample.to_le_bytes());
        }
        std::fs::write(&input, wav).unwrap();
        let resources = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources");
        let dll = NativeRuntimeLocator::new(Some(resources))
            .libmpv_path()
            .unwrap();
        for volume in [0, 50, 100, 160, 200] {
            let runtime = MpvRuntime::load(&dll).unwrap();
            let output = root.join(format!("volume-{volume}.pcm"));
            let handle = runtime.create().unwrap();
            let result = (|| -> Result<(), String> {
                for (key, value) in [
                    ("config", "no"),
                    ("vo", "null"),
                    ("ao", "pcm"),
                    ("ao-pcm-waveheader", "no"),
                    ("audio-format", "s16"),
                    ("audio-channels", "mono"),
                    ("pause", "yes"),
                    ("idle", "yes"),
                    ("terminal", "no"),
                    ("volume-max", "200"),
                ] {
                    runtime.set_option(handle, key, value)?;
                }
                runtime.set_option(handle, "ao-pcm-file", &output.to_string_lossy())?;
                runtime.initialize(handle)?;
                runtime.load_file(handle, &input.to_string_lossy())?;
                MpvBackend::wait_for_file_loaded(
                    &runtime,
                    handle,
                    Instant::now() + FILE_OPEN_TIMEOUT,
                )?;
                runtime.set_property(handle, "volume", &volume.to_string())?;
                assert_eq!(runtime.property_f64(handle, "volume"), Some(volume as f64));
                runtime.set_property(handle, "pause", "no")?;
                let deadline = Instant::now() + Duration::from_secs(10);
                loop {
                    if runtime.wait_event(handle, 0.05) == Some(MPV_EVENT_END_FILE) {
                        break;
                    }
                    if Instant::now() >= deadline {
                        return Err("PCM capture did not finish".into());
                    }
                }
                Ok(())
            })();
            runtime.terminate(handle);
            result.unwrap();
            let pcm = std::fs::read(output).unwrap();
            assert!(pcm.len() >= 48_000, "No decoded audio samples");
            let peak = pcm
                .chunks_exact(2)
                .map(|bytes| i16::from_le_bytes([bytes[0], bytes[1]]).unsigned_abs())
                .max()
                .unwrap();
            let expected = 1000.0 * (volume as f64 / 100.0).powi(3);
            eprintln!("volume={volume}% decoded_peak={peak} expected={expected:.1}");
            assert!(
                (f64::from(peak) - expected).abs() < 5.0,
                "Unexpected software gain curve"
            );
        }
        std::fs::remove_dir_all(root).unwrap();
    }

    /// Exercises the bundled decoder without opening a desktop window. Run
    /// explicitly on Windows with the provisioned libmpv runtime. Raw Y4M
    /// fixtures need no external encoders and distinguish same-named files.
    #[test]
    #[ignore = "requires bundled Windows libmpv"]
    fn real_runtime_resumes_and_reopens_without_reinitializing() {
        let resources = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources");
        let root = std::env::temp_dir().join(format!("luna-startup-{}", uuid::Uuid::new_v4()));
        let paths = [root.join("a/music.y4m"), root.join("b/music.y4m")];
        for (index, path) in paths.iter().enumerate() {
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            let mut file = std::io::BufWriter::new(std::fs::File::create(path).unwrap());
            file.write_all(b"YUV4MPEG2 W160 H90 F24:1 Ip A1:1 C420jpeg\n")
                .unwrap();
            let mut frame = vec![if index == 0 { 41 } else { 81 }; 160 * 90];
            frame.extend(vec![if index == 0 { 240 } else { 90 }; 80 * 45]);
            frame.extend(vec![if index == 0 { 110 } else { 240 }; 80 * 45]);
            for _ in 0..720 {
                file.write_all(b"FRAME\n").unwrap();
                file.write_all(&frame).unwrap();
            }
        }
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
            for (index, target) in [12.0, 0.0, 5.25, 22.0].into_iter().enumerate() {
                let path = &paths[index % 2];
                let started = Instant::now();
                runtime.set_property(handle, "pause", "yes")?;
                runtime.set_property(handle, "start", &target.to_string())?;
                runtime.load_file(handle, &path.to_string_lossy())?;
                MpvBackend::wait_for_file_loaded(
                    &runtime,
                    handle,
                    Instant::now() + FILE_OPEN_TIMEOUT,
                )?;
                let actual_path = runtime
                    .property_string(handle, "path")
                    .ok_or("No decoder path")?;
                if std::fs::canonicalize(actual_path).ok() != std::fs::canonicalize(path).ok() {
                    return Err("The decoder opened the previous file".into());
                }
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
                if index == 1 {
                    runtime.run_command(
                        handle,
                        &[
                            "af",
                            "add",
                            "@luna-equalizer:lavfi=[equalizer=f=100:t=q:w=1:g=3]",
                        ],
                    )?;
                    runtime.set_property(handle, "time-pos", "0")?;
                    let active = runtime
                        .property_string(handle, "path")
                        .ok_or("No path after Start over")?;
                    if std::fs::canonicalize(active).ok() != std::fs::canonicalize(path).ok() {
                        return Err("Start over changed the decoder file".into());
                    }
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
        let _ = std::fs::remove_dir_all(root);
        result.unwrap();
    }

    #[test]
    #[ignore = "requires bundled Windows libmpv"]
    fn real_runtime_upscale_baseline_and_profile_roundtrip() {
        let root = std::env::temp_dir().join(format!("luna-upscale-dll-{}", uuid::Uuid::new_v4()));
        let cache_dir = super::upscale::prepare_shader_cache_dir(Some(&root))
            .unwrap()
            .unwrap();
        let resources = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources");
        let dll = NativeRuntimeLocator::new(Some(resources))
            .libmpv_path()
            .unwrap();
        let runtime = MpvRuntime::load(&dll).unwrap();
        let handle = runtime.create().unwrap();
        let result = (|| -> Result<(), String> {
            runtime.set_option(handle, "config", "no")?;
            runtime.set_option(handle, "terminal", "no")?;
            runtime.set_option(handle, "gpu-shader-cache-dir", &cache_dir.to_string_lossy())?;
            runtime.initialize(handle)?;
            let baseline = MpvBackend::capture_upscale_baseline(&runtime, handle);
            let balanced =
                UpscaleProfileConfig::from_baseline(&baseline, TargetUpscaleProfile::Balanced);
            for (name, value) in balanced.diff_writes(Some(&baseline)) {
                runtime.set_property(handle, name, &value)?;
            }
            assert_eq!(
                runtime.property_string(handle, "scale").as_deref(),
                Some("ewa_lanczossharp")
            );
            let restored =
                UpscaleProfileConfig::from_baseline(&baseline, TargetUpscaleProfile::Off);
            for (name, value) in restored.diff_writes(Some(&balanced)) {
                runtime.set_property(handle, name, &value)?;
            }
            assert_eq!(
                MpvBackend::capture_upscale_baseline(&runtime, handle).scale,
                baseline.scale
            );
            Ok(())
        })();
        runtime.terminate(handle);
        let _ = std::fs::remove_dir_all(root);
        result.unwrap();
    }

    #[test]
    fn audio_cleanup_filter_spec_builds_ordered_lavfi_chains() {
        assert_eq!(audio_cleanup_filter_spec(false, false), None);

        let nr = audio_cleanup_filter_spec(true, false).unwrap();
        assert!(nr.starts_with("@luna-audio-cleanup:lavfi=["));
        assert!(nr.contains("highpass=f=80"));
        assert!(nr.contains("afftdn="));
        assert!(!nr.contains("dynaudnorm"));

        let dlg = audio_cleanup_filter_spec(false, true).unwrap();
        assert!(dlg.contains("dynaudnorm="));
        assert!(dlg.contains("acompressor="));
        assert!(!dlg.contains("afftdn"));

        let both = audio_cleanup_filter_spec(true, true).unwrap();
        assert!(both.find("afftdn=").unwrap() < both.find("dynaudnorm=").unwrap());
    }

    #[test]
    #[ignore = "requires bundled Windows libmpv"]
    fn real_runtime_audio_cleanup_filters() {
        let resources = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources");
        let dll = NativeRuntimeLocator::new(Some(resources))
            .libmpv_path()
            .unwrap();
        let runtime = MpvRuntime::load(&dll).unwrap();
        let handle = runtime.create().unwrap();
        let result = (|| -> Result<(), String> {
            runtime.set_option(handle, "config", "no")?;
            runtime.set_option(handle, "terminal", "no")?;
            runtime.initialize(handle)?;
            let filter = audio_cleanup_filter_spec(true, true).unwrap();
            runtime.run_command(handle, &["af", "add", &filter])?;
            let af = runtime.property_string(handle, "af").unwrap_or_default();
            assert!(af.contains("luna-audio-cleanup"), "af={af}");
            runtime.run_command(handle, &["af", "remove", "@luna-audio-cleanup"])?;
            let af_after = runtime.property_string(handle, "af").unwrap_or_default();
            assert!(!af_after.contains("luna-audio-cleanup"), "af={af_after}");
            Ok(())
        })();
        runtime.terminate(handle);
        result.unwrap();
    }
}

#[cfg(test)]
mod subtitle_motion_tests {
    use super::*;

    #[test]
    fn rapid_reversal_reduced_motion_and_teardown_cancel_the_previous_trajectory() {
        let mut backend = MpvBackend::new();
        backend.snapshot.media_id = Some("motion-test".into());
        backend.set_subtitle_layout(0.3, true).unwrap();
        backend
            .advance_subtitle_animation(Instant::now() + Duration::from_millis(80))
            .unwrap();
        let current = backend.subtitle_bottom_inset;
        assert!(current > 0.0 && current < 0.3);
        backend.set_subtitle_layout(0.0, true).unwrap();
        assert_eq!(
            backend.subtitle_bottom_inset, current,
            "reversing must start from the rendered position"
        );
        backend
            .advance_subtitle_animation(Instant::now() + Duration::from_millis(240))
            .unwrap();
        assert_eq!(backend.subtitle_bottom_inset, 0.0);
        assert!(backend.subtitle_transition.is_none());
        backend.set_subtitle_layout(0.3, true).unwrap();
        backend
            .advance_subtitle_animation(Instant::now() + Duration::from_millis(64))
            .unwrap();
        backend.set_subtitle_layout(0.3, false).unwrap();
        assert_eq!(
            backend.subtitle_bottom_inset, 0.3,
            "reduced motion must apply the target immediately"
        );
        assert!(backend.subtitle_transition.is_none());
        backend
            .advance_subtitle_animation(Instant::now() + Duration::from_secs(1))
            .unwrap();
        assert_eq!(backend.subtitle_bottom_inset, 0.3);
        backend.set_subtitle_layout(0.0, true).unwrap();
        backend.stop().unwrap();
        assert!(backend.subtitle_transition.is_none());
        assert_eq!(backend.poll_interval(), Duration::from_millis(50));
        backend
            .advance_subtitle_animation(Instant::now() + Duration::from_secs(1))
            .unwrap();
        assert_eq!(
            backend.subtitle_bottom_inset, 0.3,
            "a stopped video's animation must not continue"
        );
    }
}
