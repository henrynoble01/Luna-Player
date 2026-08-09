pub use crate::contracts::{CommandError, CommandErrorCode};

pub use crate::contracts::{
    BreadcrumbItem as Breadcrumb, DirectoryEntry, DirectoryEntryKind, DirectoryOptions,
    DirectorySnapshot, FolderItem, MediaEntry, MediaItem, MediaType, SortDirection, SortField,
};

pub(crate) fn make_command_error(
    code: CommandErrorCode,
    message: impl Into<String>,
    path: Option<String>,
) -> CommandError {
    let message = message.into();
    match (code, path) {
        (CommandErrorCode::NotFound, Some(path)) => CommandError::not_found(path),
        (CommandErrorCode::AccessDenied, path) => CommandError::access_denied(message, path),
        (code, Some(path)) => CommandError::with_path(code, message, path),
        (code, None) => CommandError::new(code, message),
    }
}

/// A scanner diagnostic is kept separate from the shared directory snapshot
/// because the MVP contract only has an `available` flag for per-entry state.
/// The command uses these diagnostics for progress events and logging without
/// making one unreadable child abort a readable directory.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ScanDiagnostic {
    pub code: CommandErrorCode,
    pub message: String,
    pub path: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ScanProgressUpdate {
    pub processed: usize,
    pub inaccessible_children: usize,
    pub diagnostic: Option<ScanDiagnostic>,
}

#[derive(Debug)]
pub(crate) struct ScanResult {
    pub snapshot: DirectorySnapshot,
    pub scanned: usize,
}
