# Luna Player implementation remediation QA — 2026-08-08

Status: source remediation pass complete; native/runtime and Windows release gates remain open.

This is the working report for Agent 13 implementation remediation. It does not
replace `release-validation-2026-08-07.md`, which remains historical.

## Environment

| Tool or runtime | Result |
| --- | --- |
| Workspace | `C:\TauriWorks2022\luna-player` |
| Git metadata | Not present in this source snapshot; no Git status or commit can be recorded |
| Node.js | Missing from PATH; version unavailable |
| npm | Missing from PATH; version unavailable |
| Rust | `rustc 1.97.1 (8bab26f4f 2026-07-14)` |
| Cargo | `cargo 1.97.1 (c980f4866 2026-06-30)` |
| MSVC `cl` | Missing from PATH |
| Windows SDK | `10.0.26100.0` |
| WebView2 | `151.0.4129.72` from the installed Edge Update registry entry |
| Tauri CLI | Not runnable because npm/Node.js is missing from PATH |

The missing Node/npm/MSVC tools are environmental blockers for the frontend,
Tauri, and native Windows validation commands. They are not product failures.

## Baseline commands

Commands were run from the workspace root on 2026-08-08.

| Command | Exit code | Result and evidence |
| --- | ---: | --- |
| `npm ci` | Not run | Environmental failure: `npm` is not available in PATH |
| `npm run build` | Not run | Environmental failure: `npm` is not available in PATH |
| `npm test` | Not run | Environmental failure: `npm` is not available in PATH |
| `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` | 0 | Pass |
| `cargo check --manifest-path src-tauri/Cargo.toml` | 0 | Pass with 60 existing unused/dead-code warnings |
| `cargo test --manifest-path src-tauri/Cargo.toml` | 0 | 63 library tests passed; 13 release-contract tests passed |
| `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets` | 0 | Pass with existing unused/dead-code and actionable Clippy warnings |
| `npm run tauri dev` | Not run | Environmental failure: `npm` is not available in PATH |
| `npm run tauri build` | Not run | Environmental failure: `npm` is not available in PATH; MSVC is also unavailable |

The Tauri dev/build commands must be rerun after a Node/npm and MSVC-enabled
Windows developer environment is available.

## Agent 13 source remediation pass

The following audit seams are now implemented and covered in the current
checkout:

- WP-08: initial argv, drag/drop, and single-instance inputs flow through an
  in-process `ExternalOpenBroker`; readiness drains queued requests, request
  IDs de-duplicate frontend delivery, and acknowledgements remove requests.
  Option/value parsing no longer treats values such as `default` as media.
- WP-06: `read_media_metadata` emits `metadata_updated`; lazy thumbnail
  payloads carry `mediaId`, and the library controller consumes metadata and
  thumbnail-ready events without requiring a full folder rescan.
- WP-09: startup, shutdown, and panic markers are written to a bounded,
  rotating app-data log with control-character and path-token redaction.
- WP-10: frontend MVP TODO markers were removed; thumbnail loading/error
  behavior, large-fixture handling, and the exact long-media completion
  boundary are executable test cases.
- Release contracts now cover external-open and thumbnail event serialization,
  including recovery error fields and identity fields.

Validation after the pass:

```text
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check  # exit 0
cargo check --manifest-path src-tauri/Cargo.toml           # exit 0, warnings remain
cargo test --manifest-path src-tauri/Cargo.toml            # exit 0; 63 + 13 tests
```

Frontend validation was rerun with the system toolchain after permission was
granted:

```text
node --version                         # v24.14.0
npm --version                          # 11.9.0
npm run build                          # exit 0
npm test                               # exit 0; 7 files, 30 tests
```

## Initial implementation findings

- WP-00 baseline evidence is recorded in this report.
- WP-01 is the next implementation package: playback IPC argument/return
  contracts, shared fixtures, release-test correction, and frontend test
  bootstrap stabilization.
- The obsolete `choose_folder` assertion is confirmed in
  `src-tauri/tests/release_contracts.rs`; the official frontend dialog flow is
  the current intended contract.
- No native playback, installer, clean-machine, or manual Windows evidence was
  attempted in this baseline because the required external runtimes and tools
  are not present.

## WP-01 implementation progress

The first contract slice is implemented, but WP-01 remains open until the
frontend suite runs in a Node/npm environment and the complete shared golden
fixture set is added.

- `playback_set_volume` and `playback_set_speed` now consume `{ value }`.
- Audio/subtitle selection now consumes `{ id }` with `null` supported on both
  sides; non-positive IDs are rejected by the playback manager.
- Playback control commands now expose `PlaybackSnapshot` returns, and
  `playback_get_state` returns a non-null idle snapshot.
- Public volume is validated and represented as `0–100`; speed is `0.25–4.0`.
- Backend-neutral track fields are present on snapshots/events.
- CamelCase playback event aliases are no longer accepted by the player type
  boundary.
- The completion/resume helper now follows the frozen short-media 95% rule and
  long-media 5% tail clamped to 30–60 seconds.
- The stale `choose_folder` Rust release expectation was removed and replaced
  with executable argument serde coverage.
- The Windows/jsdom release-test root now uses `process.cwd()`.
- A Vitest wrapper test was added for command names, argument keys, nullability,
  and snapshot-returning commands.

### Toolchain rerun after permission approval

Node/npm were subsequently available through the permissioned environment:

- Node.js `v24.14.0`
- npm `11.9.0`
- `npm run build`: exit 0; TypeScript and Vite completed successfully.
- `npm test`: exit 0 in that permissioned environment; 6 files passed and 27
  tests passed before this remediation pass. The three TODO markers have since
  been replaced with executable test cases.

The earlier frontend environmental blocker is resolved. The three remaining
TODOs are still open MVP coverage items under WP-10.

## Audit traceability matrix

| Audit finding | Work package(s) | Required closure evidence | Status |
| --- | --- | --- | --- |
| P0: no functioning playback path | WP-02, WP-03 | selected-engine spike, first-frame/seek/close evidence, native integration tests | Open |
| P0: playback parameter name/null mismatch | WP-01 | shared golden IPC tests in TypeScript and Rust | Open |
| Build tool policy previously inconsistent | WP-01 | config regression test and successful npm Tauri build | Open |
| P1: clean-install thumbnails depend on PATH | WP-05, WP-11 | clean-PATH automated test and clean-machine installer test | Open |
| P1: video duration/resolution absent | WP-05, WP-06 | FFprobe fixture tests and rendered metadata evidence | Open |
| P1: preference copies overwrite each other | WP-07 | controlled ownership and delayed-write race tests | Open |
| P1: release tests do not protect IPC seam | WP-01, WP-10 | executable wrapper/serde tests; no seam-only regex dependency | Open |
| P1: Windows packaging is config-only | WP-11, WP-12 | MSI/NSIS artifacts, hashes, install records, signatures | Open |
| P1: initial external-file event can race listener | WP-08 | queue/drain/ack tests and initial argv manual result | Source pass; manual open |
| Plan 01: frontend single-instance package expectation is unresolved | WP-08 | pinned-plugin API decision and executable second-instance tests | Open |
| P2: `metadata_updated` has no emitter | WP-06 | Rust emitter and library subscription wiring | Source pass; frontend rerun pending |
| P2: scan/thumbnail events not consumed | WP-06 | Library subscription behavior tests | Source pass; frontend rerun pending |
| P2: Open Containing Folder has no UI | WP-04, WP-08 | accessible user action and command invocation test | Open |
| P2: picker lacks supported-media filter | WP-08 | dialog option test/manual picker evidence | Open |
| P2: active sessions remain open | WP-04 | lifecycle repository/integration tests | Pass |
| P2: SQLite directory cache absent | WP-06 | migration/cache tests and cached-open measurement | Open |
| P2: file watching absent | WP-06 | watcher lifecycle/invalidation tests and drive/network evidence | Open |
| P2: native error-dialog fallback absent | WP-09 | fatal-error classification and manual startup-failure evidence | Open |
| P2: crash/error logging absent | WP-09 | bounded log, redaction, and crash-marker evidence | Source/test pass; native crash review open |
| P2: extensive Rust dead-code warnings | WP-12 | clean check/Clippy output or narrowly documented allowances | Open |
| Native decoding/rendering not implemented | WP-02, WP-03 | Windows playback matrix | Open |
| Codec/seek/resize/fullscreen/hardware acceleration unproven | WP-02, WP-12 | corpus and hardware matrix | Open |
| Audio/subtitle UI absent | WP-01, WP-03, WP-04 | track contract, UI tests, engine matrix | Open |
| Production HTML/WebView2 fallback absent | WP-03 | token/protocol security and media-range tests | Open |
| Bundled FFmpeg/FFprobe absent | WP-05, WP-11 | resource manifest and clean-machine evidence | Open |
| External-open handshake absent | WP-08 | ready/drain/ack integration tests | Pass in Rust; Windows entry-point manual open |
| Code signing absent | WP-11 | Windows signature verification or explicit external blocker | Open |
| Engine/codec licensing approval absent | WP-02, WP-05, WP-11 | approved license/dependency record | Open |
| Produced/validated installers absent | WP-11, WP-12 | MSI/NSIS artifact and install/uninstall results | Open |
| Clean Windows 10/11 testing absent | WP-12 | completed OS matrix | Open |
| Compatibility/path/device/recovery matrix absent | WP-12 | completed media and Windows matrix | Open |
| High-DPI/multi-monitor/accessibility review absent | WP-02, WP-12 | recorded scaling/display/a11y results | Open |
| Performance measurements absent | WP-06, WP-12 | reproducible measurements against product targets | Open |
| Full frontend behavioral suite absent | WP-10 | passing accessible behavior suite with no MVP TODOs | Open |
| QA report is stale | WP-00, WP-12 | new dated QA report and historical marker on old report | Open |

## WP-00 handoff

1. Work package: WP-00 — Baseline and audit traceability.
2. Status: Baseline complete; closure remains pending implementation evidence.
3. Files changed: `docs/qa/implementation-remediation-2026-08-08.md`.
4. Contracts/commands/events/migrations: none changed.
5. Automated validation: Rust formatting passed; Rust check passed with
   warnings; Rust tests reproduced the known 10-pass/1-fail release-contract
   result; Clippy exited 0 with warnings. Frontend/Tauri commands are blocked
   by missing Node/npm and MSVC tools.
6. Manual validation: none; no Windows media corpus or clean-machine
   environment was available.
7. Evidence updated: this dated QA report; historical QA report was not
   modified.
8. External dependencies/licenses/binaries/hashes: none obtained.
9. Risks/blockers: Node/npm, MSVC, native playback runtime, FFmpeg/FFprobe,
   signing material, clean Windows environments, and media corpus remain
   outstanding.
10. Next unblocked package: WP-01 contract and automated-test stabilization;
    it can proceed on source and Rust tests while the frontend toolchain blocker
    is separately resolved.
