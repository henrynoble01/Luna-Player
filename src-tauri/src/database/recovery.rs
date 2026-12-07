//! Verify the live database before migrations and replace confirmed corruption
//! with a checked snapshot or a freshly initialized database.

use std::{
    fs::{self, File},
    io,
    path::Path,
    sync::Mutex,
};

use rusqlite::{Connection, ErrorCode, OpenFlags};
use uuid::Uuid;

use crate::contracts::CommandError;

use super::{connection::BUSY_TIMEOUT, database_error, migrations};

pub(super) const DATABASE_FILE_NAME: &str = "luna-player.sqlite3";
const BACKUP_FILE: &str = "luna-player.backup.sqlite3";
const RECOVERY_FOLDER: &str = "database-recovery";
const PENDING_FOLDER: &str = "pending";
const REPLACEMENT_FILE: &str = "replacement.sqlite3";
const BACKUP_MARKER: &str = "restored-from-backup";
const SIDECARS: [&str; 3] = ["-wal", "-shm", "-journal"];
static BACKUP_LOCK: Mutex<()> = Mutex::new(());

pub(crate) enum DatabaseRecovery {
    RestoredBackup,
    StartedFresh,
}

impl DatabaseRecovery {
    pub(crate) fn message(&self) -> &'static str {
        match self {
            Self::RestoredBackup => "Luna restored your local database from its last verified backup. Recent changes may be missing. The damaged files are in the database-recovery folder in Luna's app data.",
            Self::StartedFresh => "Luna found a damaged local database and started with fresh history and settings. The damaged files are in the database-recovery folder in Luna's app data.",
        }
    }
}

pub(super) fn open(
    app_data: &Path,
) -> Result<(Connection, Option<DatabaseRecovery>), CommandError> {
    let live = app_data.join(DATABASE_FILE_NAME);
    let recovery_dir = app_data.join(RECOVERY_FOLDER);
    let pending = recovery_dir.join(PENDING_FOLDER);
    prune_recovery_files(&recovery_dir, None);
    let recovery = if file_operation(pending.try_exists())? {
        finish_recovery(app_data, &pending)?
    } else {
        // SQLite accepts a zero-byte file as a new database. An existing
        // backup gives us a previous state to recover after truncation.
        let empty_with_backup = match fs::metadata(&live) {
            Ok(metadata) => {
                metadata.len() == 0 && file_operation(app_data.join(BACKUP_FILE).try_exists())?
            }
            Err(error) if error.kind() == io::ErrorKind::NotFound => false,
            Err(error) => return file_operation(Err(error)),
        };
        if !empty_with_backup {
            if let Some(connection) = open_live(&live)? {
                return Ok((connection, None));
            }
        }
        prepare_recovery(app_data, &pending)?;
        finish_recovery(app_data, &pending)?
    };

    let connection = open_live(&live)?
        .ok_or_else(|| database_error("The replacement database failed its integrity check."))?;
    Ok((connection, Some(recovery)))
}

fn open_live(path: &Path) -> Result<Option<Connection>, CommandError> {
    if file_operation(path.try_exists())? {
        // A read-write probe can checkpoint the WAL on close and overwrite
        // evidence of damage before it has been archived.
        match open_checked(path, OpenFlags::SQLITE_OPEN_READ_ONLY) {
            Ok(Some(probe)) => {
                drop(probe);
                return Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_WRITE)
                    .map(Some)
                    .map_err(check_error);
            }
            Ok(None) => return Ok(None),
            // A hot journal can require normal SQLite crash recovery before
            // the database can be read. Let SQLite handle that in write mode.
            Err(error) if error.sqlite_error_code() == Some(ErrorCode::ReadOnly) => {}
            Err(error) => return Err(check_error(error)),
        }
    }
    open_checked(path, OpenFlags::default()).map_err(check_error)
}

fn open_checked(path: &Path, flags: OpenFlags) -> rusqlite::Result<Option<Connection>> {
    let checked = (|| -> rusqlite::Result<_> {
        let connection = Connection::open_with_flags(path, flags)?;
        connection.busy_timeout(BUSY_TIMEOUT)?;
        let result: String = connection.query_row("PRAGMA quick_check(1)", [], |row| row.get(0))?;
        Ok((result == "ok").then_some(connection))
    })();

    match checked {
        Err(error)
            if matches!(
                error.sqlite_error_code(),
                Some(ErrorCode::DatabaseCorrupt | ErrorCode::NotADatabase)
            ) =>
        {
            Ok(None)
        }
        result => result,
    }
}

pub(crate) fn save_backup(app_data: &Path, only_if_missing: bool) -> Result<(), CommandError> {
    let _guard = BACKUP_LOCK
        .lock()
        .map_err(|_| database_error("The local database backup is unavailable."))?;
    let backup = app_data.join(BACKUP_FILE);
    if only_if_missing && file_operation(backup.try_exists())? {
        return Ok(());
    }

    let staging = app_data.join(format!("database-backup-{}.sqlite3", Uuid::new_v4()));
    let result = (|| {
        let source = Connection::open_with_flags(
            app_data.join(DATABASE_FILE_NAME),
            OpenFlags::SQLITE_OPEN_READ_ONLY,
        )
        .map_err(backup_error)?;
        source.busy_timeout(BUSY_TIMEOUT).map_err(backup_error)?;
        let filename = staging
            .to_str()
            .ok_or_else(|| database_error("The local database backup path is invalid."))?;
        // Read a consistent snapshot, including WAL changes, without locking
        // the app's shared connection or blocking the playback worker.
        source
            .execute("VACUUM INTO ?1", [filename])
            .map_err(backup_error)?;
        if open_checked(&staging, OpenFlags::SQLITE_OPEN_READ_ONLY)
            .map_err(check_error)?
            .is_none()
        {
            return Err(database_error(
                "The new database backup failed its integrity check.",
            ));
        }
        sync_file(&staging)?;
        file_operation(fs::rename(&staging, &backup))
    })();
    if result.is_err() {
        let _ = fs::remove_file(staging);
    }
    result
}

fn prepare_recovery(app_data: &Path, pending: &Path) -> Result<(), CommandError> {
    let recovery_dir = app_data.join(RECOVERY_FOLDER);
    file_operation(fs::create_dir_all(&recovery_dir))?;
    let staging = recovery_dir.join(format!("staging-{}", Uuid::new_v4()));
    file_operation(fs::create_dir(&staging))?;
    let result = (|| {
        let backup = app_data.join(BACKUP_FILE);
        let replacement = staging.join(REPLACEMENT_FILE);
        if file_operation(backup.try_exists())? {
            if open_checked(&backup, OpenFlags::SQLITE_OPEN_READ_ONLY)
                .map_err(check_error)?
                .is_some()
            {
                file_operation(fs::copy(&backup, &replacement))?;
                file_operation(fs::write(staging.join(BACKUP_MARKER), b""))?;
            } else {
                copy_and_sync(&backup, &staging.join(BACKUP_FILE))?;
            }
        }
        prepare_replacement(&replacement)?;

        copy_and_sync(
            &app_data.join(DATABASE_FILE_NAME),
            &staging.join(DATABASE_FILE_NAME),
        )?;
        for suffix in SIDECARS {
            let filename = format!("{DATABASE_FILE_NAME}{suffix}");
            let source = app_data.join(&filename);
            if file_operation(source.try_exists())? {
                copy_and_sync(&source, &staging.join(&filename))?;
            }
        }
        // Publishing this directory marks a fully prepared replacement and
        // archive. A later launch can finish an interrupted install safely.
        file_operation(fs::rename(&staging, pending))
    })();
    if result.is_err() {
        let _ = fs::remove_dir_all(staging);
    }
    result
}

fn prepare_replacement(path: &Path) -> Result<(), CommandError> {
    let mut connection = Connection::open(path).map_err(backup_error)?;
    // A partial staging file is discarded after an interruption. A memory
    // journal keeps the verified replacement standalone for its atomic rename.
    connection
        .pragma_update(None, "journal_mode", "MEMORY")
        .map_err(backup_error)?;
    migrations::run(&mut connection)?;
    drop(connection);
    if open_checked(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(check_error)?
        .is_none()
    {
        return Err(database_error(
            "The replacement database failed its integrity check.",
        ));
    }
    sync_file(path)
}

fn finish_recovery(app_data: &Path, pending: &Path) -> Result<DatabaseRecovery, CommandError> {
    let restored_backup = file_operation(pending.join(BACKUP_MARKER).try_exists())?;
    let replacement = pending.join(REPLACEMENT_FILE);
    if file_operation(replacement.try_exists())? {
        if open_checked(&replacement, OpenFlags::SQLITE_OPEN_READ_ONLY)
            .map_err(check_error)?
            .is_none()
        {
            return Err(database_error(
                "The pending database replacement failed its integrity check.",
            ));
        }
        for suffix in SIDECARS {
            let sidecar = app_data.join(format!("{DATABASE_FILE_NAME}{suffix}"));
            if let Err(error) = fs::remove_file(sidecar) {
                if error.kind() != io::ErrorKind::NotFound {
                    return file_operation(Err(error));
                }
            }
        }
        file_operation(fs::rename(&replacement, app_data.join(DATABASE_FILE_NAME)))?;
    }
    let archive = app_data
        .join(RECOVERY_FOLDER)
        .join(format!("damaged-{}", Uuid::new_v4()));
    file_operation(fs::rename(pending, &archive))?;
    prune_recovery_files(&app_data.join(RECOVERY_FOLDER), Some(&archive));
    Ok(if restored_backup {
        DatabaseRecovery::RestoredBackup
    } else {
        DatabaseRecovery::StartedFresh
    })
}

fn prune_recovery_files(directory: &Path, latest: Option<&Path>) {
    let result = (|| -> io::Result<()> {
        let entries = match fs::read_dir(directory) {
            Ok(entries) => entries,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
            Err(error) => return Err(error),
        };
        let recovery_root = fs::canonicalize(directory)?;
        let mut archives = Vec::new();
        for entry in entries {
            let entry = entry?;
            let name = entry.file_name();
            let Some((kind, id)) = name.to_str().and_then(|name| name.split_once('-')) else {
                continue;
            };
            // Only remove directories created by recovery. A pending
            // replacement and manually saved copies are outside retention.
            if !matches!(kind, "damaged" | "staging")
                || !Uuid::parse_str(id).is_ok_and(|id| id.get_version_num() == 4)
                || !entry.file_type()?.is_dir()
            {
                continue;
            }
            let path = entry.path();
            if fs::canonicalize(&path)?.parent() != Some(recovery_root.as_path()) {
                continue;
            }
            if kind == "staging" {
                discard_recovery_directory(&path);
            } else {
                let metadata = entry.metadata()?;
                // Creation time stays stable if deleting an old archive is
                // interrupted after only some of its files were removed.
                let created = metadata.created().or_else(|_| metadata.modified())?;
                archives.push((created, path));
            }
        }
        let latest = latest.or_else(|| archives.iter().max().map(|(_, path)| path.as_path()));
        for (_, archive) in &archives {
            if Some(archive.as_path()) != latest {
                discard_recovery_directory(archive);
            }
        }
        Ok(())
    })();
    if let Err(error) = result {
        eprintln!("Could not clean up database recovery files. {error}");
    }
}

fn discard_recovery_directory(directory: &Path) {
    if let Err(error) = fs::remove_dir_all(directory) {
        if error.kind() != io::ErrorKind::NotFound {
            eprintln!("Could not remove an old database recovery folder. {error}");
        }
    }
}

fn copy_and_sync(source: &Path, destination: &Path) -> Result<(), CommandError> {
    file_operation(fs::copy(source, destination))?;
    sync_file(destination)
}

fn sync_file(path: &Path) -> Result<(), CommandError> {
    file_operation(
        File::options()
            .write(true)
            .open(path)
            .and_then(|file| file.sync_all()),
    )
}

fn file_operation<T>(result: io::Result<T>) -> Result<T, CommandError> {
    result.map_err(|error| {
        database_error(format!(
            "Luna could not access its database recovery files. {error}"
        ))
    })
}

fn backup_error(error: rusqlite::Error) -> CommandError {
    database_error(format!("Luna could not prepare a database copy. {error}"))
}

fn check_error(error: rusqlite::Error) -> CommandError {
    database_error(format!("The local database could not be checked. {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::DatabaseState;
    use std::path::PathBuf;

    const DAMAGED: &[u8] = b"not a SQLite database";

    struct TestDirectory(PathBuf);

    impl TestDirectory {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!("luna-recovery-{}", Uuid::new_v4()));
            fs::create_dir(&path).unwrap();
            Self(path)
        }

        fn archive(&self) -> PathBuf {
            let archives = fs::read_dir(self.0.join(RECOVERY_FOLDER)).unwrap();
            let paths: Vec<_> = archives.map(|entry| entry.unwrap().path()).collect();
            assert_eq!(paths.len(), 1);
            assert!(paths[0]
                .file_name()
                .unwrap()
                .to_string_lossy()
                .starts_with("damaged-"));
            paths.into_iter().next().unwrap()
        }
    }

    impl Drop for TestDirectory {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn theme(database: &DatabaseState) -> String {
        database
            .connection()
            .unwrap()
            .query_row("SELECT theme FROM app_settings", [], |row| row.get(0))
            .unwrap()
    }

    #[test]
    fn restores_verified_backup_with_uncheckpointed_changes() {
        let root = TestDirectory::new();
        let live = root.0.join(DATABASE_FILE_NAME);
        let wal_name = format!("{DATABASE_FILE_NAME}-wal");
        let database = DatabaseState::initialize(&root.0).unwrap();
        save_backup(&root.0, true).unwrap();
        database
            .connection()
            .unwrap()
            .execute_batch("PRAGMA wal_checkpoint(TRUNCATE)")
            .unwrap();
        database
            .connection()
            .unwrap()
            .execute("UPDATE app_settings SET theme = 'light'", [])
            .unwrap();
        save_backup(&root.0, false).unwrap();
        database
            .connection()
            .unwrap()
            .set_db_config(
                rusqlite::config::DbConfig::SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE,
                true,
            )
            .unwrap();
        drop(database);
        let wal = fs::read(root.0.join(&wal_name)).unwrap();
        assert!(!wal.is_empty());

        fs::write(&live, DAMAGED).unwrap();
        assert!(save_backup(&root.0, false).is_err());
        let recovered = DatabaseState::initialize(&root.0).unwrap();
        assert!(matches!(
            recovered.take_recovery(),
            Some(DatabaseRecovery::RestoredBackup)
        ));
        assert_eq!(theme(&recovered), "light");
        assert!(recovered.take_recovery().is_none());
        let archive = root.archive();
        assert_eq!(fs::read(archive.join(DATABASE_FILE_NAME)).unwrap(), DAMAGED);
        assert_eq!(fs::read(archive.join(wal_name)).unwrap(), wal);
        drop(recovered);

        let next = DatabaseState::initialize(&root.0).unwrap();
        assert!(next.take_recovery().is_none());
        assert_eq!(theme(&next), "light");
    }

    #[test]
    fn starts_fresh_when_the_backup_is_also_corrupt() {
        let root = TestDirectory::new();
        fs::write(root.0.join(DATABASE_FILE_NAME), DAMAGED).unwrap();
        fs::write(root.0.join(BACKUP_FILE), DAMAGED).unwrap();
        let recovered = DatabaseState::initialize(&root.0).unwrap();
        assert!(matches!(
            recovered.take_recovery(),
            Some(DatabaseRecovery::StartedFresh)
        ));
        assert!(!theme(&recovered).is_empty());
        let archive = root.archive();
        assert_eq!(fs::read(archive.join(DATABASE_FILE_NAME)).unwrap(), DAMAGED);
        assert_eq!(fs::read(archive.join(BACKUP_FILE)).unwrap(), DAMAGED);
    }

    #[test]
    fn a_second_recovery_keeps_only_the_latest_damaged_database() {
        let root = TestDirectory::new();
        let live = root.0.join(DATABASE_FILE_NAME);
        fs::write(&live, DAMAGED).unwrap();
        let first = DatabaseState::initialize(&root.0).unwrap();
        let first_archive = root.archive();
        save_backup(&root.0, false).unwrap();
        drop(first);

        fs::write(&live, b"second damaged database").unwrap();
        let second = DatabaseState::initialize(&root.0).unwrap();
        assert!(matches!(
            second.take_recovery(),
            Some(DatabaseRecovery::RestoredBackup)
        ));
        assert!(!first_archive.exists());
        assert_eq!(
            fs::read(root.archive().join(DATABASE_FILE_NAME)).unwrap(),
            b"second damaged database"
        );
        assert!(root.0.join(BACKUP_FILE).is_file());
    }

    #[test]
    fn healthy_startup_cleans_up_old_recoveries_and_abandoned_staging() {
        let root = TestDirectory::new();
        drop(DatabaseState::initialize(&root.0).unwrap());
        let folder = root.0.join(RECOVERY_FOLDER);
        for _ in 0..3 {
            let archive = folder.join(format!("damaged-{}", Uuid::new_v4()));
            fs::create_dir_all(&archive).unwrap();
            fs::write(archive.join(DATABASE_FILE_NAME), DAMAGED).unwrap();
        }
        let staging = folder.join(format!("staging-{}", Uuid::new_v4()));
        fs::create_dir(&staging).unwrap();
        fs::write(staging.join(REPLACEMENT_FILE), DAMAGED).unwrap();
        let unrelated = folder.join("damaged-manual-copy");
        fs::create_dir(&unrelated).unwrap();
        fs::write(unrelated.join(DATABASE_FILE_NAME), DAMAGED).unwrap();

        let next = DatabaseState::initialize(&root.0).unwrap();
        assert!(next.take_recovery().is_none());
        assert!(!staging.exists());
        assert!(unrelated.is_dir());
        assert_eq!(fs::read_dir(folder).unwrap().count(), 2);
    }

    #[test]
    fn restores_a_truncated_database_instead_of_treating_it_as_a_new_install() {
        let root = TestDirectory::new();
        let database = DatabaseState::initialize(&root.0).unwrap();
        database
            .connection()
            .unwrap()
            .execute("UPDATE app_settings SET theme = 'light'", [])
            .unwrap();
        save_backup(&root.0, false).unwrap();
        drop(database);
        fs::write(root.0.join(DATABASE_FILE_NAME), b"").unwrap();

        let recovered = DatabaseState::initialize(&root.0).unwrap();
        assert!(matches!(
            recovered.take_recovery(),
            Some(DatabaseRecovery::RestoredBackup)
        ));
        assert_eq!(theme(&recovered), "light");
        assert_eq!(
            fs::metadata(root.archive().join(DATABASE_FILE_NAME))
                .unwrap()
                .len(),
            0
        );
    }

    #[test]
    fn completes_an_interrupted_recovery_and_keeps_sidecars() {
        let root = TestDirectory::new();
        let live = root.0.join(DATABASE_FILE_NAME);
        let wal_name = format!("{DATABASE_FILE_NAME}-wal");
        let wal = root.0.join(&wal_name);
        let pending = root.0.join(RECOVERY_FOLDER).join(PENDING_FOLDER);
        let old_archive = root
            .0
            .join(RECOVERY_FOLDER)
            .join(format!("damaged-{}", Uuid::new_v4()));
        fs::create_dir_all(&old_archive).unwrap();
        fs::write(old_archive.join(DATABASE_FILE_NAME), b"previous recovery").unwrap();
        fs::write(&live, DAMAGED).unwrap();
        fs::write(&wal, b"original WAL").unwrap();
        prepare_recovery(&root.0, &pending).unwrap();
        assert!(old_archive.is_dir());
        // Simulate an interruption after the first stale sidecar was removed.
        fs::remove_file(wal).unwrap();
        let recovered = DatabaseState::initialize(&root.0).unwrap();
        assert!(matches!(
            recovered.take_recovery(),
            Some(DatabaseRecovery::StartedFresh)
        ));
        assert!(!pending.exists());
        assert!(!old_archive.exists());
        let archive = root.archive();
        assert_eq!(fs::read(archive.join(wal_name)).unwrap(), b"original WAL");
        assert_eq!(fs::read(archive.join(DATABASE_FILE_NAME)).unwrap(), DAMAGED);
    }

    #[test]
    fn preserves_a_database_from_a_newer_version() {
        let root = TestDirectory::new();
        let database = DatabaseState::initialize(&root.0).unwrap();
        let future_version = migrations::CURRENT_VERSION + 1;
        database
            .connection()
            .unwrap()
            .execute(
                "INSERT INTO schema_migrations (version, applied_at) VALUES (?1, 'future')",
                [future_version],
            )
            .unwrap();
        drop(database);

        let error = DatabaseState::initialize(&root.0).err().unwrap();
        assert!(error.message.contains("newer Luna version"));
        assert!(!root.0.join(RECOVERY_FOLDER).exists());
        let connection = Connection::open(root.0.join(DATABASE_FILE_NAME)).unwrap();
        let version: u32 = connection
            .query_row("SELECT MAX(version) FROM schema_migrations", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(version, future_version);
    }

    #[test]
    fn lock_errors_leave_the_database_in_place() {
        let root = TestDirectory::new();
        let live = root.0.join(DATABASE_FILE_NAME);
        drop(DatabaseState::initialize(&root.0).unwrap());
        let blocker = Connection::open(&live).unwrap();
        blocker
            .pragma_update(None, "journal_mode", "DELETE")
            .unwrap();
        blocker.execute_batch("BEGIN EXCLUSIVE").unwrap();
        let error = DatabaseState::initialize(&root.0).err().unwrap();
        assert!(error.message.contains("locked"));
        assert!(live.is_file());
        assert!(!root.0.join(RECOVERY_FOLDER).exists());
        drop(blocker);
        assert!(DatabaseState::initialize(&root.0)
            .unwrap()
            .take_recovery()
            .is_none());
    }
}
