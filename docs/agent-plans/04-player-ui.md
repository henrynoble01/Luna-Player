# Agent 04 — Player UI and Playback Interaction Layer

## Objective

Build the dedicated player view and controls against the typed playback service/events. The interface must support play/pause, seek, volume/mute, fullscreen, speed, skip controls, next/previous, title/path, keyboard controls, and the resume prompt. Keep the rendering surface behind an abstraction so the browser video element remains a development fallback rather than the product architecture.

## Owned paths

- `src/features/player/**`

Do not edit app composition, shared services/types, Rust playback code, shell components, or package manifests. Use the playback command/event names from Agent 01.

## Suggested files

- `PlayerView.tsx`: route-level composition;
- `PlaybackSurface.tsx`: surface contract and loading/error state;
- `HtmlVideoFallback.tsx`: explicitly marked development fallback only;
- `PlayerControls.tsx`, `TransportControls.tsx`, `VolumeControl.tsx`, `PlaybackSpeedMenu.tsx`;
- `SeekBar.tsx`, `PlayerHeader.tsx`, `PlayerQueue.tsx`;
- `ResumePrompt.tsx`;
- `usePlaybackController.ts`: subscriptions, optimistic controls, debounced persistence;
- `usePlayerKeyboardShortcuts.ts`: keyboard map and focus guards;
- `playerFormatters.ts`: duration, percentage, and path display helpers.

## Surface contract

`PlaybackSurface` should receive a media identity and callbacks/state, not an arbitrary filesystem URL. The native implementation can be supplied later by the Rust/Tauri layer. The fallback may accept a controlled safe source only for the technical spike and must be easy to remove behind one component boundary.

The view must render a dark surface even before a native frame is attached. Keep controls responsive while the surface reports loading, buffering, or an error.

## Behavior

- On open, query `getResumeState(mediaId)` and show `Resume` plus `Start Over` only when the saved position is greater than roughly 10 seconds and the item is not already completed.
- If the state is near the end (final 30–60 seconds or about 95%, whichever completion policy the persistence contract returns), treat it as completed and start from zero on the next open.
- Subscribe to `playback_event` and update the rendered position/duration without rerendering the entire app on every tick.
- Save position every 2–5 seconds while playing, immediately after pause/seek, on ended, and on close. Debounce calls to `savePlaybackState`; never write on every animation frame.
- Keep volume in a 0–100 range, retain the previous nonzero volume for unmute, and expose a mute button with an accessible label.
- Support skip backward/forward by 5 or 10 seconds; choose one default and expose it in the control label.
- Support speed values such as 0.5×, 0.75×, 1×, 1.25×, 1.5×, and 2×.
- Use the Tauri window API for fullscreen and gracefully handle failure or an already-fullscreen window.
- Next/previous operate on the ordered queue supplied by the parent. Disable controls at queue boundaries and keep the current item visible.
- Display the file name as the title and the parent folder path as secondary text, truncating only visually while preserving the accessible full value.
- Handle `playback_error` with an actionable message and a close/back action; do not silently fall back to an unsupported file.

## Keyboard map

Implement and document:

- Space: play/pause when focus is not in a text input;
- Left/Right: seek backward/forward;
- Up/Down: volume;
- `M`: mute;
- `F`: fullscreen;
- `[`/`]`: previous/next;
- `Esc`: leave fullscreen or return to the prior route according to parent callback.

Do not hijack keyboard events while typing in search, text fields, selects, or dialogs. Buttons and sliders must remain operable with normal tab/Enter behavior.

## Validation

Use mocked playback event streams to test loading, playing, paused, buffering, ended, and error states. Verify resume prompt thresholds, debounced saves, keyboard focus guards, and queue boundary behavior. Agent 12 owns repository-level test configuration and cross-feature test files.

## Handoff

Report the `PlayerView` props, the expected event payloads, the native-surface insertion point, and any playback command that still requires Agent 08 or Agent 11 wiring.

