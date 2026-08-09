# Agent 01 — Shared Contracts and Frontend/Rust Toolchain

## Objective

Replace starter-only dependency assumptions with the shared contract layer that every other agent can compile against. Establish Tailwind CSS through the Vite plugin, typed Tauri wrappers, Rust serialization models, and the dependency policy. This agent owns the seams; it does not build screens or backend features.

## Owned paths

- `package.json`
- `package-lock.json`
- `tsconfig.json`
- `tsconfig.node.json`
- `vite.config.ts`
- `src/types/**`
- `src/services/tauriApi.ts`
- `src/services/events.ts`
- `src-tauri/Cargo.toml`
- `src-tauri/build.rs`
- `src-tauri/src/contracts.rs`

Do not edit any path listed in another plan, especially `src/App.tsx`, `src/main.tsx`, `src-tauri/src/lib.rs`, or a feature/backend module.

## Dependency work

Use npm consistently because the existing Tauri configuration already calls `npm run dev` and `npm run build`.

Add and lock the following frontend packages, using versions compatible with the existing React 19/Vite 7 setup:

- `tailwindcss` and `@tailwindcss/vite` for utility-first styling;
- `clsx` and `tailwind-merge` for safe conditional class composition;
- `lucide-react` for consistent iconography;
- `@tanstack/react-virtual` for large folder list/grid virtualization;
- `@tauri-apps/plugin-dialog`, `@tauri-apps/plugin-single-instance`, and `@tauri-apps/plugin-window-state` for native Windows behavior;
- `vitest`, `jsdom`, `@testing-library/react`, `@testing-library/jest-dom`, and `@testing-library/user-event` for the test plan.

Keep the existing Tauri API and opener packages. Add the matching Rust plugins for dialog, single instance, and window state. Add only backend crates needed by the shared contract/database baseline, such as `rusqlite` with the `npmdled` feature, `serde`, `serde_json`, `thiserror`, `chrono` with serde support, `uuid` with serde/v4 support, `sha2`, and `directories` or the Tauri path APIs. Do not guess a native playback crate here; Agent 08 records that choice and sends the exact dependency request back before it is added to `Cargo.toml`.

Do not add a state-management package unless a concrete compile-time need appears. React state, reducers, and contexts are sufficient for the MVP.

## Build configuration

Configure `vite.config.ts` with `@tailwindcss/vite` while preserving the existing React plugin and Tauri dev URL behavior. Do not add a PostCSS or Sass pipeline unless the build proves it is required. Keep TypeScript strict, no-unused checks enabled, and include only `src` in the application compilation.

The shared test dependencies may be installed here, but `vitest.config.ts` belongs to Agent 12.

## TypeScript contract

Create small, dependency-free types under `src/types/`. They must not import React or Tauri. Use ISO 8601 strings for timestamps and milliseconds for all media/playback durations.

Define at least:

```ts
type MediaType = "video" | "image";
type ViewMode = "grid" | "list";
type Density = "compact" | "comfortable" | "large";
type SortField = "name" | "date" | "size" | "duration" | "type";
type SortDirection = "asc" | "desc";
type Theme = "system" | "light" | "dark";

interface MediaItem {
  id: string;
  canonicalPath: string;
  fileName: string;
  extension: string;
  mediaType: MediaType;
  sizeBytes: number;
  modifiedAt: string;
  durationMs: number | null;
  width: number | null;
  height: number | null;
  thumbnailKey: string | null;
  available: boolean;
  updatedAt: string;
}

interface MediaReference {
  id: string;
  canonicalPath: string;
  sizeBytes: number;
  modifiedAt: string;
}

interface FolderItem {
  kind: "folder";
  name: string;
  canonicalPath: string;
  modifiedAt: string | null;
}

interface MediaEntry {
  kind: "media";
  media: MediaItem;
}

type DirectoryEntry = FolderItem | MediaEntry;

interface DirectoryOptions {
  query: string;
  sortField: SortField;
  sortDirection: SortDirection;
  includeImages: boolean;
}

interface DirectorySnapshot {
  canonicalPath: string;
  parentPath: string | null;
  breadcrumbs: Array<{ name: string; path: string }>;
  entries: DirectoryEntry[];
  totalEntries: number;
  scannedAt: string;
}

interface PlaybackState {
  mediaId: string;
  positionMs: number;
  durationMs: number;
  completed: boolean;
  lastPlayedAt: string | null;
  playCount: number;
  lastAudioTrack: number | null;
  lastSubtitleTrack: number | null;
}

interface SavePlaybackStateInput {
  media: MediaItem;
  positionMs: number;
  durationMs: number;
  completed: boolean;
  lastAudioTrack: number | null;
  lastSubtitleTrack: number | null;
}

interface HistoryItem {
  media: MediaItem;
  playback: PlaybackState;
}

interface HomeSections {
  continueWatching: HistoryItem[];
  recentlyPlayed: HistoryItem[];
  lastOpenedFolder: string | null;
}

interface ThumbnailPayload {
  cacheKey: string;
  src: string;
  width: number;
  height: number;
}

type PlaybackEventType =
  | "loaded"
  | "playing"
  | "paused"
  | "timeUpdated"
  | "buffering"
  | "ended"
  | "tracksChanged"
  | "error";

interface PlaybackEvent {
  type: PlaybackEventType;
  mediaId: string | null;
  positionMs: number;
  durationMs: number;
  volume: number;
  speed: number;
  error: CommandError | null;
}

interface AppSettings {
  lastFolder: string | null;
  lastOpenedMedia: string | null;
  viewMode: ViewMode;
  density: Density;
  thumbnailSize: number;
  sortField: SortField;
  sortDirection: SortDirection;
  theme: Theme;
}
```

Add types for `HistoryItem`, `ContinueWatchingItem`, `HomeSections`, `PlaybackSnapshot`, `PlaybackEvent`, `ThumbnailPayload`, and the structured `CommandError` (`code`, `message`, optional `path`). Keep nullable values explicit rather than using `any`.

Use a navigation type with the routes `home`, `videos`, `folders`, `history`, and `settings`. The app shell and features may consume it, but it must stay in `src/types` rather than in `App.tsx`.

## Tauri service contract

Implement the only frontend boundary to Tauri in `src/services/tauriApi.ts`. Export typed functions with these names and semantics:

- `chooseFolder()` and `chooseFile()` use the Dialog plugin and return a selected path or `null`. They do not read the selected path.
- `listDirectory(path, options)` calls `list_directory`.
- `readMediaMetadata(path)` calls `read_media_metadata`.
- `getThumbnail(mediaReference, size)` calls `get_thumbnail` and returns `ThumbnailPayload | null`; the backend revalidates the reference before reading it.
- `getResumeState(mediaId)` calls `get_resume_state`.
- `savePlaybackState(input)` calls `save_playback_state`.
- `getHomeSections()` calls `get_home_sections`.
- `getHistory()` calls `get_history`.
- `removeHistory(mediaId)` and `clearHistory()` call the matching persistence commands.
- `getPreferences()` and `savePreferences(settings)` call the settings commands.
- `openContainingFolder(path)` calls `open_containing_folder`.
- Playback wrappers call `playback_open(mediaReference)`, `playback_play`, `playback_pause`, `playback_seek`, `playback_set_volume`, `playback_set_speed`, `playback_select_audio_track`, `playback_select_subtitle_track`, `playback_get_state`, and `playback_close`. The reference is selected from a Rust directory result and is treated as opaque by React.

Normalize Tauri rejection values into `CommandError`; do not leak raw `unknown` errors into features. Keep command argument keys camelCase and document any path validation expectation in the function's type-level comments.

Implement `src/services/events.ts` as typed subscriptions for:

- `scan_progress`
- `metadata_updated`
- `thumbnail_ready`
- `playback_event`
- `playback_error`
- `external_file_opened`

Each subscription returns an unsubscribe function and never owns React state.

## Rust contract

Mirror the serialized types in `src-tauri/src/contracts.rs` with `serde(rename_all = "camelCase")`. Keep this file pure: data structs, enums, validation helpers, and the stable media identity function only. Backend modules may import it; it may not import the backend modules.

Define the media identity exactly once:

```text
canonical UTF-8 path bytes
NUL separator
file size as decimal UTF-8 bytes
NUL separator
modified timestamp as UTC seconds plus nanoseconds
```

Hash that byte sequence with SHA-256 and encode lowercase hexadecimal. A changed path, size, or modified timestamp must therefore produce a new identity.

Use Rust `Result<T, CommandError>` for command-facing failures. Error codes should distinguish at least `invalid_path`, `not_found`, `access_denied`, `unsupported_media`, `probe_failed`, `database`, `playback`, and `internal`.

## Validation

Run the dependency install/lock step, `npm run build`, and `cargo check` from `src-tauri` after the contract-only changes. If a native engine dependency is not yet available, do not add a fake crate; note the pending request in the handoff.

## Handoff

Report the final package/crate versions, the exact exported type and command names, and any dependency request from Agent 08. Other agents should be able to implement against this plan without editing these files.
