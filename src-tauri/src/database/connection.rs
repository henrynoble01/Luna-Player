use std::{
    fs,
    path::Path,
    sync::{Arc, Mutex, MutexGuard},
    time::Duration,
};

use rusqlite::{Connection, Transaction};
use tauri::Manager;

use crate::contracts::CommandError;

use super::{database_error, migrations, recovery};

pub(super) const BUSY_TIMEOUT: Duration = Duration::from_secs(5);

/// The one connection manager used by all persistence commands.
///
/// A mutex keeps writes serialized and also prevents a command from opening a
/// second database connection accidentally. Repository operations keep the
/// guard only for their short SQL query/transaction; filesystem probing is
/// performed after the guard is released.
#[derive(Clone)]
pub struct DatabaseState {
    pub(crate) connection: Arc<Mutex<Connection>>,
    recovery: Arc<Mutex<Option<recovery::DatabaseRecovery>>>,
}

impl DatabaseState {
    /// Open the fixed Luna database below Tauri's application data directory
    /// and run all migrations before returning usable state.
    pub fn initialize(app_data_dir: impl AsRef<Path>) -> Result<Self, CommandError> {
        let app_data_dir = app_data_dir.as_ref();
        fs::create_dir_all(app_data_dir).map_err(|_| {
            database_error("The Luna application data directory could not be initialized.")
        })?;

        let (mut connection, recovered) = recovery::open(app_data_dir)?;

        configure_connection(&connection)?;
        migrations::run(&mut connection)?;

        Ok(Self {
            connection: Arc::new(Mutex::new(connection)),
            recovery: Arc::new(Mutex::new(recovered)),
        })
    }

    /// Tauri-facing initialization helper for Agent 11's application setup.
    pub fn initialize_from_app(app: &tauri::AppHandle) -> Result<Self, CommandError> {
        let app_data_dir = app.path().app_data_dir().map_err(|_| {
            database_error("The Luna application data directory could not be resolved.")
        })?;

        Self::initialize(app_data_dir)
    }

    pub(crate) fn connection(&self) -> Result<MutexGuard<'_, Connection>, CommandError> {
        self.connection
            .lock()
            .map_err(|_| database_error("The local database connection is unavailable."))
    }

    pub(crate) fn take_recovery(&self) -> Option<recovery::DatabaseRecovery> {
        self.recovery.lock().ok()?.take()
    }

    pub(crate) fn transaction<T, F>(&self, operation: F) -> Result<T, CommandError>
    where
        F: FnOnce(&Transaction<'_>) -> Result<T, CommandError>,
    {
        let mut connection = self.connection()?;
        let transaction = connection
            .transaction()
            .map_err(|_| database_error("The local database transaction could not start."))?;

        match operation(&transaction) {
            Ok(value) => transaction.commit().map(|_| value).map_err(|_| {
                database_error("The local database transaction could not be committed.")
            }),
            Err(error) => {
                let _ = transaction.rollback();
                Err(error)
            }
        }
    }

    #[cfg(test)]
    pub(crate) fn open_for_test(database_path: std::path::PathBuf) -> Result<Self, CommandError> {
        if let Some(parent) = database_path.parent() {
            fs::create_dir_all(parent).map_err(|_| {
                database_error("The test database directory could not be initialized.")
            })?;
        }

        let mut connection = Connection::open(&database_path)
            .map_err(|_| database_error("The test database could not be opened."))?;
        configure_connection(&connection)?;
        migrations::run(&mut connection)?;

        Ok(Self {
            connection: Arc::new(Mutex::new(connection)),
            recovery: Arc::new(Mutex::new(None)),
        })
    }
}

fn configure_connection(connection: &Connection) -> Result<(), CommandError> {
    use rusqlite::functions::FunctionFlags;
    connection
        .create_scalar_function(
            "luna_visible_path",
            2,
            FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC,
            |args| {
                let path = args.get::<String>(0)?;
                Ok(crate::library::RecycleBinEntry::classify(&path).visible(args.get(1)?))
            },
        )
        .map_err(|_| database_error("The media visibility filter could not be initialized."))?;
    connection
        .busy_timeout(BUSY_TIMEOUT)
        .map_err(|_| database_error("The local database busy timeout could not be configured."))?;

    connection
        .pragma_update(None, "foreign_keys", "ON")
        .map_err(|_| {
            database_error("The local database safety settings could not be configured.")
        })?;
    connection
        .pragma_update(None, "journal_mode", "WAL")
        .map_err(|_| database_error("The local database journal mode could not be configured."))?;
    connection
        .pragma_update(None, "synchronous", "NORMAL")
        .map_err(|_| {
            database_error("The local database safety settings could not be configured.")
        })?;

    Ok(())
}
