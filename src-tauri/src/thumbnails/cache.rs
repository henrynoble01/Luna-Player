use super::error::{self, CommandError, CommandErrorCode};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};

const INDEX_FILE_NAME: &str = "index.json";
const JPEG_EXTENSION: &str = "jpg";
static TEMP_COUNTER: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CacheBudget {
    pub max_bytes: u64,
    pub max_entries: usize,
}

impl CacheBudget {
    pub const fn new(max_bytes: u64, max_entries: usize) -> Self {
        Self {
            max_bytes,
            max_entries,
        }
    }
}

impl Default for CacheBudget {
    fn default() -> Self {
        // Small enough for a desktop library, large enough to avoid constant
        // churn when browsing a few hundred media cards.
        Self::new(64 * 1024 * 1024, 256)
    }
}

#[derive(Debug, Clone)]
pub struct CachedThumbnail {
    pub bytes: Vec<u8>,
    pub width: u32,
    pub height: u32,
}

#[derive(Clone)]
pub struct ThumbnailCache {
    inner: Arc<CacheInner>,
}

struct CacheInner {
    root: PathBuf,
    index_path: PathBuf,
    budget: CacheBudget,
    state: Mutex<CacheState>,
    persist_lock: Mutex<()>,
}

#[derive(Default)]
struct CacheState {
    entries: HashMap<String, CacheEntry>,
    total_bytes: u64,
    next_sequence: u64,
}

#[derive(Debug, Clone)]
struct CacheEntry {
    bytes: u64,
    width: u32,
    height: u32,
    last_used: u64,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DiskIndex {
    entries: Vec<DiskIndexEntry>,
    next_sequence: u64,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DiskIndexEntry {
    key: String,
    bytes: u64,
    width: u32,
    height: u32,
    last_used: u64,
}

impl ThumbnailCache {
    /// Construct a cache rooted at `<app_cache_dir>/thumbnails`.
    pub fn new(app_cache_dir: impl AsRef<Path>, budget: CacheBudget) -> Result<Self, CommandError> {
        Self::from_root(app_cache_dir.as_ref().join("thumbnails"), budget)
    }

    /// Construct a cache at an explicit root. This is also the seam used by
    /// unit tests and by callers that already resolved the Luna cache folder.
    pub fn from_root(root: impl AsRef<Path>, budget: CacheBudget) -> Result<Self, CommandError> {
        if budget.max_bytes == 0 || budget.max_entries == 0 {
            return Err(error::internal(
                "thumbnail cache budget must allow at least one entry",
            ));
        }

        let root = root.as_ref().to_path_buf();
        fs::create_dir_all(&root).map_err(|error| {
            error::with_path(
                CommandErrorCode::Internal,
                format!("thumbnail cache directory could not be created: {error}"),
                root.to_string_lossy(),
            )
        })?;

        cleanup_temporary_files(&root);
        let index_path = root.join(INDEX_FILE_NAME);
        let state = load_state(&root, &index_path);
        let cache = Self {
            inner: Arc::new(CacheInner {
                root,
                index_path,
                budget,
                state: Mutex::new(state),
                persist_lock: Mutex::new(()),
            }),
        };
        cache.reconcile_files();
        cache.evict_if_needed();
        cache.persist_index();
        Ok(cache)
    }

    #[cfg(test)]
    pub fn root(&self) -> &Path {
        &self.inner.root
    }

    pub fn path_for_key(&self, key: &str) -> PathBuf {
        self.inner.root.join(format!("{key}.{JPEG_EXTENSION}"))
    }

    pub fn get(&self, key: &str) -> Option<CachedThumbnail> {
        let path = self.path_for_key(key);
        let bytes = match fs::read(&path) {
            Ok(bytes) => bytes,
            Err(_) => {
                self.remove_entry(key, false);
                return None;
            }
        };
        let (width, height) = match jpeg_dimensions(&bytes) {
            Some(dimensions) => dimensions,
            None => {
                self.remove_entry(key, true);
                return None;
            }
        };

        {
            let mut state = self.lock_state();
            let sequence = next_sequence(&mut state);
            let byte_count = bytes.len() as u64;
            if let Some(previous_bytes) = state.entries.get(key).map(|entry| entry.bytes) {
                state.total_bytes = state
                    .total_bytes
                    .saturating_sub(previous_bytes)
                    .saturating_add(byte_count);
                let entry = state
                    .entries
                    .get_mut(key)
                    .expect("cache entry exists after previous lookup");
                entry.bytes = byte_count;
                entry.width = width;
                entry.height = height;
                entry.last_used = sequence;
            } else {
                state.total_bytes = state.total_bytes.saturating_add(byte_count);
                state.entries.insert(
                    key.to_owned(),
                    CacheEntry {
                        bytes: byte_count,
                        width,
                        height,
                        last_used: sequence,
                    },
                );
            }
        }
        // A cache hit is usable even if an index update cannot be persisted;
        // the file itself is the source of truth and can be reconciled later.
        self.persist_index();
        Some(CachedThumbnail {
            bytes,
            width,
            height,
        })
    }

    pub fn put(
        &self,
        key: &str,
        bytes: &[u8],
        width: u32,
        height: u32,
    ) -> Result<(), CommandError> {
        if jpeg_dimensions(bytes) != Some((width, height)) {
            return Err(error::internal(
                "thumbnail output is not a valid normalized JPEG",
            ));
        }

        let destination = self.path_for_key(key);
        let sequence = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
        let temporary = self.inner.root.join(format!(".{key}.{sequence}.tmp"));

        let write_result = write_and_sync(&temporary, bytes).and_then(|_| {
            // Cache keys are immutable for a media fingerprint and size. Do
            // not replace an existing winner from another process; retain the
            // already-complete file and discard this temporary output.
            match fs::rename(&temporary, &destination) {
                Ok(()) => Ok(()),
                Err(_error) if destination.exists() => {
                    let _ = fs::remove_file(&temporary);
                    Ok(())
                }
                Err(error) => Err(error),
            }
        });

        if let Err(error) = write_result {
            let _ = fs::remove_file(&temporary);
            return Err(error::with_path(
                CommandErrorCode::Internal,
                format!("thumbnail cache write failed: {error}"),
                destination.to_string_lossy(),
            ));
        }

        {
            let mut state = self.lock_state();
            let last_used = next_sequence(&mut state);
            if let Some(previous) = state.entries.insert(
                key.to_owned(),
                CacheEntry {
                    bytes: bytes.len() as u64,
                    width,
                    height,
                    last_used,
                },
            ) {
                state.total_bytes = state.total_bytes.saturating_sub(previous.bytes);
            }
            state.total_bytes = state.total_bytes.saturating_add(bytes.len() as u64);
        }
        self.evict_if_needed();
        self.persist_index();
        Ok(())
    }

    fn reconcile_files(&self) {
        let mut state = self.lock_state();
        let existing = state.entries.clone();
        state.entries.clear();
        state.total_bytes = 0;

        let directory = match fs::read_dir(&self.inner.root) {
            Ok(directory) => directory,
            Err(_) => return,
        };

        for entry in directory.flatten() {
            let path = entry.path();
            if path.extension().and_then(|extension| extension.to_str()) != Some(JPEG_EXTENSION) {
                continue;
            }
            let Some(key) = path.file_stem().and_then(|stem| stem.to_str()) else {
                continue;
            };
            let Ok(bytes) = fs::read(&path) else {
                continue;
            };
            let Some((width, height)) = jpeg_dimensions(&bytes) else {
                let _ = fs::remove_file(&path);
                continue;
            };
            let metadata_bytes = bytes.len() as u64;
            let previous = existing.get(key);
            let last_used =
                previous.map_or_else(|| next_sequence(&mut state), |entry| entry.last_used);
            state.entries.insert(
                key.to_owned(),
                CacheEntry {
                    bytes: metadata_bytes,
                    width,
                    height,
                    last_used,
                },
            );
            state.total_bytes = state.total_bytes.saturating_add(metadata_bytes);
        }
    }

    fn evict_if_needed(&self) {
        loop {
            let candidate = {
                let state = self.lock_state();
                if state.total_bytes <= self.inner.budget.max_bytes
                    && state.entries.len() <= self.inner.budget.max_entries
                {
                    None
                } else {
                    state
                        .entries
                        .iter()
                        .min_by(|(left_key, left), (right_key, right)| {
                            left.last_used
                                .cmp(&right.last_used)
                                .then_with(|| left_key.cmp(right_key))
                        })
                        .map(|(key, _)| key.clone())
                }
            };

            let Some(key) = candidate else {
                break;
            };
            self.remove_entry(&key, true);
        }
    }

    fn remove_entry(&self, key: &str, remove_file: bool) {
        if remove_file {
            let _ = fs::remove_file(self.path_for_key(key));
        }
        let mut state = self.lock_state();
        if let Some(entry) = state.entries.remove(key) {
            state.total_bytes = state.total_bytes.saturating_sub(entry.bytes);
        }
        drop(state);
        self.persist_index();
    }

    fn persist_index(&self) {
        let _persist_guard = self
            .inner
            .persist_lock
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let disk_index = {
            let state = self.lock_state();
            DiskIndex {
                entries: state
                    .entries
                    .iter()
                    .map(|(key, entry)| DiskIndexEntry {
                        key: key.clone(),
                        bytes: entry.bytes,
                        width: entry.width,
                        height: entry.height,
                        last_used: entry.last_used,
                    })
                    .collect(),
                next_sequence: state.next_sequence,
            }
        };

        let Ok(contents) = serde_json::to_vec(&disk_index) else {
            return;
        };
        let temporary = self.inner.root.join(".index.json.tmp");
        if write_and_sync(&temporary, &contents).is_ok() {
            if fs::rename(&temporary, &self.inner.index_path).is_err() {
                // Windows does not replace an existing destination on rename.
                // The index is advisory and can be rebuilt from JPEG files if
                // the process stops between these two operations.
                let _ = fs::remove_file(&self.inner.index_path);
                if fs::rename(&temporary, &self.inner.index_path).is_err() {
                    let _ = fs::remove_file(&temporary);
                }
            }
        } else {
            let _ = fs::remove_file(&temporary);
        }
    }

    fn lock_state(&self) -> MutexGuard<'_, CacheState> {
        self.inner
            .state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

fn next_sequence(state: &mut CacheState) -> u64 {
    state.next_sequence = state.next_sequence.saturating_add(1).max(1);
    state.next_sequence
}

fn load_state(root: &Path, index_path: &Path) -> CacheState {
    let mut state = CacheState::default();
    if let Ok(contents) = fs::read(index_path) {
        if let Ok(index) = serde_json::from_slice::<DiskIndex>(&contents) {
            state.next_sequence = index.next_sequence;
            for entry in index.entries {
                if is_safe_key(&entry.key) && root.join(format!("{}.jpg", entry.key)).is_file() {
                    state.total_bytes = state.total_bytes.saturating_add(entry.bytes);
                    state.entries.insert(
                        entry.key,
                        CacheEntry {
                            bytes: entry.bytes,
                            width: entry.width,
                            height: entry.height,
                            last_used: entry.last_used,
                        },
                    );
                }
            }
        }
    }
    state
}

fn cleanup_temporary_files(root: &Path) {
    let Ok(directory) = fs::read_dir(root) else {
        return;
    };
    for entry in directory.flatten() {
        let path = entry.path();
        let is_temporary = path
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(|name| name.starts_with('.') && name.ends_with(".tmp"));
        if is_temporary {
            let _ = fs::remove_file(path);
        }
    }
}

fn write_and_sync(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let mut file = OpenOptions::new().create_new(true).write(true).open(path)?;
    let write_result = file.write_all(bytes).and_then(|_| file.sync_all());
    if write_result.is_err() {
        let _ = fs::remove_file(path);
    }
    write_result
}

fn is_safe_key(key: &str) -> bool {
    key.len() == 64 && key.bytes().all(|byte| byte.is_ascii_hexdigit())
}

/// Return dimensions from a baseline/progressive JPEG frame. This both
/// validates cache entries and lets a rebuilt index recover dimensions without
/// retaining the original media path.
pub fn jpeg_dimensions(bytes: &[u8]) -> Option<(u32, u32)> {
    if bytes.len() < 4
        || bytes[0] != 0xff
        || bytes[1] != 0xd8
        || bytes.last().copied() != Some(0xd9)
    {
        return None;
    }

    let mut offset = 2;
    while offset + 1 < bytes.len() {
        while offset < bytes.len() && bytes[offset] != 0xff {
            offset += 1;
        }
        while offset < bytes.len() && bytes[offset] == 0xff {
            offset += 1;
        }
        if offset >= bytes.len() {
            return None;
        }
        let marker = bytes[offset];
        offset += 1;
        if marker == 0xd9 {
            return None;
        }
        if marker == 0xda {
            // The scan data follows. A valid encoder always ends with EOI;
            // dimensions were already parsed if a SOF marker was present.
            return None;
        }
        if matches!(marker, 0xd8 | 0x01 | 0xd0..=0xd7) {
            continue;
        }
        if offset + 2 > bytes.len() {
            return None;
        }
        let segment_length = u16::from_be_bytes([bytes[offset], bytes[offset + 1]]) as usize;
        if segment_length < 2 || offset + segment_length > bytes.len() {
            return None;
        }
        if matches!(marker, 0xc0..=0xc3 | 0xc5..=0xc7 | 0xc9..=0xcb | 0xcd..=0xcf)
            && segment_length >= 7
        {
            let height = u16::from_be_bytes([bytes[offset + 3], bytes[offset + 4]]) as u32;
            let width = u16::from_be_bytes([bytes[offset + 5], bytes[offset + 6]]) as u32;
            if width > 0 && height > 0 {
                return Some((width, height));
            }
        }
        offset += segment_length;
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::sync::atomic::{AtomicU64, Ordering};

    static TEST_COUNTER: AtomicU64 = AtomicU64::new(1);

    fn test_root(name: &str) -> PathBuf {
        let path = std::env::temp_dir().join(format!(
            "luna-thumbnail-cache-{name}-{}-{}",
            std::process::id(),
            TEST_COUNTER.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).expect("test cache directory");
        path
    }

    fn valid_jpeg() -> Vec<u8> {
        // SOI, APP0, SOF0 (1x1), SOS, one byte of scan data, EOI. The cache
        // parser only needs a structurally valid fixture for its file tests.
        vec![
            0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00,
            0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00, 0xff, 0xda, 0xff, 0xd9,
        ]
    }

    #[test]
    fn cache_hit_updates_and_returns_a_valid_entry() {
        let root = test_root("hit");
        let cache = ThumbnailCache::from_root(&root, CacheBudget::new(1024, 4)).unwrap();
        let key = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
        let bytes = valid_jpeg();

        assert!(cache.get(key).is_none());
        cache.put(key, &bytes, 1, 1).unwrap();
        let hit = cache.get(key).expect("cache hit");
        assert_eq!(hit.bytes, bytes);
        assert_eq!((hit.width, hit.height), (1, 1));
        assert!(cache.root().join("index.json").is_file());

        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn corrupt_cache_entries_are_removed_on_read() {
        let root = test_root("corrupt");
        let cache = ThumbnailCache::from_root(&root, CacheBudget::default()).unwrap();
        let key = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
        fs::write(cache.path_for_key(key), b"not a jpeg").unwrap();

        assert!(cache.get(key).is_none());
        assert!(!cache.path_for_key(key).exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn lru_eviction_keeps_the_recently_used_entry() {
        let root = test_root("lru");
        let cache = ThumbnailCache::from_root(&root, CacheBudget::new(1024 * 1024, 2)).unwrap();
        let bytes = valid_jpeg();
        let first = "1111111111111111111111111111111111111111111111111111111111111111";
        let second = "2222222222222222222222222222222222222222222222222222222222222222";
        let third = "3333333333333333333333333333333333333333333333333333333333333333";
        cache.put(first, &bytes, 1, 1).unwrap();
        cache.put(second, &bytes, 1, 1).unwrap();
        assert!(cache.get(first).is_some());
        cache.put(third, &bytes, 1, 1).unwrap();

        assert!(cache.get(first).is_some());
        assert!(cache.get(third).is_some());
        assert!(cache.get(second).is_none());
        fs::remove_dir_all(root).unwrap();
    }
}
