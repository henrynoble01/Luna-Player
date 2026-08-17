# Luna Player native resources

Packaged Windows builds resolve media tools from this directory before falling
back to the developer PATH. The approved layout is:

```text
resources/
  media-tools/
    manifest.json
    ffmpeg.exe
    ffprobe.exe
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

`media-tools/manifest.json` is the machine-readable release record. It must be
`approved` and must contain the exact version/build, x64 proof,
source/provenance, license notices, SHA-256, and transitive dependency records
for both tools. Release startup verifies this manifest and does not fall back to
the developer PATH. The current checkout intentionally keeps the manifest in
`pendingApproval` state because no approved artifacts or redistribution
decision has been supplied yet.

Run the release check after supplying approved artifacts:

```powershell
.\scripts\validate-media-tools.ps1
```

The check runs both binaries by absolute path with an empty `PATH`. Do not add
proprietary codecs, unlicensed media, or private signing material.
