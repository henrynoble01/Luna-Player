mod cache;
mod encode;
mod error;
mod extractor;
mod key;
pub(crate) mod types;

pub use crate::contracts::{
    CommandError, CommandErrorCode, MediaReference, ThumbnailPayload, ThumbnailReadyEvent,
};
pub use types::ThumbnailSizeInput;

use cache::{CacheBudget, ThumbnailCache as OwnedThumbnailCache};
use encode::encode_jpeg;
use extractor::{resize_frame, CompositeFrameExtractor as DefaultFrameExtractor, FrameExtractor};
use key::cache_key;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, SyncSender, TrySendError};
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use types::{modified_at_matches, MediaKind, ThumbnailSize, ValidatedMedia};

const DEFAULT_WORKER_COUNT: usize = 2;
const DEFAULT_QUEUE_CAPACITY: usize = 32;

pub trait ThumbnailEventSink: Send + Sync {
    fn thumbnail_ready(&self, payload: ThumbnailReadyEvent);
}

#[derive(Clone)]
pub struct ThumbnailService {
    inner: Arc<ThumbnailServiceInner>,
}

struct ThumbnailServiceInner {
    cache: OwnedThumbnailCache,
    extractor: Arc<dyn FrameExtractor>,
    workers: WorkerPool,
    in_flight: Mutex<HashMap<String, Arc<ThumbnailJob>>>,
}

struct ThumbnailJob {
    state: Mutex<ThumbnailJobState>,
    ready: Condvar,
}

struct ThumbnailJobState {
    result: Option<Result<ThumbnailPayload, CommandError>>,
    sinks: Vec<Arc<dyn ThumbnailEventSink>>,
}

type ThumbnailTask = Box<dyn FnOnce() + Send + 'static>;

struct WorkerPool {
    sender: SyncSender<ThumbnailTask>,
    workers: Vec<thread::JoinHandle<()>>,
}

impl ThumbnailService {
    /// Build a service with explicitly bundled FFmpeg/FFprobe paths. The
    /// composition layer should use this constructor for packaged builds so
    /// extraction does not depend on the process PATH.
    pub fn with_ffmpeg(
        app_cache_dir: impl AsRef<Path>,
        ffmpeg_program: impl AsRef<Path>,
        ffprobe_program: impl AsRef<Path>,
    ) -> Result<Self, CommandError> {
        Self::with_options(
            app_cache_dir,
            CacheBudget::default(),
            Arc::new(DefaultFrameExtractor::with_ffmpeg(
                ffmpeg_program.as_ref().to_owned(),
                ffprobe_program.as_ref().to_owned(),
            )),
            DEFAULT_WORKER_COUNT,
            DEFAULT_QUEUE_CAPACITY,
        )
    }

    pub fn with_options(
        app_cache_dir: impl AsRef<Path>,
        budget: CacheBudget,
        extractor: Arc<dyn FrameExtractor>,
        worker_count: usize,
        queue_capacity: usize,
    ) -> Result<Self, CommandError> {
        let cache = OwnedThumbnailCache::new(app_cache_dir, budget)?;
        Self::from_cache_with_options(cache, extractor, worker_count, queue_capacity)
    }

    #[cfg(test)]
    pub fn from_root_with_options(
        root: impl AsRef<Path>,
        budget: CacheBudget,
        extractor: Arc<dyn FrameExtractor>,
        worker_count: usize,
        queue_capacity: usize,
    ) -> Result<Self, CommandError> {
        let cache = OwnedThumbnailCache::from_root(root, budget)?;
        Self::from_cache_with_options(cache, extractor, worker_count, queue_capacity)
    }

    fn from_cache_with_options(
        cache: OwnedThumbnailCache,
        extractor: Arc<dyn FrameExtractor>,
        worker_count: usize,
        queue_capacity: usize,
    ) -> Result<Self, CommandError> {
        Ok(Self {
            inner: Arc::new(ThumbnailServiceInner {
                cache,
                extractor,
                workers: WorkerPool::new(worker_count, queue_capacity)?,
                in_flight: Mutex::new(HashMap::new()),
            }),
        })
    }

    #[cfg(test)]
    pub fn cache(&self) -> &OwnedThumbnailCache {
        &self.inner.cache
    }

    /// Request a thumbnail.
    ///
    /// `wait_for_result = false` is the lazy/background mode: a cache miss is
    /// queued and returns `Ok(None)`, with a successful result delivered to the
    /// optional event sink. `wait_for_result = true` waits on the bounded worker
    /// pool and returns the generated payload. Simultaneous requests for the
    /// same cache key share one job.
    pub fn request(
        &self,
        media_reference: MediaReference,
        requested_size: ThumbnailSizeInput,
        wait_for_result: bool,
        event_sink: Option<Arc<dyn ThumbnailEventSink>>,
    ) -> Result<Option<ThumbnailPayload>, CommandError> {
        let size = requested_size.clamp();
        let validated = validate_media_reference(&media_reference)?;
        let key = cache_key(&media_reference.id, size);

        if let Some(cached) = self.inner.cache.get(&key) {
            return Ok(Some(payload_from_bytes(
                key,
                media_reference.id.clone(),
                cached.bytes,
                cached.width,
                cached.height,
            )));
        }

        let (job, leader) = {
            let mut in_flight = self
                .inner
                .in_flight
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            if let Some(existing) = in_flight.get(&key) {
                if let Some(sink) = event_sink.as_ref() {
                    existing.add_sink(sink.clone());
                }
                (existing.clone(), false)
            } else {
                let job = Arc::new(ThumbnailJob::new(event_sink));
                in_flight.insert(key.clone(), job.clone());
                (job, true)
            }
        };

        if !leader {
            return if wait_for_result {
                job.wait().map(Some)
            } else {
                Ok(None)
            };
        }

        let service = self.clone();
        let job_for_worker = job.clone();
        let key_for_worker = key.clone();
        let task: ThumbnailTask = Box::new(move || {
            let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                service.generate(&media_reference, size, &key_for_worker, validated)
            }))
            .unwrap_or_else(|_| Err(error::internal("thumbnail worker panicked")));

            service.finish_job(&key_for_worker, &job_for_worker, result);
        });

        if wait_for_result {
            if let Err(error) = self.inner.workers.enqueue_wait(task) {
                self.finish_job(&key, &job, Err(error.clone()));
                return Err(error);
            }
            job.wait().map(Some)
        } else {
            match self.inner.workers.enqueue_now(task) {
                Ok(()) => Ok(None),
                Err(error) => {
                    self.finish_job(&key, &job, Err(error));
                    Ok(None)
                }
            }
        }
    }

    fn generate(
        &self,
        media_reference: &MediaReference,
        size: ThumbnailSize,
        key: &str,
        validated: ValidatedMedia,
    ) -> Result<ThumbnailPayload, CommandError> {
        // A queued lazy request may run much later than validation. Recheck
        // size/timestamp/path before any decoder sees the source.
        let current = validate_media_reference(media_reference)?;
        if current.size_bytes != validated.size_bytes
            || current.modified_at != validated.modified_at
            || current.path != validated.path
        {
            return Err(error::with_path(
                CommandErrorCode::InvalidPath,
                "media changed after the thumbnail request was queued",
                media_reference.canonical_path.clone(),
            ));
        }

        let frame = self
            .inner
            .extractor
            .extract(&validated.path, validated.kind, size, None)?;
        let frame = resize_frame(frame, size)?;
        let bytes = encode_jpeg(&frame)?;

        // `put` writes to a same-directory temporary file, fsyncs it, and
        // renames it into place. No incomplete output is left on failure.
        self.inner
            .cache
            .put(key, &bytes, frame.width, frame.height)?;
        Ok(payload_from_bytes(
            key.to_owned(),
            media_reference.id.clone(),
            bytes,
            frame.width,
            frame.height,
        ))
    }

    fn finish_job(
        &self,
        key: &str,
        job: &Arc<ThumbnailJob>,
        result: Result<ThumbnailPayload, CommandError>,
    ) {
        {
            let mut in_flight = self
                .inner
                .in_flight
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            if in_flight
                .get(key)
                .is_some_and(|current| Arc::ptr_eq(current, job))
            {
                in_flight.remove(key);
            }
        }
        job.complete(result);
    }
}

impl ThumbnailJob {
    fn new(sink: Option<Arc<dyn ThumbnailEventSink>>) -> Self {
        Self {
            state: Mutex::new(ThumbnailJobState {
                result: None,
                sinks: sink.into_iter().collect(),
            }),
            ready: Condvar::new(),
        }
    }

    fn add_sink(&self, sink: Arc<dyn ThumbnailEventSink>) {
        let payload = {
            let mut state = self
                .state
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            match state.result.as_ref() {
                Some(Ok(payload)) => Some(payload.clone()),
                Some(Err(_)) => None,
                None => {
                    state.sinks.push(sink.clone());
                    return;
                }
            }
        };
        if let Some(payload) = payload {
            sink.thumbnail_ready(payload);
        }
    }

    fn complete(&self, result: Result<ThumbnailPayload, CommandError>) {
        let (payload, sinks) = {
            let mut state = self
                .state
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            state.result = Some(result);
            let payload = match state.result.as_ref() {
                Some(Ok(payload)) => Some(payload.clone()),
                Some(Err(_)) | None => None,
            };
            (payload, std::mem::take(&mut state.sinks))
        };
        self.ready.notify_all();
        if let Some(payload) = payload {
            for sink in sinks {
                sink.thumbnail_ready(payload.clone());
            }
        }
    }

    fn wait(&self) -> Result<ThumbnailPayload, CommandError> {
        let mut state = self
            .state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        loop {
            if let Some(result) = state.result.as_ref() {
                return result.clone();
            }
            state = self
                .ready
                .wait(state)
                .unwrap_or_else(|poisoned| poisoned.into_inner());
        }
    }
}

impl WorkerPool {
    fn new(worker_count: usize, queue_capacity: usize) -> Result<Self, CommandError> {
        let worker_count = worker_count.max(1);
        let queue_capacity = queue_capacity.max(1);
        let (sender, receiver) = mpsc::sync_channel::<ThumbnailTask>(queue_capacity);
        let receiver = Arc::new(Mutex::new(receiver));
        let mut workers = Vec::with_capacity(worker_count);
        for index in 0..worker_count {
            let receiver = receiver.clone();
            let worker = thread::Builder::new()
                .name(format!("luna-thumbnail-{index}"))
                .spawn(move || loop {
                    let task = receiver
                        .lock()
                        .unwrap_or_else(|poisoned| poisoned.into_inner())
                        .recv();
                    match task {
                        Ok(task) => task(),
                        Err(_) => break,
                    }
                })
                .map_err(|error| {
                    error::internal(format!("thumbnail worker could not start: {error}"))
                })?;
            workers.push(worker);
        }
        Ok(Self { sender, workers })
    }

    fn enqueue_wait(&self, task: ThumbnailTask) -> Result<(), CommandError> {
        self.sender
            .send(task)
            .map_err(|_| error::internal("thumbnail worker queue is not available"))
    }

    fn enqueue_now(&self, task: ThumbnailTask) -> Result<(), CommandError> {
        match self.sender.try_send(task) {
            Ok(()) => Ok(()),
            Err(TrySendError::Full(_)) => Err(error::new(
                CommandErrorCode::Internal,
                "thumbnail queue is full",
            )),
            Err(TrySendError::Disconnected(_)) => {
                Err(error::internal("thumbnail worker queue is not available"))
            }
        }
    }
}

impl Drop for WorkerPool {
    fn drop(&mut self) {
        // Dropping the sender causes workers to leave recv once all service
        // clones have gone away. Joining here could deadlock if a caller drops
        // its last service clone from a worker task, so handles are detached.
        self.workers.clear();
    }
}

fn validate_media_reference(reference: &MediaReference) -> Result<ValidatedMedia, CommandError> {
    if reference.id.trim().is_empty() {
        return Err(error::new(
            CommandErrorCode::InvalidPath,
            "thumbnail media reference is missing its identity",
        ));
    }
    let requested_path = PathBuf::from(&reference.canonical_path);
    if !requested_path.is_absolute() {
        return Err(error::with_path(
            CommandErrorCode::InvalidPath,
            "thumbnail source path must be absolute",
            reference.canonical_path.clone(),
        ));
    }
    let path = fs::canonicalize(&requested_path).map_err(|error| {
        error::with_path(
            io_error_code(&error),
            format!("thumbnail source could not be resolved: {error}"),
            reference.canonical_path.clone(),
        )
    })?;
    let metadata = fs::metadata(&path).map_err(|error| {
        error::with_path(
            io_error_code(&error),
            format!("thumbnail source metadata could not be read: {error}"),
            path.to_string_lossy(),
        )
    })?;
    if !metadata.is_file() {
        return Err(error::with_path(
            CommandErrorCode::InvalidPath,
            "thumbnail source is not a regular file",
            path.to_string_lossy(),
        ));
    }
    if metadata.len() != reference.size_bytes {
        return Err(error::with_path(
            CommandErrorCode::InvalidPath,
            "thumbnail source size no longer matches the selected media",
            path.to_string_lossy(),
        ));
    }
    let modified_at = metadata.modified().map_err(|error| {
        error::with_path(
            CommandErrorCode::Internal,
            format!("thumbnail source timestamp could not be read: {error}"),
            path.to_string_lossy(),
        )
    })?;
    if !modified_at_matches(modified_at, &reference.modified_at) {
        return Err(error::with_path(
            CommandErrorCode::InvalidPath,
            "thumbnail source timestamp no longer matches the selected media",
            path.to_string_lossy(),
        ));
    }
    let expected_identity = crate::contracts::media_identity(
        &path,
        metadata.len(),
        chrono::DateTime::<chrono::Utc>::from(modified_at),
    )
    .map_err(|identity_error| {
        error::with_path(
            identity_error.code,
            identity_error.message,
            path.to_string_lossy(),
        )
    })?;
    if expected_identity != reference.id {
        return Err(error::with_path(
            CommandErrorCode::InvalidPath,
            "thumbnail media identity does not match the selected file",
            path.to_string_lossy(),
        ));
    }
    let kind = MediaKind::from_path(&path).ok_or_else(|| {
        error::with_path(
            CommandErrorCode::UnsupportedMedia,
            "thumbnail generation is not supported for this file type",
            path.to_string_lossy(),
        )
    })?;

    Ok(ValidatedMedia {
        path,
        kind,
        size_bytes: metadata.len(),
        modified_at,
    })
}

fn io_error_code(error: &std::io::Error) -> CommandErrorCode {
    match error.kind() {
        std::io::ErrorKind::NotFound => CommandErrorCode::NotFound,
        std::io::ErrorKind::PermissionDenied => CommandErrorCode::AccessDenied,
        std::io::ErrorKind::InvalidInput => CommandErrorCode::InvalidPath,
        _ => CommandErrorCode::Internal,
    }
}

fn payload_from_bytes(
    key: String,
    media_id: String,
    bytes: Vec<u8>,
    width: u32,
    height: u32,
) -> ThumbnailPayload {
    ThumbnailPayload {
        cache_key: key,
        media_id: Some(media_id),
        src: format!("data:image/jpeg;base64,{}", base64_encode(&bytes)),
        width,
        height,
    }
}

fn base64_encode(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut encoded = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let first = chunk[0];
        let second = chunk.get(1).copied().unwrap_or(0);
        let third = chunk.get(2).copied().unwrap_or(0);
        encoded.push(ALPHABET[(first >> 2) as usize] as char);
        encoded.push(ALPHABET[((first & 0x03) << 4 | second >> 4) as usize] as char);
        encoded.push(if chunk.len() > 1 {
            ALPHABET[((second & 0x0f) << 2 | third >> 6) as usize] as char
        } else {
            '='
        });
        encoded.push(if chunk.len() > 2 {
            ALPHABET[(third & 0x3f) as usize] as char
        } else {
            '='
        });
    }
    encoded
}

#[cfg(test)]
mod tests {
    use super::extractor::DecodedFrame;
    use super::types::media_reference_from_path;
    use super::*;
    use std::fs;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::time::Duration;

    static TEST_COUNTER: AtomicUsize = AtomicUsize::new(1);

    fn test_root(name: &str) -> PathBuf {
        let path = std::env::temp_dir().join(format!(
            "luna-thumbnail-service-{name}-{}-{}",
            std::process::id(),
            TEST_COUNTER.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).expect("test service directory");
        path
    }

    struct CountingExtractor {
        calls: Arc<AtomicUsize>,
        delay: Duration,
    }

    impl FrameExtractor for CountingExtractor {
        fn extract(
            &self,
            _path: &Path,
            _kind: MediaKind,
            _target_size: ThumbnailSize,
            _duration_ms: Option<u64>,
        ) -> Result<DecodedFrame, CommandError> {
            self.calls.fetch_add(1, Ordering::SeqCst);
            thread::sleep(self.delay);
            DecodedFrame::new(2, 1, vec![255, 0, 0, 255, 0, 255, 0, 255])
        }
    }

    struct CountingSink {
        calls: Arc<AtomicUsize>,
    }

    impl ThumbnailEventSink for CountingSink {
        fn thumbnail_ready(&self, _payload: ThumbnailPayload) {
            self.calls.fetch_add(1, Ordering::SeqCst);
        }
    }

    fn source_reference(root: &Path, extension: &str) -> MediaReference {
        let path = root.join(format!("fixture.{extension}"));
        fs::write(&path, b"metadata-only fixture").unwrap();
        let canonical_path = fs::canonicalize(&path).unwrap();
        let metadata = fs::metadata(&canonical_path).unwrap();
        let id = crate::contracts::media_identity(
            &canonical_path,
            metadata.len(),
            chrono::DateTime::<chrono::Utc>::from(metadata.modified().unwrap()),
        )
        .unwrap();
        media_reference_from_path(id, &path).unwrap()
    }

    #[test]
    fn cache_key_is_stable_and_includes_requested_dimensions() {
        let size = ThumbnailSize::new(320, 180);
        assert_eq!(cache_key("media", size), cache_key("media", size));
        assert_ne!(
            cache_key("media", size),
            cache_key("media", ThumbnailSize::new(321, 180))
        );
        assert_ne!(cache_key("media", size), cache_key("other", size));
        assert_eq!(cache_key("media", size).len(), 64);
    }

    #[test]
    fn requested_sizes_are_clamped_to_safe_bounds() {
        assert_eq!(
            ThumbnailSizeInput::Square(0).clamp(),
            ThumbnailSize::new(32, 32)
        );
        assert_eq!(
            ThumbnailSizeInput::Dimensions {
                width: 10_000,
                height: 1
            }
            .clamp(),
            ThumbnailSize::new(1024, 32)
        );
    }

    #[test]
    fn missing_media_is_rejected_before_extraction() {
        let root = test_root("missing");
        let service = ThumbnailService::from_root_with_options(
            root.join("cache"),
            CacheBudget::default(),
            Arc::new(CountingExtractor {
                calls: Arc::new(AtomicUsize::new(0)),
                delay: Duration::ZERO,
            }),
            1,
            4,
        )
        .unwrap();
        let reference = MediaReference {
            id: "missing".to_owned(),
            canonical_path: root.join("disconnected.mp4").to_string_lossy().into_owned(),
            size_bytes: 1,
            modified_at: "1970-01-01T00:00:00Z".to_owned(),
        };
        let error = service
            .request(reference, ThumbnailSizeInput::Square(128), true, None)
            .unwrap_err();
        assert_eq!(error.code, CommandErrorCode::NotFound);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn mismatched_media_identity_is_rejected_before_extraction() {
        let root = test_root("identity-mismatch");
        let calls = Arc::new(AtomicUsize::new(0));
        let service = ThumbnailService::from_root_with_options(
            root.join("cache"),
            CacheBudget::default(),
            Arc::new(CountingExtractor {
                calls: calls.clone(),
                delay: Duration::ZERO,
            }),
            1,
            4,
        )
        .unwrap();
        let mut reference = source_reference(&root, "bmp");
        reference.id = "not-the-file-identity".to_owned();
        let error = service
            .request(reference, ThumbnailSizeInput::Square(128), true, None)
            .unwrap_err();
        assert_eq!(error.code, CommandErrorCode::InvalidPath);
        assert_eq!(calls.load(Ordering::SeqCst), 0);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn cache_miss_then_hit_only_extracts_once_and_writes_no_temp_files() {
        let root = test_root("miss-hit");
        let calls = Arc::new(AtomicUsize::new(0));
        let service = ThumbnailService::from_root_with_options(
            root.join("cache"),
            CacheBudget::default(),
            Arc::new(CountingExtractor {
                calls: calls.clone(),
                delay: Duration::ZERO,
            }),
            1,
            4,
        )
        .unwrap();
        let reference = source_reference(&root, "bmp");
        let first = service
            .request(
                reference.clone(),
                ThumbnailSizeInput::Square(128),
                true,
                None,
            )
            .unwrap()
            .unwrap();
        let second = service
            .request(reference, ThumbnailSizeInput::Square(128), true, None)
            .unwrap()
            .unwrap();
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        assert_eq!(first.cache_key, second.cache_key);
        assert!(first.src.starts_with("data:image/jpeg;base64,"));
        let temporary_files = fs::read_dir(service.cache().root())
            .unwrap()
            .flatten()
            .filter(|entry| entry.file_name().to_string_lossy().ends_with(".tmp"))
            .count();
        assert_eq!(temporary_files, 0);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn simultaneous_requests_are_deduplicated() {
        let root = test_root("dedupe");
        let calls = Arc::new(AtomicUsize::new(0));
        let service = ThumbnailService::from_root_with_options(
            root.join("cache"),
            CacheBudget::default(),
            Arc::new(CountingExtractor {
                calls: calls.clone(),
                delay: Duration::from_millis(50),
            }),
            2,
            4,
        )
        .unwrap();
        let reference = source_reference(&root, "bmp");
        let first_service = service.clone();
        let first_reference = reference.clone();
        let first = thread::spawn(move || {
            first_service
                .request(first_reference, ThumbnailSizeInput::Square(128), true, None)
                .unwrap()
                .unwrap()
        });
        let second_service = service.clone();
        let second_reference = reference;
        let second = thread::spawn(move || {
            second_service
                .request(
                    second_reference,
                    ThumbnailSizeInput::Square(128),
                    true,
                    None,
                )
                .unwrap()
                .unwrap()
        });
        let first_payload = first.join().unwrap();
        let second_payload = second.join().unwrap();
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        assert_eq!(first_payload.cache_key, second_payload.cache_key);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn simultaneous_lazy_requests_each_receive_ready_event() {
        let root = test_root("lazy-events");
        let calls = Arc::new(AtomicUsize::new(0));
        let service = ThumbnailService::from_root_with_options(
            root.join("cache"),
            CacheBudget::default(),
            Arc::new(CountingExtractor {
                calls,
                delay: Duration::from_millis(50),
            }),
            2,
            4,
        )
        .unwrap();
        let reference = source_reference(&root, "bmp");
        let first_events = Arc::new(AtomicUsize::new(0));
        let second_events = Arc::new(AtomicUsize::new(0));
        let first_sink: Arc<dyn ThumbnailEventSink> = Arc::new(CountingSink {
            calls: first_events.clone(),
        });
        let second_sink: Arc<dyn ThumbnailEventSink> = Arc::new(CountingSink {
            calls: second_events.clone(),
        });

        assert!(service
            .request(
                reference.clone(),
                ThumbnailSizeInput::Square(128),
                false,
                Some(first_sink),
            )
            .unwrap()
            .is_none());
        assert!(service
            .request(
                reference,
                ThumbnailSizeInput::Square(128),
                false,
                Some(second_sink),
            )
            .unwrap()
            .is_none());

        for _ in 0..100 {
            if first_events.load(Ordering::SeqCst) == 1 && second_events.load(Ordering::SeqCst) == 1
            {
                break;
            }
            thread::sleep(Duration::from_millis(5));
        }
        assert_eq!(first_events.load(Ordering::SeqCst), 1);
        assert_eq!(second_events.load(Ordering::SeqCst), 1);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn default_video_adapter_reports_unavailable_without_blocking_navigation() {
        let root = test_root("video-unavailable");
        let path = root.join("fixture.mp4");
        fs::write(&path, b"metadata-only video fixture").unwrap();
        let reference = source_reference(&root, "mp4");
        let service = ThumbnailService::with_options(
            root.join("cache"),
            CacheBudget::default(),
            Arc::new(DefaultFrameExtractor::default()),
            1,
            4,
        )
        .unwrap();
        let error = service
            .request(reference, ThumbnailSizeInput::Square(128), true, None)
            .unwrap_err();
        assert_eq!(error.code, CommandErrorCode::ThumbnailUnavailable);
        fs::remove_dir_all(root).unwrap();
    }
}
