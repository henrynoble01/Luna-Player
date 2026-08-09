//! Adapter helpers for Tauri drag/drop events.

use super::paths::{normalize_external_paths, ExternalPath};
use std::path::PathBuf;

/// Normalize the paths from a Tauri `DragDropEvent::Drop` into the same typed
/// payload used by command-line and single-instance forwarding.
pub fn normalize_drop_paths(paths: Vec<PathBuf>) -> Vec<ExternalPath> {
    normalize_external_paths(paths)
}
