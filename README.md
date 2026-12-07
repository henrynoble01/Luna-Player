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
empty PATH, and builds MSI and NSIS installers. A successful local build
increments the patch version in `src-tauri/tauri.conf.json` and writes both
installers under `src-tauri/target/release/bundle`. Luna keeps its existing
install identity and data directory, so a newer installer of the same type
upgrades the app with its existing settings and history.
Tauri keeps its WiX and NSIS build-tool cache under `src-tauri/target/.tauri`.

To rebuild the current version, run `npm run tauri:build -- -UseCommittedVersion`.
`npm run runtime:media-tools` can provision FFmpeg/FFprobe independently.
Version pins and license/source
records are in `src-tauri/resources/`; downloaded binaries stay out of Git.

### GitHub installer downloads

1. Publish a prerelease named `windows-media-runtime` in the repository and
   attach the exact ZIP named in `src-tauri/resources/media-tools/ffmpeg.lock.json`.
   A local provisioned copy is normally cached in
   `src-tauri/target/media-tools-provision`. Add the matching archive when the
   runtime pin changes. The workflow checks its SHA-256 before use.
2. Commit the version from `src-tauri/tauri.conf.json` and push it. Run
   **Actions → Windows installers → Run workflow**, or push a matching tag
   such as `v0.1.2`.
3. Download the MSI, NSIS installer, checksums, and build metadata from the
   successful run's **Artifacts** section. To share them through **Releases**,
   attach those files to a draft release for the matching tag and publish it.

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
