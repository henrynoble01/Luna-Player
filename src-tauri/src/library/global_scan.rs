use std::collections::{HashSet, VecDeque};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    mpsc, Arc, Mutex,
};
use std::thread;
use std::time::{Duration, Instant};

use crate::contracts::{CommandError, CommandErrorCode, MediaItem, MediaType};
use crate::database::{self, DatabaseState};

use super::formats::classify_media_extension;
use super::metadata::{
    apply_probe_metadata, media_from_file, FfprobeMediaProbe, MediaProbe, ProbeErrorKind,
};
use super::paths::{system_time_to_rfc3339, RecycleBinEntry};

const DATABASE_BATCH_SIZE: usize = 32;
const DATABASE_BATCH_INTERVAL: Duration = Duration::from_millis(150);
const PROGRESS_INTERVAL: usize = 128;
const PROGRESS_MIN_DELAY: Duration = Duration::from_millis(200);
/// Pause per directory during the full-drive background pass.
const BACKGROUND_DIRECTORY_PAUSE: Duration = Duration::from_millis(3);
const PROBE_WORKERS: usize = 1;
/// Pause between probes so background indexing never saturates CPU or disk.
const PROBE_THROTTLE: Duration = Duration::from_millis(40);
type PublishVideos = dyn Fn(Vec<MediaItem>) + Send + Sync;

#[derive(Clone)]
pub(crate) struct LibraryScanState {
    running: Arc<AtomicBool>,
    database: DatabaseState,
    probe_jobs: mpsc::Sender<MediaItem>,
    queued: Arc<Mutex<HashSet<String>>>,
    publish: Arc<PublishVideos>,
}

impl LibraryScanState {
    pub(crate) fn new(
        database: DatabaseState,
        ffprobe_path: PathBuf,
        publish: impl Fn(Vec<MediaItem>) + Send + Sync + 'static,
    ) -> std::io::Result<Self> {
        let (probe_jobs, receiver) = mpsc::channel::<MediaItem>();
        let receiver = Arc::new(Mutex::new(receiver));
        let queued = Arc::new(Mutex::new(HashSet::new()));
        let publish: Arc<PublishVideos> = Arc::new(publish);
        for worker in 0..PROBE_WORKERS {
            let receiver = receiver.clone();
            let queued = queued.clone();
            let publish = publish.clone();
            let database = database.clone();
            let probe = FfprobeMediaProbe::new(ffprobe_path.clone());
            thread::Builder::new()
                .name(format!("luna-library-probe-{worker}"))
                .spawn(move || loop {
                    let job = receiver.lock().expect("library probe receiver").recv();
                    let Ok(media) = job else { break };
                    let id = media.id.clone();
                    if let Ok(Some(media)) = probe_indexed_video(&database, &probe, media) {
                        publish(vec![media]);
                    }
                    queued.lock().expect("library probe queue").remove(&id);
                    thread::sleep(PROBE_THROTTLE);
                })?;
        }
        Ok(Self {
            running: Arc::default(),
            database,
            probe_jobs,
            queued,
            publish,
        })
    }

    pub(crate) fn try_start(&self) -> bool {
        self.running
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Relaxed)
            .is_ok()
    }

    pub(crate) fn finish(&self) {
        self.running.store(false, Ordering::Release);
    }

    pub(crate) fn scan_all_drives(
        &self,
        progress: impl FnMut(LibraryScanProgress),
    ) -> Result<(), CommandError> {
        let (roots, priority_roots) = scan_roots();
        scan_roots_for_videos(self, roots, priority_roots, progress)
    }

    pub(crate) fn scan_folder(&self, path: &str) -> Result<(), CommandError> {
        scan_roots_for_videos(self, vec![PathBuf::from(path)], usize::MAX, |_| {})
    }

    #[cfg(windows)]
    pub(crate) fn scan_recycle_bins(&self) -> Result<(), CommandError> {
        let bins = drive_roots()
            .into_iter()
            .map(|drive| drive.join("$Recycle.Bin"))
            .filter(|bin| bin.is_dir())
            .collect();
        scan_roots_for_videos(self, bins, 0, |_| {})
    }

    fn index_batch(&self, pending: &mut Vec<MediaItem>) -> Result<usize, CommandError> {
        if pending.is_empty() {
            return Ok(0);
        }
        let indexed = database::index_library_videos(&self.database, std::mem::take(pending))?;
        if !indexed.published.is_empty() {
            (self.publish)(indexed.published);
        }
        let mut queued = self.queued.lock().expect("library probe queue");
        for media in indexed.needs_probe {
            if queued.insert(media.id.clone()) {
                if let Err(error) = self.probe_jobs.send(media) {
                    queued.remove(&error.0.id);
                }
            }
        }
        Ok(indexed.recognized_count)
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

fn scan_roots_for_videos<F>(
    index: &LibraryScanState,
    roots: Vec<PathBuf>,
    priority_roots: usize,
    mut progress: F,
) -> Result<(), CommandError>
where
    F: FnMut(LibraryScanProgress),
{
    let roots_total = roots.len();
    let mut scanned_entries = 0usize;
    let mut media_found = 0usize;
    let mut pending_media = Vec::with_capacity(DATABASE_BATCH_SIZE);
    let mut last_batch = Instant::now();
    let mut last_progress = Instant::now();
    let mut flushed_first_batch = false;
    // Shared across roots so media folders scanned first are not re-walked when
    // the full-drive pass reaches them.
    let mut visited_directories = HashSet::new();

    for (root_index, root) in roots.iter().enumerate() {
        let root_string = root.to_string_lossy().into_owned();
        emit_progress(
            &mut progress,
            scanned_entries,
            media_found,
            root_index,
            roots_total,
            &root_string,
            None,
        );
        let mut directories = VecDeque::from([root.clone()]);

        let background = root_index >= priority_roots;
        while let Some(directory) = directories.pop_front() {
            if background {
                // Full-drive pass runs at low intensity so it never competes
                // with the UI or playback for CPU and disk.
                thread::sleep(BACKGROUND_DIRECTORY_PAUSE);
            }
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

            let directory_path = canonical_directory.to_string_lossy();
            let bin_entry = RecycleBinEntry::classify(&directory_path);
            let in_bin = bin_entry != RecycleBinEntry::Outside;
            if in_bin && !bin_entry.visible(database::include_recycle_bin(&index.database)?) {
                continue;
            }
            let visited_key = directory_path.to_ascii_lowercase();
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
                    let visit = if entry.file_name().eq_ignore_ascii_case("$Recycle.Bin") {
                        database::include_recycle_bin(&index.database)?
                    } else {
                        in_bin || !should_skip_directory(&child_path)
                    };
                    if visit {
                        directories.push_back(child_path);
                    }
                } else if file_type.is_file()
                    && !should_skip_file(&child_path)
                    && (!in_bin
                        || RecycleBinEntry::classify(&child_path.to_string_lossy()).visible(true))
                    && classify_media_extension(&child_path, false) == Some(MediaType::Video)
                {
                    let candidate = entry
                        .metadata()
                        .map_err(|error| path_error(&child_path, error))
                        .and_then(|metadata| media_from_file(&child_path, &metadata, false));
                    match candidate {
                        Ok(media) => pending_media.push(media),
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

                if !pending_media.is_empty()
                    && (!flushed_first_batch
                        || pending_media.len() >= DATABASE_BATCH_SIZE
                        || last_batch.elapsed() >= DATABASE_BATCH_INTERVAL)
                {
                    media_found += index.index_batch(&mut pending_media)?;
                    last_batch = Instant::now();
                    flushed_first_batch = true;
                }

                if scanned_entries.is_multiple_of(PROGRESS_INTERVAL)
                    && last_progress.elapsed() >= PROGRESS_MIN_DELAY
                {
                    emit_progress(
                        &mut progress,
                        scanned_entries,
                        media_found,
                        root_index,
                        roots_total,
                        &root_string,
                        None,
                    );
                    last_progress = Instant::now();
                }
            }
            media_found += index.index_batch(&mut pending_media)?;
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

pub(crate) fn probe_indexed_video(
    database: &DatabaseState,
    probe: &dyn MediaProbe,
    mut media: MediaItem,
) -> Result<Option<MediaItem>, CommandError> {
    let bin_entry = RecycleBinEntry::classify(&media.canonical_path);
    if bin_entry != RecycleBinEntry::Outside
        && !bin_entry.visible(database::include_recycle_bin(database)?)
    {
        return Ok(None);
    }
    if database::library_probe_result(database, &media)?.is_some() || !matches_file(&media) {
        return Ok(None);
    }
    let recognized = match probe.probe(Path::new(&media.canonical_path), MediaType::Video) {
        Ok(metadata) => {
            apply_probe_metadata(&mut media, metadata);
            true
        }
        Err(error) if error.kind == ProbeErrorKind::Unsupported => false,
        Err(_) => return Ok(None),
    };
    if !matches_file(&media) {
        return Ok(None);
    }
    database::record_library_probe(database, &media, recognized)
}

fn matches_file(media: &MediaItem) -> bool {
    fs::metadata(&media.canonical_path).is_ok_and(|metadata| {
        metadata.is_file()
            && metadata.len() == media.size_bytes
            && metadata
                .modified()
                .is_ok_and(|modified| system_time_to_rfc3339(modified) == media.modified_at)
    })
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

fn should_skip_directory(path: &Path) -> bool {
    let Some(name) = path.file_name().and_then(|name| name.to_str()) else {
        return false;
    };
    if name.starts_with('.') || name.starts_with('$') {
        return true;
    }

    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_HIDDEN: u32 = 0x2;
        const FILE_ATTRIBUTE_SYSTEM: u32 = 0x4;
        if let Ok(metadata) = fs::symlink_metadata(path) {
            if metadata.file_attributes() & (FILE_ATTRIBUTE_HIDDEN | FILE_ATTRIBUTE_SYSTEM) != 0 {
                return true;
            }
        }
    }

    let lower = name.to_ascii_lowercase();
    if lower.ends_with(".app")
        || lower.ends_with(".framework")
        || lower.ends_with(".bundle")
        || lower.ends_with(".xcodeproj")
        || lower.ends_with(".xcworkspace")
        || lower.ends_with(".xcarchive")
        || lower.ends_with(".dsym")
        || lower.ends_with(".dist-info")
        || lower.ends_with(".egg-info")
    {
        return true;
    }

    matches!(
        lower.as_str(),
        // Windows system & application directories
        "windows"
            | "program files"
            | "program files (x86)"
            | "programdata"
            | "appdata"
            | "system volume information"
            | "recovery"
            | "perflogs"
            | "msocache"
            | "winsxs"
            // macOS system & application directories
            | "system"
            | "library"
            | "applications"
            | "volumes"
            | "private"
            | "cores"
            // Linux / Unix system directories
            | "proc"
            | "sys"
            | "dev"
            | "run"
            | "var"
            | "etc"
            | "usr"
            | "lib"
            | "lib64"
            | "sbin"
            | "boot"
            | "snap"
            | "flatpak"
            | "lost+found"
            // C# / .NET / Visual Studio
            | "bin"
            | "obj"
            | "packages"
            | "testresults"
            // C / C++ / CMake
            | "cmakefiles"
            | "cmake-build-debug"
            | "cmake-build-release"
            | "vcpkg_installed"
            // JavaScript / TypeScript / Web
            | "node_modules"
            | "bower_components"
            | "jspm_packages"
            | "dist"
            | "build"
            | "out"
            | "coverage"
            // Rust / Java / Kotlin / Swift / iOS
            | "target"
            | "gradle"
            | "pods"
            | "deriveddata"
            | "carthage"
            // Python / Ruby / Go / PHP
            | "__pycache__"
            | "venv"
            | "env"
            | "virtualenv"
            | "site-packages"
            | "vendor"
            | "tox"
            | "nox"
    )
}

fn should_skip_file(path: &Path) -> bool {
    path.file_name()
        .and_then(|name| name.to_str())
        .is_some_and(|name| {
            if name.starts_with('.') {
                return true;
            }
            let lower = name.to_ascii_lowercase();
            lower.ends_with(".d.ts") || lower.ends_with(".spec.ts") || lower.ends_with(".test.ts")
        })
}

/// Roots for the automatic scan, plus how many leading entries are "priority"
/// roots. Media folders are scanned first so the library fills quickly; every
/// mounted drive is then covered by a throttled background pass, so coverage
/// is the same as a full scan while the initial load stays small.
fn scan_roots() -> (Vec<PathBuf>, usize) {
    let mut priority = Vec::new();
    if let Some(dirs) = directories::UserDirs::new() {
        priority.extend(
            [dirs.video_dir(), dirs.download_dir(), dirs.desktop_dir()]
                .into_iter()
                .flatten()
                .map(Path::to_path_buf),
        );
        #[cfg(target_os = "macos")]
        priority.push(dirs.home_dir().join("Movies"));
    }
    #[cfg(windows)]
    if let Some(public) = std::env::var_os("PUBLIC") {
        priority.push(PathBuf::from(public).join("Videos"));
    }
    priority.retain(|path| path.is_dir());

    let mut roots = priority;
    let priority_count = roots.len();
    roots.extend(drive_roots());
    (roots, priority_count)
}

fn drive_roots() -> Vec<PathBuf> {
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
#[cfg(test)]
mod tests {
    use super::*;
    use crate::library::metadata::{ProbeError, ProbeMetadata};

    struct TestProbe;

    impl MediaProbe for TestProbe {
        fn probe(&self, path: &Path, _: MediaType) -> Result<ProbeMetadata, ProbeError> {
            if path.file_name().is_some_and(|name| name == "script.ts") {
                return Err(ProbeError {
                    kind: ProbeErrorKind::Unsupported,
                    message: "no video stream".to_owned(),
                });
            }
            Ok(ProbeMetadata {
                duration_ms: Some(5_000),
                width: Some(640),
                height: Some(360),
            })
        }
    }

    #[test]
    fn publishes_before_probing_and_reuses_positive_and_negative_results() {
        let temp = std::env::temp_dir().join(format!("luna-scan-{}", uuid::Uuid::new_v4()));
        let media_folder = temp.join("videos");
        fs::create_dir_all(&media_folder).unwrap();
        fs::write(media_folder.join("clip.mp4"), b"video").unwrap();
        fs::write(media_folder.join("script.ts"), b"const example = true;").unwrap();
        fs::write(media_folder.join("broadcast.ts"), b"transport stream").unwrap();
        let bin = media_folder.join("$Recycle.BIN").join("S-1-5-21");
        fs::create_dir_all(bin.join("$Rfolder")).unwrap();
        fs::write(bin.join("$Rfolder").join("nested.mp4"), b"nested video").unwrap();
        fs::write(bin.join("$R123.mp4"), b"recycled video").unwrap();
        fs::write(bin.join("$I123.mp4"), b"metadata").unwrap();
        let database = DatabaseState::initialize(temp.join("data")).unwrap();
        let (probe_jobs, jobs) = mpsc::channel();
        let (published, batches) = mpsc::channel();
        let scan = LibraryScanState {
            running: Arc::default(),
            database: database.clone(),
            probe_jobs,
            queued: Arc::default(),
            publish: Arc::new(move |batch| published.send(batch).unwrap()),
        };

        scan_roots_for_videos(&scan, vec![media_folder.clone()], usize::MAX, |progress| {
            if progress.completed {
                let batch = batches.try_recv().expect("published during discovery");
                assert_eq!(batch.len(), 1);
                assert_eq!(batch[0].file_name, "clip.mp4");
                assert_eq!(batch[0].duration_ms, None);
            }
        })
        .unwrap();
        assert_eq!(database::load_library_videos(&database).unwrap().len(), 1);

        let mut probe_count = 0;
        for job in jobs.try_iter() {
            probe_count += 1;
            probe_indexed_video(&database, &TestProbe, job).unwrap();
        }
        assert_eq!(probe_count, 3);
        let videos = database::load_library_videos(&database).unwrap();
        assert_eq!(videos.len(), 2);
        assert!(videos.iter().all(|video| video.duration_ms == Some(5_000)));

        scan.queued.lock().unwrap().clear();
        scan.scan_folder(&media_folder.to_string_lossy()).unwrap();
        assert!(
            jobs.try_recv().is_err(),
            "unchanged files should skip FFprobe"
        );
        assert!(
            batches.try_recv().is_err(),
            "unchanged files should skip publishing"
        );

        let mut settings = database::load_preferences(&database).unwrap();
        settings.include_recycle_bin = true;
        database::save_preferences(&database, &settings).unwrap();
        scan.scan_folder(&media_folder.to_string_lossy()).unwrap();
        let mut discovered: Vec<_> = batches
            .try_iter()
            .flatten()
            .map(|item| item.file_name)
            .collect();
        discovered.sort();
        assert_eq!(discovered, ["$R123.mp4", "nested.mp4"]);

        drop(scan);
        drop(database);
        fs::remove_dir_all(temp).unwrap();
    }
}
