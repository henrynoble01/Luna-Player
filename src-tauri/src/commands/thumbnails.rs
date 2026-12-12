use tauri::State;

use crate::thumbnails::{
    CommandError, MediaReference, ThumbnailPayload, ThumbnailService, ThumbnailSizeInput,
};

/// Wait asynchronously for the bounded thumbnail pool to check the cache or
/// generate a frame. The reply corresponds to this media reference and size.
#[tauri::command]
pub async fn get_thumbnail(
    state: State<'_, ThumbnailService>,
    media_reference: MediaReference,
    size: ThumbnailSizeInput,
) -> Result<ThumbnailPayload, CommandError> {
    state.request(media_reference, size).await
}
