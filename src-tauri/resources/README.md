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
    av*.dll, sw*.dll         # shared FFmpeg libraries, listed in the pin
    licenses/
      <approved license notices named by manifest.json>
  playback/
    libmpv.lock.json          # committed pin
    libmpv-2.dll              # provisioned, git-ignored
    native-runtime.json       # generated, git-ignored
    licenses/
      libmpv.NOTICE.txt       # generated, git-ignored
```

## Native playback runtime (libmpv)

`libmpv-2.dll` is ~114 MB extracted and is **not committed**. It is fetched
from a pinned upstream release by:

```powershell
npm run runtime:libmpv
```

The script downloads the asset pinned in `playback/libmpv.lock.json`, verifies
the archive SHA-256 against the pin, checks the PE machine field is x64,
installs the DLL, and generates the `native-runtime.json` that
`NativeRuntimeLocator` validates at startup. Re-running is a fast no-op once
the installed hash matches.

To move to a newer upstream build, run `npm run runtime:libmpv:update` and
commit the resulting `libmpv.lock.json`. CI and packaging use
`npm run runtime:libmpv:frozen`, which refuses to resolve anything beyond the
pin, so an unpinned lockfile or a changed upstream artifact fails the build.

`npm run tauri:build` chains the frozen provisioning step ahead of bundling and
sets `LUNA_REQUIRE_LIBMPV=1`, which promotes the `build.rs` check from a
warning to a hard error. Without the runtime, playback silently degrades to the
WebView2 backend, which cannot demux Matroska or decode AC-3.

libmpv is redistributed under **GPL-2.0-or-later**; the generated
`licenses/libmpv.NOTICE.txt` records the exact release, hashes, and the
corresponding-source locations.

## FFmpeg and FFprobe

`media-tools/ffmpeg.lock.json` pins the BtbN Windows x64 FFmpeg 9.0 GPL shared
archive and the hashes of both tools, all seven runtime DLLs, and the license.
Provision it with `npm run runtime:media-tools`. Downloads and extraction are
cached under `src-tauri/target/media-tools-provision/`; the executables and DLLs are
git-ignored. The manifest, pin, notices, and dependency inventory are tracked.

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
