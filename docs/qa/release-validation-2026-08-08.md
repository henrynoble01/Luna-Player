# Luna Player release validation — 2026-08-08

Status: implementation checkpoint; not a release recommendation.

## Automated evidence

| Check | Result | Evidence |
| --- | --- | --- |
| Rust format check | PASS | `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` |
| Rust library/release tests | PASS | 63 library tests, 13 release-contract tests |
| Rust check | PASS with warnings | `cargo check --manifest-path src-tauri/Cargo.toml` |
| Frontend build/tests | PASS | `npm run build`; `npm test` — 7 files and 30 tests passed |
| Tauri MSI/NSIS build | BLOCKED | Node/npm and approved native binaries are unavailable |

## Implemented in this checkpoint

- Native-open failure can transition only to the explicit WebView2 fallback.
- Fallback media uses expiring opaque tokens, fingerprint revalidation,
  byte-range responses, and close/replacement revocation.
- Metadata and thumbnail workers resolve FFmpeg/FFprobe from bundled resources.
- Playback saves carry an explicit lifecycle, so pause/close/end terminate an
  active session and resume starts a new one.
- `App` owns settings reads/writes; library and settings views no longer call
  preference commands directly. Writes are serialized against the latest
  in-memory state.
- Initial external-open requests use a queued ready/drain/ack broker with
  monotonic IDs and option/value-aware argument parsing.
- Metadata and lazy thumbnail completion events are emitted and consumed by the
  library controller; thumbnail payloads include the media identity.
- Startup, shutdown, and panic markers use a bounded rotating app-data log with
  path/control-text redaction.
- Frontend production build and Vitest suite pass with Node.js `v24.14.0` and
  npm `11.9.0`.

## Manual release gates

Not run here: native first-frame/seek tests, GPU and scaling matrix, clean
Windows 10/11 MSI and NSIS install/upgrade/uninstall, Explorer Open With,
drag/drop/second launch, accessibility, performance measurements, signatures,
and final licensing review. These remain release blockers until a Windows x64
machine with approved artifacts is available.
