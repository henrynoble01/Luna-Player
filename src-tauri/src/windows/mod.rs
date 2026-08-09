//! Windows integration helpers for Explorer, single-instance, and drag/drop
//! entry points. The composition root forwards the returned `ExternalPath`
//! values as the single `external_file_opened` event after application startup.

pub mod arguments;
pub mod drag_drop;
pub mod external_open;
pub mod paths;

pub use arguments::external_paths_from_args;
pub use drag_drop::normalize_drop_paths;
pub use external_open::ExternalOpenBroker;
pub use paths::{existing_target_or_parent, ExternalPath, PathStatusError};

/// Validate that the platform integration module is available during Tauri
/// setup. The helpers remain side-effect free; single-instance and event-plugin
/// callbacks are supplied by Tauri during composition.
pub fn initialize() -> Result<(), String> {
    Ok(())
}
