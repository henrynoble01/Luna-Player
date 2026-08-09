# Agent 13 — Implementation Audit Remediation and Release Completion

## Mission

Implement and validate every non-deferred issue recorded in
`docs/implementation-audit-2026-08-08.md`, bringing Luna Player from its current
partially integrated state to a release candidate suitable for internal beta.

This is an execution handover, not a status report. An implementation agent
should be able to use this document to select a work package, understand its
dependencies and owned paths, implement it, validate it, and return a precise
handoff to the next owner.

The intentionally deferred product features in `docs/video-player-plan.md`
(drive-wide indexing, playlists/favorites, subtitle downloading, streaming,
Chromecast/DLNA, cloud sync, equalizer, advanced filters, online metadata, and
multi-window playback) remain out of scope.

## Required reading

Before editing, read:

1. `docs/implementation-audit-2026-08-08.md`;
2. `docs/video-player-plan.md`;
3. `docs/agent-plans/00-coordination.md`;
4. the numbered agent plan that owns the paths being changed;
5. `docs/spikes/playback-engine-spike.md` for playback work;
6. `docs/release/packaging-notes.md` for Windows/runtime work;
7. `docs/qa/README.md` for validation commands.

The path ownership in `00-coordination.md` remains authoritative. A work
package below may span multiple owners, but an agent must edit only its owned
paths and hand off dependency requests to the next owner.

## Current starting point

The bullets below describe the historical starting point for this plan. The
current implementation checkpoint is recorded immediately after them.

- The React shell, library, Home, History, Settings, player controls, scanner,
  SQLite persistence, thumbnail cache, Tauri command registration, and Windows
  configuration exist.
- The production playback manager selects `MpvBackend`, whose `open` operation
  always returns a structured error because no native runtime is linked.
- The HTML/WebView2 component is not wired to an app-owned media source.
- TypeScript playback wrappers and Rust command arguments disagree.
- Frontend and release-contract test suites have known failures and TODOs.
- FFmpeg and FFprobe are invoked through process `PATH`; packaged binaries are
  absent.
- MSI/NSIS configuration exists, but no clean-machine artifact evidence exists.
- `src-tauri/tauri.conf.json` already uses npm. Preserve this correction and add
  a regression check; do not revert to Bun.

## Implementation status checkpoint — 2026-08-08

This checkpoint records work completed in the current source snapshot. It does
not waive the exit criteria in the work packages below.

### Completed or materially implemented

- WP-00: baseline evidence and a dated release-validation report exist in
  `docs/qa/release-validation-2026-08-08.md`; the prior report is marked
  historical.
- WP-01: Rust/TypeScript playback contracts use the frozen argument names,
  nullable track IDs, snapshot-returning commands, normalized volume/speed
  ranges, and explicit playback lifecycle values. Rust release-contract tests
  pass.
- WP-03: the playback manager has an explicit WebView2 fallback path. The
  `luna-media://` protocol uses expiring opaque capabilities, fingerprint
  revalidation, byte ranges, and close/replacement revocation. CSP and player
  surface wiring are present. Native libmpv playback is not implemented yet.
- WP-04: pause, ended, failed, closed, and active lifecycle values are persisted;
  paused sessions end and a later resume starts a new session. Regression
  coverage is present. Track-selection UI and native end-to-end behavior remain
  pending.
- WP-05: packaged-resource resolution prefers `resources/media-tools`, the
  thumbnail service receives resolved FFmpeg/FFprobe paths, and video metadata
  has an FFprobe-backed adapter with defensive parsing. The resource layout and
  dependency manifest are documented.
- WP-07: `App` is the single settings owner. Library and Settings use controlled
  values/callbacks, and settings writes merge through a serialized latest-state
  queue.
- WP-11 configuration slice: MSI/NSIS targets, file associations, WebView2
  installer settings, resource bundling, and restrictive fallback CSP are
  present. Native resource, license, hash, signing, and installer evidence are
  still absent.

### Automated evidence at this checkpoint

- `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check`: PASS.
- `cargo test --manifest-path src-tauri/Cargo.toml`: PASS — 57 library tests
  and 12 release-contract tests.
- `cargo check --manifest-path src-tauri/Cargo.toml`: PASS with 40 remaining
  warnings, primarily unused scaffold/public-contract code.
- Frontend build/tests and `npm run tauri build`: NOT RUN in this shell because
  Node/npm are unavailable.

### Pending release blockers and implementation work

- WP-02/WP-03: obtain an approved x64 libmpv binding/runtime, implement the
  native adapter and surface, and complete first-frame, seek, tracks, resize,
  fullscreen, GPU, and repeated open/close evidence.
- WP-05/WP-11: obtain redistribution-approved FFmpeg/FFprobe binaries and
  complete version, architecture, source, license, SHA-256, dependency, and
  clean-PATH evidence.
- WP-06: implement metadata/thumbnail event consumption, directory snapshot
  SQLite caching, current-folder watching, invalidation, and performance tests.
- WP-08: complete the queued ready/drain/ack external-open broker, supported
  media picker filtering, and executable second-instance/drag/drop/Open With
  validation.
- WP-09: add bounded local crash/error logging and native recovery dialogs.
- WP-10: run the frontend behavioral suite and complete integration coverage for
  fallback playback, settings races, sessions, events, and recovery.
- WP-12: complete clean Windows 10/11 x64 MSI/NSIS install/upgrade/uninstall,
  accessibility, high-DPI/multi-monitor, performance, codec/path/device, and
  manual release matrices; reduce or explicitly justify remaining warnings.
- Final release: provide signing certificate/timestamp configuration, approved
  licensing review, signed artifacts, and a QA recommendation of ready for
  internal beta.

Current conclusion: the Rust contracts, fallback security path, metadata/tool
resolution, settings ownership, and session persistence are implemented and
automated-tested. The project remains not release-ready because native playback,
approved packaged binaries, frontend/build verification, and Windows manual
release evidence are still pending.

## Implementation update — 2026-08-09

The source remediation pass continued after the 2026-08-08 checkpoint. The
following items are now implemented in the current checkout:

- WP-04: the player now exposes audio and subtitle track selectors through the
  existing typed playback service. Track lists and selected IDs flow from
  playback snapshots/events into the controls, and nullable selection is
  preserved for the default audio track and subtitle-off state.
- WP-05/WP-06: production directory scans now receive the resolved packaged
  FFprobe path and populate duration and video dimensions when probing
  succeeds. Probe failures retain the media entry and surface a diagnostic.
- WP-06: migration `0002_directory_cache.sql` adds persistent SQLite directory
  snapshots. Cache entries are keyed by canonical path and serialized scan
  options, and validated using a deterministic immediate-child fingerprint.
- WP-06: `DirectoryWatchers` provides current-folder polling with replacement
  and shutdown stops. Changes emit `directory_invalidated`; the Library
  controller subscribes, refreshes the directory, and preserves the existing
  request-generation guards.
- WP-08: the native file picker now supplies a supported-media extension filter
  covering supported video and image formats.
- WP-12: actionable Clippy findings in the changed paths were cleaned up,
  including redundant closures, needless borrows, manual divisibility checks,
  and encoder range-loop warnings. Intentional unused scaffold/public-contract
  warnings remain documented by compiler output.

### Files changed in this update

| Area | Files |
| --- | --- |
| FFprobe scanning | `src-tauri/src/library/metadata.rs`, `src-tauri/src/library/scanner.rs`, `src-tauri/src/commands/library.rs` |
| SQLite cache | `src-tauri/src/database/migrations/0002_directory_cache.sql`, `src-tauri/src/database/migrations.rs`, `src-tauri/src/database/directory_cache_repository.rs`, `src-tauri/src/database/mod.rs` |
| Folder watching/events | `src-tauri/src/library/watch.rs`, `src-tauri/src/contracts.rs`, `src-tauri/src/library/mod.rs`, `src-tauri/src/lib.rs`, `src/services/events.ts`, `src/services/tauriApi.ts`, `src/features/library/useLibraryController.ts` |
| Player tracks | `src/features/player/playerTypes.ts`, `src/features/player/usePlaybackController.ts`, `src/features/player/PlayerControls.tsx`, `src/features/player/PlayerView.tsx` |
| Picker and quality | `src/services/tauriApi.ts`, `src-tauri/src/player/engine.rs`, `src-tauri/src/thumbnails/encode.rs` |

### Automated evidence — 2026-08-09

- `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check`: PASS.
- `cargo test --manifest-path src-tauri/Cargo.toml`: PASS — 63 library tests
  and 13 release-contract tests.
- `cargo check --manifest-path src-tauri/Cargo.toml`: PASS. Existing
  dead-code warnings remain in intentionally unused contract, adapter, and
  fallback seams.
- `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets`: PASS after
  the changed-path cleanup. Running the audit command with `-A dead_code`
  leaves only a test-fixture unused-import warning; the normal command still
  reports existing intentional dead-code warnings.
- TypeScript `tsc --noEmit`: PASS using the installed Deno Node-compatibility
  runtime because `node`/`npm` are not on PATH.
- Vite production build: PASS — 1,671 modules transformed.
- Vitest and the Tauri dev/release commands remain unverified in this shell;
  Node/npm and the MSVC/Tauri Windows build environment are unavailable.

### Revised remaining blockers

- WP-02/WP-03: native libmpv/libVLC runtime integration and native rendering
  surface are still placeholders. The secure WebView2 fallback is wired and
  remains codec-limited.
- WP-05/WP-11: `src-tauri/resources/` still contains no approved FFmpeg,
  FFprobe, or native playback binaries. Version, architecture, license,
  dependency, hash, clean-PATH, signing, and installer evidence remain open.
- WP-09: bounded application logging exists, but native fatal-error dialogs and
  startup-failure manual evidence remain open.
- WP-10/WP-12: frontend behavioral tests, native media compatibility, clean
  Windows 10/11 install tests, high-DPI/multi-monitor/accessibility checks,
  performance measurements, and signed MSI/NSIS artifacts remain open.

Current conclusion: directory metadata, persistent cache, current-folder
invalidation, picker filtering, and track-selection UI are now implemented and
source-validated. The release recommendation remains **not ready for internal
beta** until approved native/runtime artifacts and Windows release evidence are
available.

### Packaged media-tools implementation update — 2026-08-09

The first WP-05/WP-11 implementation slice for packaged FFmpeg/FFprobe is now
in place:

- `src-tauri/src/media_tools.rs` defines a versioned machine-readable manifest
  contract for FFmpeg and FFprobe, including target architecture, version/build,
  source/provenance, license notices, SHA-256, and dependency records.
- Release resolution validates approval status, Windows x64 targeting, exactly
  one record for each required tool, safe relative paths, complete license and
  dependency fields, shipped notice files, and the hash of the exact packaged
  bytes. Hashing is streaming rather than loading the whole executable.
- `MediaTools::for_application` keeps the developer PATH fallback only for
  debug builds. Release startup resolves and verifies the packaged artifacts and
  does not silently use a machine-installed FFmpeg.
- `validate_media_tools` and
  `scripts/validate-media-tools.ps1` provide a release check that executes both
  tools by absolute path with an empty `PATH`.
- `src-tauri/resources/media-tools/manifest.json` and the license README define
  the required resource layout. The checked-in manifest remains
  `pendingApproval` because no approved binaries, notices, provenance, hashes,
  or redistribution decision have been supplied.

### Packaged media-tools evidence

- Four focused Rust media-tool tests pass: packaged resolution, complete
  manifest/license/hash verification, pending-manifest rejection, and hash
  mismatch rejection.
- `cargo test --manifest-path src-tauri/Cargo.toml`: PASS — 68 library tests
  and 13 release-contract tests.
- `cargo test --manifest-path src-tauri/Cargo.toml --doc`: PASS.
- The validator runs and fails for the intended reason:
  `media-tool manifest is not approved for release: status is
  pendingApproval`.
- The current shell has no `npm` executable, so the frontend build/test and
  Tauri installer commands remain unverified in this environment. Earlier
  2026-08-09 frontend evidence in this plan remains historical evidence from
  the environment where it was collected.

### Revised packaged-media blockers

- Supply redistribution-approved Windows x64 FFmpeg/FFprobe binaries.
- Replace the pending manifest fields with exact build/provenance, license
  approval and shipped notices, dependency inspection records, and SHA-256
  values.
- Run the clean-PATH validator against those real artifacts, then collect clean
  Windows 10/11 installer evidence showing thumbnails and metadata work without
  developer PATH entries.
- Keep WP-11 signing, installer, and native playback runtime evidence open.

### Frontend and Tauri QA update - 2026-08-09

The frontend behavioral suite and the configured Tauri dev/build commands were
executed using the installed Node.js runtime. The shell does not expose `npm`
on `PATH`, so the repository-local npm scripts were invoked through the installed
`npm.cmd`; no source changes were made during QA.

#### Automated evidence

- `npm test -- --reporter=verbose`: PASS - 9 test files and 36 tests passed.
- `cargo check --manifest-path src-tauri/Cargo.toml`: PASS - 43 existing
  dead-code warnings remain in intentionally unused contract, adapter, and
  fallback seams.
- `npm run build`: FAIL during `tsc` at
  `src/services/tauriApi.ts:265`. `PlaybackSurfaceBounds` is not assignable to
  the `UnknownRecord` argument expected by `invokeCommand`.
- Bounded `npm run tauri dev` startup check: FAIL during Tauri configuration
  validation before Vite/Rust startup. `app.windows[0].theme` is set to
  `"system"`, which is invalid for the installed Tauri schema.
- `npm run tauri build`: FAIL during the same configuration validation, before
  the `beforeBuildCommand` frontend hook runs. No installer artifact was
  produced.

#### Current release blockers

- Resolve the `playbackResize` argument typing/shape error, then rerun the
  frontend production build.
- Replace or remove the invalid Tauri window theme value, then rerun both
  `npm run tauri dev` and `npm run tauri build`.
- WP-10 frontend behavioral coverage is now passing, but the frontend release
  build remains blocked by TypeScript.
- WP-11/WP-12 Tauri startup, installer, clean-machine, signing, native runtime,
  and Windows compatibility evidence remain open. Approved FFmpeg/FFprobe and
  native playback binaries are still unavailable.

Current conclusion: behavioral frontend logic and the Rust backend compile
check pass, but the repository is not release-ready. The TypeScript build error
and invalid Tauri configuration must be corrected before Tauri dev/build
verification can proceed; the previously documented packaging and native
runtime blockers remain unchanged.

### Windows validation implementation update - 2026-08-09

The Windows validation slice is now implemented in the current checkout. This
adds executable validation infrastructure without claiming clean-machine or
certificate-dependent evidence that has not been run:

- WP-08: the external-open broker now preserves argument order for multiple
  initial, Explorer, drag/drop, and second-instance paths while retaining its
  ready/drain/ack reload-safe behavior. A regression test covers ordered
  multi-file delivery. The existing Tauri single-instance callback brings the
  main window to the foreground and routes arguments through the broker.
- WP-11/WP-12: `scripts/windows/Invoke-WindowsValidation.ps1` records OS/build,
  x64 architecture, WebView2, artifact SHA-256 hashes, Authenticode and RFC
  3161 timestamp status, clean MSI/NSIS install/uninstall results, executable
  discovery, and association registration. MSI and NSIS installation runs are
  intentionally isolated to separate clean snapshots.
- WP-12: the runner provides opt-in UI Automation checks for named windows and
  buttons, `GetDpiForWindow` high-DPI awareness, multi-monitor movement, and
  bounded idle CPU/private-memory sampling. It records drag/drop, scaling,
  sleep/wake, crash/relaunch, and 2,500-item corpus checks as explicit manual
  gates rather than silently passing them.
- Signing: `Sign-WindowsArtifacts.ps1` signs `.exe`/`.msi` outputs using a
  certificate thumbprint, SHA-256, and an HTTPS RFC 3161 timestamp service;
  `Test-WindowsSignature.ps1` verifies the signer and timestamp. No private key
  or certificate material is stored in the repository.
- QA contracts: `tests/windows-validation.test.ts` protects the Windows
  configuration and validation surface, and
  `tests/frontend/accessibility-contracts.test.tsx` checks accessible desktop
  landmarks and named controls. `npm run test:windows` is the repository entry
  point for the PowerShell runner.

### Windows validation evidence - 2026-08-09

- `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check`: PASS.
- `cargo check --manifest-path src-tauri/Cargo.toml`: PASS with existing
  dead-code warnings in intentionally unused contract/adapter seams.
- `cargo test --manifest-path src-tauri/Cargo.toml`: PASS - 68 library tests,
  13 release-contract tests, and zero failures.
- `src-tauri/tauri.conf.json` and `package.json` JSON parsing: PASS.
- PowerShell runner syntax/execution: PASS. On this host it recorded Windows
  10 Pro build 26200, x64, and WebView2 151.0.4129.72, then correctly reported
  that no release MSI/NSIS artifacts were available. WMI inventory was denied
  by the shell and the runner used its documented registry fallback.
- Signature smoke check: the existing debug executable is `NotSigned`; this is
  expected and is not release evidence.

### Revised Windows blockers

- Node/npm and the MSVC/Tauri build environment are unavailable on this shell,
  so `npm test`, `npm run build`, `npm run tauri build`, and actual MSI/NSIS
  artifact generation remain unverified here.
- Approved native playback and media-tool binaries, their licenses, hashes, and
  clean-PATH evidence remain open.
- Signing credentials and a real timestamp service are not available here.
- Clean Windows 10 and Windows 11 x64 MSI/NSIS install, upgrade, uninstall,
  Explorer Open With, physical drag/drop, accessibility, 100/125/150/200%
  scaling, multi-monitor, sleep/wake, crash/relaunch, media compatibility, and
  performance-corpus evidence still require disposable Windows test profiles.

Current conclusion: Windows integration validation is now source-tested and
runner-backed, with explicit evidence output and safe opt-in mutations. The
release recommendation remains **not ready for internal beta** until real
artifacts, signing inputs, and clean-machine/manual evidence are supplied.

## Global execution rules

1. Fix contracts and tests before native playback implementation.
2. Do not claim or package a native engine until the spike gate passes.
3. Keep filesystem paths opaque in React. A fallback media source must use an
   app-owned token/protocol and must not expose arbitrary local paths.
4. Keep blocking filesystem, probing, thumbnail, and engine operations off the
   Tauri command thread.
5. Keep one settings owner, one playback manager, one external-open broker, and
   one database state owner.
6. Add or update tests in the same work package as each behavior change.
7. Do not close an audit item based only on compilation. Record an automated
   test, manual evidence, or both.
8. Do not commit unlicensed native binaries, private signing material, or large
   media fixtures.
9. Preserve structured `CommandError` values across the Tauri boundary.
10. Remove obsolete placeholders and broad warning allowances after the real
    implementation replaces them.

## Frozen cross-layer decisions

These decisions remove ambiguity from the implementation work. If a spike
proves one impossible, document the evidence and amend this plan before taking
an incompatible approach.

### Playback IPC

- Durations and positions are integer milliseconds.
- Public/UI volume is a finite number from `0` to `100` everywhere. An engine
  adapter may convert it internally when its native API uses another scale.
- Playback speed is a finite multiplier from `0.25` to `4.0`.
- `playback_set_volume` takes `{ value }`.
- `playback_set_speed` takes `{ value }`.
- Audio and subtitle selection take `{ id }`, where `id` is nullable on both
  sides. `null` disables the selected track where the engine supports it.
- Playback commands that return a `PlaybackSnapshot` are typed that way in the
  TypeScript wrapper and feature adapter; they are not typed as `void`.
- `playback_get_state` returns a snapshot. Idle is represented by an idle
  snapshot, not by `null`.
- Serialized playback event names are camelCase only. Remove temporary
  snake_case aliases after contract tests pass.

### Track contract

Add a backend-neutral track model with at least:

```text
id
kind: audio | subtitle
label
language
codec
selected
external
```

`PlaybackSnapshot` and `tracksChanged` events must carry available audio and
subtitle tracks plus the selected IDs. Engine-specific types must not cross the
command boundary.

### Completion and resume policy

The Rust persistence implementation is authoritative:

- invalid or zero duration is never completed by position;
- media at or below 120 seconds completes at 95%;
- longer media uses a tail threshold equal to 5% of duration, clamped to 30–60
  seconds;
- equality at the computed threshold counts as complete;
- a resume prompt appears only above 10 seconds and only when not completed.

Use shared golden cases so the TypeScript helper, Rust repository, and QA tests
cannot drift.

### Playback session policy

A play session represents one contiguous active playback period:

- start a session when playback becomes active and no active session exists;
- update its last position during debounced saves;
- end it on pause, close, ended, media replacement, normal shutdown, or fatal
  playback failure;
- resuming after a pause creates a new session;
- position updates within one active period do not increment play count.

Extend the save/session contract with an explicit lifecycle value rather than
inferring lifecycle only from `completed`.

### Settings ownership

`App` is the only frontend settings owner. Library and Settings receive
controlled values and report typed changes. They do not independently call
`getPreferences` or `savePreferences`.

Settings writes must merge against the latest in-memory state and be serialized
so a slower older write cannot overwrite a newer change.

### WebView2 fallback security

The production fallback, if retained, must use a Rust-managed opaque token and
an app-owned protocol with byte-range support. Tokens must be scoped to the
currently validated media, expire or be revoked on close, and never grant
general filesystem access.

### Initial external-open delivery

Initial argv, second-instance arguments, drag/drop, and Explorer Open With all
flow through one managed broker. Delivery is queued, identified, drained after
the React listener is ready, and acknowledged after handling.

## Required external inputs

The following must be obtained or explicitly recorded as release blockers:

- a redistribution-approved Windows x64 libmpv or libVLC runtime;
- a redistribution-approved Windows x64 FFmpeg/FFprobe build;
- license review for the binding, engine, FFmpeg build, and included codecs;
- a media corpus stored outside the repository, with hashes recorded in docs;
- clean Windows 10 and Windows 11 x64 test environments;
- at least one relevant GPU/driver environment for hardware-acceleration tests;
- a code-signing certificate and RFC 3161 timestamp configuration for the final
  signed release candidate.

Absence of signing credentials does not block local implementation or unsigned
internal installer validation, but it blocks final release-gate completion.

## Delivery waves and dependencies

```text
Wave A: WP-00 baseline → WP-01 contract/test stabilization
                           ↓
Wave B:              WP-02 playback spike decision
                           ↓
Wave C: WP-03 native playback ─┬─ WP-04 player UI/session persistence
        WP-05 media tooling ───┼─ WP-06 library events/cache/watching
        WP-07 settings ────────┤
        WP-08 Windows broker ──┘
                           ↓
Wave D: WP-09 recovery/logging → WP-10 behavioral integration coverage
                           ↓
Wave E: WP-11 packaging/signing → WP-12 Windows/performance/release validation
```

WP-03 through WP-08 may proceed in parallel after WP-02, provided the original
path ownership rules are respected and the playback/runtime decisions are
frozen first.

---

## WP-00 — Baseline and audit traceability

### Objective

Create a reproducible starting record and ensure every audit finding has a
closure owner and evidence requirement.

### Owned paths

- `docs/qa/**` for validation evidence;
- this plan may be updated only to record an approved decision change.

### Tasks

1. Record tool versions: Node, npm, Rust, Cargo, MSVC, Windows SDK, WebView2,
   and Tauri CLI.
2. Run the baseline commands listed in **Validation commands** below.
3. Create a new dated QA working report; do not overwrite the historical
   `release-validation-2026-08-07.md`.
4. Copy the traceability table at the end of this plan into the report and mark
   all rows initially open.
5. Record environmental failures separately from product failures.

### Exit criteria

- Every failure in the audit reproduces or has a documented reason it no
  longer reproduces.
- Every audit row has an implementation work package and evidence target.

### Handoff

Return exact commands, exit codes, tool versions, and links to the QA report.

---

## WP-01 — IPC contracts and automated-test stabilization

### Objective

Remove the current P0 command mismatch and make future TypeScript/Rust drift
fail automatically.

### Path owners

- Agent 01: package/test dependencies, `src/types/**`, `src/services/**`,
  `src-tauri/src/contracts.rs`, manifests if required;
- Agent 04: player feature service types/adapters;
- Agent 08: Rust playback command signatures;
- Agent 12: `tests/**`, `vitest.config.ts`, `src-tauri/tests/**`.

### Tasks

1. Implement all decisions under **Playback IPC**, **Track contract**, and
   **Completion and resume policy**.
2. Update `src/services/tauriApi.ts` to send `value`/`id` keys and correct
   return types.
3. Make Rust track parameters `Option<i32>` and define the behavior of `null`.
4. Normalize the Rust playback manager's public volume range to `0–100`.
5. Add shared golden JSON fixtures for:
   - every playback command and argument object;
   - idle/loaded/playing/error snapshots;
   - track lists and nullable selection;
   - playback events;
   - completion/resume boundaries, including exactly 10 seconds, 95%, exactly
     30 seconds remaining, and the 60-second clamp.
6. Add Vitest wrapper tests that mock Tauri `invoke` and assert command name,
   exact argument object, nullability, units, and normalized errors.
7. Add Rust serialization/deserialization tests using the same golden cases.
8. Fix the Windows/jsdom bootstrap in
   `tests/frontend/release-contracts.test.ts` using the configured project root
   or `process.cwd()` rather than converting a jsdom URL.
9. Delete the obsolete Rust `choose_folder` command expectation. Assert the
   official frontend dialog flow instead.
10. Replace the inconsistent 30-second helper assertion with the frozen
    completion policy.
11. Add a test that `tauri.conf.json` uses npm for both dev and build commands.
12. Replace regex-only seam checks with executable wrapper/serde tests. Source
    checks may remain only for static packaging/configuration requirements.

### Tests

- volume values `0`, `100`, invalid negative, over-100, NaN/infinite where the
  language boundary permits;
- speed values `0.25`, `1`, `4`, invalid values;
- track ID positive, `null`, and invalid negative values;
- all command names and keys;
- all snapshot/event enum variants;
- structured error serialization;
- exact completion/resume boundary parity.

### Exit criteria

- `npm test` passes with no suite-bootstrap failure.
- Rust library and release-contract tests pass.
- Renaming any IPC argument in either fixture consumer makes a test fail.
- No playback command has a TypeScript return type that disagrees with Rust.

### Handoff

Report the final command table, public units, nullability, track shape, fixture
location, and tests added.

---

## WP-02 — Playback-engine and native-surface spike

### Objective

Select a playback engine and rendering-surface architecture using executable
Windows evidence.

### Path owners

- Agent 08: `src-tauri/src/player/**`, spike document;
- Agent 01: exact binding dependency requested by Agent 08;
- Agent 10: temporary/test runtime layout and packaging notes;
- Agent 12: manual comparison record.

### Tasks

1. Prepare the external corpus described in `docs/spikes/playback-engine-spike.md`.
2. Add a reproducible spike harness or example that can instantiate each
   candidate without changing the production default prematurely.
3. Test WebView2/HTML media as the codec-limited baseline.
4. Test libmpv first with a pinned binding and pinned x64 runtime.
5. Test libVLC only if libmpv fails the native-surface, responsiveness,
   licensing, or packaging gate.
6. For each candidate, record:
   - first-frame time and duration detection;
   - seek accuracy at start/middle/near end;
   - pause/resume, volume, mute, and speed;
   - audio/subtitle discovery and selection;
   - resize/fullscreen and repeated monitor/scaling transitions;
   - hardware decoder/renderer selection;
   - CPU and memory observations;
   - repeated open/close and failed-open recovery;
   - Unicode, spaces, long paths, UNC, and disconnected-drive behavior;
   - DLL/runtime requirements and transitive dependencies;
   - binding/runtime license and redistribution conditions.
7. Prove one surface architecture:
   - embedded native child surface; or
   - coordinated companion surface/window.
8. Verify React controls remain responsive and visually usable. In particular,
   confirm whether native-window z-order prevents controls from overlaying the
   video.
9. Update the spike document with one explicit result:
   - selected libmpv;
   - selected libVLC after recorded libmpv failure; or
   - a reproducible blocker requiring product-scope reconsideration.

### Exit criteria

- The selected backend opens, renders, seeks, pauses, resizes, enters/leaves
  fullscreen, reports duration/tracks, and closes reliably.
- Exact binding/runtime versions, hashes, architecture, and dependency list are
  recorded.
- The production surface integration point is unambiguous.
- Licensing review is approved or recorded as an explicit release blocker.

### Handoff

Return the selected engine, surface architecture, dependency manifest request,
runtime resource list, event integration requirements, and rejected-candidate
evidence.

---

## WP-03 — Native playback backend and secure fallback

### Objective

Replace the guaranteed-error production backend with functioning native
playback and retain a secure, explicit WebView2 fallback.

### Path owners

- Agent 01: binding/system dependencies and shared contracts;
- Agent 04: player surface integration;
- Agent 08: native adapter and playback commands;
- Agent 10: native resources/config/CSP;
- Agent 11: manager construction, protocol/surface setup, command registration.

### Native backend tasks

1. Implement the selected engine adapter behind `PlaybackEngine`.
2. Keep engine initialization, media probing, and callbacks on the playback
   worker or a serialized engine-owned thread.
3. Implement open, play, pause, seek, volume, speed, audio/subtitle selection,
   state, resize, fullscreen, polling/events, and close.
4. Revalidate identity and file availability immediately before open.
5. Translate engine callbacks into the frozen snapshot/event contract.
6. Discover tracks and emit `tracksChanged` when the list or selected IDs
   change.
7. Handle unsupported codec, missing DLL, missing file, access denial, engine
   initialization failure, device loss, and failed seek as structured errors.
8. Ensure a newer open invalidates stale callbacks from the previous media.
9. Detach/destroy the native surface on close, failed open, application exit,
   and window destruction.
10. Remove the unused losing engine adapter or compile it only behind an
    explicitly documented comparison feature.

### Surface tasks

1. Attach the native surface at `PlaybackSurface`.
2. Use `ResizeObserver` or equivalent to send physical-pixel size changes.
3. Account for Windows scale factor when mapping CSS coordinates to native
   coordinates.
4. Keep resize/fullscreen calls idempotent and safe during teardown.
5. Verify controls remain accessible in windowed and fullscreen modes.

### Fallback tasks

1. Add a Rust-managed media-token registry scoped to validated
   `MediaReference` values.
2. Register an app-owned protocol that serves only valid tokens.
3. Implement byte-range responses required by HTML media seeking.
4. Revalidate the file fingerprint before opening/serving it.
5. Revoke tokens on close, media replacement, expiry, and shutdown.
6. Return an opaque source to `HtmlVideoFallback`; never return the original
   filesystem path.
7. Attempt fallback only when explicitly configured or after a recoverable
   native initialization failure and only for a WebView2-supported format.
8. Show a visible fallback-mode notice and preserve actionable errors.
9. Update CSP for only the exact custom-protocol source required.

### Tests

- manager/adapter unit tests with a deterministic fake native engine;
- stale callback/open generation tests;
- event ordering and track-change tests;
- failed-open followed by successful-open tests;
- token scope, expiry, fingerprint, path traversal, and byte-range tests;
- resize/fullscreen teardown tests;
- engine-dependent manual matrix from WP-02.

### Exit criteria

- `PlaybackManager::new()` constructs a working selected backend.
- Opening a supported test video produces a first frame and responsive controls.
- No raw local media URL is passed into React.
- Fallback behavior is explicit, bounded, and tested.

### Handoff

Report the backend factory, surface lifecycle calls, protocol/source shape,
event behavior, error modes, and packaged runtime expectations.

---

## WP-04 — Player track UI and playback-session lifecycle

### Objective

Finish planned player behavior and make history/session semantics represent
real playback periods.

### Path owners

- Agent 04: `src/features/player/**`;
- Agent 09: database repositories, media commands, and migration if required;
- Agent 11: top-level close/shutdown/media-replacement composition;
- Agent 12: integration coverage.

### Player UI tasks

1. Add accessible audio-track and subtitle-track controls.
2. Display useful labels with language and codec fallbacks.
3. Include “None” for subtitles and any engine-supported audio-disable behavior.
4. Disable menus when no alternative tracks exist.
5. Restore saved track IDs only when those tracks are still present.
6. Update selected state on `tracksChanged`.
7. Preserve keyboard focus and normal menu keyboard behavior.
8. Add an “Open containing folder” action to the player header or overflow menu.

### Session tasks

1. Add the explicit lifecycle field defined under **Playback session policy**.
2. Update `save_playback_state` transaction logic to start, update, and end
   sessions correctly.
3. End sessions on pause, close, ended, fatal error, media replacement, and
   shutdown.
4. Ensure a paused-then-resumed playback creates a new session and increments
   play count once.
5. Ensure periodic saves within one active session do not increment play count.
6. Ensure completed media starts from zero on the next deliberate open/start
   over according to the completion policy.
7. Flush the final position before closing the backend where possible.

### Tests

- track list rendering, selection, nullable subtitle selection, and restored
  missing-track fallback;
- pause/resume, close/reopen, media replacement, ended, error, and shutdown
  session sequences;
- concurrent/debounced position saves;
- play-count behavior;
- exact completion and resume cases.

### Exit criteria

- Track selection works end to end with the selected engine.
- No active `play_sessions` row remains after a terminal lifecycle transition.
- Play count reflects session starts, not save frequency.

### Handoff

Report UI entry points, lifecycle values, repository behavior, schema impact,
and tests.

---

## WP-05 — Bundled FFmpeg/FFprobe, metadata, and thumbnails

### Objective

Make video metadata and thumbnails reliable on a clean installation without
requiring process `PATH` configuration.

### Path owners

- Agent 01: dependency/manifest changes if required;
- Agent 06: library metadata probe;
- Agent 07: thumbnail extractor/service;
- Agent 10: resource placement and packaging record;
- Agent 11: packaged path resolution and managed-state construction.

### Tasks

1. Select and approve an x64 FFmpeg/FFprobe distribution compatible with the
   playback-engine licensing decision.
2. Record source, version, configuration, architecture, licenses, SHA-256
   hashes, and transitive runtime dependencies.
3. Place approved resources under a versioned subdirectory of
   `src-tauri/resources/` or document an external build-fetch step if binaries
   cannot be committed.
4. Resolve packaged paths through Tauri's resource APIs, not the working
   directory.
5. Construct `ThumbnailService` using `with_ffmpeg` in production.
6. Add startup validation that executes version probes and returns structured
   degraded-mode diagnostics if tools are missing or wrong-architecture.
7. Implement an FFprobe-backed `MediaProbe` for video duration, width, and
   height.
8. Parse numeric values defensively and leave optional fields unknown on probe
   failure; never guess duration.
9. Reuse the same approved FFprobe path for thumbnail representative-frame
   selection.
10. Preserve the bounded worker queue, deduplication, fingerprint validation,
    atomic writes, and LRU limits already present.
11. Verify paths with spaces and Unicode when invoking tools through separate
    process arguments.

### Tests

- fixture metadata for MP4/MKV/WebM and malformed/unsupported files;
- missing binary, wrong binary, nonzero exit, malformed JSON, and timeout/error
  behavior;
- packaged path with spaces/Unicode;
- clean PATH environment proving packaged tools are used;
- video thumbnail generation and cache hit/recovery tests;
- clean-machine smoke test.

### Exit criteria

- Duration and dimensions populate for supported corpus files.
- Video thumbnails work with FFmpeg removed from system PATH.
- Missing tools degrade browsing safely and produce actionable diagnostics.
- Resource/license/hash records are complete.

### Handoff

Report binary paths, startup validation, probe API, thumbnail construction call,
degraded behavior, and resource records.

---

## WP-06 — Library events, diagnostics, SQLite cache, and file watching

### Objective

Complete the planned asynchronous library data flow, directory caching, and
current-folder change detection.

### Path owners

- Agent 01: shared snapshot/event contracts and watcher dependency request;
- Agent 03: Library event consumption/UI state;
- Agent 06: scanner/probe scheduling and watcher-facing helpers;
- Agent 09: directory cache migration/repository;
- Agent 11: managed watcher/cache composition and command registration;
- Agent 12: behavioral/performance coverage.

### Contract tasks

1. Extend `DirectorySnapshot` with scan diagnostics and a cache/freshness marker
   if needed by the UI.
2. Add a typed `directory_changed` event containing the watched path and change
   reason/generation.
3. Keep `metadata_updated` as a typed media payload, with enough identity to
   reject stale updates.

### Metadata/event tasks

1. Return the initial directory snapshot without waiting on unbounded media
   probes.
2. Probe visible/media entries on a bounded background pool.
3. Emit `metadata_updated` for successful or diagnostically useful updates.
4. Emit useful `scan_progress` state and include child diagnostics in the final
   snapshot.
5. Consume `scan_progress`, `metadata_updated`, and `thumbnail_ready` in
   `useLibraryController`.
6. Ignore stale events by canonical path, media ID, size/timestamp, and request
   generation.
7. Update cards without losing focus, selection, scroll offset, or queue order.
8. Display a non-blocking diagnostic summary when some children could not be
   read or probed.

### SQLite cache tasks

1. Add an immutable numbered migration after `0001` for directory snapshots
   and entries.
2. Cache the unfiltered immediate-child result keyed by canonical directory and
   relevant scan options such as image inclusion.
3. Store enough directory/file fingerprint data to validate freshness.
4. Apply query and sort after retrieving the base cached snapshot.
5. Replace a snapshot transactionally after a successful scan.
6. Do not replace a valid cache with a failed/partial scan unless explicitly
   marked stale with diagnostics.
7. Invalidate on watcher events, explicit refresh, fingerprint mismatch, and a
   bounded TTL for unreliable network/removable filesystems.

### File-watcher tasks

1. Add a managed watcher for only the current folder.
2. Debounce bursts and coalesce duplicate changes.
3. Stop/unwatch the prior folder on navigation.
4. Invalidate cache and emit `directory_changed` after a relevant change.
5. Reload the active directory while preserving focus/scroll when possible.
6. Handle deleted/disconnected folders as recoverable stale-folder state.
7. Use periodic validation when watching is unsupported or unreliable on UNC,
   network, or removable paths.
8. Stop watcher threads and timers on shutdown.

### Tests

- migration idempotence and rollback;
- cache hit, invalidation, TTL, option separation, and corrupt row recovery;
- deterministic sorting from cached and freshly scanned data;
- watcher debounce/coalescing and folder-switch teardown;
- stale metadata/thumbnail event rejection;
- partial diagnostics rendering;
- 5,000-entry cached open and refresh responsiveness.

### Exit criteria

- `metadata_updated` has a Rust emitter and UI consumer.
- scan and thumbnail events are consumed by the Library.
- cached folder-open target is met without returning stale data silently.
- changing the current folder does not leak watchers.

### Handoff

Report migration number/schema, freshness policy, watcher lifecycle, new events,
UI reconciliation behavior, and performance evidence.

---

## WP-07 — Single-owner settings and race-free persistence

### Objective

Prevent Library, Settings, and App from overwriting each other's preference
changes.

### Path owners

- Agent 03: Library controlled props/callback;
- Agent 05: Settings controlled draft/save callback;
- Agent 11: App settings controller and composition;
- Agent 12: concurrency/behavior tests.

### Tasks

1. Load preferences once during App startup.
2. Keep the latest settings in App state and a synchronous ref used for merges.
3. Pass `viewMode`, `density`, `thumbnailSize`, `sortField`, and
   `sortDirection` into Library as controlled values.
4. Replace Library's direct get/save calls with a typed partial-change callback.
5. Keep search local; it is not a persisted setting.
6. Pass settings into Settings as controlled initial/current values.
7. Replace Settings' direct get/save calls with App-owned save behavior.
8. Merge `lastFolder` and `lastOpenedMedia` updates against the latest settings,
   never a callback-closure snapshot.
9. Serialize writes or use a latest-revision queue so out-of-order promises
   cannot persist older whole objects last.
10. Surface save failure without reverting unrelated newer changes.
11. Keep theme preview and saved-theme rollback behavior explicit.

### Tests

- Library changes density, then App changes folder before save resolves;
- Library changes sort, then media opens;
- Settings saves theme while a folder update is pending;
- failed earlier write followed by successful later write;
- unmount/remount preserves the App-owned state;
- no feature makes its own `getPreferences` call.

### Exit criteria

- App is the only frontend caller that loads/saves the complete settings object.
- All race tests preserve every field.
- Library and Settings behavior remains accessible and responsive.

### Handoff

Report the controlled props, update API, persistence queue semantics, error
behavior, and tests.

---

## WP-08 — Windows picker/actions and reliable external-open broker

### Objective

Finish Windows entry points and guarantee that no initial or second-instance
open request races the React listener.

### Path owners

- Agent 01: service/event contracts and file-picker filter;
- Agents 03–05: user-facing Open Containing Folder actions where appropriate;
- Agent 10: Windows broker/helpers and system commands;
- Agent 11: managed state/plugin/event composition;
- Agent 12: behavior/manual validation.

### Picker/action tasks

1. Add a supported-video filter to `chooseFile` for every planned video
   extension.
2. Keep cancellation returning `null`.
3. Add “Open containing folder” to the player and at least the applicable
   library/history unavailable-media surfaces.
4. Use the typed service wrapper; do not invoke Explorer directly from React.
5. Keep Explorer arguments separate and shell-free.

### Broker contract

Define an event/request shape containing at least:

```text
id
path
kind: file | directory | unsupported | missing | accessDenied
receivedAt
error (nullable)
```

### Broker tasks

1. Verify the official Tauri single-instance integration model for the pinned
   plugin version. If the callback is Rust-only, document that no frontend
   package is required and correct the old plan expectation; add a frontend
   package only if a consumed JavaScript API actually requires it.
2. Add managed Rust queue state with monotonic/unique request IDs.
3. Normalize initial argv, second-instance args, drag/drop, and Open With into
   the same broker.
4. Queue before attempting frontend delivery.
5. Add a readiness/drain command called only after React subscribes.
6. Add acknowledgement after successful handling or explicit user dismissal.
7. Retain unacknowledged entries across a webview reload during the same app
   process.
8. De-duplicate event and drain delivery by request ID.
9. Bring the existing window to front for second-instance requests.
10. Do not silently discard unsupported, missing, or access-denied inputs; emit a
   recoverable broker item.
11. Parse command-line option/value pairs correctly rather than treating an
    option value such as `default` as a path.

### Tests

- event emitted before React subscription;
- event arriving during readiness/drain;
- duplicate event plus drain;
- acknowledgement and webview reload;
- two rapid second launches;
- spaces, Unicode, long paths, UNC, directory, unsupported extension, missing
  drive, and access denial;
- command-line flags with values;
- drag/drop and second-instance normalization parity.

### Exit criteria

- Initial external files are never lost to subscription timing.
- Every Windows entry point uses the same queue and typed payload.
- Unsupported/unavailable inputs lead to actionable UI, not silent drops.
- File dialog filters match the scanner/playback extension contract.

### Handoff

Report broker commands/events, queue lifecycle, acknowledgement rules, parser
behavior, UI recovery behavior, and manual evidence.

---

## WP-09 — Native recovery dialogs and local crash/error logging

### Objective

Provide diagnostics and a last-resort native error surface when React cannot
recover or render.

### Path owners

- Agent 01: logging dependencies and typed reporting command if required;
- Agent 10: native dialog and Windows logging helpers;
- Agent 11: startup/shutdown/panic/frontend-error wiring;
- Agent 12: recovery tests and privacy review.

### Logging tasks

1. Add structured Rust logging with a bounded rolling file under app data.
2. Record startup phases, migrations, native runtime validation, engine open/
   close errors, watcher failures, external-open broker failures, and shutdown.
3. Install a panic hook that records a useful crash marker before termination.
4. Add a restricted command for frontend `error` and `unhandledrejection`
   summaries.
5. Do not log media contents, database rows, IPC payload dumps, or arbitrary
   full paths by default. Redact/hash paths unless the diagnostic explicitly
   requires the original.
6. Cap individual file size, retained file count, and total log size.
7. Flush critical records during orderly shutdown without blocking indefinitely.

### Native-dialog tasks

1. Implement a native dialog helper for fatal startup/migration/runtime errors
   that prevent the webview from providing recovery.
2. Keep normal scanner/playback errors in the existing frontend recovery UI.
3. Avoid duplicate native and frontend dialogs for the same failure.
4. Include a concise message and log location; do not expose SQL or internal
   stack details.

### Tests

- rotation/retention and write-failure behavior;
- path redaction and sensitive-data review;
- panic marker in a controlled test helper where practical;
- frontend report validation/rate limiting;
- native-dialog classification without showing interactive dialogs in normal
  automated tests.

### Exit criteria

- Fatal startup/native failures leave a useful local diagnostic.
- Logging is bounded and privacy-preserving.
- Recoverable errors remain in the frontend and do not cause dialog storms.

### Handoff

Report log location, retention, redaction policy, fatal-dialog criteria,
frontend reporting shape, and tests.

---

## WP-10 — Full behavioral and integration coverage

### Objective

Replace remaining TODOs and source-pattern confidence with executable behavior
tests across the product.

### Owned paths

- Agent 12: `tests/**`, `vitest.config.ts`, `src-tauri/tests/**`, `docs/qa/**`.

Production defects discovered here must be handed to the owning agent rather
than patched from QA-owned paths.

### Frontend coverage

Add accessible-role/user-event tests for:

- shell navigation and active-route semantics;
- grid/list switching, all densities, thumbnail size, search, and sort;
- folders-before-media and route-specific filtering;
- 0, 1, 100, and 5,000-entry rendering/virtualization;
- focus and scroll preservation during metadata/thumbnail updates;
- loading, empty, no-match, stale-folder, partial-diagnostic, and error states;
- thumbnail placeholder, ready event, corrupt/missing failure fallback;
- Home Continue Watching, Recently Played, last folder, and first run;
- History continue/remove/clear confirmation and unavailable items;
- Settings load, draft, theme preview, serialized save, and failures;
- preference race cases from WP-07;
- resume/start over and all completion boundaries;
- play/pause/seek/skip/volume/mute/speed/fullscreen/queue boundaries;
- audio/subtitle track UI and missing saved tracks;
- keyboard shortcuts and text-input/dialog guards;
- debounced saves, lifecycle values, ended/completed behavior;
- native error and explicit WebView2 fallback surfaces;
- external-open ready/drain/event/ack behavior;
- Open Containing Folder actions.

### Rust integration coverage

Add tests for:

- IPC golden fixtures and error serialization;
- path normalization, identity, supported formats, and diagnostics;
- metadata probe success/failure and packaged tool resolution;
- thumbnail clean-PATH construction and extraction;
- playback manager/adapter error normalization using a test double;
- track serialization/selection and nullable IDs;
- completion/session lifecycle and database migration behavior;
- directory cache and watcher invalidation;
- external-open queue/parser/deduplication/acknowledgement;
- log retention/redaction;
- packaging configuration and registered commands/plugins.

### Test quality requirements

- No `it.todo` remains for an MVP behavior.
- No test relies only on a broad regex when an accessible behavior or typed
  boundary can be executed.
- Native GPU/codec tests stay in the manual matrix; deterministic fake-engine
  tests protect logic in ordinary CI.
- Tests do not require a user's actual media library or app-data directory.

### Exit criteria

- All frontend and Rust suites pass repeatedly.
- Every production defect found has a linked owner/fix and regression test.
- Coverage includes every P0/P1 seam and all planned user workflows.

### Handoff

Return commands, test counts, repeated-run results, remaining platform-only
cases, and defect links.

---

## WP-11 — Windows resources, installers, licensing, and signing

### Objective

Produce installable MSI and NSIS candidates containing all approved native
dependencies.

### Path owners

- Agent 01: final manifests/lockfiles;
- Agent 10: `tauri.conf.json`, capabilities, resources, and release docs;
- Agent 11: runtime resource resolution if integration changes are required;
- Agent 12: artifact validation record.

### Tasks

1. Finalize the resource layout for the selected playback engine and media
   tools.
2. Record every shipped native file with:
   - file name;
   - version/build identifier;
   - x64 architecture proof;
   - source URL/build provenance;
   - license and redistribution approval;
   - SHA-256 hash;
   - transitive runtime dependencies.
3. Verify runtime discovery from the installed executable directory/resource
   directory without developer PATH entries.
4. Validate CSP with native playback, fallback protocol, thumbnails, and IPC.
5. Confirm icons, product metadata, file associations, minimum window size,
   WebView2 behavior, and MSI/NSIS settings.
6. Build through the repository-local CLI:

   ```text
   npm run tauri build
   ```

7. Produce both MSI and NSIS artifacts.
8. Verify installer upgrade behavior and downgrade rejection.
9. Configure SHA-256 code signing and RFC 3161 timestamping through secret
   release-environment inputs. Never commit certificate material.
10. Sign the executable and both installer forms when credentials are available.
11. Verify signatures using Windows tooling and record the output.

### Exit criteria

- MSI and NSIS install and start on a clean x64 machine.
- Native engine and FFmpeg tools load without developer prerequisites.
- Dependency/license/hash record is complete.
- Signed artifacts verify successfully, or signing is the only explicitly
  recorded external release blocker.

### Handoff

Return artifact paths/hashes, resource manifest, build command/output, signing
evidence, installer limitations, and clean-machine instructions.

---

## WP-12 — Windows matrix, performance, accessibility, warning cleanup, and release docs

### Objective

Complete the evidence required for an internal-beta release recommendation.

### Path owners

- Agent 12: QA evidence;
- production owners fix defects in their paths;
- Agent 08 updates final playback spike details;
- Agent 10 updates packaging notes;
- Agent 11 updates README;
- each Rust owner removes warnings from its own modules.

### Windows manual matrix

Run and record:

- Windows 10 and Windows 11 x64;
- MP4, MKV, AVI, MOV, WebM, unsupported and corrupt media;
- short, long, large-file, and 4K playback;
- hardware acceleration and software fallback where available;
- audio tracks, internal subtitles, and external subtitles where supported;
- Unicode, spaces, long paths, UNC shares, network latency, and access denied;
- disconnected/reconnected removable and network drives;
- cached and invalidated folder behavior;
- sleep/wake and display/GPU changes;
- crash/kill and relaunch recovery;
- fullscreen and movement between multiple monitors;
- 100%, 125%, 150%, and 200% scaling;
- keyboard-only navigation and screen-reader labels/status announcements;
- Explorer Open With, double click, drag/drop, command line, and rapid second
  launches;
- MSI and NSIS clean install, upgrade, uninstall, and native DLL loading.

### Performance evidence

Measure with reproducible fixture sizes and hardware details:

- cached folder open under one second;
- responsiveness with thousands of entries;
- metadata/thumbnail work not blocking navigation;
- resume position persisted within the configured 2–5 second window;
- responsive controls during playback and seeking;
- time to first frame;
- CPU and memory during idle, playback, seeking, and a long browsing session;
- thumbnail and directory-cache growth staying within configured budgets;
- no watcher/thread growth across repeated folder changes;
- 25 repeated media open/close cycles without resource growth.

### Warning and cleanup tasks

1. Remove placeholder adapters, stale re-exports, and obsolete allowances.
2. Resolve unused/dead-code warnings created by abandoned seams.
3. Scope any intentional warning allowance to the smallest item and document it.
4. Run Clippy and treat new actionable warnings as failures.
5. Confirm no starter greeting/logo/code remains.

### Documentation tasks

1. Update `docs/spikes/playback-engine-spike.md` with the final engine and
   measured results.
2. Complete `docs/release/packaging-notes.md` with actual resources and
   installation evidence.
3. Create a new dated QA/release-validation report.
4. Mark `docs/qa/release-validation-2026-08-07.md` clearly historical rather
   than rewriting its original evidence.
5. Update README prerequisites, build/test commands, native dependencies,
   fallback limitations, and release workflow.
6. Update the traceability table below with pass evidence for every row.

### Exit criteria

- All automated commands pass.
- Both clean-machine matrices pass or contain an assigned release-blocking
  defect.
- Performance targets have measurements rather than subjective claims.
- Accessibility/keyboard/scaling evidence exists.
- Release docs describe the actual implementation and artifacts.
- The QA recommendation is either “ready for internal beta” or lists exact
  reproducible blockers; no “unknown/not run” remains for a required gate.

### Handoff

Return the final recommendation, artifact hashes, automated results, manual
matrix, performance table, accessibility results, remaining limitations, and
owner for every non-pass.

---

## Validation commands

Run from the repository root unless noted:

```text
npm ci
npm run build
npm test
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo check --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets
npm run tauri dev
npm run tauri build
```

Notes:

- `npm run tauri build` is the authoritative Tauri build command because the
  CLI is a project dev dependency.
- Record exact failures rather than substituting generated `dist` or `target`
  output as evidence.
- Engine-dependent media checks belong in the Windows matrix and must record
  machine/runtime details.

## Audit traceability matrix

| Audit finding | Work package(s) | Required closure evidence |
| --- | --- | --- |
| P0: no functioning playback path | WP-02, WP-03 | selected-engine spike, first-frame/seek/close evidence, native integration tests |
| P0: playback parameter name/null mismatch | WP-01 | shared golden IPC tests in TypeScript and Rust |
| Build tool policy previously inconsistent | WP-01 | config regression test and successful npm Tauri build |
| P1: clean-install thumbnails depend on PATH | WP-05, WP-11 | source validator implemented; clean-PATH artifact run and clean-machine installer test still open |
| P1: video duration/resolution absent | WP-05, WP-06 | FFprobe fixture tests and rendered metadata evidence |
| P1: preference copies overwrite each other | WP-07 | controlled ownership and delayed-write race tests |
| P1: release tests do not protect IPC seam | WP-01, WP-10 | executable wrapper/serde tests; no seam-only regex dependency |
| P1: Windows packaging is config-only | WP-11, WP-12 | validation runner implemented; MSI/NSIS artifacts, hashes, install records, and signatures still open |
| P1: initial external-file event can race listener | WP-08 | ordered queue/drain/ack tests pass; initial argv, second-instance, drag/drop, and Open With manual results still open |
| Plan 01: frontend single-instance package expectation is unresolved | WP-08 | pinned-plugin API decision and executable second-instance tests |
| P2: `metadata_updated` has no emitter | WP-06 | Rust emitter test and UI update test |
| P2: scan/thumbnail events not consumed | WP-06 | Library subscription behavior tests |
| P2: Open Containing Folder has no UI | WP-04, WP-08 | accessible user action and command invocation test |
| P2: picker lacks supported-media filter | WP-08 | dialog option test/manual picker evidence |
| P2: active sessions remain open | WP-04 | lifecycle repository/integration tests |
| P2: SQLite directory cache absent | WP-06 | migration/cache tests and cached-open measurement |
| P2: file watching absent | WP-06 | watcher lifecycle/invalidation tests and drive/network evidence |
| P2: native error-dialog fallback absent | WP-09 | fatal-error classification and manual startup-failure evidence |
| P2: crash/error logging absent | WP-09 | bounded log, redaction, and crash-marker evidence |
| P2: extensive Rust dead-code warnings | WP-12 | clean check/Clippy output or narrowly documented allowances |
| Native decoding/rendering not implemented | WP-02, WP-03 | Windows playback matrix |
| Codec/seek/resize/fullscreen/hardware acceleration unproven | WP-02, WP-12 | corpus and hardware matrix |
| Audio/subtitle UI absent | WP-01, WP-03, WP-04 | track contract, UI tests, engine matrix |
| Production HTML/WebView2 fallback absent | WP-03 | token/protocol security and media-range tests |
| Bundled FFmpeg/FFprobe absent | WP-05, WP-11 | manifest/strict resolver/validator implemented; approved artifacts and clean-machine evidence still open |
| External-open handshake absent | WP-08 | ready/drain/ack integration tests |
| Code signing absent | WP-11 | signing/verification scripts implemented; certificate, timestamp service, and signed artifacts still open |
| Engine/codec licensing approval absent | WP-02, WP-05, WP-11 | license/dependency record schema implemented; approval and actual records still open |
| Produced/validated installers absent | WP-11, WP-12 | install runner implemented; MSI/NSIS artifacts and install/uninstall results still open |
| Clean Windows 10/11 testing absent | WP-12 | completed OS matrix |
| Compatibility/path/device/recovery matrix absent | WP-12 | completed media and Windows matrix |
| High-DPI/multi-monitor/accessibility review absent | WP-02, WP-12 | UI Automation/DPI/monitor checks implemented; scaling/display/a11y evidence still open |
| Performance measurements absent | WP-06, WP-12 | bounded process sampling implemented; corpus/product-target measurements still open |
| Full frontend behavioral suite absent | WP-10 | passing accessible behavior suite with no MVP TODOs |
| QA report is stale | WP-00, WP-12 | new dated report and historical marker on old report |

## Definition of done

This remediation plan is complete only when all of the following are true:

- every row in the traceability matrix has linked passing evidence;
- no P0 or P1 audit item remains open;
- every P2 item is implemented and tested, not merely documented;
- supported local videos play through a selected native engine;
- the secure fallback, track selection, resume, and history/session lifecycle
  work end to end;
- preferences survive concurrent folder/media/UI changes;
- metadata, thumbnails, cache, and file watching work on a clean install;
- initial and subsequent external-open requests are delivered reliably;
- crash/error logging and fatal native recovery are bounded and usable;
- frontend build/tests and Rust format/check/test/Clippy pass;
- MSI and NSIS artifacts install and run on clean Windows 10 and 11 x64;
- native binaries have version, architecture, source, license, and hash records;
- final artifacts are signed, or signing credentials are the sole explicitly
  recorded external release blocker;
- the Windows, media, performance, scaling, multi-monitor, keyboard, and
  accessibility matrices are complete;
- the new QA report recommends “ready for internal beta” with no required test
  left as unknown or not run.

## Required handoff format for every work package

Return:

1. work package ID and status;
2. files changed, grouped by original path owner;
3. contracts/commands/events/migrations added or changed;
4. implementation decisions and any deviation from this plan;
5. automated commands run, exit codes, and test counts;
6. manual tests run and environment details;
7. evidence/documents updated;
8. external dependencies, licenses, binaries, and hashes involved;
9. remaining risks or blockers with exact reproduction;
10. the next work package that is now unblocked.

## Native playback implementation update — 2026-08-09

The native playback pass is now implemented in the current checkout. The
selected production backend is libmpv; the existing libVLC adapter remains the
comparison seam rather than the selected production runtime.

- **WP-02 / WP-03:** `MpvBackend` dynamically loads the approved Windows x64
  `libmpv-2.dll`, configures `vo=gpu`, `gpu-api=d3d11`, and
  `hwdec=auto-safe`, and renders into a native Windows child surface attached
  to the Tauri main window.
- **WP-02 / WP-03:** The playback manager owns native-surface lifecycle and
  serialized surface bounds. The frontend `ResizeObserver` sends CSS-pixel
  `x`, `y`, `width`, and `height`; the Windows surface converts those bounds
  using `GetDpiForWindow`.
- **WP-03 / WP-04:** Open, play/pause, seek, volume, speed, audio/subtitle
  track selection, resize, fullscreen, close, and mpv event polling are wired
  through the typed command/event seam. Native GPU validation checks mpv's
  active `gpu`/`gpu-next` output and reports a structured playback error when a
  video surface cannot be validated.
- **WP-02 / WP-11:** Runtime discovery searches packaged
  `resources/playback` and the explicit development override
  `LUNA_PLAYER_LIBMPV`. Release builds require an adjacent
  `native-runtime.json` with approved x86_64 metadata and a SHA-256 matching
  the exact DLL. No native binary is committed to the repository.
- **WP-12:** `src-tauri/src/player/compatibility.rs` adds a data-driven
  required/optional matrix for MP4, MKV, AVI, MOV, WebM, M4V, WMV, TS, M2TS,
  and 3GP, including 4K HEVC and external SRT coverage. The manual execution
  procedure is documented in `docs/qa/native-playback-compatibility.md`.
- **Fallback:** Native open failures close and hide the native surface before
  the bounded `luna-media://` WebView2 fallback takes over.

### Native playback automated evidence

- `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check`: PASS.
- `cargo check --manifest-path src-tauri/Cargo.toml`: PASS; existing
  intentional dead-code warnings remain, with no compile failures.
- `cargo test --manifest-path src-tauri/Cargo.toml`: PASS — 70 library tests
  and 13 release-contract tests, zero failures.
- Frontend build/tests and `npm run tauri build`: NOT RUN in the current shell;
  `npm`/`node` are unavailable. The previously recorded TypeScript
  `PlaybackSurfaceBounds`/`UnknownRecord` error and invalid Tauri theme value
  remain unresolved until a Node/Tauri-capable environment can verify or fix
  them.
- Native GPU/codec playback evidence: NOT RUN; the approved libmpv DLL,
  redistribution manifest, and representative media corpus are not present in
  this checkout.

### Remaining blockers after the native playback pass

- Supply the redistribution-approved libmpv DLL and transitive runtime files,
  then complete `native-runtime.json` with exact version, source, license,
  dependency, and hash records.
- Run the Windows manual matrix and record first frame, seek at 25/50/90%,
  resize at 100/125/150/200 DPI, fullscreen, pause/resume, close/reopen,
  GPU/API, codecs, subtitles, repeated lifecycle, clean-PATH, and
  clean-machine evidence.
- Resolve the previously recorded frontend/Tauri build blockers and rerun the
  frontend and Tauri builds in a Node/MSVC/Tauri-capable environment.
- Keep libVLC as the comparison backend unless a product decision selects it;
  any selection change requires packaging its approved runtime and rerunning
  the same compatibility matrix.

**Current conclusion:** native playback is source-complete and Rust-validated,
but the release is not ready for internal beta because approved native runtime
artifacts and Windows/manual playback evidence are still missing.
