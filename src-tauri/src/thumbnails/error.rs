pub use crate::contracts::{CommandError, CommandErrorCode};

pub fn new(code: CommandErrorCode, message: impl Into<String>) -> CommandError {
    CommandError::new(code, message)
}

pub fn with_path(
    code: CommandErrorCode,
    message: impl Into<String>,
    path: impl Into<String>,
) -> CommandError {
    CommandError::with_path(code, message, path)
}

pub fn internal(message: impl Into<String>) -> CommandError {
    new(CommandErrorCode::Internal, message)
}

pub fn thumbnail_unavailable(message: impl Into<String>, path: impl Into<String>) -> CommandError {
    with_path(CommandErrorCode::ThumbnailUnavailable, message, path)
}
