# Native playback compatibility validation

Luna Player uses the matrix in `src-tauri/src/player/compatibility.rs` for the
Windows x64 release run. Each required case must be tested with the approved
`libmpv-2.dll` package and must complete this lifecycle:

1. Open the file and confirm a visible native video frame.
2. Seek to 25%, 50%, and 90%; verify the position settles within one second.
3. Resize the player at 100%, 125%, 150%, and 200% Windows scaling.
4. Enter and leave fullscreen, then pause and resume.
5. Close the player and reopen the same file.
6. Record the playback event log, runtime hash, GPU adapter/API, and result.

Required cases are MP4/H.264/AAC, MP4/HEVC/AAC, MKV/H.264/AAC,
AVI/MPEG-4/MP3, MOV/H.264/AAC, WebM/VP9/Opus, MPEG-TS/H.264/AAC,
M4V/H.264/AAC, 4K HEVC, and an MKV with an external SRT subtitle. Optional
cases document compatibility improvements without blocking the MVP.

## Runtime gate

The DLL is not checked into this repository. A release machine must place the
approved package at `src-tauri/resources/playback/` (or the bundled equivalent)
and record its exact version, source, license, SHA-256, and transitive DLLs in
`docs/release/native-dependency-manifest.md`. The application validates the PE
machine field before loading and rejects non-x64 binaries.

For a developer spike, set `LUNA_PLAYER_LIBMPV` to an absolute path to the
approved `libmpv-2.dll`. Do not use an arbitrary PATH copy for release evidence.

## Evidence record

Use one row per matrix case:

| Case | Runtime SHA-256 | GPU/API | Open/render | Seek | Resize/fullscreen | Close/reopen | Result | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `mp4-h264-aac` |  |  |  |  |  |  |  |  |

An absent runtime is a blocked validation result, not a codec failure.
