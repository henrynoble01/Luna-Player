use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime};

use super::types::{CommandError, CommandErrorCode, PlaybackError};

pub const EXTENSIONS: &str = "srt,ass,ssa,vtt";

pub const POSITION_TRANSITION_DURATION: Duration = Duration::from_millis(220);
pub const POSITION_FRAME_INTERVAL: Duration = Duration::from_millis(16);

pub struct PositionTransition {
    from: f64,
    pub target: f64,
    started: Instant,
}

impl PositionTransition {
    pub fn new(from: f64, target: f64, started: Instant) -> Self {
        Self {
            from,
            target,
            started,
        }
    }

    pub fn sample(&self, now: Instant) -> (f64, bool) {
        let progress = (now.saturating_duration_since(self.started).as_secs_f64()
            / POSITION_TRANSITION_DURATION.as_secs_f64())
        .min(1.0);
        if progress >= 1.0 {
            return (self.target, true);
        }
        let eased = 1.0 - (1.0 - progress).powi(3);
        (
            self.from + (self.target - self.from) * eased,
            progress >= 1.0,
        )
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SubtitleFile {
    pub path: PathBuf,
    size: u64,
    modified: SystemTime,
}

pub fn validate(path: &Path) -> Result<SubtitleFile, PlaybackError> {
    let fail =
        |code, message| CommandError::with_path(code, message, path.to_string_lossy().into_owned());
    let path = path.canonicalize().map_err(|error| {
        fail(
            if error.kind() == std::io::ErrorKind::NotFound {
                CommandErrorCode::NotFound
            } else {
                CommandErrorCode::AccessDenied
            },
            "The subtitle file could not be opened.",
        )
    })?;
    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("");
    if !EXTENSIONS
        .split(',')
        .any(|allowed| allowed.eq_ignore_ascii_case(extension))
    {
        return Err(fail(
            CommandErrorCode::UnsupportedMedia,
            "Choose an SRT, ASS, SSA, or VTT subtitle file.",
        ));
    }
    let file = std::fs::File::open(&path).map_err(|_| {
        fail(
            CommandErrorCode::AccessDenied,
            "The subtitle file is unreadable.",
        )
    })?;
    let metadata = file.metadata().map_err(|_| {
        fail(
            CommandErrorCode::AccessDenied,
            "The subtitle file is unreadable.",
        )
    })?;
    if !metadata.is_file() {
        return Err(fail(
            CommandErrorCode::InvalidPath,
            "Choose a subtitle file.",
        ));
    }
    let modified = metadata.modified().map_err(|_| {
        fail(
            CommandErrorCode::AccessDenied,
            "The subtitle file is unreadable.",
        )
    })?;
    Ok(SubtitleFile {
        path,
        size: metadata.len(),
        modified,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn subtitle_motion_is_eased_bounded_and_reversible_without_a_jump() {
        let start = Instant::now();
        let motion = PositionTransition::new(0.0, 0.25, start);
        let mut previous = 0.0;
        for milliseconds in (0..=240).step_by(16) {
            let (inset, done) = motion.sample(start + Duration::from_millis(milliseconds));
            assert!(
                (previous..=0.25).contains(&inset),
                "movement must not overshoot or move backwards"
            );
            assert_eq!(done, milliseconds >= 220);
            previous = inset;
        }
        assert_eq!(previous, 0.25);
        let sample = |milliseconds| motion.sample(start + Duration::from_millis(milliseconds)).0;
        assert!(
            sample(40) - sample(20) > sample(200) - sample(180),
            "movement should settle gently"
        );
        let reversed_at = start + Duration::from_millis(80);
        let current = motion.sample(reversed_at).0;
        let reversed = PositionTransition::new(current, 0.0, reversed_at);
        assert_eq!(reversed.sample(reversed_at), (current, false));
        let midpoint = reversed.sample(reversed_at + Duration::from_millis(100)).0;
        assert!(midpoint > 0.0 && midpoint < current);
        assert_eq!(
            reversed.sample(reversed_at + POSITION_TRANSITION_DURATION),
            (0.0, true)
        );
    }

    #[test]
    fn validates_formats_aliases_and_changed_files() {
        let directory = std::env::temp_dir().join(format!("luna-subs-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&directory).unwrap();
        for extension in ["srt", "ASS", "SsA", "VTT"] {
            let path = directory.join(format!("日本語 captions.{extension}"));
            std::fs::write(&path, "subtitle").unwrap();
            let original = validate(&path).unwrap();
            assert_eq!(
                original,
                validate(&directory.join(".").join(path.file_name().unwrap())).unwrap()
            );
            std::fs::write(&path, "changed subtitle").unwrap();
            assert_ne!(original, validate(&path).unwrap());
        }
        let unsupported = directory.join("bad.txt");
        std::fs::write(&unsupported, "text").unwrap();
        assert_eq!(
            validate(&unsupported).unwrap_err().code,
            CommandErrorCode::UnsupportedMedia
        );
        assert_eq!(
            validate(&directory.join("missing.srt")).unwrap_err().code,
            CommandErrorCode::NotFound
        );
        assert!(validate(&directory).is_err());
        std::fs::remove_dir_all(directory).unwrap();
    }
}
