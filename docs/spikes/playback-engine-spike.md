# Playback engine spike

Status: native Windows rendering test pending; secure WebView2 fallback wired.

Date: 2026-08-08

This spike is intentionally conservative. The repository does not yet contain
a media corpus or a native playback dependency. The application composition
now owns one playback manager and its command lifecycle. The default native
candidate remains unproven, while a bounded WebView2 fallback can recover from
a native initialization failure.

## Decision criteria

The selected backend must open, seek near the start/middle/end, pause and
resume, report duration, resize, enter/leave fullscreen, close, discover audio
and subtitle tracks, and keep React controls responsive. The same corpus must
be used for WebView2, libmpv, and libVLC. The test must include MP4, MKV, AVI,
MOV, and WebM, plus Unicode and UNC paths and a disconnected drive.

The primary candidate is libmpv because the [mpv manual recommends libmpv for
an application using mpv as a playback backend](https://mpv.io/manual/stable/#embedding-into-other-programs).
The [libmpv2 Rust binding](https://docs.rs/libmpv2/latest/libmpv2/) exposes the
client API and render API needed for the native adapter, but it is not yet in
this repository's manifest by design.

## Implementation delivered in this pass

Owned code now provides:

- `player::PlaybackEngine`, a backend-neutral trait for open, play, pause,
  seek, volume, speed, audio/subtitle track selection, resize, fullscreen,
  state, polling, and close;
- `player::PlaybackManager`, the single state owner with a serialized worker
  thread. Open/probe work runs off the Tauri command thread, and a newer open
  generation invalidates stale work before it can publish a loaded state;
- typed camelCase `PlaybackSnapshot`, `PlaybackEvent`, and structured errors
  using the shared `playback`, `unsupported_media`, `not_found`,
  `access_denied`, `invalid_path`, and `internal` codes. Parameter validation
  uses the shared `playback` code because the frozen command contract has no
  separate `invalid_argument` variant;
- an explicit `webview2-fallback` backend with an app-owned `luna-media://`
  capability URI, expiry, fingerprint revalidation, range responses, and
  revocation on close. It never exposes a filesystem path to React;
- `MpvBackend` and `VlcBackend` adapter seams. They validate the file on the
  worker and return a structured `playback` error until their native runtime
  is linked and tested;
- Tauri commands for the Agent 01 contract:
  `playback_open`, `playback_play`, `playback_pause`, `playback_seek`,
  `playback_set_volume`, `playback_set_speed`, `playback_select_audio_track`,
  `playback_select_subtitle_track`, `playback_close`, and
  `playback_get_state`. Optional `playback_resize` and
  `playback_set_fullscreen` commands cover the surface lifecycle;
- one `playback_event` stream for `loaded`, `playing`, `paused`,
  `timeUpdated`, `buffering`, `ended`, `tracksChanged`, and `error`. Errors
  are also mirrored to `playback_error` for the shared event boundary.
- focused manager tests cover worker serialization, missing/unsupported/
  changed files, volume/speed validation, track selection, repeated
  fullscreen, zero-size teardown, and close after a failed open.

The current Rust library build passes `cargo check`, and the library test run
passes 57 tests. The release-contract suite also passes in the current
checkout. Frontend and packaged Tauri builds still require the unavailable
Node/npm toolchain and approved Windows native artifacts.

The manager closes the backend before a worker exits, makes zero-size resize
calls safe during window teardown, and exposes `shutdown_playback_manager` for
the composition layer. It does not write history or database state.

## Candidate comparison

| Capability | WebView2 / HTML5 baseline | libmpv | libVLC |
| --- | --- | --- | --- |
| Current repository status | Secure compatibility surface wired; Windows WebView2 validation pending | Adapter seam only; no crate or DLL | Adapter seam only; no crate or DLL |
| Native rendering inside/alongside Tauri | Not applicable; rendering stays in the webview | Not tested | Not tested |
| Container/codec result | Not run | Not run | Not run |
| Seek, pause/resume, duration | Not run | Not run | Not run |
| Hardware acceleration | Not run | Not run | Not run |
| Audio/subtitle discovery | Not run | Not run | Not run |
| Packaging/DLL result | WebView2 runtime only, to be verified by Agent 10 | Blocked on x64 libmpv artifact and surface proof | Deferred fallback candidate |
| Licensing result | WebView2/runtime review pending | mpv/libmpv and binding license review pending | libVLC/VLC license review pending |

No row is a pass. The table records the current evidence rather than claiming
codec coverage from an engine's general documentation.

## Windows test protocol

Agent 10 or Agent 12 should run this protocol after the dependency and window
handle seams are wired:

1. Prepare short and long samples in MP4/H.264/AAC, MKV/H.264/AAC, AVI,
   MOV/H.264, and WebM/VP9/Opus. Include a large file, a 4K file, a Unicode
   filename, a path containing spaces, a long path, a UNC path, and a file on a
   removable/disconnected drive.
2. For each engine, open the file, record time-to-first-frame and duration,
   seek to 0%, 50%, and 95%, pause immediately after each seek, resume, set
   volume to zero and nonzero, and set speed to 0.5x, 1x, and 2x.
3. Resize the Tauri window repeatedly, enter and leave fullscreen twice, move
   between monitors at 100%, 125%, 150%, and 200% scaling, then close while an
   open or resize transition is pending.
4. Record audio and subtitle track lists, hardware decoder/renderer choice,
   CPU and memory at idle and after ten minutes, and whether the browser
   controls remain responsive throughout.
5. Repeat open/close at least 25 times, including a failed open between two
   successful opens. Kill/relaunch the app and verify that native DLL loading
   errors are structured and recoverable.

The pass record should include the exact Windows version, architecture, mpv or
VLC build identifier, DLL hashes, GPU/driver, sample hashes, and measurements.
Do not commit the media files.

## Dependency and packaging handoff

Only Agent 01 may change `src-tauri/Cargo.toml`:

- Add the pinned `libmpv2` Rust binding after the Windows toolchain check. The
  current spike target is `libmpv2 = "=6.0.0"`; keep its `libmpv2-sys` version
  in the generated lockfile and do not add a second playback binding unless
  the libmpv rendering test fails.
- Enable the binding's Windows build/link feature only with a reproducible
  x64 libmpv artifact. Keep the dependency behind the `MpvBackend` adapter and
  do not expose `libmpv2` types from commands or contracts.
- Preserve the existing dependency policy: no manifest edits are made in this
  agent's paths, and no fake crate or platform-specific link flag is added as
  a placeholder.

Only Agent 10 may change packaging/configuration:

- Bundle the exact tested x64 `libmpv-2.dll` produced or selected for the
  pinned binding, plus every transitive runtime DLL reported by
  `dumpbin /DEPENDENTS` for that artifact. Keep the x64 import library/build
  files out of the installed application unless the chosen build requires
  them at runtime.
- Verify that the DLLs are beside the application binary or in the approved
  Tauri resource location, have the same architecture as the app, and load on
  a clean Windows 10 and Windows 11 machine without a developer environment.
- Record the actual DLL names and SHA-256 hashes after the first successful
  render test. The name above is the requested libmpv artifact, not a claim
  that an untested download is package-ready.

The licensing review must cover the libmpv2 binding, libmpv/mpv distribution,
FFmpeg/codec components in the selected Windows build, and the installer
redistribution terms. No native engine should be described as production-ready
until that review and the clean-machine DLL test are complete.

## Integration points

The current checkout now has the Agent 11 composition wiring: `mod player;`
and `mod commands;`, one `PlaybackManager::new()` in Tauri state, playback
command registration, and `shutdown_playback_manager` from the application
shutdown hook. The default factory is still the libmpv seam, with the secure
WebView2 fallback factory attached for recovery. `PlaybackManager::new_webview2_fallback()`
remains available for deliberate UI/integration testing.

Agents 04 and 11 should attach the eventual native surface at the player-view
integration point, while keeping controls and typed events in the webview.
The `PlaybackManager::new()` and
`PlaybackManager::new_webview2_fallback()` factories distinguish the native
candidate from the explicit fallback internally, without exposing
engine-specific types or filesystem paths to React. The missing native surface
proof and Windows packaging evidence are the remaining release risks.

## Reproducible current blocker

From the current checkout, `src-tauri/Cargo.toml` contains no libmpv binding or
native runtime. The application entry point is wired, but the default
`MpvBackend` emits an error event with `code: "playback"` for any valid sample;
the manager then attempts the secure WebView2 fallback. There is still no
native surface to resize or inspect. This is reproducible before any codec
comparison can begin and is why libmpv is not selected for release.

**Current exit status: fallback implementation complete; native-rendering and clean-machine release validation remain blocked.**
