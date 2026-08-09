# Agent 12 — Integration QA and Windows Release Validation

## Objective

Validate the integrated Luna Player against the product plan, create reproducible automated coverage, and document the remaining release risks. This agent tests production code but does not modify it.

## Owned paths

- `tests/**`
- `vitest.config.ts`
- `src-tauri/tests/**`
- `docs/qa/**`

Do not edit source files, package manifests, Cargo manifests, Tauri configuration, or feature/backend modules. If a test reveals a production defect, report the path and reproduction; the owning agent makes the fix.

## Test setup

Configure Vitest with the existing Vite/TypeScript setup, `jsdom`, React Testing Library, and Jest DOM matchers. Mock `src/services/tauriApi.ts` and `src/services/events.ts` at the boundary so feature tests remain deterministic. Do not mock implementation details of UI primitives when an interaction can be tested through accessible roles.

Create test helpers/fixtures under `tests/` for:

- representative media items with Unicode/long paths;
- folders and mixed directory snapshots;
- playback event streams;
- resume/history/settings states;
- command errors such as not found, access denied, unsupported media, and database failure.

## Frontend automated coverage

Cover at least:

- shell navigation and active route semantics;
- grid/list switching and compact/comfortable/large density;
- search and sort field/direction behavior;
- folders-before-media rendering;
- virtualized list/grid behavior with a large fixture;
- empty, loading, stale-folder, and error states;
- home Continue Watching/Recently Played actions;
- history remove/clear confirmation;
- settings load/save and theme callback;
- player resume prompt threshold, Start Over, play/pause/seek/volume/speed controls;
- keyboard shortcuts without hijacking text input/dialog fields;
- debounced playback-state saves and ended/completed behavior;
- thumbnail loading placeholder and failure fallback.

## Rust automated coverage

Use integration tests in `src-tauri/tests/**` and owned test helpers to cover:

- path normalization and file identity;
- supported extension classification;
- directory ordering and non-recursive scanning;
- metadata probe fallback;
- resume/completion thresholds;
- database migration idempotence and rollback behavior;
- history ordering/remove/clear;
- settings validation and defaults;
- missing/disconnected files;
- thumbnail key/cache behavior;
- playback command error normalization where the selected engine allows a test double.

Do not require a native GPU or installed codec in every automated test. Put engine-dependent checks in the Windows manual matrix.

## Windows manual matrix

Document pass/fail results in `docs/qa/` for:

- Windows 10 and Windows 11 x64;
- MP4, MKV, AVI, MOV, WebM, and unsupported media;
- short, long, large, 4K, and large-file playback;
- Unicode names, spaces, long paths, UNC shares, network latency, access denied;
- disconnected/removable drives and recovery;
- external subtitles where the selected engine supports them;
- sleep/wake, crash/relaunch, window-state restore;
- fullscreen, multi-monitor, and 100/125/150/200% scaling;
- Explorer Open With, drag/drop, command-line opening, and second-instance forwarding;
- MSI/NSIS install on a clean machine, uninstallation, and native DLL loading.

## Performance checks

Record measurements and reproduction steps for:

- cached folder open under one second;
- UI responsiveness with thousands of entries;
- thumbnail generation not blocking navigation;
- resume persistence within a few seconds of the current position;
- responsive controls during playback;
- memory and cache growth over a long browsing session.

Use realistic generated fixtures and at least one removable/network-like path where possible. Do not commit large media binaries; document the external test-corpus location.

## Release checklist

The QA report must explicitly state whether these are true:

- `npm run build` succeeds;
- Rust formatting/check/tests succeed;
- Tauri dev and release builds launch;
- CSP is non-null and app functionality still works;
- database migrations run on a clean profile;
- native engine dependencies are npmdled/licensed;
- installer works on a clean Windows machine;
- no starter logos/greeting remain;
- known limitations are documented and assigned to an owner.

## Handoff

Return a short release recommendation: ready for internal beta, blocked by a reproducible issue, or needs another implementation pass. Include the exact failing command/test and production owner for every non-pass item.
