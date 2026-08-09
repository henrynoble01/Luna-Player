# Agent 10 — Windows Integration and Packaging

## Objective

Make the Tauri app behave like a Windows media application: native pickers, drag/drop, single-instance file opening, file associations, window-state restoration, safe configuration, installer output, removable/network-drive handling, and release notes for native dependencies.

## Owned paths

- `src-tauri/src/windows/**`
- `src-tauri/src/commands/system.rs`
- `src-tauri/tauri.conf.json`
- `src-tauri/capabilities/default.json`
- `src-tauri/resources/**`
- `docs/release/**`

Do not edit `Cargo.toml`, `package.json`, `lib.rs`, `commands/mod.rs`, frontend files, or feature/backend modules. Send manifest/plugin changes to Agent 01 and initialization calls to Agent 11.

## Native plugins and capabilities

Prepare the configuration/capability entries for the official Tauri 2 dialog, opener, single-instance, and window-state plugins. Agent 11 performs the Rust plugin initialization in `lib.rs`; this agent owns the permissions and configuration side.

The dialog flow must support one folder or one supported media file, with cancellation returning `null`. Paths returned by the picker are passed to Rust validation; React never reads them directly.

Configure window-state restoration for size and position, with a sensible minimum size and a first-launch default. Avoid a visible flash during restoration if the plugin supports hidden-until-restored behavior.

## Tauri window/configuration changes

Update the default 800×600 starter window to a desktop media layout with:

- a larger default size suitable for the library and player;
- minimum width/height that still fits the shell;
- a stable title and product identifier;
- high-DPI-safe settings;
- fullscreen enabled for the player;
- a restrictive production CSP.

The CSP should allow only the app itself plus the exact Tauri IPC/asset/data/blob sources required by the selected thumbnail and playback surface. Keep localhost dev connectivity scoped to development if the config supports separate dev/production values. Do not use the existing `csp: null` in the release configuration.

## System command helpers

Implement `open_containing_folder(path)` in `commands/system.rs` or a small Windows module. Validate that the target exists or that its parent exists, then invoke Explorer through a safe argument API; never concatenate untrusted shell text into a command string.

Create a small Windows integration module for:

- drag/drop event normalization into `external_file_opened`;
- command-line file argument parsing;
- forwarding a second launch's file to the existing instance;
- missing/removable/network-drive path classification;
- native error-dialog helpers only where the frontend cannot recover.

The module should expose initialization/helper functions for Agent 11 rather than modifying `lib.rs` itself.

## File associations and single instance

Configure associations for the initial video extensions from the product plan. The existing executable must accept one or more file arguments, validate them, and either open the first supported item or forward it to the running instance. A second instance must not open a second window.

Test Explorer “Open with”, double-click, drag/drop onto the window, a file path with spaces, Unicode names, and a UNC path. Unsupported extensions should produce a recoverable error rather than crash.

## Packaging

Prepare MSI and NSIS bundle configuration. After Agent 08 selects a native engine, place the required DLLs/resources under the owned resources path and document:

- exact files and licenses;
- architecture (initially Windows x64);
- runtime prerequisites;
- clean-machine installation steps;
- code-signing inputs and timestamping expectations;
- how to verify the engine loads after installation.

Do not commit proprietary media or unapproved binary dependencies. If a DLL cannot be redistributed, record the blocker in `docs/release/packaging-notes.md`.

## Recovery behavior

Ensure the UI can distinguish missing/disconnected drive, access denied, and unsupported media. The app should restore the last folder as a stale path and offer Choose Folder rather than dropping silently to a blank screen.

## Validation

Run Tauri config validation and, once composition is available, produce both installer targets. Test installation/uninstallation on a clean Windows 10/11 x64 machine, window-state restoration at 100/125/150/200% scaling, multi-monitor movement, sleep/wake, removable drive disconnect/reconnect, and second-launch forwarding.

## Handoff

Report required manifest plugins, capability names, config changes, file-association entries, native resource requirements, and the exact initialization calls Agent 11 must add.

