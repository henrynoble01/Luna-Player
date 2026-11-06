# Luna Player

Luna Player is a local-first Windows media library built with React, Vite, and Tauri.

## Prerequisites

- Node.js 20+ and npm
- Rust stable with the Windows desktop target
- Tauri 2 system prerequisites, including WebView2 on Windows

Install JavaScript dependencies with:

```text
npm install
```

## Development and builds

```text
npm run dev
npm run build
npm run tauri dev
npm run tauri build
```

For a complete Windows installer, use `npm run tauri:build`. This provisions the
pinned libmpv, FFmpeg, and FFprobe packages, verifies the media tools with an
empty PATH, and builds MSI and NSIS installers. `npm run runtime:media-tools`
can provision FFmpeg/FFprobe independently. Version pins and license/source
records are in `src-tauri/resources/`; downloaded binaries stay out of Git.

The Rust crate lives in `src-tauri/`; run Rust checks from that directory:

```text
cargo fmt --check
cargo check
cargo test
```

Native playback uses the Windows x64 libmpv backend with a native child
rendering surface, D3D11 GPU output, typed seek/resize/fullscreen controls, and
track discovery. The approved DLL package is intentionally not checked into
source control; release packaging must provide it under
`src-tauri/resources/playback/` with `native-runtime.json`. If it is absent,
the app uses the bounded WebView2 compatibility fallback and reports that
status in the player.

Implementation plans and agent ownership boundaries are in `docs/agent-plans/`.
