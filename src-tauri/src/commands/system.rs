//! System integration commands.

use crate::contracts::{CommandError, ExternalFileOpenedEvent};
use crate::windows::{existing_target_or_parent, ExternalOpenBroker, PathStatusError};
use directories::UserDirs;
use serde::Serialize;
use std::path::Path;
use std::process::Command;
use tauri::State;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemCommandError {
    pub code: &'static str,
    pub message: &'static str,
    pub path: Option<String>,
}

impl SystemCommandError {
    fn from_path_error(error: PathStatusError, path: &str) -> Self {
        let (code, message) = match error {
            PathStatusError::InvalidPath => ("invalid_path", "The path is empty or invalid."),
            PathStatusError::NotFound => (
                "not_found",
                "The file and its containing folder were not found.",
            ),
            PathStatusError::AccessDenied => (
                "access_denied",
                "The file or containing folder cannot be accessed.",
            ),
        };
        Self {
            code,
            message,
            path: Some(path.to_owned()),
        }
    }

    fn launch_failed(path: &str) -> Self {
        Self {
            code: "system_command",
            message: "Windows Explorer could not be started.",
            path: Some(path.to_owned()),
        }
    }

    #[cfg(not(windows))]
    fn unsupported() -> Self {
        Self {
            code: "unsupported_platform",
            message: "Opening a containing folder is only implemented for desktop platforms.",
            path: None,
        }
    }
}

/// Return the user's platform-provided Videos folder for first-run library
/// discovery. The frontend treats this path as opaque and still revalidates it
/// through the directory-listing command before saving it as the last folder.
#[tauri::command(rename_all = "camelCase")]
pub fn get_default_media_folder() -> Option<String> {
    UserDirs::new().and_then(|user_dirs| {
        user_dirs
            .video_dir()
            .map(|path| path.to_string_lossy().into_owned())
    })
}

/// Open a file's containing folder using a platform-native process API.
///
/// On Windows this uses `explorer.exe` with separate arguments and never invokes
/// a shell. A stale file path is recoverable when its parent folder still exists.
#[tauri::command]
pub fn open_containing_folder(path: String) -> Result<(), SystemCommandError> {
    let (target, select_file) = existing_target_or_parent(Path::new(&path))
        .map_err(|error| SystemCommandError::from_path_error(error, &path))?;

    #[cfg(windows)]
    {
        let mut command = Command::new("explorer.exe");
        if select_file {
            // `/select,<path>` must be one argv item, but the path is still passed
            // through Command's argument API rather than shell parsing.
            command.arg(format!("/select,{}", target.display()));
        } else {
            command.arg(&target);
        }
        command
            .spawn()
            .map(|_| ())
            .map_err(|_| SystemCommandError::launch_failed(&path))
    }

    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(&target)
            .spawn()
            .map(|_| ())
            .map_err(|_| SystemCommandError::launch_failed(&path))
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(&target)
            .spawn()
            .map(|_| ())
            .map_err(|_| SystemCommandError::launch_failed(&path))
    }

    #[cfg(not(any(windows, unix)))]
    {
        let _ = (target, select_file);
        Err(SystemCommandError::unsupported())
    }
}

/// Mark the React listener ready and return all unacknowledged external-open
/// requests. The broker retains them until `ack_external_file_open` succeeds.
#[tauri::command(rename_all = "camelCase")]
pub fn ready_external_file_open(
    broker: State<'_, ExternalOpenBroker>,
) -> Result<Vec<ExternalFileOpenedEvent>, CommandError> {
    Ok(broker.ready_and_drain())
}

/// A request is acknowledged only after successful handling or explicit user
/// dismissal. Unknown IDs are harmless and make duplicate acknowledgements
/// idempotent at the frontend boundary.
#[tauri::command(rename_all = "camelCase")]
pub fn ack_external_file_open(
    broker: State<'_, ExternalOpenBroker>,
    id: u64,
) -> Result<(), CommandError> {
    let _ = broker.acknowledge(id);
    Ok(())
}
