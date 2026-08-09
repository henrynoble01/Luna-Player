# HISTORICAL — Luna Player Release Validation — 2026-08-07

This report is retained as historical evidence. Do not use it as the current
release status; see `release-validation-2026-08-08.md` for the current
checkpoint.

## Recommendation

**Blocked by reproducible implementation gaps.** Feature modules and service
contracts have started landing, but the application composition root and Rust
command registration are still the default starter. Database/scanner/thumbnail
and native playback implementations are not yet wired into the release app.

Production owners: Agents 02–11, coordinated by Agent 00. Agent 12 owns the
failing QA contracts and this report; Agent 12 does not modify production code.

## Automated baseline

| Check | Result | Exact command / evidence | Owner for failure |
|---|---|---|---|
| Frontend production build | Blocked by environment | `npm run build` → `npm` is not recognized in the validation shell | Agent 01 / Agent 11 |
| Vitest + jsdom + RTL | Blocked by environment | `npx --no-install vitest run --config vitest.config.ts` → `npx` is not recognized; dependencies are declared but not installed in `node_modules` | Agent 01 |
| Rust formatting | Fail | `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` reports pre-existing diffs in `src-tauri/src/library/models.rs` and `src-tauri/src/player/types.rs`; Agent 12's test file passes standalone `rustfmt --check` | Agent 06–09 |
| Rust check | Blocked by environment | `cargo check --manifest-path src-tauri/Cargo.toml` cannot reach crates.io to download `chrono` | Agent 01 |
| Rust integration tests | Blocked by environment; contract blockers remain | `cargo test --manifest-path src-tauri/Cargo.toml --offline` → cached `tauri` package is unavailable; the release contract also expects commands/modules not registered in `src-tauri/src/lib.rs` | Agent 06–09 |
| Tauri release build | Blocked by environment/config | `npm run tauri build`; Tauri config still invokes `npm run ...` | Agent 01 / Agent 10 |

The `tests/frontend/release-contracts.test.ts` suite is designed to fail until
the remaining composition and release surfaces exist. Its failures are release
blockers, not flaky test results. The selector/formatter suites and helper suite
cover the production pure logic that is currently available.

### Known contract failures to resolve

| Test | Reproduction / expected result | Production owner |
|---|---|---|
| `tests/frontend/library-selectors.test.ts > puts unknown duration values last in descending sorts` | The current descending comparator reverses the “unknown values last” sentinel, so a `null` duration sorts before a known duration. | Agent 03 |
| `tests/frontend/release-contracts.test.ts > has an application composition root instead of the starter greeting` | `src/App.tsx` still renders “Welcome to Tauri + React” and the greeting form. | Agent 11 |
| `tests/frontend/release-contracts.test.ts > has shell navigation with active route semantics` | No shell/router composition is mounted from `src/App.tsx`. | Agent 02 / 11 |
| `src-tauri/tests/release_contracts.rs > app_registers_library_playback_history_and_settings_commands` | `src-tauri/src/lib.rs` registers only `greet`; typed library/playback/history/settings commands are absent. | Agent 06–11 |
| `src-tauri/tests/release_contracts.rs > app_has_database_and_playback_modules` | The support types exist, but the production composition does not declare database/library/player modules or handlers. | Agent 06–09 / 11 |

## Release checklist

| Requirement | Status | Evidence / blocker |
|---|---|---|
| `npm run build` succeeds | Not verified | The validation shell has no npm runtime. |
| Rust format/check/tests succeed | Blocked | Formatting has pre-existing production diffs and Cargo cannot fetch uncached dependencies. |
| Tauri dev and release builds launch | Blocked | No integrated app artifact; `before*Command` uses unavailable `npm`. |
| CSP is non-null and functionality works | Partial pass | CSP is now restrictive in `src-tauri/tauri.conf.json`; runtime functionality is unverified. |
| Clean-profile migrations run | Fail | No database/migration module is present; Agent 09 owns this. |
| Native engine dependencies are npmdled/licensed | Fail | `src-tauri/resources/README.md` is documentation only; no engine DLL/license record exists; Agent 08/10 own this. |
| Installer works on a clean Windows machine | Not Run | MSI/NSIS targets are configured, but no validated artifact exists; Agent 10 owns this. |
| No starter logos/greeting remain | Fail | `src/App.tsx` is the starter screen and references Vite/Tauri/React logos; Agent 02/11 own this. |
| Known limitations documented and assigned | Pass (initial) | This report assigns each current blocker. |

## Windows manual matrix

No Windows application artifact is available for execution yet. Every row is
**Not Run** until a release build exists. The release owner must attach evidence
and an issue ID before changing a row to Pass.

| Area | Windows 10 x64 | Windows 11 x64 | Owner |
|---|---|---|---|
| MP4, MKV, AVI, MOV, WebM, unsupported media | Not Run | Not Run | Agent 08 |
| Short, long, large, 4K, large-file playback | Not Run | Not Run | Agent 08 |
| Unicode names, spaces, long paths | Not Run | Not Run | Agent 06/10 |
| UNC shares, latency, access denied | Not Run | Not Run | Agent 06/10 |
| Removable/disconnected drive and recovery | Not Run | Not Run | Agent 06/10 |
| External subtitles | Not Run | Not Run | Agent 08 |
| Sleep/wake, crash/relaunch, window restore | Not Run | Not Run | Agent 10/11 |
| Fullscreen, multi-monitor, 100/125/150/200% scaling | Not Run | Not Run | Agent 04/10 |
| Explorer Open With, drag/drop, CLI open, second instance | Not Run | Not Run | Agent 10 |
| Clean MSI/NSIS install, uninstall, native DLL loading | Not Run | Not Run | Agent 10 |

## Performance checks

Not Run. Once the browser and backend exist, record cold and cached folder-open
latency, interaction latency with the 2,500-item fixture, thumbnail request
impact, playback-save lag, control responsiveness, and memory/cache growth over
a 30-minute browsing session. Use a checked-in fixture manifest and external
media corpus path; do not commit media binaries.

## Required follow-up before beta

1. Replace the starter UI and add the typed service/event boundaries.
2. Add Rust scanning, metadata, thumbnail, playback, database, and settings
   implementations covered by the contract tests.
3. Add Vitest/jsdom/RTL dependencies through the owning manifest change, then
   replace each release contract with accessible-role behavioral tests.
4. Fix CSP and Tauri `beforeDevCommand`/`beforeBuildCommand`, produce MSI/NSIS,
   and execute the complete Windows matrix on a clean machine.
