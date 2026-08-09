//! Windows-facing path classification shared by command-line and drag/drop flows.
//!
//! This module deliberately does not open media. It only performs cheap metadata
//! checks so the composition layer can decide whether to open, report, or defer a
//! path whose drive is currently unavailable.

use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};

/// Initial video extensions from the product plan.
pub const SUPPORTED_VIDEO_EXTENSIONS: &[&str] = &[
    "mp4", "mkv", "avi", "mov", "webm", "m4v", "wmv", "ts", "m2ts", "3gp",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ExternalPathKind {
    SupportedFile,
    Directory,
    Missing,
    AccessDenied,
    Unsupported,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum VolumeKind {
    Local,
    Removable,
    Network,
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExternalPath {
    pub path: PathBuf,
    pub kind: ExternalPathKind,
    pub volume: VolumeKind,
}

pub fn is_supported_video_path(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .map(|extension| {
            SUPPORTED_VIDEO_EXTENSIONS
                .iter()
                .any(|supported| extension.eq_ignore_ascii_case(supported))
        })
        .unwrap_or(false)
}

/// Classify a path without canonicalizing it, preserving UNC and removable-drive
/// spelling for the eventual frontend event and error message.
pub fn classify_path(path: impl AsRef<Path>) -> ExternalPathKind {
    let path = path.as_ref();
    if path.as_os_str().is_empty() {
        return ExternalPathKind::Unsupported;
    }

    match fs::metadata(path) {
        Ok(metadata) if metadata.is_dir() => ExternalPathKind::Directory,
        Ok(metadata) if metadata.is_file() && is_supported_video_path(path) => {
            ExternalPathKind::SupportedFile
        }
        Ok(metadata) if metadata.is_file() => ExternalPathKind::Unsupported,
        Ok(_) => ExternalPathKind::Unsupported,
        Err(error) if error.kind() == std::io::ErrorKind::PermissionDenied => {
            ExternalPathKind::AccessDenied
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => ExternalPathKind::Missing,
        Err(_) => ExternalPathKind::AccessDenied,
    }
}

pub fn normalize_external_paths<I>(paths: I) -> Vec<ExternalPath>
where
    I: IntoIterator<Item = PathBuf>,
{
    paths
        .into_iter()
        .map(|path| ExternalPath {
            kind: classify_path(&path),
            volume: classify_volume(&path),
            path,
        })
        .collect()
}

pub fn classify_volume(path: &Path) -> VolumeKind {
    let path_text = path.to_string_lossy();
    if path_text.starts_with(r"\\") || path_text.starts_with("//") {
        return VolumeKind::Network;
    }

    #[cfg(windows)]
    {
        use std::ffi::OsStr;
        use std::os::windows::ffi::OsStrExt;

        let normalized = path_text.strip_prefix("\\\\?\\").unwrap_or(&path_text);
        let bytes = normalized.as_bytes();
        if bytes.len() >= 2 && bytes[1] == b':' {
            let root = format!("{}:\\", &normalized[..1]);
            let wide: Vec<u16> = OsStr::new(&root)
                .encode_wide()
                .chain(std::iter::once(0))
                .collect();
            let drive_type = unsafe { get_drive_type_w(wide.as_ptr()) };
            return match drive_type {
                DRIVE_REMOVABLE => VolumeKind::Removable,
                DRIVE_FIXED => VolumeKind::Local,
                DRIVE_REMOTE => VolumeKind::Network,
                _ => VolumeKind::Unknown,
            };
        }
    }

    VolumeKind::Unknown
}

#[cfg(windows)]
const DRIVE_REMOVABLE: u32 = 2;
#[cfg(windows)]
const DRIVE_FIXED: u32 = 3;
#[cfg(windows)]
const DRIVE_REMOTE: u32 = 4;

#[cfg(windows)]
#[link(name = "kernel32")]
extern "system" {
    fn GetDriveTypeW(root_path_name: *const u16) -> u32;
}

#[cfg(windows)]
unsafe fn get_drive_type_w(root_path_name: *const u16) -> u32 {
    GetDriveTypeW(root_path_name)
}

/// Returns the existing target or the nearest existing parent for a stale path.
/// This is used by `open_containing_folder` and intentionally does not attempt to
/// find renamed or moved files.
pub fn existing_target_or_parent(
    path: impl AsRef<Path>,
) -> Result<(PathBuf, bool), PathStatusError> {
    let path = path.as_ref();
    if path.as_os_str().is_empty() {
        return Err(PathStatusError::InvalidPath);
    }

    match fs::metadata(path) {
        Ok(metadata) if metadata.is_file() => Ok((path.to_path_buf(), true)),
        Ok(metadata) if metadata.is_dir() => Ok((path.to_path_buf(), false)),
        Ok(_) => Err(PathStatusError::NotFound),
        Err(error) if error.kind() == std::io::ErrorKind::PermissionDenied => {
            Err(PathStatusError::AccessDenied)
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            let parent = path
                .parent()
                .filter(|parent| !parent.as_os_str().is_empty());
            match parent.map(fs::metadata) {
                Some(Ok(metadata)) if metadata.is_dir() => {
                    Ok((parent.unwrap().to_path_buf(), false))
                }
                Some(Err(error)) if error.kind() == std::io::ErrorKind::PermissionDenied => {
                    Err(PathStatusError::AccessDenied)
                }
                _ => Err(PathStatusError::NotFound),
            }
        }
        Err(_) => Err(PathStatusError::AccessDenied),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PathStatusError {
    InvalidPath,
    NotFound,
    AccessDenied,
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs::File;

    #[test]
    fn extension_matching_is_case_insensitive() {
        assert!(is_supported_video_path(Path::new("movie.MP4")));
        assert!(!is_supported_video_path(Path::new("movie.txt")));
    }

    #[test]
    fn existing_target_or_parent_accepts_missing_child() {
        let root = std::env::temp_dir().join("luna-player-windows-path-test");
        let _ = fs::create_dir_all(&root);
        let child = root.join("missing.mp4");
        let result = existing_target_or_parent(&child).expect("existing parent");
        assert_eq!(result, (root.clone(), false));
        let _ = fs::remove_file(root.join("sample.mp4"));
        let _ = File::create(root.join("sample.mp4")).expect("test file");
        assert_eq!(
            classify_path(root.join("sample.mp4")),
            ExternalPathKind::SupportedFile
        );
        let _ = fs::remove_dir_all(root);
    }
}
