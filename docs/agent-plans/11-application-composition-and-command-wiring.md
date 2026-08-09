# Agent 11 — Application Composition and Tauri Command Wiring

## Objective

Replace the starter entry point with the integrated Luna Player application and connect the independently implemented feature/backend modules. This is the only plan allowed to edit the central React and Rust registration files, so it should be run after the parallel module agents have handed off their exports.

## Owned paths

- `src/App.tsx`
- `src/App.css`
- `src-tauri/src/lib.rs`
- `src-tauri/src/main.rs`
- `src-tauri/src/commands/mod.rs`
- `README.md`

Do not edit feature internals, shared contracts/services, backend module internals, manifests, Tauri configuration, or capabilities. If an imported module does not compile, send the issue to its owner instead of patching its files.

## React composition

Replace the greeting starter with a route-driven app shell using the components from Agent 02 and the feature exports from Agents 03–05. Keep route state local to `App.tsx` or a composition helper inside an owned path; do not introduce a second router unless a concrete requirement appears.

Support these routes:

- `home` → `HomeView`;
- `videos`/`folders` → `LibraryView` with the appropriate context;
- `history` → `HistoryView`;
- `settings` → `SettingsView`;
- player mode → `PlayerView` with the selected media and queue.

Own the top-level state for current folder, selected media/queue, active route, preferences, and startup loading/error. Pass callbacks into features for navigation and media opening. The composition layer should:

1. load preferences and the last opened folder on startup;
2. show the first-run welcome state when no folder exists;
3. restore the last folder when it still exists, otherwise show a recoverable stale-folder state;
4. update `lastFolder` and `lastOpenedMedia` through the shared service at the relevant transitions;
5. refresh home/history after playback ends or a history mutation succeeds;
6. apply the selected theme class to the root element using the settings callback and avoid flashes where practical;
7. return from player to the prior route while preserving folder/search/view preferences.

Do not enumerate directories or call raw `invoke` from `App.tsx`; use Agent 01's service boundary.

Remove the starter `App.css` rules or leave only a minimal compatibility import if the design-system CSS requires it. The app should use `index.css` from Agent 02 and Tailwind tokens, not the starter logo styles.

## Rust module wiring

Update `commands/mod.rs` to re-export the command functions from each owned command file without moving their implementations. Register all commands in `lib.rs` using one `generate_handler!` list, including library, thumbnail, playback, persistence, and system commands.

Declare/import the modules created by Agents 01 and 06–10. Construct and manage shared state in `run()`/setup:

- database connection/migration state from Agent 09;
- scanner/library state if Agent 06 exposes one;
- thumbnail cache state from Agent 07;
- playback manager/engine from Agent 08;
- Windows integration helpers from Agent 10.

Initialize Tauri plugins in the order required by their official APIs, including opener, dialog, single-instance, and window-state. Preserve the existing mobile entry-point attribute and Windows subsystem behavior unless the Windows plan requires a documented change.

Forward external file arguments/events to a single typed event (`external_file_opened`) after validation. Do not duplicate filesystem or playback logic in `lib.rs`.

Wire application shutdown so the playback manager closes, pending persistence flushes, and the window-state plugin can save state. Keep startup failures structured and visible to the frontend.

## README update

Replace the starter README with concise developer instructions covering npm, Rust/Tauri prerequisites, development/build commands, the Windows-only native playback caveat, test commands, and the agent-plan directory. Do not claim native codec support until Agent 08's spike confirms it.

## Integration sequence

1. Verify Agent 01 contracts/toolchain build.
2. Import shell and feature exports; compile React.
3. Import each Rust module and command; run `cargo check`.
4. Register plugins/commands and run the Tauri dev app.
5. Exercise startup, choose folder, browse, open player, resume, history, settings, and external-file paths.
6. Run the Windows packaging configuration from Agent 10.

When a module's public API is ambiguous, stop and record the exact mismatch in the handoff; do not silently create an adapter in a different agent's owned path.

## Validation

Run `npm run build`, frontend tests when available, `cargo fmt --check`, `cargo check`, and a Tauri development/build smoke test. Manually confirm that the app no longer renders any default Vite/Tauri logos or greeting code.

## Handoff

Report the final route map, registered commands/plugins, startup/shutdown behavior, and any module whose integration remains conditional on a native playback or packaging decision.
