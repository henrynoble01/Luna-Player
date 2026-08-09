# Agent 03 — Library Browser UI

## Objective

Build the folder-browser experience against the shared types and services. It must support folders first, video/image cards, list/grid views, density and thumbnail controls, current-folder search, sorting, breadcrumbs, and loading/error states. It may use mock data while the Rust scanner is being built, but it must not create a second Tauri abstraction.

## Owned paths

- `src/features/library/**`

Do not edit the shell, `src/App.tsx`, shared services/types, backend code, or package manifests. All styling must use the Tailwind primitives from Agent 02 and the types/service wrapper from Agent 01.

## Public surface

Export `LibraryView` and keep its public props small. The composition agent should be able to provide:

- the initial folder path, if one exists;
- a callback for opening a media item in the player;
- a callback for selecting a folder as the current app folder;
- optional route context (`videos` versus `folders`).

Do not import `PlayerView` or mutate global navigation from inside the library feature.

## Suggested files

- `LibraryView.tsx`: orchestration and request lifecycle;
- `LibraryToolbar.tsx`: search, sort field/order, view toggle, and density/thumbnail controls;
- `FolderGrid.tsx` and `FolderCard.tsx`;
- `MediaGrid.tsx`, `MediaList.tsx`, and `MediaCard.tsx`;
- `LibraryLoadingState.tsx` and `LibraryErrorState.tsx`;
- `useLibraryController.ts`: path, query, options, request cancellation/stale-response protection;
- `librarySelectors.ts`: pure filtering/sorting/grouping helpers;
- `libraryMockData.ts`: deterministic fixtures only, clearly separated from production calls.

## Behavior

- On a folder path, call `listDirectory(path, options)` through `tauriApi`.
- Render folders before media even if the backend returns a defensive order; preserve the backend's sort semantics for each group.
- Search only the current directory's entries; do not recurse.
- Sort by name, date, size, duration, or type in ascending/descending order. Folders with unknown values must sort predictably and never crash.
- Use `viewMode` and `density` from controlled props or local state, with initial values from preferences. Persist changed preferences through the shared service with a debounce; do not duplicate the settings repository.
- Render video duration, resolution, file size, modified time, and an unavailable/missing-file state when present.
- Show a stable placeholder while thumbnails are requested. Request thumbnails lazily as cards enter the viewport.
- Use `@tanstack/react-virtual` for large lists/grids. The virtualizer must not break keyboard navigation or focus restoration.
- Breadcrumbs must support back and up-folder actions through callbacks supplied by the composition layer.
- Empty states must distinguish: no folder selected, folder is empty, query has no matches, and no supported media.
- File access failures should render a recoverable state with the path and an action to choose another folder.

## Media queue handoff

When the user opens a video, pass the selected `MediaItem` and the ordered playable-media list to the parent callback. Do not implement next/previous playback inside this feature. The player feature owns queue navigation.

## Accessibility and visual details

- Folder and media cards must work with keyboard Enter/Space and expose names, type, and key metadata to assistive technology.
- List view must use semantic table/list structure where practical, not a visually styled collection of unlabeled buttons.
- Grid columns should respond to density and available width without horizontal scrolling.
- Preserve selected/focused card state when a thumbnail finishes loading.
- Use accent progress bars only when a resume state is available.

## Validation

Add pure tests only if they can live under `src/features/library` without touching shared test configuration; otherwise list the test cases for Agent 12. Manually verify 0, 1, 100, and 5,000-entry datasets with virtualized rendering, long Unicode names, missing thumbnails, and failed directory requests.

## Handoff

Report `LibraryView` props/exports, any assumptions about `DirectorySnapshot`, and any integration callback the composition agent must supply. Do not ask the composition agent to edit feature internals.

