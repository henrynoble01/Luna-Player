mod cache;
mod encode;
mod error;
mod extractor;
mod key;
pub(crate) mod types;

pub use crate::contracts::{CommandError, CommandErrorCode, MediaReference, ThumbnailPayload};
pub use types::ThumbnailSizeInput;

use cache::{CacheBudget, ThumbnailCache as OwnedThumbnailCache};
use encode::encode_jpeg;
use extractor::{resize_frame, CompositeFrameExtractor as DefaultFrameExtractor, FrameExtractor};
use key::cache_key;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, SyncSender, TrySendError};
use std::sync::{Arc, Mutex};
use std::thread;
use tauri::async_runtime::{channel, Receiver, Sender};
use types::{modified_at_matches, MediaKind, ThumbnailSize, ValidatedMedia};

const DEFAULT_WORKER_COUNT: usize = 2;
const DEFAULT_QUEUE_CAPACITY: usize = 32;
const MAX_WAITERS_PER_JOB: usize = 16;

#[derive(Clone)]
pub struct ThumbnailService {
    inner: Arc<ThumbnailServiceInner>,
}

struct ThumbnailServiceInner {
    cache: OwnedThumbnailCache,
    extractor: Arc<dyn FrameExtractor>,
    workers: WorkerPool,
    in_flight: Mutex<HashMap<ThumbnailRequest, Vec<ThumbnailReply>>>,
}

#[derive(Clone, PartialEq, Eq, Hash)]
struct ThumbnailRequest {
    media: MediaReference,
    size: ThumbnailSize,
}

type ThumbnailResult = Result<ThumbnailPayload, CommandError>;
type ThumbnailReply = Sender<ThumbnailResult>;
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

    pub async fn request(
        &self,
        media_reference: MediaReference,
        requested_size: ThumbnailSizeInput,
    ) -> ThumbnailResult {
        self.enqueue(ThumbnailRequest {
            media: media_reference,
            size: requested_size.clamp(),
        })?
        .recv()
        .await
        .unwrap_or_else(|| Err(error::internal("thumbnail worker stopped")))
    }

    fn enqueue(
        &self,
        request: ThumbnailRequest,
    ) -> Result<Receiver<ThumbnailResult>, CommandError> {
        let (reply, receiver) = channel(1);
        let mut jobs = self
            .inner
            .in_flight
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        if let Some(waiters) = jobs.get_mut(&request) {
            waiters.retain(|waiter| !waiter.is_closed());
            if waiters.len() == MAX_WAITERS_PER_JOB {
                return Err(error::new(
                    CommandErrorCode::ThumbnailBusy,
                    "thumbnail job is busy",
                ));
            }
            waiters.push(reply);
            return Ok(receiver);
        }

        let service = self.clone();
        let worker_request = request.clone();
        self.inner
            .workers
            .enqueue_now(Box::new(move || service.run_job(worker_request)))?;
        jobs.insert(request, vec![reply]);
        Ok(receiver)
    }

    fn run_job(&self, request: ThumbnailRequest) {
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| self.load(&request)))
            .unwrap_or_else(|_| Err(error::internal("thumbnail worker panicked")));
        let waiters = self
            .inner
            .in_flight
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .remove(&request)
            .unwrap_or_default();
        for waiter in waiters {
            let _ = waiter.try_send(result.clone());
        }
    }

    fn load(&self, request: &ThumbnailRequest) -> ThumbnailResult {
        let ThumbnailRequest { media, size } = request;
        let validated = validate_media_reference(media)?;
        let key = cache_key(&media.id, *size);
        if let Some(cached) = self.inner.cache.get(&key) {
            return Ok(payload_from_bytes(
                key,
                media.id.clone(),
                cached.bytes,
                cached.width,
                cached.height,
            ));
        }

        let frame = self
            .inner
            .extractor
            .extract(&validated.path, validated.kind, *size, None)?;
        let frame = resize_frame(frame, *size)?;
        let bytes = encode_jpeg(&frame)?;
        validate_media_reference(media)?;
        self.inner
            .cache
            .put(&key, &bytes, frame.width, frame.height)?;
        Ok(payload_from_bytes(
            key,
            media.id.clone(),
            bytes,
            frame.width,
            frame.height,
        ))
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

    fn enqueue_now(&self, task: ThumbnailTask) -> Result<(), CommandError> {
        match self.sender.try_send(task) {
            Ok(()) => Ok(()),
            Err(TrySendError::Full(_)) => Err(error::new(
                CommandErrorCode::ThumbnailBusy,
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

    Ok(ValidatedMedia { path, kind })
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

    fn request(service: &ThumbnailService, media: MediaReference) -> ThumbnailResult {
        tauri::async_runtime::block_on(service.request(media, ThumbnailSizeInput::Square(128)))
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
        let error = request(&service, reference).unwrap_err();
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
        let error = request(&service, reference).unwrap_err();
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
        let first = request(&service, reference.clone()).unwrap();
        let second = request(&service, reference).unwrap();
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
        let first = thread::spawn(move || request(&first_service, first_reference).unwrap());
        let second_service = service.clone();
        let second_reference = reference;
        let second = thread::spawn(move || request(&second_service, second_reference).unwrap());
        let first_payload = first.join().unwrap();
        let second_payload = second.join().unwrap();
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        assert_eq!(first_payload.cache_key, second_payload.cache_key);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_full_queue_rejects_work_and_a_retry_can_fill_the_cache() {
        struct GatedExtractor {
            started: mpsc::Sender<()>,
            paused: Mutex<mpsc::Receiver<()>>,
        }
        impl FrameExtractor for GatedExtractor {
            fn extract(
                &self,
                _: &Path,
                _: MediaKind,
                _: ThumbnailSize,
                _: Option<u64>,
            ) -> Result<DecodedFrame, CommandError> {
                self.started.send(()).unwrap();
                self.paused
                    .lock()
                    .unwrap()
                    .recv_timeout(Duration::from_secs(5))
                    .unwrap();
                DecodedFrame::new(1, 1, vec![255, 0, 0, 255])
            }
        }
        let root = test_root("queue-full");
        let (started, running) = mpsc::channel();
        let (resume, paused) = mpsc::channel();
        let service = ThumbnailService::from_root_with_options(
            root.join("cache"),
            CacheBudget::default(),
            Arc::new(GatedExtractor {
                started,
                paused: Mutex::new(paused),
            }),
            1,
            1,
        )
        .unwrap();
        let make_job = |extension| ThumbnailRequest {
            media: source_reference(&root, extension),
            size: ThumbnailSize::new(128, 128),
        };
        let mut first = service.enqueue(make_job("bmp")).unwrap();
        running.recv_timeout(Duration::from_secs(5)).unwrap();
        let mut second = service.enqueue(make_job("png")).unwrap();
        let third = make_job("mp4");
        assert_eq!(
            service.enqueue(third.clone()).unwrap_err().code,
            CommandErrorCode::ThumbnailBusy
        );
        resume.send(()).unwrap();
        running.recv_timeout(Duration::from_secs(5)).unwrap();
        let mut retry = service.enqueue(third).unwrap();
        resume.send(()).unwrap();
        resume.send(()).unwrap();
        assert!(first.blocking_recv().unwrap().is_ok());
        assert!(second.blocking_recv().unwrap().is_ok());
        assert!(retry.blocking_recv().unwrap().is_ok());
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
        let error = request(&service, reference).unwrap_err();
        assert_eq!(error.code, CommandErrorCode::ThumbnailUnavailable);
        fs::remove_dir_all(root).unwrap();
    }
}
