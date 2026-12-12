# Agent 07 handoff — thumbnails

## Implemented boundary

`get_thumbnail(mediaReference, size)` asynchronously returns `Result<ThumbnailPayload, CommandError>`.

- `mediaReference` contains `id`, `canonicalPath`, `sizeBytes`, and `modifiedAt`.
- `size` accepts a number or `{ width, height }` and is clamped to 32–1024 pixels per dimension.
- The command returns `thumbnail_busy` when the worker queue is full and `thumbnail_timeout` when a helper exceeds its deadline.
- `ThumbnailPayload` contains `cacheKey`, a `data:image/jpeg;base64,...` `src`, and the normalized output `width`/`height`.

## Cache and concurrency

The cache is `<app_cache_dir>/thumbnails`, with a 64 MiB / 256-entry default LRU budget. Keys are SHA-256 of `media_id + NUL + width + NUL + height`; source paths never appear in filenames. JPEG files are written through a same-directory temporary file, synced, and renamed. Corrupt files, stale index entries, missing files, and incomplete temporary files are recoverable. A two-worker pool and per-key in-flight jobs bound work and deduplicate concurrent requests.

## Extractor/dependency request to Agent 01

The default adapters use bundled FFmpeg and FFprobe subprocesses on the thumbnail workers. They cap output dimensions and pipe buffers, and stop helpers that exceed their deadlines. Video extraction seeks near 10% when duration is available and falls back to the first frame if seeking fails. The 256 MiB file-size limit applies to still images.

Please select and bundle the exact tested Windows x64 FFmpeg/FFprobe binaries in the application resources, or replace these adapters with the approved native library from the playback spike without changing the service boundary. The composition layer may inject absolute helper paths through `CompositeFrameExtractor::with_ffmpeg`; missing helpers return `thumbnail_unavailable` and do not block folder navigation. Thumbnail extraction remains independent from the player command layer. The current shared manifest supplies `sha2` and `serde_json`; no thumbnail Rust decoder dependency is required.

## Composition request to Agent 11

Declare `mod thumbnails;` and `mod commands::thumbnails;`, manage `ThumbnailService::new(app.path().app_cache_dir()?)`, and register `commands::thumbnails::get_thumbnail`. No asset protocol registration is needed because the current contract returns bounded data URLs.
