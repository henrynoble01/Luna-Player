//! Filesystem-backed library browsing and media identity.
//!
//! This module intentionally owns no database, thumbnail cache, playback
//! state, or application registration. It can therefore be used by the Tauri
//! command glue and tested as a pure filesystem service.

mod formats;
mod global_scan;
mod identity;
mod metadata;
mod models;
mod paths;
mod recycle;
#[cfg(windows)]
mod recycle_sink;
mod scanner;
mod watch;

pub(crate) use global_scan::{scan_all_drives, LibraryScanState};
pub(crate) use metadata::is_valid_video_file;
pub use metadata::{read_media_metadata_with_probe, FfprobeMediaProbe};
pub use models::{DirectoryOptions, MediaItem};
pub(crate) use scanner::{directory_fingerprint, scan_directory_with_probe};
pub(crate) use watch::DirectoryWatchers;
pub(crate) use recycle::recycle_media;
