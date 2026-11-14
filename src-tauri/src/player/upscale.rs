//! GPU upscaling profiles, geometry enlargement checks, shader cache management,
//! and the deterministic Auto performance monitor.

use crate::contracts::{
    EffectiveUpscaleProfile, PlaybackUpscaleState, UpscaleStatusCode, VideoUpscalePreset,
};
use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

pub const AUTO_POLL_INTERVAL: Duration = Duration::from_millis(500);
pub const SETTLE_DURATION: Duration = Duration::from_secs(2);
pub const BASELINE_DURATION: Duration = Duration::from_secs(3);
pub const TRIAL_DURATION: Duration = Duration::from_secs(10);
pub const DROP_WINDOW: Duration = Duration::from_secs(2);
pub const MAX_OUTPUT_DROP_INCREASE: i64 = 3;
pub const MAX_AVSYNC_DRIFT_MS: f64 = 80.0;
pub const AVSYNC_SUSTAINED_DURATION: Duration = Duration::from_secs(2);
pub const MISSING_METRICS_GRACE: Duration = Duration::from_secs(2);

const SHADER_CACHE_VERSION: &str = "v1";

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum TargetUpscaleProfile {
    #[default]
    Off,
    Balanced,
}

impl From<TargetUpscaleProfile> for EffectiveUpscaleProfile {
    fn from(value: TargetUpscaleProfile) -> Self {
        match value {
            TargetUpscaleProfile::Off => Self::Off,
            TargetUpscaleProfile::Balanced => Self::Balanced,
        }
    }
}

/// Complete rendering profile values for every property managed by upscaling.
/// Built exclusively from the immutable per-handle baseline.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct UpscaleProfileConfig {
    pub scale: Option<String>,
    pub cscale: Option<String>,
    pub dscale: Option<String>,
    pub sigmoid_upscaling: Option<String>,
    pub correct_downscaling: Option<String>,
    pub deband: Option<String>,
    pub deband_iterations: Option<String>,
    pub deband_threshold: Option<String>,
    pub glsl_shaders: Option<String>,
}

impl UpscaleProfileConfig {
    pub fn from_baseline(baseline: &Self, target: TargetUpscaleProfile) -> Self {
        let mut resolved = baseline.clone();
        if matches!(target, TargetUpscaleProfile::Balanced) {
            resolved.scale = Some("ewa_lanczossharp".to_owned());
        }
        resolved
    }

    pub fn entries(&self) -> [(&'static str, &Option<String>); 9] {
        [
            ("scale", &self.scale),
            ("cscale", &self.cscale),
            ("dscale", &self.dscale),
            ("sigmoid-upscaling", &self.sigmoid_upscaling),
            ("correct-downscaling", &self.correct_downscaling),
            ("deband", &self.deband),
            ("deband-iterations", &self.deband_iterations),
            ("deband-threshold", &self.deband_threshold),
            ("glsl-shaders", &self.glsl_shaders),
        ]
    }

    /// Returns only the properties that differ from `current`, avoiding
    /// unnecessary renderer reconfiguration.
    pub fn diff_writes(&self, current: Option<&Self>) -> Vec<(&'static str, String)> {
        let mut writes = Vec::new();
        for (name, target_value) in self.entries() {
            let current_value = current.and_then(|cfg| {
                cfg.entries()
                    .into_iter()
                    .find(|(candidate, _)| *candidate == name)
                    .map(|(_, value)| value)
            });
            if current_value == Some(target_value) {
                continue;
            }
            // Preserve empty/default values by writing "" when a property was
            // originally unset/empty in baseline.
            let write_value = target_value.clone().unwrap_or_default();
            writes.push((name, write_value));
        }
        writes
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct VideoGeometry {
    pub source_width: i64,
    pub source_height: i64,
    pub output_width: i64,
    pub output_height: i64,
    pub margin_left: i64,
    pub margin_top: i64,
    pub margin_right: i64,
    pub margin_bottom: i64,
}

impl VideoGeometry {
    pub fn displayed_dimensions(&self) -> Option<(i64, i64)> {
        if self.source_width <= 0 || self.source_height <= 0 {
            return None;
        }
        if self.output_width <= 0 || self.output_height <= 0 {
            return None;
        }
        let displayed_width = self.output_width - self.margin_left - self.margin_right;
        let displayed_height = self.output_height - self.margin_top - self.margin_bottom;
        if displayed_width <= 0 || displayed_height <= 0 {
            return None;
        }
        Some((displayed_width, displayed_height))
    }

    /// True only when the displayed physical video rectangle enlarges the
    /// aspect-corrected/rotated source dimensions.
    pub fn is_enlarging(&self) -> Option<bool> {
        let (displayed_width, displayed_height) = self.displayed_dimensions()?;
        Some(displayed_width > self.source_width || displayed_height > self.source_height)
    }
}

/// Prepare the app-owned shader cache directory beneath `app_cache_dir`,
/// removing obsolete cache versions and tolerating unwritable directories.
pub fn prepare_shader_cache_dir(app_cache_dir: Option<&Path>) -> Result<Option<PathBuf>, String> {
    let Some(root) = app_cache_dir else {
        return Ok(None);
    };
    let cache_root = root.join("mpv-shader-cache");
    let current_dir = cache_root.join(SHADER_CACHE_VERSION);

    if let Ok(entries) = std::fs::read_dir(&cache_root) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.file_name().and_then(|name| name.to_str()) != Some(SHADER_CACHE_VERSION) {
                let _ = if path.is_dir() {
                    std::fs::remove_dir_all(&path)
                } else {
                    std::fs::remove_file(&path)
                };
            }
        }
    }

    std::fs::create_dir_all(&current_dir).map_err(|error| {
        format!(
            "Unable to prepare shader cache directory {}: {error}",
            current_dir.display()
        )
    })?;
    let probe = current_dir.join(".luna-cache-write-check");
    std::fs::write(&probe, b"ok").map_err(|error| {
        format!(
            "Shader cache directory {} is not writable: {error}",
            current_dir.display()
        )
    })?;
    let _ = std::fs::remove_file(&probe);
    Ok(Some(current_dir))
}

#[derive(Clone, Debug, PartialEq)]
pub struct AutoSample {
    pub native_gpu: bool,
    pub enlarging: Option<bool>,
    pub hwdec_current: Option<String>,
    pub frame_drop_count: Option<i64>,
    pub decoder_frame_drop_count: Option<i64>,
    pub avsync_ms: Option<f64>,
    pub paused_or_buffering_or_seeking: bool,
    pub speed: f64,
    pub reconfigured: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum AutoPhase {
    WaitingEligibility,
    SettlingBaseline { started_at: Instant },
    SamplingBaseline { started_at: Instant },
    TrialBalanced { started_at: Instant },
    ActiveBalanced,
    LatchedOff { status: UpscaleStatusCode },
}

#[derive(Clone, Debug, PartialEq)]
pub struct AutoDecision {
    pub target_profile: TargetUpscaleProfile,
    pub status: UpscaleStatusCode,
    pub reason: String,
    pub diagnostic_reason: Option<String>,
}

/// Deterministic performance monitor for `VideoUpscalePreset::Auto`.
/// Driven exclusively on the serialized playback worker thread.
#[derive(Debug)]
pub struct AutoMonitor {
    phase: AutoPhase,
    last_speed: Option<f64>,
    last_frame_drops: Option<i64>,
    last_decoder_drops: Option<i64>,
    baseline_avsync_ms: Option<f64>,
    baseline_avsync_samples: Vec<f64>,
    output_drop_window: VecDeque<(Instant, i64)>,
    decoder_drop_window: VecDeque<(Instant, i64)>,
    avsync_drift_since: Option<Instant>,
    missing_metrics_since: Option<Instant>,
    monitoring_settle_until: Option<Instant>,
    was_paused_or_seeking: bool,
    last_poll: Option<Instant>,
}

impl Default for AutoMonitor {
    fn default() -> Self {
        Self::new()
    }
}

impl AutoMonitor {
    pub fn new() -> Self {
        Self {
            phase: AutoPhase::WaitingEligibility,
            last_speed: None,
            last_frame_drops: None,
            last_decoder_drops: None,
            baseline_avsync_ms: None,
            baseline_avsync_samples: Vec::new(),
            output_drop_window: VecDeque::new(),
            decoder_drop_window: VecDeque::new(),
            avsync_drift_since: None,
            missing_metrics_since: None,
            monitoring_settle_until: None,
            was_paused_or_seeking: false,
            last_poll: None,
        }
    }

    pub fn reset_session(&mut self) {
        *self = Self::new();
    }

    pub fn retry_explicit(&mut self) {
        self.reset_session();
    }

    pub fn latch_failure(&mut self, reason: &str) -> AutoDecision {
        self.phase = AutoPhase::LatchedOff {
            status: UpscaleStatusCode::Failed,
        };
        AutoDecision {
            target_profile: TargetUpscaleProfile::Off,
            status: UpscaleStatusCode::Failed,
            reason: reason.to_owned(),
            diagnostic_reason: Some(reason.to_owned()),
        }
    }

    pub fn should_poll(&self, now: Instant) -> bool {
        self.last_poll
            .is_none_or(|previous| now.saturating_duration_since(previous) >= AUTO_POLL_INTERVAL)
    }

    pub fn step(&mut self, now: Instant, sample: &AutoSample) -> AutoDecision {
        self.last_poll = Some(now);

        if let AutoPhase::LatchedOff { status } = self.phase {
            return AutoDecision {
                target_profile: TargetUpscaleProfile::Off,
                status,
                reason: match status {
                    UpscaleStatusCode::Failed => {
                        "Enhancement disabled for this session after an error.".to_owned()
                    }
                    _ => "Reduced for smooth playback.".to_owned(),
                },
                diagnostic_reason: None,
            };
        }

        if !sample.native_gpu {
            self.reset_sampling_buffers();
            self.phase = AutoPhase::WaitingEligibility;
            return AutoDecision {
                target_profile: TargetUpscaleProfile::Off,
                status: UpscaleStatusCode::Unavailable,
                reason: "Unavailable without native GPU output.".to_owned(),
                diagnostic_reason: None,
            };
        }

        if sample.enlarging == Some(false) {
            self.reset_sampling_buffers();
            self.phase = AutoPhase::WaitingEligibility;
            return AutoDecision {
                target_profile: TargetUpscaleProfile::Off,
                status: UpscaleStatusCode::NotEnlarging,
                reason: "Not enlarging video.".to_owned(),
                diagnostic_reason: None,
            };
        }

        if sample.hwdec_current.as_deref() != Some("d3d11va") {
            let was_active = matches!(
                self.phase,
                AutoPhase::TrialBalanced { .. } | AutoPhase::ActiveBalanced
            );
            self.reset_sampling_buffers();
            self.phase = AutoPhase::WaitingEligibility;
            let status = if sample.hwdec_current.is_some() {
                UpscaleStatusCode::IneligibleDecoder
            } else {
                UpscaleStatusCode::CheckingPerformance
            };
            let reason = match sample.hwdec_current.as_deref() {
                Some("no") => "Software decoding active; keeping original settings.".to_owned(),
                Some(_) => {
                    "Hardware zero-copy decoder inactive; keeping original settings.".to_owned()
                }
                None => "Checking decoder eligibility.".to_owned(),
            };
            return AutoDecision {
                target_profile: TargetUpscaleProfile::Off,
                status,
                reason: reason.clone(),
                diagnostic_reason: if was_active { Some(reason) } else { None },
            };
        }

        if sample.enlarging.is_none() {
            self.reset_sampling_buffers();
            self.phase = AutoPhase::WaitingEligibility;
            return AutoDecision {
                target_profile: TargetUpscaleProfile::Off,
                status: UpscaleStatusCode::CheckingPerformance,
                reason: "Checking video dimensions.".to_owned(),
                diagnostic_reason: None,
            };
        }

        // Pause/seek/buffering intervals pause sampling and force a clean rebase
        // + settle period afterward.
        if sample.paused_or_buffering_or_seeking {
            self.was_paused_or_seeking = true;
            self.rebase_counters(sample);
            self.avsync_drift_since = None;
            self.missing_metrics_since = None;
            return self.current_steady_decision();
        }

        let speed_changed = self
            .last_speed
            .is_some_and(|prev| (prev - sample.speed).abs() > 0.01);
        self.last_speed = Some(sample.speed);

        if self.was_paused_or_seeking || sample.reconfigured || speed_changed {
            let resumed_only = self.was_paused_or_seeking && !sample.reconfigured && !speed_changed;
            self.was_paused_or_seeking = false;
            self.rebase_counters(sample);
            self.avsync_drift_since = None;
            self.missing_metrics_since = None;
            if resumed_only
                && matches!(
                    self.phase,
                    AutoPhase::TrialBalanced { .. } | AutoPhase::ActiveBalanced
                )
            {
                // Resuming from pause or seek during an active/trial phase keeps
                // Balanced enabled while suppressing false drops during settle.
                self.monitoring_settle_until = Some(now + SETTLE_DURATION);
            } else {
                // Reconfiguration, speed changes, or early-phase pauses restart
                // baseline sampling without clearing failure latches.
                self.monitoring_settle_until = None;
                self.baseline_avsync_ms = None;
                self.baseline_avsync_samples.clear();
                self.phase = AutoPhase::SettlingBaseline { started_at: now };
            }
        }

        match self.phase {
            AutoPhase::WaitingEligibility => {
                self.rebase_counters(sample);
                self.baseline_avsync_ms = None;
                self.baseline_avsync_samples.clear();
                self.phase = AutoPhase::SettlingBaseline { started_at: now };
                self.current_steady_decision()
            }
            AutoPhase::SettlingBaseline { started_at } => {
                self.rebase_counters(sample);
                if now.saturating_duration_since(started_at) >= SETTLE_DURATION {
                    self.phase = AutoPhase::SamplingBaseline { started_at: now };
                }
                self.current_steady_decision()
            }
            AutoPhase::SamplingBaseline { started_at } => {
                let Some((output_delta, decoder_delta, avsync_ms)) =
                    self.record_deltas(now, sample)
                else {
                    if self.missing_metrics_expired(now) {
                        return self.latch_reduced(
                            "Monitoring metrics unavailable; keeping original settings.",
                        );
                    }
                    return self.current_steady_decision();
                };

                if output_delta > 0 || decoder_delta > 0 {
                    // Baseline playback is already dropping frames; stay Off.
                    if self.recent_output_drops(now) >= MAX_OUTPUT_DROP_INCREASE
                        || self.recent_decoder_drops(now) >= 2
                    {
                        return self.latch_reduced(
                            "Baseline playback has frame drops; keeping original settings.",
                        );
                    }
                }
                self.baseline_avsync_samples.push(avsync_ms.abs());

                if now.saturating_duration_since(started_at) >= BASELINE_DURATION {
                    let avg = if self.baseline_avsync_samples.is_empty() {
                        avsync_ms.abs()
                    } else {
                        self.baseline_avsync_samples.iter().sum::<f64>()
                            / self.baseline_avsync_samples.len() as f64
                    };
                    self.baseline_avsync_ms = Some(avg);
                    self.output_drop_window.clear();
                    self.decoder_drop_window.clear();
                    self.avsync_drift_since = None;
                    self.phase = AutoPhase::TrialBalanced { started_at: now };
                }
                self.current_steady_decision()
            }
            AutoPhase::TrialBalanced { started_at } => {
                if let Some(fallback) = self.check_monitoring(now, sample) {
                    return fallback;
                }
                if now.saturating_duration_since(started_at) >= TRIAL_DURATION {
                    self.phase = AutoPhase::ActiveBalanced;
                }
                self.current_steady_decision()
            }
            AutoPhase::ActiveBalanced => {
                if let Some(fallback) = self.check_monitoring(now, sample) {
                    return fallback;
                }
                self.current_steady_decision()
            }
            AutoPhase::LatchedOff { .. } => self.current_steady_decision(),
        }
    }

    fn current_steady_decision(&self) -> AutoDecision {
        match self.phase {
            AutoPhase::WaitingEligibility
            | AutoPhase::SettlingBaseline { .. }
            | AutoPhase::SamplingBaseline { .. } => AutoDecision {
                target_profile: TargetUpscaleProfile::Off,
                status: UpscaleStatusCode::CheckingPerformance,
                reason: "Checking playback stability.".to_owned(),
                diagnostic_reason: None,
            },
            AutoPhase::TrialBalanced { .. } => AutoDecision {
                target_profile: TargetUpscaleProfile::Balanced,
                status: UpscaleStatusCode::CheckingPerformance,
                reason: "Testing Balanced enhancement.".to_owned(),
                diagnostic_reason: None,
            },
            AutoPhase::ActiveBalanced => AutoDecision {
                target_profile: TargetUpscaleProfile::Balanced,
                status: UpscaleStatusCode::Active,
                reason: "Balanced enhancement active.".to_owned(),
                diagnostic_reason: None,
            },
            AutoPhase::LatchedOff { status } => AutoDecision {
                target_profile: TargetUpscaleProfile::Off,
                status,
                reason: "Reduced for smooth playback.".to_owned(),
                diagnostic_reason: None,
            },
        }
    }

    fn check_monitoring(&mut self, now: Instant, sample: &AutoSample) -> Option<AutoDecision> {
        if let Some(until) = self.monitoring_settle_until {
            if now < until {
                self.rebase_counters(sample);
                self.avsync_drift_since = None;
                self.missing_metrics_since = None;
                return None;
            }
            self.monitoring_settle_until = None;
        }
        let Some((_output_delta, _decoder_delta, avsync_ms)) = self.record_deltas(now, sample)
        else {
            if self.missing_metrics_expired(now) {
                return Some(self.latch_reduced(
                    "Monitoring metrics became unavailable; restored original settings.",
                ));
            }
            return None;
        };

        if self.recent_output_drops(now) >= MAX_OUTPUT_DROP_INCREASE {
            return Some(
                self.latch_reduced("Reduced for smooth playback after video output drops."),
            );
        }

        if self.recent_decoder_drops(now) >= 2 {
            return Some(
                self.latch_reduced("Reduced for smooth playback due to decoder headroom limits."),
            );
        }

        let baseline = self.baseline_avsync_ms.unwrap_or(0.0);
        let drift = avsync_ms.abs() - baseline;
        if drift > MAX_AVSYNC_DRIFT_MS {
            let since = *self.avsync_drift_since.get_or_insert(now);
            if now.saturating_duration_since(since) >= AVSYNC_SUSTAINED_DURATION {
                return Some(
                    self.latch_reduced("Reduced for smooth playback after A/V sync drift."),
                );
            }
        } else {
            self.avsync_drift_since = None;
        }

        None
    }

    fn latch_reduced(&mut self, diagnostic: &str) -> AutoDecision {
        self.phase = AutoPhase::LatchedOff {
            status: UpscaleStatusCode::ReducedForSmoothPlayback,
        };
        AutoDecision {
            target_profile: TargetUpscaleProfile::Off,
            status: UpscaleStatusCode::ReducedForSmoothPlayback,
            reason: "Reduced for smooth playback.".to_owned(),
            diagnostic_reason: Some(diagnostic.to_owned()),
        }
    }

    fn missing_metrics_expired(&mut self, now: Instant) -> bool {
        let since = *self.missing_metrics_since.get_or_insert(now);
        now.saturating_duration_since(since) >= MISSING_METRICS_GRACE
    }

    fn record_deltas(&mut self, now: Instant, sample: &AutoSample) -> Option<(i64, i64, f64)> {
        let output_total = sample.frame_drop_count?;
        let decoder_total = sample.decoder_frame_drop_count?;
        let avsync_ms = sample.avsync_ms?;
        if !avsync_ms.is_finite() {
            return None;
        }
        self.missing_metrics_since = None;

        let output_delta = match self.last_frame_drops {
            Some(prev) if output_total >= prev => output_total - prev,
            _ => 0,
        };
        self.last_frame_drops = Some(output_total);
        if output_delta > 0 {
            self.output_drop_window.push_back((now, output_delta));
        }

        let decoder_delta = match self.last_decoder_drops {
            Some(prev) if decoder_total >= prev => decoder_total - prev,
            _ => 0,
        };
        self.last_decoder_drops = Some(decoder_total);
        if decoder_delta > 0 {
            self.decoder_drop_window.push_back((now, decoder_delta));
        }

        self.prune_windows(now);
        Some((output_delta, decoder_delta, avsync_ms))
    }

    fn prune_windows(&mut self, now: Instant) {
        while let Some((timestamp, _)) = self.output_drop_window.front() {
            if now.saturating_duration_since(*timestamp) > DROP_WINDOW {
                self.output_drop_window.pop_front();
            } else {
                break;
            }
        }
        while let Some((timestamp, _)) = self.decoder_drop_window.front() {
            if now.saturating_duration_since(*timestamp) > DROP_WINDOW {
                self.decoder_drop_window.pop_front();
            } else {
                break;
            }
        }
    }

    fn recent_output_drops(&mut self, now: Instant) -> i64 {
        self.prune_windows(now);
        self.output_drop_window
            .iter()
            .map(|(_, count)| *count)
            .sum()
    }

    fn recent_decoder_drops(&mut self, now: Instant) -> i64 {
        self.prune_windows(now);
        self.decoder_drop_window
            .iter()
            .map(|(_, count)| *count)
            .sum()
    }

    fn rebase_counters(&mut self, sample: &AutoSample) {
        self.last_frame_drops = sample.frame_drop_count;
        self.last_decoder_drops = sample.decoder_frame_drop_count;
        self.output_drop_window.clear();
        self.decoder_drop_window.clear();
    }

    fn reset_sampling_buffers(&mut self) {
        self.last_frame_drops = None;
        self.last_decoder_drops = None;
        self.baseline_avsync_ms = None;
        self.baseline_avsync_samples.clear();
        self.output_drop_window.clear();
        self.decoder_drop_window.clear();
        self.avsync_drift_since = None;
        self.missing_metrics_since = None;
        self.monitoring_settle_until = None;
        self.was_paused_or_seeking = false;
    }
}

pub fn compatibility_upscale_state(
    requested_preset: VideoUpscalePreset,
    revision: u64,
) -> PlaybackUpscaleState {
    PlaybackUpscaleState {
        requested_preset,
        effective_profile: EffectiveUpscaleProfile::Unavailable,
        status: UpscaleStatusCode::Unavailable,
        reason: "Upscaling is unavailable in compatibility mode.".to_owned(),
        error: None,
        revision,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn baseline_sample() -> UpscaleProfileConfig {
        UpscaleProfileConfig {
            scale: Some("lanczos".into()),
            cscale: Some(String::new()),
            dscale: Some("hermite".into()),
            sigmoid_upscaling: Some("yes".into()),
            correct_downscaling: Some("yes".into()),
            deband: Some("no".into()),
            deband_iterations: Some("1".into()),
            deband_threshold: Some("48".into()),
            glsl_shaders: Some(String::new()),
        }
    }

    fn healthy_auto_sample() -> AutoSample {
        AutoSample {
            native_gpu: true,
            enlarging: Some(true),
            hwdec_current: Some("d3d11va".into()),
            frame_drop_count: Some(0),
            decoder_frame_drop_count: Some(0),
            avsync_ms: Some(1.5),
            paused_or_buffering_or_seeking: false,
            speed: 1.0,
            reconfigured: false,
        }
    }

    #[test]
    fn profile_resolution_and_diff_restore_immutable_baseline_exactly() {
        let base = baseline_sample();
        let balanced = UpscaleProfileConfig::from_baseline(&base, TargetUpscaleProfile::Balanced);
        assert_eq!(balanced.scale.as_deref(), Some("ewa_lanczossharp"));
        assert_eq!(balanced.cscale, base.cscale);
        assert_eq!(balanced.dscale, base.dscale);
        assert_eq!(balanced.deband, base.deband);
        assert_eq!(balanced.glsl_shaders, base.glsl_shaders);

        let diff_to_balanced = balanced.diff_writes(Some(&base));
        assert_eq!(
            diff_to_balanced,
            vec![("scale", "ewa_lanczossharp".to_owned())]
        );

        let restored = UpscaleProfileConfig::from_baseline(&base, TargetUpscaleProfile::Off);
        assert_eq!(restored, base);
        assert_eq!(
            restored.diff_writes(Some(&balanced)),
            vec![("scale", "lanczos".to_owned())]
        );
        assert!(restored.diff_writes(Some(&base)).is_empty());
    }

    #[test]
    fn enlargement_geometry_accounts_for_letterbox_margins() {
        let fit_1080_from_720 = VideoGeometry {
            source_width: 1280,
            source_height: 720,
            output_width: 1920,
            output_height: 1080,
            margin_left: 0,
            margin_top: 0,
            margin_right: 0,
            margin_bottom: 0,
        };
        assert_eq!(fit_1080_from_720.is_enlarging(), Some(true));

        let native_720_in_1080_letterbox = VideoGeometry {
            source_width: 1280,
            source_height: 720,
            output_width: 1920,
            output_height: 1080,
            margin_left: 320,
            margin_top: 180,
            margin_right: 320,
            margin_bottom: 180,
        };
        assert_eq!(
            native_720_in_1080_letterbox.displayed_dimensions(),
            Some((1280, 720))
        );
        assert_eq!(native_720_in_1080_letterbox.is_enlarging(), Some(false));

        let downscaled_4k_in_1080 = VideoGeometry {
            source_width: 3840,
            source_height: 2160,
            output_width: 1920,
            output_height: 1080,
            margin_left: 0,
            margin_top: 0,
            margin_right: 0,
            margin_bottom: 0,
        };
        assert_eq!(downscaled_4k_in_1080.is_enlarging(), Some(false));
    }

    #[test]
    fn auto_promotes_healthy_playback_and_latches_off_on_output_drops() {
        let t0 = Instant::now();
        let mut monitor = AutoMonitor::new();
        let mut sample = healthy_auto_sample();

        // Start settling (2s) + baseline (3s) -> trial at 5s -> active at 15s.
        assert_eq!(
            monitor.step(t0, &sample).target_profile,
            TargetUpscaleProfile::Off
        );
        assert_eq!(
            monitor
                .step(t0 + Duration::from_secs(2), &sample)
                .target_profile,
            TargetUpscaleProfile::Off
        );
        assert_eq!(
            monitor
                .step(t0 + Duration::from_secs(5), &sample)
                .target_profile,
            TargetUpscaleProfile::Balanced
        );
        let active = monitor.step(t0 + Duration::from_secs(15), &sample);
        assert_eq!(active.target_profile, TargetUpscaleProfile::Balanced);
        assert_eq!(active.status, UpscaleStatusCode::Active);

        // Induce 3 output drops within 2s -> falls back and latches Off.
        sample.frame_drop_count = Some(3);
        let fallback = monitor.step(t0 + Duration::from_secs(16), &sample);
        assert_eq!(fallback.target_profile, TargetUpscaleProfile::Off);
        assert_eq!(fallback.status, UpscaleStatusCode::ReducedForSmoothPlayback);

        // Seek / resize / reconfiguration must NOT clear the session latch.
        sample.reconfigured = true;
        sample.paused_or_buffering_or_seeking = true;
        assert_eq!(
            monitor
                .step(t0 + Duration::from_secs(17), &sample)
                .target_profile,
            TargetUpscaleProfile::Off
        );
        sample.reconfigured = false;
        sample.paused_or_buffering_or_seeking = false;
        assert_eq!(
            monitor
                .step(t0 + Duration::from_secs(30), &sample)
                .target_profile,
            TargetUpscaleProfile::Off
        );

        // Explicit retry or new session clears the latch.
        monitor.retry_explicit();
        assert_eq!(
            monitor.step(t0 + Duration::from_secs(31), &sample).status,
            UpscaleStatusCode::CheckingPerformance
        );
    }

    #[test]
    fn auto_handles_avsync_drift_decoder_drops_missing_metrics_and_software_decode() {
        let t0 = Instant::now();
        // Software decode stays Off.
        let mut sw = AutoMonitor::new();
        let mut sample = healthy_auto_sample();
        sample.hwdec_current = Some("no".into());
        let decision = sw.step(t0, &sample);
        assert_eq!(decision.target_profile, TargetUpscaleProfile::Off);
        assert_eq!(decision.status, UpscaleStatusCode::IneligibleDecoder);

        // A/V drift > 80ms sustained for 2s triggers fallback.
        let mut drift_mon = AutoMonitor::new();
        sample = healthy_auto_sample();
        drift_mon.step(t0, &sample);
        drift_mon.step(t0 + Duration::from_secs(2), &sample);
        assert_eq!(
            drift_mon
                .step(t0 + Duration::from_secs(5), &sample)
                .target_profile,
            TargetUpscaleProfile::Balanced
        );
        sample.avsync_ms = Some(120.0);
        assert_eq!(
            drift_mon
                .step(t0 + Duration::from_secs(6), &sample)
                .target_profile,
            TargetUpscaleProfile::Balanced
        );
        let drifted = drift_mon.step(t0 + Duration::from_secs(8), &sample);
        assert_eq!(drifted.target_profile, TargetUpscaleProfile::Off);
        assert_eq!(drifted.status, UpscaleStatusCode::ReducedForSmoothPlayback);

        // Missing metrics never count as zero drops and time out to Off.
        let mut missing_mon = AutoMonitor::new();
        sample = healthy_auto_sample();
        missing_mon.step(t0, &sample);
        missing_mon.step(t0 + Duration::from_secs(2), &sample);
        sample.frame_drop_count = None;
        missing_mon.step(t0 + Duration::from_secs(3), &sample);
        let timed_out = missing_mon.step(t0 + Duration::from_secs(5), &sample);
        assert_eq!(timed_out.target_profile, TargetUpscaleProfile::Off);
        assert_eq!(
            timed_out.status,
            UpscaleStatusCode::ReducedForSmoothPlayback
        );

        // Counter reset during pause/seek does not look like drops.
        let mut rebase_mon = AutoMonitor::new();
        sample = healthy_auto_sample();
        sample.frame_drop_count = Some(50);
        rebase_mon.step(t0, &sample);
        rebase_mon.step(t0 + Duration::from_secs(2), &sample);
        assert_eq!(
            rebase_mon
                .step(t0 + Duration::from_secs(5), &sample)
                .target_profile,
            TargetUpscaleProfile::Balanced
        );
        sample.paused_or_buffering_or_seeking = true;
        sample.frame_drop_count = Some(0);
        rebase_mon.step(t0 + Duration::from_secs(6), &sample);
        sample.paused_or_buffering_or_seeking = false;
        sample.frame_drop_count = Some(0);
        assert_eq!(
            rebase_mon
                .step(t0 + Duration::from_secs(7), &sample)
                .target_profile,
            TargetUpscaleProfile::Balanced
        );
    }

    #[test]
    fn shader_cache_preparation_cleans_obsolete_versions_and_verifies_writability() {
        let root = std::env::temp_dir().join(format!("luna-cache-{}", uuid::Uuid::new_v4()));
        let obsolete = root.join("mpv-shader-cache").join("v0");
        std::fs::create_dir_all(&obsolete).unwrap();
        std::fs::write(obsolete.join("old.bin"), b"stale").unwrap();

        let prepared = prepare_shader_cache_dir(Some(&root)).unwrap().unwrap();
        assert!(prepared.ends_with(Path::new("mpv-shader-cache").join(SHADER_CACHE_VERSION)));
        assert!(prepared.is_dir());
        assert!(!obsolete.exists());

        let _ = std::fs::remove_dir_all(root);
    }
}
