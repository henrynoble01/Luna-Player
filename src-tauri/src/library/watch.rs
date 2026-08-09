use std::collections::HashMap;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use std::thread;
use std::time::Duration;

use tauri::{AppHandle, Emitter};

use crate::contracts::{CommandError, CommandErrorCode, DirectoryInvalidatedEvent};

use super::directory_fingerprint;

struct WatchHandle {
    stop: Arc<AtomicBool>,
}

#[derive(Clone, Default)]
pub struct DirectoryWatchers {
    handles: Arc<Mutex<HashMap<String, WatchHandle>>>,
}

impl DirectoryWatchers {
    pub fn watch(&self, app: &AppHandle, path: String) -> Result<(), CommandError> {
        let (canonical_path, fingerprint) = directory_fingerprint(&path)?;
        let stop = Arc::new(AtomicBool::new(false));
        let previous_stop = self
            .handles
            .lock()
            .map_err(|_| {
                CommandError::new(
                    CommandErrorCode::Internal,
                    "directory watcher state is unavailable",
                )
            })?
            .insert(canonical_path.clone(), WatchHandle { stop: stop.clone() });
        if let Some(previous) = previous_stop {
            previous.stop.store(true, Ordering::Release);
        }

        let app = app.clone();
        thread::Builder::new()
            .name("luna-directory-watcher".to_owned())
            .spawn(move || {
                let mut fingerprint = fingerprint;
                while !stop.load(Ordering::Acquire) {
                    thread::sleep(Duration::from_secs(1));
                    if stop.load(Ordering::Acquire) {
                        break;
                    }
                    let Ok((_, next_fingerprint)) = directory_fingerprint(&canonical_path) else {
                        continue;
                    };
                    if next_fingerprint != fingerprint {
                        fingerprint = next_fingerprint;
                        let _ = app.emit(
                            "directory_invalidated",
                            DirectoryInvalidatedEvent {
                                path: canonical_path.clone(),
                            },
                        );
                    }
                }
            })
            .map_err(|error| {
                CommandError::new(
                    CommandErrorCode::Internal,
                    format!("directory watcher could not start: {error}"),
                )
            })?;
        Ok(())
    }
}

impl Drop for DirectoryWatchers {
    fn drop(&mut self) {
        if let Ok(handles) = self.handles.lock() {
            for handle in handles.values() {
                handle.stop.store(true, Ordering::Release);
            }
        }
    }
}
