use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use chrono::{SecondsFormat, Utc};

use crate::contracts::CommandErrorCode;

use super::models::{make_command_error, Breadcrumb, CommandError};

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum RecycleBinEntry {
    Outside,
    Content,
    Metadata,
}

impl RecycleBinEntry {
    pub(crate) fn classify(path: &str) -> Self {
        let mut parts = path.split(['\\', '/']).filter(|part| !part.is_empty());
        if !parts.any(|part| part.eq_ignore_ascii_case("$Recycle.Bin")) {
            return Self::Outside;
        }
        // Each user's bin pairs a $R payload with a $I record of its original path.
        // The record can carry the same video extension as the payload.
        let name = match (parts.next(), parts.next(), parts.next()) {
            (Some(name), None, None) | (Some(_), Some(name), None) => name,
            _ => return Self::Content,
        };
        if name.starts_with("$I") || name.starts_with("$i") {
            Self::Metadata
        } else {
            Self::Content
        }
    }

    pub(crate) fn visible(self, include_recycle_bin: bool) -> bool {
        self == Self::Outside || (include_recycle_bin && self == Self::Content)
    }
}

pub(crate) fn normalize_existing_directory(input: &str) -> Result<PathBuf, CommandError> {
    let path = canonicalize_existing(input)?;
    let metadata = fs::metadata(&path).map_err(|error| io_error(input, error))?;

    if !metadata.is_dir() {
        return Err(make_command_error(
            CommandErrorCode::InvalidPath,
            "the requested path is not a directory",
            Some(input.to_owned()),
        ));
    }

    Ok(path)
}

pub(crate) fn normalize_existing_file(input: &str) -> Result<PathBuf, CommandError> {
    let path = canonicalize_existing(input)?;
    let metadata = fs::metadata(&path).map_err(|error| io_error(input, error))?;

    if !metadata.is_file() {
        return Err(make_command_error(
            CommandErrorCode::InvalidPath,
            "the requested path is not a file",
            Some(input.to_owned()),
        ));
    }

    Ok(path)
}

pub(crate) fn canonicalize_existing(input: &str) -> Result<PathBuf, CommandError> {
    if input.trim().is_empty() {
        return Err(make_command_error(
            CommandErrorCode::InvalidPath,
            "a non-empty path is required",
            Some(input.to_owned()),
        ));
    }

    if input.chars().any(|character| character == '\0') {
        return Err(make_command_error(
            CommandErrorCode::InvalidPath,
            "the path contains an invalid NUL character",
            Some(input.to_owned()),
        ));
    }

    crate::contracts::validate_path(input)?;

    let path = PathBuf::from(input);
    fs::canonicalize(&path).map_err(|error| io_error(input, error))
}

pub(crate) fn path_to_string(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

pub(crate) fn parent_path(path: &Path) -> Option<String> {
    let parent = path.parent()?;
    if parent == path {
        return None;
    }

    Some(path_to_string(parent))
}

pub(crate) fn clean_display_path(path_str: &str) -> String {
    if let Some(stripped) = path_str.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{}", stripped)
    } else if let Some(stripped) = path_str.strip_prefix(r"\\?\") {
        stripped.to_owned()
    } else {
        path_str.to_owned()
    }
}

pub(crate) fn breadcrumbs(path: &Path) -> Vec<Breadcrumb> {
    let mut ancestors = Vec::new();
    let mut current = path.to_path_buf();

    loop {
        ancestors.push(current.clone());

        let Some(parent) = current.parent() else {
            break;
        };

        if parent == current {
            break;
        }

        current = parent.to_path_buf();
    }

    ancestors.reverse();
    ancestors
        .into_iter()
        .map(|breadcrumb_path| {
            let name = breadcrumb_path
                .file_name()
                .map(|value| value.to_string_lossy().into_owned())
                .filter(|value| !value.is_empty())
                .unwrap_or_else(|| clean_display_path(&path_to_string(&breadcrumb_path)));

            Breadcrumb {
                name,
                path: path_to_string(&breadcrumb_path),
            }
        })
        .collect()
}

pub(crate) fn io_error(input: &str, error: io::Error) -> CommandError {
    let code = io_error_code(&error);
    let prefix = match code {
        CommandErrorCode::NotFound => "path was not found",
        CommandErrorCode::AccessDenied => "access to the path was denied",
        CommandErrorCode::InvalidPath => "the path is invalid",
        _ => "filesystem operation failed",
    };

    make_command_error(code, error_message(prefix, &error), Some(input.to_owned()))
}

pub(crate) fn io_error_code(error: &io::Error) -> CommandErrorCode {
    match error.kind() {
        io::ErrorKind::NotFound => CommandErrorCode::NotFound,
        io::ErrorKind::PermissionDenied => CommandErrorCode::AccessDenied,
        io::ErrorKind::InvalidInput => CommandErrorCode::InvalidPath,
        _ => CommandErrorCode::Internal,
    }
}

fn error_message(prefix: &str, error: &io::Error) -> String {
    let detail = error.to_string();
    if detail.is_empty() {
        prefix.to_owned()
    } else {
        format!("{prefix}: {detail}")
    }
}

/// Convert a filesystem timestamp to the ISO-8601 form used by the shared
/// frontend contract.
pub(crate) fn system_time_to_rfc3339(time: SystemTime) -> String {
    chrono::DateTime::<Utc>::from(time).to_rfc3339_opts(SecondsFormat::Nanos, true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::time::{Duration, SystemTime, UNIX_EPOCH};

    fn unique_test_path(label: &str) -> PathBuf {
        let suffix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        std::env::temp_dir().join(format!(
            "luna-library-{label}-{}-{suffix}",
            std::process::id()
        ))
    }

    #[test]
    fn rejects_empty_and_nul_paths() {
        let empty = canonicalize_existing(" ").expect_err("empty path should fail");
        assert_eq!(empty.code, CommandErrorCode::InvalidPath);

        let nul = canonicalize_existing("bad\0path").expect_err("NUL path should fail");
        assert_eq!(nul.code, CommandErrorCode::InvalidPath);
    }

    #[test]
    fn normalizes_a_unicode_directory_and_builds_breadcrumbs() {
        let root = unique_test_path("unicode");
        let directory = root.join("\u{8cc7}\u{6599}").join("V\u{00ed}deos");
        fs::create_dir_all(&directory).expect("fixture directory should be created");

        let canonical = normalize_existing_directory(&directory.to_string_lossy())
            .expect("fixture directory should normalize");
        assert!(canonical.is_absolute());
        assert!(path_to_string(&canonical).contains("V\u{00ed}deos"));

        let crumbs = breadcrumbs(&canonical);
        assert_eq!(
            crumbs.last().map(|crumb| crumb.name.as_str()),
            Some("V\u{00ed}deos")
        );
        assert_eq!(
            parent_path(&canonical),
            canonical.parent().map(path_to_string)
        );

        fs::remove_dir_all(root).expect("test fixture should be removed");
    }

    #[test]
    fn missing_paths_return_not_found_and_preserve_the_original_path() {
        let path = unique_test_path("missing").join("gone.mp4");
        let error = normalize_existing_file(&path.to_string_lossy()).expect_err("path is missing");
        assert_eq!(error.code, CommandErrorCode::NotFound);
        assert_eq!(error.path, Some(path.to_string_lossy().into_owned()));
    }

    #[test]
    fn formats_timestamps_in_utc_with_nanosecond_precision() {
        let timestamp = UNIX_EPOCH + Duration::from_secs(1_700_000_000);
        assert_eq!(
            system_time_to_rfc3339(timestamp),
            "2023-11-14T22:13:20.000000000Z"
        );
    }
}
