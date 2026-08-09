# Agent 08 — Native Playback Spike and Rust Playback Engine

## Objective

Resolve the largest technical risk before the player is treated as complete: choose and implement a native playback path that can open, seek, pause, resize, and close media while React controls remain responsive. Keep the engine behind a Rust abstraction and document the result.

## Owned paths

- `src-tauri/src/player/**`
- `src-tauri/src/commands/playback.rs`
- `docs/spikes/playback-engine-spike.md`

Do not edit `Cargo.toml`, `lib.rs`, `commands/mod.rs`, Windows configuration, database code, thumbnails, or frontend features. Send any required crate/DLL/package change to Agent 01 or Agent 10.

## Spike scope

Compare these paths against the same small media corpus on Windows 10/11:

1. WebView2/HTML5 playback as a UI baseline;
2. libmpv as the first native candidate;
3. libVLC as the fallback candidate.

The spike must record container/codec behavior for MP4, MKV, AVI, MOV, and WebM; seek accuracy; pause/resume; duration reporting; resize/fullscreen; hardware acceleration behavior; subtitle/audio-track discovery; error handling; packaging/DLL requirements; licensing; and whether the native rendering surface can live inside or alongside the Tauri window without blocking the webview.

The recommended first test is libmpv because the product plan specifically calls out mpv's guidance for applications using mpv as a backend. Do not mark it selected until the Windows rendering test passes.

## Rust abstraction

Define a backend-neutral trait or interface under `src-tauri/src/player/` with operations equivalent to:

```text
open(media_reference)
play()
pause()
seek(position_ms)
set_volume(value)
set_speed(value)
select_audio_track(id)
select_subtitle_track(id)
state()
close()
```

Keep engine-specific types inside `mpv.rs`, `vlc.rs`, or equivalent adapters. The command layer must depend on the abstraction, not on a concrete engine. If the native surface cannot be embedded in the first pass, expose a clearly named fallback mode and document the limitation rather than leaking engine details into React.

## Commands and events

Implement the playback commands from Agent 01's service contract:

- `playback_open`
- `playback_play`
- `playback_pause`
- `playback_seek`
- `playback_set_volume`
- `playback_set_speed`
- `playback_close`
- `playback_get_state`

Emit typed `playback_event` payloads for `loaded`, `playing`, `paused`, `timeUpdated`, `buffering`, `ended`, `tracksChanged`, and `error`. Use one state owner and serialize engine callbacks before emitting to the webview. Commands must return structured errors with `playback` or `unsupported_media` codes.

## Lifecycle and responsiveness

- Keep blocking engine initialization and probing off the UI command thread.
- Serialize open/close transitions so a second open cannot leave the first engine attached.
- Stop timers and worker threads on close and application shutdown.
- Do not write playback history or SQLite state here; the UI/composition layer consumes events and calls Agent 09's persistence commands.
- Handle file disappearance between selection and open, access denied, unsupported codec, and engine initialization failure.
- Make resize/fullscreen messages idempotent and safe if the window closes during a transition.

## Validation matrix

At minimum verify short and long MP4/MKV/AVI files, seek near start/middle/end, pause after seeking, volume zero/nonzero, 0.5×/1×/2× speed, repeated open/close, resize, fullscreen, Unicode and UNC paths, and a disconnected drive. Record CPU/memory observations and whether controls remain responsive.

## Handoff

The spike document must end with one of: selected engine with packaging requirements, a blocked native-rendering issue with a reproducible test, or a justified MVP fallback. Report the exact dependency/DLL request to Agent 01/10 and the surface integration point to Agents 04/11.

