//! Small, privacy-preserving local diagnostics for failures that need a
//! durable record even when the frontend cannot render a recovery surface.

use chrono::Utc;
use std::fmt;
use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Instant;

const MAX_LOG_BYTES: u64 = 512 * 1024;
const MAX_RETAINED_FILES: usize = 3;

#[derive(Clone)]
pub struct DiagnosticLogger {
    inner: Arc<LoggerState>,
}

#[derive(Clone, Default)]
pub struct PlaybackStartupTrace {
    pub logger: Option<DiagnosticLogger>,
    pub session: Option<u64>,
}

impl PlaybackStartupTrace {
    pub fn record(&self, stage: &str, detail: fmt::Arguments<'_>) {
        if let Some(logger) = &self.logger {
            let session = self
                .session
                .map_or_else(|| "pending".to_owned(), |id| id.to_string());
            logger.record(
                "playback.startup",
                &format!("session={session} stage={stage} {detail}"),
            );
        }
    }

    pub fn step<T>(&self, stage: &str, operation: impl FnOnce() -> T) -> T {
        if self.logger.is_none() {
            return operation();
        }
        self.record(stage, format_args!("phase=begin"));
        let started = Instant::now();
        let result = operation();
        self.record(
            stage,
            format_args!("phase=end elapsed_ms={}", started.elapsed().as_millis()),
        );
        result
    }
}

struct LoggerState {
    directory: PathBuf,
    file_name: String,
    lock: Mutex<()>,
}

impl DiagnosticLogger {
    pub fn initialize(app_data_dir: impl AsRef<Path>) -> io::Result<Self> {
        let directory = app_data_dir.as_ref().join("logs");
        fs::create_dir_all(&directory)?;
        Ok(Self {
            inner: Arc::new(LoggerState {
                directory,
                file_name: "luna-player.log".to_owned(),
                lock: Mutex::new(()),
            }),
        })
    }

    pub fn record(&self, event: &str, message: &str) {
        let safe_event = redact(event);
        let safe_message = redact(message);
        let line = format!(
            "{} [{}] {}\n",
            Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
            safe_event,
            safe_message
        );

        let Ok(_guard) = self.inner.lock.lock() else {
            return;
        };
        let path = self.current_path();
        let current_size = fs::metadata(&path)
            .map(|metadata| metadata.len())
            .unwrap_or(0);
        if current_size.saturating_add(line.len() as u64) > MAX_LOG_BYTES {
            self.rotate_locked();
        }
        let Ok(mut file) = OpenOptions::new().create(true).append(true).open(path) else {
            return;
        };
        let _ = file.write_all(line.as_bytes());
        let _ = file.flush();
    }

    #[cfg(test)]
    pub fn path(&self) -> PathBuf {
        self.current_path()
    }

    fn current_path(&self) -> PathBuf {
        self.inner.directory.join(&self.inner.file_name)
    }

    fn rotate_locked(&self) {
        let current = self.current_path();
        let oldest = self.inner.directory.join(format!(
            "{}.{}",
            self.inner.file_name,
            MAX_RETAINED_FILES - 1
        ));
        let _ = fs::remove_file(oldest);
        for index in (1..MAX_RETAINED_FILES - 1).rev() {
            let from = self
                .inner
                .directory
                .join(format!("{}.{}", self.inner.file_name, index));
            let to = self
                .inner
                .directory
                .join(format!("{}.{}", self.inner.file_name, index + 1));
            let _ = fs::rename(from, to);
        }
        let first = self
            .inner
            .directory
            .join(format!("{}.1", self.inner.file_name));
        let _ = fs::remove_file(&first);
        let _ = fs::rename(current, first);
    }
}

pub fn install_panic_hook(logger: DiagnosticLogger) {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |panic| {
        logger.record("panic", &panic.to_string());
        previous(panic);
    }));
}

fn redact(value: &str) -> String {
    value
        .split_whitespace()
        .map(|part| {
            if part.contains(":\\") || part.starts_with("\\\\") || part.starts_with('/') {
                "[path]"
            } else {
                part
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn test_root() -> PathBuf {
        let suffix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        std::env::temp_dir().join(format!("luna-diagnostics-{}-{suffix}", std::process::id()))
    }

    #[test]
    fn rotation_is_bounded_and_lines_are_single_record() {
        let root = test_root();
        let logger = DiagnosticLogger::initialize(&root).expect("logger should initialize");
        for _ in 0..20_000 {
            logger.record("test", "message\nwith control text");
        }
        let files = fs::read_dir(root.join("logs"))
            .expect("log directory")
            .flatten()
            .filter(|entry| {
                entry
                    .file_name()
                    .to_string_lossy()
                    .starts_with("luna-player.log")
            })
            .collect::<Vec<_>>();
        assert!(files.len() <= MAX_RETAINED_FILES);
        assert!(files
            .iter()
            .all(|file| file.metadata().unwrap().len() <= MAX_LOG_BYTES));
        let contents = fs::read_to_string(logger.path()).expect("current log");
        assert!(!contents.contains("message\nwith"));
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn logger_path_is_app_data_scoped() {
        let root = test_root();
        let logger = DiagnosticLogger::initialize(&root).expect("logger should initialize");
        assert_eq!(logger.path(), root.join(r"logs\luna-player.log"));
        let _ = fs::remove_dir_all(root);
    }
}
