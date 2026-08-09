use std::sync::Arc;

use tauri::{AppHandle, Emitter, State};

use crate::thumbnails::{
    CommandError, CommandErrorCode, MediaReference, ThumbnailEventSink, ThumbnailPayload,
    ThumbnailReadyEvent, ThumbnailService, ThumbnailSizeInput,
};

struct TauriThumbnailEventSink {
    app: AppHandle,
}

impl ThumbnailEventSink for TauriThumbnailEventSink {
    fn thumbnail_ready(&self, payload: ThumbnailReadyEvent) {
        // A lazy request is advisory. If the webview has gone away while a
        // worker finishes, cache correctness still wins and the emit failure
        // is intentionally ignored.
        let _ = self.app.emit("thumbnail_ready", payload);
    }
}

/// Return a safe app-owned thumbnail payload.
///
/// The frontend sends the selected `mediaReference` and either a numeric size
/// or `{ width, height }`. Rust revalidates the canonical path, file size, and
/// modified timestamp before checking/generating the cache entry. A cache miss
/// is generated on the bounded blocking worker pool. With `lazy: true`, the
/// command returns `null` immediately and emits `thumbnail_ready` on success.
#[tauri::command]
pub async fn get_thumbnail(
    app: AppHandle,
    state: State<'_, ThumbnailService>,
    media_reference: MediaReference,
    size: ThumbnailSizeInput,
    lazy: Option<bool>,
) -> Result<Option<ThumbnailPayload>, CommandError> {
    let service = state.inner().clone();
    let lazy = lazy.unwrap_or(false);

    if lazy {
        let sink = Arc::new(TauriThumbnailEventSink { app });
        service.request(media_reference, size, false, Some(sink))
    } else {
        tauri::async_runtime::spawn_blocking(move || {
            service.request(media_reference, size, true, None)
        })
        .await
        .map_err(|error| {
            CommandError::new(
                CommandErrorCode::Internal,
                format!("thumbnail worker join failed: {error}"),
            )
        })?
    }
}
