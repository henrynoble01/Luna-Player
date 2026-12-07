use std::{fs, path::Path};

use super::{paths, recycle::recycle_item};
use crate::contracts::{CommandError, CommandErrorCode, FolderInfo, FolderReference};

pub(crate) fn folder_info(input: &str, include_size: bool) -> Result<FolderInfo, CommandError> {
    let directory = paths::normalize_existing_directory(input)?;
    let metadata = fs::metadata(&directory).map_err(|error| paths::io_error(input, error))?;
    let mut files = 0;
    let mut folders = 0;
    for entry in fs::read_dir(&directory).map_err(|error| paths::io_error(input, error))? {
        let entry = entry.map_err(|error| paths::io_error(input, error))?;
        let kind = entry
            .file_type()
            .map_err(|error| paths::io_error(input, error))?;
        if kind.is_dir() || (kind.is_symlink() && entry.path().is_dir()) {
            folders += 1;
        } else {
            files += 1;
        }
    }
    Ok(FolderInfo {
        canonical_path: paths::path_to_string(&directory),
        modified_at: metadata.modified().ok().map(paths::system_time_to_rfc3339),
        files,
        folders,
        size_bytes: if include_size {
            directory_size(&directory)
        } else {
            None
        },
        recycle_reference: folder_reference(input, &directory),
    })
}

fn directory_size(directory: &Path) -> Option<u64> {
    let mut directories = vec![directory.to_path_buf()];
    let mut bytes = 0_u64;
    while let Some(directory) = directories.pop() {
        for entry in fs::read_dir(directory).ok()? {
            let entry = entry.ok()?;
            let metadata = entry.metadata().ok()?;
            if metadata.file_type().is_symlink() {
                continue;
            }
            if metadata.is_dir() {
                #[cfg(windows)]
                {
                    use std::os::windows::fs::MetadataExt;
                    use windows::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;

                    // Junctions and mount points can lead outside this folder.
                    if metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT.0 != 0 {
                        continue;
                    }
                }
                directories.push(entry.path());
            } else if metadata.is_file() {
                bytes = bytes.checked_add(metadata.len())?;
            }
        }
    }
    Some(bytes)
}

// Bind confirmation to the actual directory, including its volume, file ID and
// timestamps. Opening the entry itself also lets us rule out junctions and links.
#[cfg(windows)]
fn folder_reference(input: &str, directory: &Path) -> Option<FolderReference> {
    use std::os::windows::{fs::OpenOptionsExt, io::AsRawHandle};
    use windows::Win32::{
        Foundation::HANDLE,
        Storage::FileSystem::{
            GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION, FILE_ATTRIBUTE_DIRECTORY,
            FILE_ATTRIBUTE_REPARSE_POINT, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT,
            FILE_READ_ATTRIBUTES,
        },
    };
    let canonical_path = paths::path_to_string(directory);
    if directory.parent().is_none()
        || paths::RecycleBinEntry::classify(&canonical_path) != paths::RecycleBinEntry::Outside
        || fs::canonicalize(paths::clean_display_path(&canonical_path))
            .ok()
            .as_deref()
            != Some(directory)
    {
        return None;
    }
    let file = fs::OpenOptions::new()
        .access_mode(FILE_READ_ATTRIBUTES.0)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS.0 | FILE_FLAG_OPEN_REPARSE_POINT.0)
        .open(input)
        .ok()?;
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    unsafe { GetFileInformationByHandle(HANDLE(file.as_raw_handle()), &mut info) }.ok()?;
    if info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT.0 != 0
        || info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY.0 == 0
        || (info.nFileIndexHigh == 0 && info.nFileIndexLow == 0)
    {
        return None;
    }
    let identity = format!(
        "{}:{:08x}{:08x}:{:08x}{:08x}:{:08x}{:08x}",
        info.dwVolumeSerialNumber,
        info.nFileIndexHigh,
        info.nFileIndexLow,
        info.ftCreationTime.dwHighDateTime,
        info.ftCreationTime.dwLowDateTime,
        info.ftLastWriteTime.dwHighDateTime,
        info.ftLastWriteTime.dwLowDateTime,
    );
    Some(FolderReference {
        canonical_path,
        identity,
    })
}

#[cfg(not(windows))]
fn folder_reference(_: &str, _: &Path) -> Option<FolderReference> {
    None
}

fn validated_target(reference: &FolderReference) -> Result<std::path::PathBuf, CommandError> {
    let input = &reference.canonical_path;
    let path = paths::normalize_existing_directory(input)?;
    if folder_reference(input, &path).as_ref() != Some(reference) {
        return Err(CommandError::with_path(
            CommandErrorCode::InvalidPath,
            "The folder changed or cannot be recycled. Refresh the folder and try again.",
            input,
        ));
    }
    Ok(path)
}

pub(crate) fn recycle_folder(reference: &FolderReference) -> Result<(), CommandError> {
    let path = validated_target(reference)?;
    recycle_item(&path).map_err(|message| {
        CommandError::with_path(
            CommandErrorCode::Internal,
            message,
            &reference.canonical_path,
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_immediate_entries_sums_nested_files_and_detects_replacement() {
        let root = std::env::temp_dir().join(format!("luna-folder-info-{}", uuid::Uuid::new_v4()));
        let target = root.join("Season");
        let nested = target.join("extras");
        fs::create_dir_all(&nested).unwrap();
        fs::write(target.join("notes.txt"), b"notes").unwrap();
        fs::write(target.join("clip.mp4"), b"clip").unwrap();
        fs::write(nested.join("bonus.mp4"), b"bonus").unwrap();
        let info = folder_info(target.to_str().unwrap(), true).unwrap();
        assert_eq!((info.files, info.folders), (2, 1));
        assert_eq!(info.size_bytes, Some(14));
        let delete_details = folder_info(target.to_str().unwrap(), false).unwrap();
        assert_eq!(delete_details.size_bytes, None);
        #[cfg(windows)]
        {
            let reference = info.recycle_reference.unwrap();
            assert!(validated_target(&reference).is_ok());
            fs::rename(&target, root.join("original")).unwrap();
            fs::create_dir(&target).unwrap();
            assert!(validated_target(&reference).is_err());
            let drive = target.ancestors().last().unwrap();
            assert!(folder_reference(drive.to_str().unwrap(), drive).is_none());
        }
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(windows)]
    #[test]
    #[ignore = "Moves one generated folder and its nested file to the Windows Recycle Bin"]
    fn recycles_generated_folder_with_contents() {
        let folder =
            std::env::temp_dir().join(format!("luna-folder-recycle-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&folder).unwrap();
        let nested = folder.join("extras");
        fs::create_dir(&nested).unwrap();
        fs::write(nested.join("notes.txt"), b"Recycle Bin test fixture").unwrap();
        let info = folder_info(folder.to_str().unwrap(), false).unwrap();
        recycle_folder(&info.recycle_reference.unwrap()).unwrap();
        assert!(!folder.exists());
    }
}
