# Luna Player plan implementation audit - 2026-08-08

## Audit scope

This audit compares the current repository against:

- `docs/video-player-plan.md`;
- `docs/agent-plans/00-coordination.md` through `12-integration-qa-and-release-validation.md`;
- the supporting spike, QA, and packaging records under `docs/spikes/`, `docs/qa/`, and `docs/release/`.

Evidence came from production source, configuration, automated tests, and the commands listed under **Validation results**. Generated output under `dist/`, `node_modules/`, and `src-tauri/target/` was not treated as proof of current correctness.

The percentages below are approximate implementation coverage, not release confidence. A feature can have substantial scaffolding and still be unusable when a critical integration dependency is absent.

## Executive status

**Release recommendation: needs another implementation pass; not ready for internal beta.**

The repository is no longer the starter described by the older QA report. The shell, browser UI, home/history/settings UI, player controls, Rust scanner, SQLite persistence, thumbnail cache, Windows configuration, and central command wiring are present. Approximate implementation breadth is **70-75%**.

The end-to-end MVP is much less complete, approximately **40-50%**, because the principal product capability - playing a video - is deliberately nonfunctional. `PlaybackManager::new()` selects the libmpv adapter, but `MpvBackend::open()` always returns a structured error because libmpv is not linked. The HTML fallback is not enabled by the application either. Therefore Phase 3's exit condition and the global acceptance bar are not met.

There are also runtime contract mismatches between the TypeScript playback wrappers and Rust command parameters. These are invisible to separate TypeScript/Rust compilation and need integration-contract tests.

## Validation results

| Check | Result | Current evidence |
| --- | --- | --- |
| Rust formatting | Pass | `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` exited 0. |
| Rust compile check | Pass with warnings | `cargo check --manifest-path src-tauri/Cargo.toml` exited 0 with 60 unused/dead-code warnings. |
| Rust library tests | Pass | 53 passed, 0 failed. |
| Rust release-contract tests | Fail | 10 passed, 1 failed. The failure expects a Rust `choose_folder` command, while the frozen Agent 01 plan explicitly implements folder choice through the official frontend dialog plugin. The test is stale, not evidence that folder selection is missing. |
| Frontend production build | Pass | With approved access to the computer's npm installation, `npm run build` completed: TypeScript passed and Vite built 1,671 modules. |
| Frontend tests | Fail | `npm exec -- vitest run --config vitest.config.ts`: 3 files passed, 2 files failed; 16 tests passed and 1 assertion failed. `tests/helpers.test.ts` disagrees with its helper and the Rust boundary behavior at exactly 30 seconds remaining. `tests/frontend/release-contracts.test.ts` cannot load on Windows because `fileURLToPath(import.meta.url)` receives a non-file URL under jsdom. Three cases also remain TODO. |
| Tauri dev/release build | Not run | `cargo tauri` is not installed. The configuration was corrected during this audit to run npm rather than Bun, but a complete Tauri build still needs the CLI/toolchain. |
| Windows installers/manual matrix | Not run | MSI/NSIS configuration exists, but no clean-machine artifact or evidence record exists. |

## Plan-by-plan progress

| Plan | Approx. | Status | Evidence and remaining work |
| --- | ---: | --- | --- |
| 00 - coordination/global acceptance | 50% | Blocked | Ownership-based modules are composed, but native playback, clean build/package proof, complete recovery testing, and the Windows acceptance matrix are missing. |
| 01 - contracts and toolchain | 90% | Partial | Shared TS/Rust contracts, service boundary, Tailwind, test packages, database crates, and plugins are present. The Tauri build commands were corrected to npm and an npm test script was added during this audit. The planned frontend single-instance package is absent, and playback command argument keys do not match Rust. |
| 02 - design system and shell | 95% | Substantially complete | Tokens, light/dark/system behavior, primitives, shell/layout components, navigation semantics, focus styling, responsive sidebar, and centralized CSS are implemented. Formal keyboard/accessibility and Windows scaling validation is still absent. |
| 03 - library browser UI | 85% | Partial | Real directory calls, folders-first rendering, search/sort, list/grid/density controls, virtualization, breadcrumbs, error/empty/loading states, queues, and lazy viewport thumbnail requests exist. Preference state is independently loaded/saved here and is not synchronized back to App's top-level settings, allowing later top-level saves to overwrite recent library choices. Large-fixture interaction and thumbnail-failure behavior tests remain TODO. |
| 04 - player UI | 80% | UI complete, integration blocked | Controls, resume prompt, seek/skip, volume/mute, speed, fullscreen, queue boundaries, keyboard guards, debounced saves, and error surfaces exist. No usable native or browser surface is selected. Audio/subtitle track selection is represented in types/services but has no UI/controller action. |
| 05 - home/history/settings UI | 90% | Substantially complete | First-run, Continue Watching, Recently Played, last folder, native open actions, history remove/clear confirmation, unavailable media, settings save states, themes, and privacy copy are implemented. Cross-screen behavioral tests are missing. |
| 06 - scanner and metadata | 80% | Partial | Non-recursive blocking-pool scanning, formats, canonical paths, stable identity, folders-first deterministic sorting, Unicode/error handling, progress events, image dimensions, and unit tests exist. Video duration/resolution probing is explicitly unconfigured, scan diagnostics are not exposed in the final snapshot, and `metadata_updated` is never emitted. |
| 07 - thumbnails | 75% | Partial | Keying, fingerprint validation, size clamping, bounded two-worker queue, deduplication, atomic writes, JPEG payloads, corrupt recovery, 64 MiB/256-entry LRU, and strong unit tests exist. Production construction uses `ffmpeg`/`ffprobe` from process PATH; `ThumbnailService::with_ffmpeg()` is unused, and no helpers are bundled. Thus video thumbnails are not dependable on a clean install. |
| 08 - playback spike and engine | 25% | Blocked | A good abstraction, serialized manager, commands/events, fallback state model, and adapter seams exist. No candidate comparison has run, no native rendering surface exists, no engine is selected, no libmpv/libVLC dependency or DLL is present, and every production open fails. The spike document correctly records this blocker. |
| 09 - database/history/settings | 90% | Substantially complete | Fixed app-data SQLite location, WAL/busy timeout, transactional migrations, schema/indexes, typed repositories, resume/completion rules, history/home/settings commands, availability refresh, and useful tests exist. A play session is ended only on completion; pause/close do not close sessions, so session/play-count semantics do not fully model separate playback sessions. |
| 10 - Windows integration/packaging | 60% | Partial | Restrictive CSP, desktop window sizing, file associations, MSI/NSIS config, window-state/single-instance/dialog/opener plugins, drag/drop normalization, CLI path normalization, Explorer helper, and recovery classification exist. Native resources, licenses, signing, actual installers, clean-machine tests, and the entire Windows matrix are absent. File dialogs have no supported-media filter. Initial command-line event delivery has no buffering/acknowledgement, so it may race the React listener. |
| 11 - composition and command wiring | 75% | Partial | The starter is replaced; routes/features/state/plugins/database/scanner/thumbnail/playback/system commands and shutdown hooks are wired. Runtime playback argument mismatches remain, preference ownership is split, the production playback manager selects a guaranteed-error backend, and no integrated dev/build smoke test has been recorded. |
| 12 - integration QA/release validation | 45% | Incomplete/stale | Rust unit coverage is strong and formatter/check run. The frontend build passes, and npm now runs the frontend suite, exposing one threshold-test disagreement and one Windows test-bootstrap error. Coverage is still concentrated on pure selectors/formatters and the player hook. Shell, full library, home, history, settings, thumbnail behavior, stale-folder recovery, and integration command shapes lack behavioral tests. Three tests are TODO, manual/performance tests are not run, and the dated QA report still says the app is the starter and backend modules do not exist. |

## Delivery phase status

| Product phase | Approx. | Exit status |
| --- | ---: | --- |
| Phase 0 - technical spike | 25% | **Not met.** Test corpus, engine comparison, native render/seek/pause/resize/close proof, codec results, licensing decision, and packaging decision are missing. |
| Phase 1 - application shell | 95% | **Met in code.** Visual/manual accessibility and scaling verification is still needed. |
| Phase 2 - folder browser | 80% | **Mostly implemented.** Real scanning and UI exist, but video metadata, clean-install thumbnails, interaction QA, and preference synchronization remain. |
| Phase 3 - playback | 25% | **Not met.** Production playback always errors; native surface and track support are missing. |
| Phase 4 - persistence/history | 85% | **Mostly implemented in code.** End-to-end close/relaunch proof is blocked by playback and missing Windows smoke tests. |
| Phase 5 - Windows polish | 50% | **Not met.** Configuration is present; native dependencies, produced installers, signing, clean-machine and device/network tests are absent. |
| Phase 6 - beta quality | 20% | **Not met.** No performance profile, crash/error logging, accessibility review, media compatibility matrix, high-DPI/multi-monitor evidence, or validated release artifact. |

## Critical deviations and defects

### P0 - prevents the planned product from working

1. **There is no functioning playback path.** `src-tauri/src/player/mpv.rs` and `vlc.rs` are placeholders. The production manager chooses the libmpv placeholder, while App does not pass a `fallbackSource` and does not choose `new_webview2_fallback()`. Opening any valid video therefore ends in a playback error.

2. **Playback command parameter names disagree across the Tauri boundary.** `src/services/tauriApi.ts` sends:

   - `{ volume }`, while Rust expects `value` for `playback_set_volume`;
   - `{ speed }`, while Rust expects `value` for `playback_set_speed`;
   - `{ trackId }`, while Rust expects `id` for audio/subtitle selection.

   Track wrappers also permit `null`, while the Rust commands require `i32`. These calls will fail argument deserialization even after a native engine is linked.

3. **The planned build tool policy was inconsistent.** The coordination/foundation plan, `package-lock.json`, package scripts, and README used npm while `src-tauri/tauri.conf.json` invoked Bun. This was corrected during the audit follow-up: Tauri now invokes `npm run dev` and `npm run build`.

### P1 - major planned behavior is incomplete or unreliable

1. **Clean-install video thumbnails are not wired.** The default service searches PATH for `ffmpeg` and `ffprobe`; no binaries/resources are present, and the packaged-path constructor is unused.

2. **Video metadata probing is absent.** Scanner results always leave video duration, width, and height unknown. This reduces sorting/card metadata and leaves duration dependent on the unimplemented playback backend.

3. **Library and App can overwrite each other's preferences.** `useLibraryController` owns a second preference copy and saves it directly. App retains an older `settings` object and later writes that whole object when selecting a folder or media, potentially reverting view, density, thumbnail, and sort changes.

4. **Release and integration tests do not protect the cross-language seam.** The current Rust release test fails on the obsolete `choose_folder` expectation but does not check actual argument keys. Frontend release tests mostly scan source text with regular expressions rather than exercise accessible behavior, and their Windows/jsdom bootstrap currently fails before the suite can run.

5. **Windows packaging is configuration-only.** No MSI/NSIS result, native runtime, DLL hash, license record, signing setup, or clean-machine verification exists.

6. **Initial external-file delivery may race startup.** Initial argv is emitted at page-load completion and is not stored or acknowledged. React subscribes in an effect, so there is no guarantee that the first event is observed. Second-instance and drag/drop events occur after startup and are less exposed to this risk.

### P2 - plan deviations and quality debt

1. `metadata_updated` is part of the frozen event contract but has no Rust emitter; scan/thumbnail event subscriptions are exposed but not consumed by the library UI.
2. `open_containing_folder` is implemented but has no user-facing action.
3. The file picker does not filter to supported media extensions.
4. The database does not close an active `play_sessions` row on pause/close; play-count/session reporting can undercount separate opens.
5. Directory-result caching in SQLite and file watching, both named in the product architecture, are absent.
6. Native error-dialog helpers are not implemented; recovery is frontend-only.
7. No crash/error logging facility exists.
8. Rust compiles with extensive unused/dead-code warnings, including adapter seams and re-exports. These are not release blockers but make incomplete paths harder to distinguish from intentional public API.

## Items not implemented

The following planned items have no completed end-to-end implementation or validation:

- native libmpv or libVLC decoding/rendering;
- proven MP4/MKV/AVI/MOV/WebM playback, seek, resize, fullscreen, hardware acceleration, or audio/subtitle discovery;
- audio/subtitle selection UI;
- production HTML/WebView2 fallback wiring;
- video metadata duration/resolution probing;
- bundled FFmpeg/FFprobe or another clean-install thumbnail extractor;
- file watching;
- SQLite directory snapshot caching;
- initial command-line/open-with delivery handshake;
- user-facing Open Containing Folder action;
- native error-dialog fallback;
- code signing;
- playback-engine/codec licensing approval and native dependency record;
- produced and validated MSI/NSIS installers;
- clean Windows 10 and Windows 11 tests;
- media compatibility corpus results;
- UNC/network/removable/access-denied/sleep-wake/crash-relaunch tests;
- high-DPI, multi-monitor, accessibility, and keyboard manual review;
- performance measurements for cached folder open, thousands of entries, thumbnails, persistence lag, controls, memory, and cache growth;
- crash/error logging;
- a full frontend behavioral integration suite.

The product plan's explicitly deferred items - drive-wide indexing, playlists/favorites, subtitle downloading, streaming, Chromecast/DLNA, cloud sync, equalizer, advanced filters, online metadata, and multi-window playback - remain correctly deferred and are not counted as gaps.

## Documentation status

- `docs/spikes/playback-engine-spike.md` is current and accurately states that native rendering is blocked.
- `docs/release/packaging-notes.md` is current as a pending checklist, but it contains no completed native dependency record or clean-machine result.
- `docs/qa/release-validation-2026-08-07.md` is now historical and materially stale: App composition, database, scanner, thumbnails, and command registration have since been implemented. It should not be used as the current release status.
- `docs/qa/README.md` remains directionally correct about how to run checks. An npm test script was added during this audit follow-up, and approved access to the computer's npm installation made the frontend build/test results above reproducible.

## Recommended implementation order

1. Fix and automatically test all TypeScript/Rust command argument shapes; replace the obsolete `choose_folder` release assertion.
2. Fix the Windows/jsdom release-test bootstrap and reconcile the exact 30-second completion-boundary assertion with the Rust/product rule.
3. Complete the native playback spike and select one tested backend before further release polish.
4. Bundle and wire the selected playback runtime plus FFmpeg/thumbnail dependencies with license/hash records.
5. Make App the single settings owner or add an explicit settings-change callback from Library to prevent stale whole-object writes.
6. Add video metadata probing and the missing event/UI integration points.
7. Add behavioral frontend integration coverage, then run the complete Windows/manual/performance matrix and produce signed installer candidates.
