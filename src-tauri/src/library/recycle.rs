use std::{fs, path::PathBuf};

use super::{formats::classify_media_extension, identity::media_id, paths};
use crate::contracts::{validate_media_reference, CommandError, CommandErrorCode, MediaReference};

/// Only recycle the exact file the user reviewed, never a directory or a file
/// that replaced it since the library was scanned.
fn validate_target(reference: &MediaReference) -> Result<PathBuf, CommandError> {
    validate_media_reference(reference)?;
    let input = &reference.canonical_path;
    let original = fs::symlink_metadata(input).map_err(|error| paths::io_error(input, error))?;
    if !original.is_file() || original.file_type().is_symlink() {
        return Err(CommandError::with_path(
            CommandErrorCode::InvalidPath,
            "Only regular media files can be moved to the Recycle Bin.",
            input,
        ));
    }
    let path = paths::normalize_existing_file(input)?;
    if classify_media_extension(&path, true).is_none() {
        return Err(CommandError::with_path(
            CommandErrorCode::UnsupportedMedia,
            "This file is not a supported media file.",
            input,
        ));
    }
    let metadata = fs::metadata(&path).map_err(|error| paths::io_error(input, error))?;
    let modified = metadata
        .modified()
        .map_err(|error| paths::io_error(input, error))?;
    let timestamp_matches = chrono::DateTime::parse_from_rfc3339(&reference.modified_at)
        .map(|timestamp| {
            timestamp.with_timezone(&chrono::Utc) == chrono::DateTime::<chrono::Utc>::from(modified)
        })
        .unwrap_or(false);
    if reference.size_bytes != metadata.len()
        || !timestamp_matches
        || reference.id != media_id(&path, metadata.len(), modified)?
    {
        return Err(CommandError::with_path(
            CommandErrorCode::InvalidPath,
            "The file has changed since it was listed. Refresh the folder and try again.",
            input,
        ));
    }
    Ok(path)
}

pub(crate) fn recycle_media(reference: &MediaReference) -> Result<(), CommandError> {
    let path = validate_target(reference)?;
    recycle_item(&path).map_err(|message| {
        CommandError::with_path(
            CommandErrorCode::Internal,
            message,
            &reference.canonical_path,
        )
    })
}

#[cfg(windows)]
pub(super) fn recycle_item(path: &std::path::Path) -> Result<(), String> {
    use super::recycle_sink::RecycleProgress;
    use ::windows::{
        core::HSTRING,
        Win32::{
            System::Com::{
                CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
                COINIT_APARTMENTTHREADED,
            },
            UI::Shell::{
                FileOperation, IFileOperation, IFileOperationProgressSink, IShellItem,
                SHCreateItemFromParsingName, FOFX_ADDUNDORECORD, FOFX_EARLYFAILURE,
                FOFX_RECYCLEONDELETE, FOF_NO_UI,
            },
        },
    };
    use std::sync::{
        atomic::{AtomicI32, Ordering},
        Arc,
    };
    struct ComApartment;
    impl Drop for ComApartment {
        fn drop(&mut self) {
            unsafe { CoUninitialize() };
        }
    }
    // The command runs on a blocking worker. COM objects are created, used and
    // released on that same thread, before the apartment guard is dropped.
    let result = (|| -> ::windows::core::Result<()> {
        unsafe {
            CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()?;
            let _apartment = ComApartment;
            let operation: IFileOperation =
                CoCreateInstance(&FileOperation, None, CLSCTX_INPROC_SERVER)?;
            // Require recycling and fail on errors. There is no permanent-delete fallback.
            operation.SetOperationFlags(
                FOF_NO_UI | FOFX_RECYCLEONDELETE | FOFX_ADDUNDORECORD | FOFX_EARLYFAILURE,
            )?;
            let shell_path = HSTRING::from(paths::clean_display_path(&path.to_string_lossy()));
            let item: IShellItem = SHCreateItemFromParsingName(&shell_path, None)?;
            let outcome = Arc::new(AtomicI32::new(0x80004005_u32 as i32));
            let sink: IFileOperationProgressSink = RecycleProgress {
                result: outcome.clone(),
            }
            .into();
            operation.DeleteItem(&item, &sink)?;
            operation.PerformOperations()?;
            if operation.GetAnyOperationsAborted()?.as_bool() {
                return Err(::windows::core::Error::new(
                    ::windows::core::HRESULT(0x80004004_u32 as i32),
                    "The Recycle Bin operation was cancelled.",
                ));
            }
            ::windows::core::HRESULT(outcome.load(Ordering::Acquire)).ok()
        }
    })();
    result.map_err(|error| format!("The item could not be moved to the Recycle Bin: {error}"))
}

#[cfg(not(windows))]
pub(super) fn recycle_item(_path: &std::path::Path) -> Result<(), String> {
    Err("Moving items to the Recycle Bin is only available on Windows.".to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Fixture {
        root: PathBuf,
        reference: MediaReference,
    }
    impl Fixture {
        fn new(extension: &str) -> Self {
            let root =
                std::env::temp_dir().join(format!("luna-recycle-test-{}", uuid::Uuid::new_v4()));
            fs::create_dir(&root).unwrap();
            let path = root.join(format!("clip.{extension}"));
            fs::write(&path, b"generated recycle test fixture").unwrap();
            let path = fs::canonicalize(path).unwrap();
            let metadata = fs::metadata(&path).unwrap();
            let modified = metadata.modified().unwrap();
            let reference = MediaReference {
                id: media_id(&path, metadata.len(), modified).unwrap(),
                canonical_path: paths::path_to_string(&path),
                size_bytes: metadata.len(),
                modified_at: paths::system_time_to_rfc3339(modified),
            };
            Self { root, reference }
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_file(&self.reference.canonical_path);
            let _ = fs::remove_dir(&self.root);
        }
    }

    #[test]
    fn accepts_only_the_unchanged_media_identity() {
        let fixture = Fixture::new("mp4");
        assert!(validate_target(&fixture.reference).is_ok());
        let mut stale = fixture.reference.clone();
        stale.id = "different-file".into();
        assert!(validate_target(&stale).is_err());
        stale = fixture.reference.clone();
        stale.modified_at = "2020-01-01T00:00:00Z".into();
        assert!(validate_target(&stale).is_err());
        fs::write(&fixture.reference.canonical_path, b"replacement").unwrap();
        assert!(validate_target(&fixture.reference).is_err());
        assert!(std::path::Path::new(&fixture.reference.canonical_path).exists());
    }

    #[test]
    fn rejects_directories_unsupported_and_missing_files() {
        let fixture = Fixture::new("txt");
        assert_eq!(
            validate_target(&fixture.reference).unwrap_err().code,
            CommandErrorCode::UnsupportedMedia
        );
        let mut directory = fixture.reference.clone();
        directory.canonical_path = paths::path_to_string(&fixture.root);
        assert_eq!(
            validate_target(&directory).unwrap_err().code,
            CommandErrorCode::InvalidPath
        );
        fs::remove_file(&fixture.reference.canonical_path).unwrap();
        assert_eq!(
            validate_target(&fixture.reference).unwrap_err().code,
            CommandErrorCode::NotFound
        );
    }

    #[cfg(windows)]
    #[test]
    #[ignore = "Moves one generated temporary fixture to the Windows Recycle Bin"]
    fn recycles_generated_fixture() {
        let fixture = Fixture::new("mp4");
        recycle_media(&fixture.reference).unwrap();
        assert!(!std::path::Path::new(&fixture.reference.canonical_path).exists());
    }
}
