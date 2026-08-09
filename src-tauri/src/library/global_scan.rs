use std::collections::{HashSet, VecDeque};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use std::thread;
use std::time::Duration;

use crate::contracts::{CommandError, CommandErrorCode, MediaType};
use crate::database::{self, DatabaseState};

use super::metadata::{
    classify_scannable_media, read_media_metadata_with_probe, FfprobeMediaProbe,
};

const DATABASE_BATCH_SIZE: usize = 32;
const PROGRESS_INTERVAL: usize = 128;
const COOPERATIVE_YIELD_INTERVAL: usize = 32;

#[derive(Clone, Default)]
pub(crate) struct LibraryScanState {
    running: Arc<AtomicBool>,
}

impl LibraryScanState {
    pub(crate) fn try_start(&self) -> bool {
        self.running
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Relaxed)
            .is_ok()
    }

    pub(crate) fn finish(&self) {
        self.running.store(false, Ordering::Release);
    }
}

#[derive(Debug, Clone)]
pub(crate) struct LibraryScanProgress {
    pub scanned_entries: usize,
    pub media_found: usize,
    pub roots_scanned: usize,
    pub roots_total: usize,
    pub current_root: Option<String>,
    pub completed: bool,
    pub error: Option<CommandError>,
}

pub(crate) fn scan_all_drives<F>(
    database: &DatabaseState,
    ffprobe_path: PathBuf,
    mut progress: F,
) -> Result<(), CommandError>
where
    F: FnMut(LibraryScanProgress),
{
    let roots = scan_roots();
    let roots_total = roots.len();
    let probe = FfprobeMediaProbe::new(ffprobe_path);
    let mut scanned_entries = 0usize;
    let mut media_found = 0usize;
    let mut pending_media = Vec::with_capacity(DATABASE_BATCH_SIZE);

    for (root_index, root) in roots.iter().enumerate() {
        let root_string = root.to_string_lossy().into_owned();
        let mut directories = VecDeque::from([root.clone()]);
        let mut visited_directories = HashSet::new();

        while let Some(directory) = directories.pop_front() {
            let canonical_directory = match fs::canonicalize(&directory) {
                Ok(path) => path,
                Err(error) => {
                    progress(LibraryScanProgress {
                        scanned_entries,
                        media_found,
                        roots_scanned: root_index,
                        roots_total,
                        current_root: Some(root_string.clone()),
                        completed: false,
                        error: Some(path_error(&directory, error)),
                    });
                    continue;
                }
            };

            let visited_key = canonical_directory.to_string_lossy().to_ascii_lowercase();
            if !visited_directories.insert(visited_key) {
                continue;
            }

            let entries = match fs::read_dir(&canonical_directory) {
                Ok(entries) => entries,
                Err(error) => {
                    progress(LibraryScanProgress {
                        scanned_entries,
                        media_found,
                        roots_scanned: root_index,
                        roots_total,
                        current_root: Some(root_string.clone()),
                        completed: false,
                        error: Some(path_error(&canonical_directory, error)),
                    });
                    continue;
                }
            };

            for entry in entries {
                scanned_entries = scanned_entries.saturating_add(1);
                let entry = match entry {
                    Ok(entry) => entry,
                    Err(error) => {
                        emit_progress(
                            &mut progress,
                            scanned_entries,
                            media_found,
                            root_index,
                            roots_total,
                            &root_string,
                            Some(path_error(&canonical_directory, error)),
                        );
                        continue;
                    }
                };

                let child_path = entry.path();
                let file_type = match entry.file_type() {
                    Ok(file_type) => file_type,
                    Err(error) => {
                        emit_progress(
                            &mut progress,
                            scanned_entries,
                            media_found,
                            root_index,
                            roots_total,
                            &root_string,
                            Some(path_error(&child_path, error)),
                        );
                        continue;
                    }
                };

                if file_type.is_symlink() {
                    continue;
                }

                if file_type.is_dir() {
                    directories.push_back(child_path);
                } else if file_type.is_file()
                    && classify_scannable_media(&child_path, false, &probe)
                        == Some(MediaType::Video)
                {
                    match read_media_metadata_with_probe(&child_path.to_string_lossy(), &probe) {
                        Ok(metadata) => {
                            pending_media.push(metadata.media);
                            media_found = media_found.saturating_add(1);
                            if pending_media.len() >= DATABASE_BATCH_SIZE {
                                database::save_media_items(database, &pending_media)?;
                                pending_media.clear();
                            }
                        }
                        Err(error) => {
                            emit_progress(
                                &mut progress,
                                scanned_entries,
                                media_found,
                                root_index,
                                roots_total,
                                &root_string,
                                Some(error),
                            );
                        }
                    }
                }

                if scanned_entries.is_multiple_of(PROGRESS_INTERVAL) {
                    emit_progress(
                        &mut progress,
                        scanned_entries,
                        media_found,
                        root_index,
                        roots_total,
                        &root_string,
                        None,
                    );
                }

                // Keep the scan on one blocking worker and periodically yield
                // so a large drive scan does not monopolize CPU time or disk
                // scheduling on the desktop.
                if scanned_entries.is_multiple_of(COOPERATIVE_YIELD_INTERVAL) {
                    thread::yield_now();
                    thread::sleep(Duration::from_millis(1));
                }
            }
        }

        progress(LibraryScanProgress {
            scanned_entries,
            media_found,
            roots_scanned: root_index + 1,
            roots_total,
            current_root: Some(root_string),
            completed: false,
            error: None,
        });
    }

    if !pending_media.is_empty() {
        database::save_media_items(database, &pending_media)?;
    }

    progress(LibraryScanProgress {
        scanned_entries,
        media_found,
        roots_scanned: roots_total,
        roots_total,
        current_root: None,
        completed: true,
        error: None,
    });
    Ok(())
}

fn emit_progress<F>(
    progress: &mut F,
    scanned_entries: usize,
    media_found: usize,
    root_index: usize,
    roots_total: usize,
    root: &str,
    error: Option<CommandError>,
) where
    F: FnMut(LibraryScanProgress),
{
    progress(LibraryScanProgress {
        scanned_entries,
        media_found,
        roots_scanned: root_index,
        roots_total,
        current_root: Some(root.to_owned()),
        completed: false,
        error,
    });
}

fn path_error(path: &Path, error: std::io::Error) -> CommandError {
    let code = match error.kind() {
        std::io::ErrorKind::NotFound => CommandErrorCode::NotFound,
        std::io::ErrorKind::PermissionDenied => CommandErrorCode::AccessDenied,
        _ => CommandErrorCode::Internal,
    };
    CommandError::with_path(
        code,
        format!("could not scan path: {error}"),
        path.to_string_lossy(),
    )
}

fn scan_roots() -> Vec<PathBuf> {
    #[cfg(windows)]
    {
        (b'A'..=b'Z')
            .map(|letter| PathBuf::from(format!("{}:\\", letter as char)))
            .filter(|path| {
                fs::metadata(path)
                    .map(|metadata| metadata.is_dir())
                    .unwrap_or(false)
            })
            .collect()
    }

    #[cfg(not(windows))]
    {
        vec![PathBuf::from("/")]
    }
}
