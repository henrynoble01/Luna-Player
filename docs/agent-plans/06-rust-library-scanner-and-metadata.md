# Agent 06 — Rust Filesystem Scanner and Media Metadata

## Objective

Implement safe, responsive, non-recursive Windows folder browsing and media identity/metadata handling. The module must enumerate real folders and supported media files without blocking the Tauri UI, while remaining independent from the database, thumbnail cache, playback engine, and app wiring.

## Owned paths

- `src-tauri/src/library/**`
- `src-tauri/src/commands/library.rs`

Do not edit `Cargo.toml`, `contracts.rs`, `lib.rs`, `commands/mod.rs`, database, thumbnails, player, Windows config, or frontend files. If a probe crate is needed, request it from Agent 01 rather than changing the manifest.

## Module layout

Create focused modules such as:

- `mod.rs`: public library module and command-facing exports;
- `scanner.rs`: non-recursive directory enumeration;
- `paths.rs`: Windows normalization, validation, and parent/breadcrumb helpers;
- `identity.rs`: thin wrapper around the shared contract identity function;
- `formats.rs`: extension classification and supported-format lists;
- `metadata.rs`: probe trait, metadata extraction, and graceful fallback;
- `models.rs`: internal scanner-only values when the shared contract is not sufficient.

The command file should contain only Tauri-facing argument/result glue and call the library module. It must not register itself in `lib.rs`.

## Supported formats

Classify videos by case-insensitive extension: `mp4`, `mkv`, `avi`, `mov`, `webm`, `m4v`, `wmv`, `ts`, `m2ts`, and `3gp`. Classify optional images as `jpg`, `jpeg`, `png`, `webp`, `gif`, and `bmp`. Keep subtitle extensions available as metadata for a later phase but do not list subtitles as playable media entries in the MVP.

The extension is only a filter. Mark a file as available media when it passes filesystem checks; playback remains the final codec/container authority.

## Path rules

- Accept normal drive paths, removable-drive paths, UNC/network paths, spaces, Unicode, and long names supported by the Windows APIs.
- Canonicalize existing paths before identity generation. If canonicalization fails because the drive disappeared, return a structured `not_found` or `access_denied` error with the original path.
- Reject empty paths, non-directory paths for `list_directory`, and paths outside the selected target only when the command's operation requires a directory boundary.
- Do not follow directory symlinks/junctions recursively; browsing is immediate-child only.
- Treat inaccessible children as per-entry unavailable/error information where possible rather than failing an otherwise readable directory.
- Never read arbitrary file contents from React. Rust owns enumeration and metadata probing.

## Directory command

Implement `list_directory(path, options) -> DirectorySnapshot`:

1. Validate and normalize the requested directory.
2. Enumerate immediate children using `std::fs::read_dir` or an equivalent Windows-safe API.
3. Build folder entries and supported-media entries; ignore unrelated files.
4. Apply current-folder search and sort semantics consistently with `SortField`/`SortDirection`.
5. Return folders before media, breadcrumbs, parent path, total count, and scan timestamp.
6. Emit `scan_progress` for start/completion and useful failure information for long directories.

Do filesystem work in `spawn_blocking` or a dedicated worker so a large directory does not stall command dispatch. Preserve deterministic ordering when values tie by falling back to case-insensitive filename, then canonical path.

## Metadata command

Implement `read_media_metadata(path) -> MediaItem` or the shared metadata result:

- file name, extension, canonical path, size, modified time, media type, availability;
- optional duration in milliseconds;
- optional width/height;
- deterministic media ID from canonical path, size, and modified timestamp;
- a stable thumbnail key derived from the media identity.

Use a `MediaProbe` trait so the probe implementation can be upgraded without touching scanner logic. A probe failure must not make a directory unbrowseable; return optional fields plus `probe_failed` diagnostics where the contract permits. Do not silently report an incorrect duration.

## Performance and safety

- Avoid recursive scans and unbounded thread creation.
- Do not generate thumbnails inside `list_directory`; Agent 07 owns that work.
- Do not write SQLite rows in this module; Agent 09 owns persistence. Agent 11 may later compose a registration hook if the cache needs it.
- Return enough information for the frontend to lazily request metadata/thumbnails.

## Tests

Add Rust unit tests within owned library files for path normalization, extension classification, deterministic tie sorting, media identity changes, missing files, Unicode names, and completion of a directory with inaccessible children where the platform allows a fixture.

## Handoff

Report the exact command signature, entry ordering rules, metadata probe limitations, and any requested crate. Agent 11 will register the command; Agent 03 will consume the returned snapshot.

