# Luna Player native resources

Packaged Windows builds resolve media tools from this directory before falling
back to the developer PATH. The approved layout is:

```text
resources/
  media-tools/
    manifest.json
    ffmpeg.lock.json
    dependency-versions.json
    ffmpeg.exe
    ffprobe.exe
    libmpv-2.dll              # playback engine using the same FFmpeg DLLs
    native-runtime.json      # engine and dependency hashes
    av*.dll, sw*.dll         # shared FFmpeg libraries, listed in the pin
    luna-support-1.dll       # shared font, XML, compression, TLS and disc libraries
    licenses/
      <approved license notices named by manifest.json>
  playback/
    libmpv.lock.json          # committed pin
    licenses/
      libmpv.NOTICE.txt       # generated, git-ignored
```

## Native playback runtime (libmpv)

`libmpv-2.dll` is **not committed**. It is provisioned together with its matching
FFmpeg DLLs into `media-tools` by:

```powershell
npm run runtime:libmpv
```

The schema-2 `playback/libmpv.lock.json` delegates to the schema-3 shared package
pin in `media-tools/ffmpeg.lock.json`. Provisioning verifies archive/file hashes
and x64 PE headers. `NativeRuntimeLocator` validates the engine and every shared
DLL against `native-runtime.json`; the Windows loader resolves dependencies
beside the engine. Re-running is a fast no-op once all installed hashes match.

Update both native components together using the pinned Docker recipes and
compatibility checks in `scripts/media-tools/README.md`, then record a new
package. `runtime:libmpv:update` rejects an independent update of this shared
package. CI and packaging use `runtime:libmpv:frozen` and checksum verification.

`npm run tauri:build` chains the frozen provisioning step ahead of bundling and
sets `LUNA_REQUIRE_LIBMPV=1`, which promotes the `build.rs` check from a
warning to a hard error. Without the runtime, playback silently degrades to the
WebView2 backend, which cannot demux Matroska or decode AC-3.

libmpv's source is **GPL-2.0-or-later**; the combined runtime is distributed
under **GPL-3.0-or-later**. `playback/licenses/libmpv.NOTICE.txt` records source
and binary hashes, and `media-tools/licenses` contains the dependency notices.

## FFmpeg and FFprobe

`media-tools/ffmpeg.lock.json` pins the Luna core Windows x64 FFmpeg shared
package, both tools, libmpv, their runtime DLLs and notices. It also pins the build
recipe and source/compiler lock. The core keeps input decoding, metadata and
thumbnail support, hardware playback, audio controls and screenshots; video
export, capture devices and unused effects belong to
an optional future editing package.

FFmpeg is built with link-time optimization and linker garbage collection.
Repeated supporting libraries are consolidated into `luna-support-1.dll`
without changing their upstream feature configuration. The support recipe,
original archive hashes and required exported interface are recorded with the
package's provenance. All native DLLs live beside the tools and playback engine.

Provision with `npm run runtime:media-tools`. Verified installed files or a
cached archive are reused. A prebuilt archive can be supplied with
`scripts/windows/Get-MediaTools.ps1 -ArchivePath <archive>`. Otherwise the pinned
source is rebuilt using Docker, which is a build dependency only. See
`scripts/media-tools/README.md`. Downloads and extraction are cached under
`src-tauri/target`; executables and DLLs are git-ignored. The manifest, pin,
notices and dependency inventory are tracked.

`npm run tauri:build` provisions both this package and libmpv. Tauri's
`beforeBundleCommand` then runs the release media-tool validator, including for
direct `tauri build` and `tauri bundle` invocations. Missing, changed, or
unapproved media tools stop installer creation.

`media-tools/manifest.json` records the approved version/build, x64 target,
source provenance, notices, SHA-256, and dependency groups. Its `runtimeFiles`
list makes release startup verify every shared DLL as well as the executables.
`licenses/FFmpeg.BUILD.txt` and `dependency-versions.json` record the binary
configuration, core library versions and pinned package provenance. Release startup verifies this manifest and
never falls back to the developer PATH. The loader accepts the installed
`<executable directory>/resources/media-tools/` layout as well as a directly
supplied resource directory.

Run the same release check independently:

```powershell
.\scripts\validate-media-tools.ps1 -Release
```

The check runs both binaries by absolute path with an empty `PATH`. Do not add
proprietary codecs, unlicensed media, or private signing material.

Core manifests declare `"profile": "core"`. Future editor packages declare
`"profile": "editor"`, live in their own versioned directory under application
data, and are resolved explicitly with `MediaTools::from_editing_package`.
Editor resolution validates the complete package and never falls back to the
core runtime. Optional editor downloads/UI are not part of the player package.

## Installer compression

Release Rust binaries use link-time optimization, one code-generation unit,
size-oriented optimization, and stripped debug information. Panic unwinding is
retained. The media-tool validator is an explicit Cargo example target, invoked
by the release hook; it is not an application binary and is not bundled.

`windows/installer.nsi` preserves Tauri CLI 2.11.3's installer behavior and sets
the solid LZMA dictionary to 128 MiB before any plugin data is compressed. This
reduces the EXE download without changing installed files; decompression uses
approximately 128 MiB of dictionary memory. Keep the template aligned with the
CLI when upgrading it. The normal installer hook runs too late to set this.
