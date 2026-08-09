use std::path::Path;
use std::time::SystemTime;

use chrono::{DateTime, Utc};

use crate::contracts::{CommandError, CommandErrorCode};

use super::paths::path_to_string;

/// Thin library wrapper around the single shared media-identity function.
/// Callers always pass a canonical filesystem path and the observed file
/// identity values; no file contents are read here.
pub(crate) fn media_id(
    canonical_path: &Path,
    size_bytes: u64,
    modified_at: SystemTime,
) -> Result<String, CommandError> {
    let canonical_utf8 = canonical_path.to_str().ok_or_else(|| {
        CommandError::with_path(
            CommandErrorCode::InvalidPath,
            "the canonical path is not valid UTF-8",
            path_to_string(canonical_path),
        )
    })?;
    let canonical_path = Path::new(canonical_utf8);
    let modified_at = DateTime::<Utc>::from(modified_at);

    crate::contracts::media_identity(canonical_path, size_bytes, modified_at)
}

pub(crate) fn thumbnail_key(media_id: &str) -> String {
    format!("thumbnail:{media_id}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Duration, UNIX_EPOCH};

    #[test]
    fn media_identity_changes_when_path_size_or_timestamp_changes() {
        let path = Path::new("C:\\Media\\clip.mp4");
        let timestamp = UNIX_EPOCH + Duration::from_secs(1_700_000_000);
        let original = media_id(path, 100, timestamp).expect("identity should be valid");

        assert_eq!(
            original,
            media_id(path, 100, timestamp).expect("identity should be deterministic")
        );
        assert_ne!(
            original,
            media_id(Path::new("C:\\Media\\other.mp4"), 100, timestamp)
                .expect("identity should be valid")
        );
        assert_ne!(
            original,
            media_id(path, 101, timestamp).expect("identity should be valid")
        );
        assert_ne!(
            original,
            media_id(path, 100, timestamp + Duration::from_millis(1))
                .expect("identity should be valid")
        );
    }
}
