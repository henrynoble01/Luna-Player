# Agent 05 — Home, History, and Settings UI

## Objective

Implement the non-browser screens that make the player feel like a persistent media library: first-run welcome, Continue Watching, Recently Played, history management, and saved preferences. These screens consume the shared typed service; they do not own database code or app-level route wiring.

## Owned paths

- `src/features/home/**`
- `src/features/history/**`
- `src/features/settings/**`

Do not edit `src/App.tsx`, shell components, shared services/types, library/player features, Rust code, or manifests.

## Home feature

Export `HomeView` with callbacks for `onOpenFolder`, `onOpenFile`, `onOpenMedia`, and `onNavigate`. It should call `getHomeSections()` on mount and render:

- a first-run welcome state when there is no `lastOpenedFolder`;
- Continue Watching cards with progress, resume action, and a clear empty state;
- Recently Played cards with last-played time and play action;
- Last Opened Folder card with open/rescan action;
- Open Folder and Open File primary actions using the shared dialog wrappers.

Keep the home screen usable when the database is empty, a previously selected drive is missing, or one historical file is unavailable. Show a recoverable message rather than failing the entire page.

## History feature

Export `HistoryView` with `onOpenMedia` and `onNavigate` callbacks. It must support:

- recent-first history ordering from the backend;
- progress percentage and formatted last-played time;
- Continue/Play action;
- remove one item;
- clear all history with an accessible confirmation dialog;
- a distinct empty state;
- unavailable/missing-file display and removal option.

Do not implement a second history cache in React. Refresh after mutations from `getHistory()` or update the local list only after the command succeeds.

## Settings feature

Export `SettingsView` as a controlled screen that receives the current `AppSettings` and an `onSettingsChanged` callback. Include:

- Appearance: system/light/dark theme;
- Library: list/grid, compact/comfortable/large density, thumbnail-size slider, default sort field/direction;
- Playback: skip interval and resume behavior only if the shared contract has those fields; otherwise keep them out of the MVP UI;
- Privacy/history: clear history action and a short local-only privacy description;
- an unsaved/saved indicator and error state.

Read preferences once through `getPreferences()` and save through `savePreferences()` with a small debounce or explicit Save action. Keep optimistic visual state separate from the last confirmed value. Notify the composition layer when theme changes so it can apply the `dark` class; do not mutate `document.documentElement` globally from a nested feature unless the callback contract explicitly says to do so.

## Shared UI usage

Use Agent 02's `Card`, `Button`, `ProgressBar`, `EmptyState`, `ErrorState`, `Skeleton`, and section/header components. Use the exact data types from `src/types`. Do not create feature-wide CSS files; use Tailwind classes and token variables.

## Robustness

- Cancel or ignore stale requests after route changes.
- Avoid displaying `Invalid Date`; use a stable fallback such as “Unknown time”.
- Clamp progress to 0–100 and render zero-duration media safely.
- Handle command errors by code so missing paths, access denied, and database failures have different messages.
- Ensure buttons and cards remain keyboard accessible and have meaningful labels.

## Validation

Prepare deterministic states for first run, populated home, empty history, partially missing history, clear confirmation, preference save success, and preference save failure. Agent 12 owns repository-level tests; this agent may add local pure helpers only within the owned directories.

## Handoff

Report component exports, required props for App composition, and the exact moment when the composition layer must refresh home/history after playback or settings mutations.

