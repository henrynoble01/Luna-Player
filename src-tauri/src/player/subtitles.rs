use std::path::{Path, PathBuf};
use std::time::SystemTime;

use super::types::{CommandError, CommandErrorCode, PlaybackError};

pub const EXTENSIONS: &str = "srt,ass,ssa,vtt";

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SubtitleFile {
    pub path: PathBuf,
    size: u64,
    modified: SystemTime,
}

pub fn validate(path: &Path) -> Result<SubtitleFile, PlaybackError> {
    let fail =
        |code, message| CommandError::with_path(code, message, path.to_string_lossy().into_owned());
    let path = path.canonicalize().map_err(|error| {
        fail(
            if error.kind() == std::io::ErrorKind::NotFound {
                CommandErrorCode::NotFound
            } else {
                CommandErrorCode::AccessDenied
            },
            "The subtitle file could not be opened.",
        )
    })?;
    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("");
    if !EXTENSIONS
        .split(',')
        .any(|allowed| allowed.eq_ignore_ascii_case(extension))
    {
        return Err(fail(
            CommandErrorCode::UnsupportedMedia,
            "Choose an SRT, ASS, SSA, or VTT subtitle file.",
        ));
    }
    let file = std::fs::File::open(&path).map_err(|_| {
        fail(
            CommandErrorCode::AccessDenied,
            "The subtitle file is unreadable.",
        )
    })?;
    let metadata = file.metadata().map_err(|_| {
        fail(
            CommandErrorCode::AccessDenied,
            "The subtitle file is unreadable.",
        )
    })?;
    if !metadata.is_file() {
        return Err(fail(
            CommandErrorCode::InvalidPath,
            "Choose a subtitle file.",
        ));
    }
    let modified = metadata.modified().map_err(|_| {
        fail(
            CommandErrorCode::AccessDenied,
            "The subtitle file is unreadable.",
        )
    })?;
    Ok(SubtitleFile {
        path,
        size: metadata.len(),
        modified,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_formats_aliases_and_changed_files() {
        let directory = std::env::temp_dir().join(format!("luna-subs-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&directory).unwrap();
        for extension in ["srt", "ASS", "SsA", "VTT"] {
            let path = directory.join(format!("日本語 captions.{extension}"));
            std::fs::write(&path, "subtitle").unwrap();
            let original = validate(&path).unwrap();
            assert_eq!(
                original,
                validate(&directory.join(".").join(path.file_name().unwrap())).unwrap()
            );
            std::fs::write(&path, "changed subtitle").unwrap();
            assert_ne!(original, validate(&path).unwrap());
        }
        let unsupported = directory.join("bad.txt");
        std::fs::write(&unsupported, "text").unwrap();
        assert_eq!(
            validate(&unsupported).unwrap_err().code,
            CommandErrorCode::UnsupportedMedia
        );
        assert_eq!(
            validate(&directory.join("missing.srt")).unwrap_err().code,
            CommandErrorCode::NotFound
        );
        assert!(validate(&directory).is_err());
        std::fs::remove_dir_all(directory).unwrap();
    }
}
