use std::cmp::Ordering;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::contracts::CommandErrorCode;
use sha2::{Digest, Sha256};

use super::formats::extension_for;
use super::identity::{media_id, thumbnail_key};
#[cfg(test)]
use super::metadata::BasicMediaProbe;
use super::metadata::{classify_scannable_media, probe_diagnostic, MediaProbe};
use super::models::{
    CommandError, DirectoryEntry, DirectoryEntryKind, DirectoryOptions, DirectorySnapshot,
    FolderItem, MediaEntry, MediaItem, MediaType, ScanDiagnostic, ScanProgressUpdate, ScanResult,
    SortDirection, SortField,
};
use super::paths::{
    breadcrumbs, io_error, io_error_code, normalize_existing_directory, parent_path,
    path_to_string, system_time_to_rfc3339, RecycleBinEntry,
};

const PROGRESS_INTERVAL: usize = 128;

#[derive(Debug)]
struct ScannedFolder {
    entry: FolderItem,
    sort_name: String,
    sort_path: String,
    sort_modified: Option<SystemTime>,
}

#[derive(Debug)]
struct ScannedMedia {
    entry: MediaEntry,
    sort_name: String,
    sort_path: String,
    sort_type: String,
    sort_size: Option<u64>,
    sort_modified: Option<SystemTime>,
    sort_duration: Option<u64>,
}

/// Scan with an injected metadata probe. Production uses the packaged
/// FFprobe executable; the dependency-free probe remains available for unit
/// tests and environments where media tools are intentionally absent.
pub(crate) fn scan_directory_with_probe<F>(
    input_path: &str,
    options: &DirectoryOptions,
    include_recycle_bin: bool,
    probe: &dyn MediaProbe,
    mut progress: F,
) -> Result<ScanResult, CommandError>
where
    F: FnMut(ScanProgressUpdate),
{
    let directory = normalize_existing_directory(input_path)?;
    let directory_string = path_to_string(&directory);
    if !RecycleBinEntry::classify(&directory_string).visible(include_recycle_bin) {
        return Ok(ScanResult {
            snapshot: DirectorySnapshot {
                canonical_path: directory_string,
                parent_path: parent_path(&directory),
                breadcrumbs: breadcrumbs(&directory),
                entries: Vec::new(),
                total_entries: 0,
                scanned_at: system_time_to_rfc3339(SystemTime::now()),
            },
            scanned: 0,
        });
    }
    let query = options.query.trim().to_lowercase();
    let mut folders = Vec::new();
    let mut media = Vec::new();
    let mut diagnostics = Vec::new();
    let mut processed = 0usize;

    let mut children = fs::read_dir(&directory).map_err(|error| io_error(input_path, error))?;
    loop {
        let next_child = match children.next() {
            Some(Ok(child)) => child,
            Some(Err(error)) => {
                processed += 1;
                let diagnostic = ScanDiagnostic {
                    code: io_error_code(&error),
                    message: format!("could not read a directory entry: {error}"),
                    path: Some(directory_string.clone()),
                };
                diagnostics.push(diagnostic.clone());
                progress(ScanProgressUpdate {
                    processed,
                    inaccessible_children: diagnostics.len(),
                    diagnostic: Some(diagnostic),
                });
                continue;
            }
            None => break,
        };

        processed += 1;
        let child_path = directory.join(next_child.file_name());
        if !RecycleBinEntry::classify(&child_path.to_string_lossy()).visible(include_recycle_bin) {
            continue;
        }
        let child_name = next_child.file_name().to_string_lossy().into_owned();

        let file_type = match next_child.file_type() {
            Ok(file_type) => file_type,
            Err(error) => {
                let diagnostic = ScanDiagnostic {
                    code: io_error_code(&error),
                    message: format!("could not inspect directory entry: {error}"),
                    path: Some(path_to_string(&child_path)),
                };
                diagnostics.push(diagnostic.clone());

                // If the extension identifies a supported media file, retain
                // an unavailable placeholder instead of hiding the child.
                if let Some(media_type) =
                    classify_scannable_media(&child_path, options.include_images, probe)
                {
                    if let Ok(entry) = unavailable_media(
                        &child_path,
                        child_name,
                        media_type,
                        None,
                        system_time_to_rfc3339(UNIX_EPOCH),
                    ) {
                        media.push(entry);
                    }
                }

                progress(ScanProgressUpdate {
                    processed,
                    inaccessible_children: diagnostics.len(),
                    diagnostic: Some(diagnostic),
                });
                continue;
            }
        };

        let metadata = fs::metadata(&child_path);
        let metadata_ref = metadata.as_ref().ok();

        let is_directory = file_type.is_dir()
            || (file_type.is_symlink() && metadata_ref.is_some_and(|value| value.is_dir()));
        let is_file = file_type.is_file()
            || (file_type.is_symlink() && metadata_ref.is_some_and(|value| value.is_file()));

        if is_directory {
            let (folder, folder_diagnostic) = make_folder(&child_path, child_name, metadata_ref);
            if let Some(diagnostic) = folder_diagnostic {
                diagnostics.push(diagnostic.clone());
                progress(ScanProgressUpdate {
                    processed,
                    inaccessible_children: diagnostics.len(),
                    diagnostic: Some(diagnostic),
                });
            }
            if RecycleBinEntry::classify(&folder.sort_path).visible(include_recycle_bin)
            {
                folders.push(folder);
            }
        } else if is_file {
            if let Some(media_type) =
                classify_scannable_media(&child_path, options.include_images, probe)
            {
                let media_result = make_media(
                    &child_path,
                    child_name,
                    media_type,
                    metadata_ref,
                    system_time_to_rfc3339(UNIX_EPOCH),
                    probe,
                );
                match media_result {
                    Ok((entry, media_diagnostic)) => {
                        if let Some(diagnostic) = media_diagnostic {
                            diagnostics.push(diagnostic.clone());
                            progress(ScanProgressUpdate {
                                processed,
                                inaccessible_children: diagnostics.len(),
                                diagnostic: Some(diagnostic),
                            });
                        }
                        if RecycleBinEntry::classify(&entry.entry.media.canonical_path)
                            .visible(include_recycle_bin)
                        {
                            media.push(entry);
                        }
                    }
                    Err(error) => {
                        let diagnostic = diagnostic_from_error(error);
                        diagnostics.push(diagnostic.clone());
                        progress(ScanProgressUpdate {
                            processed,
                            inaccessible_children: diagnostics.len(),
                            diagnostic: Some(diagnostic),
                        });
                    }
                }
            }
        } else if let Some(media_type) =
            classify_scannable_media(&child_path, options.include_images, probe)
        {
            // This covers dangling symlinks and filesystem entries whose
            // type cannot be resolved. They remain visible as unavailable
            // media, while unrelated entries are ignored.
            let diagnostic = ScanDiagnostic {
                code: metadata
                    .as_ref()
                    .err()
                    .map(io_error_code)
                    .unwrap_or(CommandErrorCode::Internal),
                message: metadata
                    .as_ref()
                    .err()
                    .map(|error| format!("could not access child: {error}"))
                    .unwrap_or_else(|| "directory entry is not a regular file".to_owned()),
                path: Some(path_to_string(&child_path)),
            };
            diagnostics.push(diagnostic.clone());
            if let Ok(entry) = unavailable_media(
                &child_path,
                child_name,
                media_type,
                metadata_ref,
                system_time_to_rfc3339(UNIX_EPOCH),
            ) {
                media.push(entry);
            }
            progress(ScanProgressUpdate {
                processed,
                inaccessible_children: diagnostics.len(),
                diagnostic: Some(diagnostic),
            });
        }

        if processed.is_multiple_of(PROGRESS_INTERVAL) {
            progress(ScanProgressUpdate {
                processed,
                inaccessible_children: diagnostics.len(),
                diagnostic: None,
            });
        }
    }

    let snapshot_timestamp = system_time_to_rfc3339(SystemTime::now());
    let mut folder_entries = folders
        .into_iter()
        .filter(|folder| matches_query(&folder.entry.name, &query))
        .collect::<Vec<_>>();
    let mut media_entries = media
        .into_iter()
        .filter(|entry| matches_query(&entry.entry.media.file_name, &query))
        .collect::<Vec<_>>();

    sort_folders(
        &mut folder_entries,
        options.sort_field,
        options.sort_direction,
    );
    sort_media(
        &mut media_entries,
        options.sort_field,
        options.sort_direction,
    );

    let total_entries = folder_entries.len() + media_entries.len();
    let entries = folder_entries
        .into_iter()
        .map(|folder| DirectoryEntry::Folder(folder.entry))
        .chain(
            media_entries
                .into_iter()
                .map(|entry| DirectoryEntry::Media(entry.entry)),
        )
        .collect();

    Ok(ScanResult {
        snapshot: DirectorySnapshot {
            canonical_path: directory_string,
            parent_path: parent_path(&directory),
            breadcrumbs: breadcrumbs(&directory),
            entries,
            total_entries,
            scanned_at: snapshot_timestamp,
        },
        scanned: processed,
    })
}

/// Cheap, deterministic fingerprint used to validate a cached directory
/// snapshot without invoking FFprobe for every child.
pub(crate) fn directory_fingerprint(input_path: &str) -> Result<(String, String), CommandError> {
    let directory = normalize_existing_directory(input_path)?;
    let canonical = path_to_string(&directory);
    let mut entries = fs::read_dir(&directory)
        .map_err(|error| io_error(input_path, error))?
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let metadata = entry.metadata().ok()?;
            let modified = metadata.modified().ok().map(system_time_to_rfc3339);
            Some(format!(
                "{}\0{}\0{}\0{}\n",
                entry.file_name().to_string_lossy(),
                metadata.len(),
                modified.unwrap_or_default(),
                metadata.is_dir()
            ))
        })
        .collect::<Vec<_>>();
    entries.sort_unstable();
    let mut digest = Sha256::new();
    for entry in entries {
        digest.update(entry.as_bytes());
    }
    Ok((canonical, format!("{:x}", digest.finalize())))
}

#[cfg(test)]
pub fn scan_directory(
    input_path: &str,
    options: &DirectoryOptions,
) -> Result<DirectorySnapshot, CommandError> {
    scan_directory_with_probe(input_path, options, false, &BasicMediaProbe, |_| {})
        .map(|result| result.snapshot)
}

fn make_folder(
    child_path: &Path,
    name: String,
    metadata: Option<&fs::Metadata>,
) -> (ScannedFolder, Option<ScanDiagnostic>) {
    let (resolved_path, canonical_error) = canonical_child_path(child_path);
    let modified = metadata.and_then(|value| value.modified().ok());
    let modified_at = modified.map(system_time_to_rfc3339);
    // The parent is canonical. Preserve the entry name so a folder action on
    // a junction or symlink cannot silently target the directory it points to.
    let entry = FolderItem {
        kind: DirectoryEntryKind::Folder,
        name: name.clone(),
        canonical_path: path_to_string(child_path),
        modified_at,
    };

    (
        ScannedFolder {
            entry,
            sort_name: name,
            sort_path: path_to_string(&resolved_path),
            sort_modified: modified,
        },
        canonical_error,
    )
}

fn make_media(
    child_path: &Path,
    name: String,
    media_type: MediaType,
    metadata: Option<&fs::Metadata>,
    unavailable_timestamp: String,
    probe: &dyn MediaProbe,
) -> Result<(ScannedMedia, Option<ScanDiagnostic>), CommandError> {
    let (canonical_path, canonical_error) = canonical_child_path(child_path);
    let canonical_path_string = path_to_string(&canonical_path);
    let extension = extension_for(child_path).unwrap_or_default();
    let size_bytes = metadata.map(fs::Metadata::len).unwrap_or_default();
    let modified = metadata.and_then(|value| value.modified().ok());
    let available = metadata.is_some() && modified.is_some() && canonical_error.is_none();
    let identity_time = modified.unwrap_or(UNIX_EPOCH);
    let modified_at = modified
        .map(system_time_to_rfc3339)
        .unwrap_or(unavailable_timestamp);
    let id = media_id(&canonical_path, size_bytes, identity_time)?;
    let (duration_ms, width, height, probe_diagnostic_value) =
        match available.then(|| probe.probe(&canonical_path, media_type)) {
            Some(Ok(value)) => (value.duration_ms, value.width, value.height, None),
            Some(Err(error)) => {
                let diagnostic = probe_diagnostic(&canonical_path, &error);
                (None, None, None, Some(diagnostic))
            }
            None => (None, None, None, None),
        };
    let entry = MediaEntry {
        kind: DirectoryEntryKind::Media,
        media: MediaItem {
            id: id.clone(),
            canonical_path: canonical_path_string.clone(),
            file_name: name.clone(),
            extension,
            media_type,
            size_bytes,
            modified_at,
            duration_ms,
            width,
            height,
            thumbnail_key: Some(thumbnail_key(&id)),
            available,
            updated_at: system_time_to_rfc3339(SystemTime::now()),
        },
    };

    let diagnostic = if available {
        canonical_error.or_else(|| {
            probe_diagnostic_value.map(|diagnostic| ScanDiagnostic {
                code: diagnostic.code,
                message: diagnostic.message,
                path: Some(diagnostic.path),
            })
        })
    } else {
        Some(canonical_error.unwrap_or_else(|| ScanDiagnostic {
            code: CommandErrorCode::Internal,
            message: "media metadata could not be read".to_owned(),
            path: Some(path_to_string(child_path)),
        }))
    };

    Ok((
        ScannedMedia {
            entry,
            sort_name: name,
            sort_path: canonical_path_string,
            sort_type: media_type_string(media_type).to_owned(),
            sort_size: metadata.map(fs::Metadata::len).filter(|_| available),
            sort_modified: modified.filter(|_| available),
            sort_duration: duration_ms,
        },
        diagnostic,
    ))
}

fn unavailable_media(
    child_path: &Path,
    name: String,
    media_type: MediaType,
    metadata: Option<&fs::Metadata>,
    unavailable_timestamp: String,
) -> Result<ScannedMedia, CommandError> {
    let (canonical_path, _) = canonical_child_path(child_path);
    let canonical_path_string = path_to_string(&canonical_path);
    let extension = extension_for(child_path).unwrap_or_default();
    let size_bytes = metadata.map(fs::Metadata::len).unwrap_or_default();
    let id = media_id(&canonical_path, size_bytes, UNIX_EPOCH)?;

    Ok(ScannedMedia {
        entry: MediaEntry {
            kind: DirectoryEntryKind::Media,
            media: MediaItem {
                id: id.clone(),
                canonical_path: canonical_path_string.clone(),
                file_name: name.clone(),
                extension,
                media_type,
                size_bytes,
                modified_at: unavailable_timestamp,
                duration_ms: None,
                width: None,
                height: None,
                thumbnail_key: Some(thumbnail_key(&id)),
                available: false,
                updated_at: system_time_to_rfc3339(SystemTime::now()),
            },
        },
        sort_name: name,
        sort_path: canonical_path_string,
        sort_type: media_type_string(media_type).to_owned(),
        sort_size: None,
        sort_modified: None,
        sort_duration: None,
    })
}

fn canonical_child_path(path: &Path) -> (PathBuf, Option<ScanDiagnostic>) {
    match fs::canonicalize(path) {
        Ok(canonical) => (canonical, None),
        Err(error) => (
            path.to_path_buf(),
            Some(ScanDiagnostic {
                code: io_error_code(&error),
                message: format!("could not canonicalize child: {error}"),
                path: Some(path_to_string(path)),
            }),
        ),
    }
}

fn sort_folders(entries: &mut [ScannedFolder], field: SortField, direction: SortDirection) {
    entries.sort_by(|left, right| {
        let primary = match field {
            SortField::Date => compare_optional(left.sort_modified, right.sort_modified, direction),
            SortField::Name | SortField::Size | SortField::Duration | SortField::Type => {
                Ordering::Equal
            }
        };
        primary
            .then_with(|| compare_text(&left.sort_name, &right.sort_name, direction))
            .then_with(|| compare_path(&left.sort_path, &right.sort_path, direction))
    });
}

fn sort_media(entries: &mut [ScannedMedia], field: SortField, direction: SortDirection) {
    entries.sort_by(|left, right| {
        let primary = match field {
            SortField::Name => compare_text(&left.sort_name, &right.sort_name, direction),
            SortField::Date => compare_optional(left.sort_modified, right.sort_modified, direction),
            SortField::Size => compare_optional(left.sort_size, right.sort_size, direction),
            SortField::Duration => {
                compare_optional(left.sort_duration, right.sort_duration, direction)
            }
            SortField::Type => compare_text(&left.sort_type, &right.sort_type, direction),
        };

        primary
            .then_with(|| compare_text(&left.sort_name, &right.sort_name, direction))
            .then_with(|| compare_path(&left.sort_path, &right.sort_path, direction))
    });
}

fn compare_optional<T: Ord>(
    left: Option<T>,
    right: Option<T>,
    direction: SortDirection,
) -> Ordering {
    match (left, right) {
        (None, None) => Ordering::Equal,
        (None, Some(_)) => Ordering::Greater,
        (Some(_), None) => Ordering::Less,
        (Some(left), Some(right)) => apply_direction(left.cmp(&right), direction),
    }
}

fn compare_text(left: &str, right: &str, direction: SortDirection) -> Ordering {
    apply_direction(left.to_lowercase().cmp(&right.to_lowercase()), direction)
}

fn compare_path(left: &str, right: &str, direction: SortDirection) -> Ordering {
    let case_insensitive = left.to_lowercase().cmp(&right.to_lowercase());
    if case_insensitive != Ordering::Equal {
        return apply_direction(case_insensitive, direction);
    }

    apply_direction(left.cmp(right), direction)
}

fn apply_direction(ordering: Ordering, direction: SortDirection) -> Ordering {
    if direction == SortDirection::Desc {
        ordering.reverse()
    } else {
        ordering
    }
}

fn matches_query(name: &str, query: &str) -> bool {
    query.is_empty() || name.to_lowercase().contains(query)
}

fn media_type_string(media_type: MediaType) -> &'static str {
    match media_type {
        MediaType::Video => "video",
        MediaType::Image => "image",
    }
}

fn diagnostic_from_error(error: CommandError) -> ScanDiagnostic {
    ScanDiagnostic {
        code: error.code,
        message: error.message,
        path: error.path,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::time::{Duration, UNIX_EPOCH};

    fn fixture_root(label: &str) -> PathBuf {
        let suffix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        std::env::temp_dir().join(format!(
            "luna-scanner-{label}-{}-{suffix}",
            std::process::id()
        ))
    }

    fn option_with(field: SortField) -> DirectoryOptions {
        DirectoryOptions {
            query: String::new(),
            sort_field: field,
            sort_direction: SortDirection::Asc,
            include_images: false,
        }
    }

    fn media_names(snapshot: &DirectorySnapshot) -> Vec<String> {
        snapshot
            .entries
            .iter()
            .filter_map(|entry| match entry {
                DirectoryEntry::Media(media) => Some(media.media.file_name.clone()),
                DirectoryEntry::Folder(_) => None,
            })
            .collect()
    }

    #[test]
    fn recycle_bin_folder_browsing_obeys_the_preference_and_ignores_metadata() {
        let root = fixture_root("recycle-bin");
        let bin = root.join("$recycle.BIN").join("S-1-5-21");
        fs::create_dir_all(&bin).unwrap();
        fs::write(bin.join("$R123.mp4"), b"video").unwrap();
        fs::write(bin.join("$I123.mp4"), b"metadata").unwrap();
        let read = |path: &Path, include| {
            scan_directory_with_probe(
                &path.to_string_lossy(),
                &option_with(SortField::Name),
                include,
                &BasicMediaProbe,
                |_| {},
            )
            .unwrap()
            .snapshot
        };
        assert_eq!(read(&root, false).total_entries, 0);
        assert_eq!(read(&bin, false).total_entries, 0);
        assert_eq!(read(&root, true).total_entries, 1);
        assert_eq!(media_names(&read(&bin, true)), ["$R123.mp4"]);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn folders_are_first_and_ties_fall_back_to_case_insensitive_name_then_path() {
        let root = fixture_root("ordering");
        fs::create_dir_all(root.join("Folder")).expect("folder fixture should be created");
        fs::write(root.join("b.mp4"), b"same-size").expect("media fixture should be created");
        fs::write(root.join("a.mp4"), b"same-size").expect("media fixture should be created");
        fs::write(root.join("notes.txt"), b"ignored").expect("unrelated fixture should be created");

        let snapshot = scan_directory(&root.to_string_lossy(), &option_with(SortField::Size))
            .expect("directory should scan");
        assert_eq!(snapshot.total_entries, 3);
        assert!(matches!(snapshot.entries[0], DirectoryEntry::Folder(_)));
        assert_eq!(media_names(&snapshot), vec!["a.mp4", "b.mp4"]);

        fs::remove_dir_all(root).expect("test fixture should be removed");
    }

    #[test]
    fn query_matches_only_the_current_directory_and_unicode_names_survive() {
        let root = fixture_root("unicode");
        fs::create_dir_all(&root).expect("root fixture should be created");
        fs::write(root.join("旅行.mp4"), b"video").expect("unicode fixture should be created");
        fs::write(root.join("other.mp4"), b"video").expect("media fixture should be created");

        let options = DirectoryOptions {
            query: "旅行".to_owned(),
            sort_field: SortField::Name,
            sort_direction: SortDirection::Asc,
            include_images: false,
        };
        let snapshot =
            scan_directory(&root.to_string_lossy(), &options).expect("directory should scan");
        assert_eq!(media_names(&snapshot), vec!["旅行.mp4"]);

        fs::remove_dir_all(root).expect("test fixture should be removed");
    }

    #[test]
    fn typescript_sources_are_not_returned_as_directory_media() {
        let root = fixture_root("typescript");
        fs::create_dir_all(&root).expect("root fixture should be created");
        fs::write(
            root.join("nativewind-env.d.ts"),
            b"declare const styles: unknown;",
        )
        .expect("declaration fixture should be created");
        fs::write(root.join("stepper.ts"), b"export const step = 1;")
            .expect("source fixture should be created");

        let snapshot = scan_directory(&root.to_string_lossy(), &option_with(SortField::Name))
            .expect("directory should scan");
        assert!(media_names(&snapshot).is_empty());
        assert_eq!(snapshot.total_entries, 0);

        fs::remove_dir_all(root).expect("test fixture should be removed");
    }

    #[test]
    fn unknown_values_sort_after_known_values_in_both_directions() {
        assert_eq!(
            compare_optional(Some(1_u64), None, SortDirection::Asc),
            Ordering::Less
        );
        assert_eq!(
            compare_optional(Some(1_u64), None, SortDirection::Desc),
            Ordering::Less
        );
    }

    #[cfg(any(unix, windows))]
    #[test]
    fn dangling_supported_symlink_does_not_abort_the_directory_scan() {
        let root = fixture_root("dangling-link");
        fs::create_dir_all(&root).expect("root fixture should be created");
        let link = root.join("missing.mp4");
        let target = root.join("does-not-exist.mp4");

        #[cfg(unix)]
        let link_result = std::os::unix::fs::symlink(&target, &link);
        #[cfg(windows)]
        let link_result = std::os::windows::fs::symlink_file(&target, &link);

        if link_result.is_err() {
            let _ = fs::remove_dir_all(root);
            return;
        }

        let snapshot = scan_directory(&root.to_string_lossy(), &option_with(SortField::Name))
            .expect("a dangling child should not abort the scan");
        assert_eq!(snapshot.total_entries, 1);
        let DirectoryEntry::Media(media) = &snapshot.entries[0] else {
            panic!("dangling media symlink should be retained as media");
        };
        assert!(!media.media.available);

        fs::remove_dir_all(root).expect("test fixture should be removed");
    }

    #[test]
    fn timestamp_changes_are_not_hidden_by_sorting() {
        let earlier = UNIX_EPOCH + Duration::from_secs(1);
        let later = UNIX_EPOCH + Duration::from_secs(2);
        assert_eq!(
            compare_optional(Some(earlier), Some(later), SortDirection::Asc),
            Ordering::Less
        );
        assert_eq!(
            compare_optional(Some(earlier), Some(later), SortDirection::Desc),
            Ordering::Greater
        );
    }
}
