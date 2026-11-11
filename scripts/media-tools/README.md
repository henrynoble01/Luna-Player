# Core and optional editing tools

The installed player uses `resources/media-tools` for native playback, metadata
and thumbnails. libmpv, FFmpeg and FFprobe share one matching set of six FFmpeg
DLLs. Windows loads these dependencies from the engine's own directory.

Revision 2 also consolidates repeated font, XML, compression, TLS and disc
libraries into `luna-support-1.dll`. `build-shared-support.sh` links unchanged
archives from the pinned compiler image. `shared-support.def` pins every entry
point imported by the player and media tools; explicit linker roots retain
these interfaces and their complete implementation/callback graphs. Unreferenced
archive members and conflicting Windows version-resource objects are omitted. The original
archive hashes and export-table hash are recorded in the dependency inventory.
When updating native sources, audit the complete consumer import tables and
refresh the export pin if they need additional APIs. Missing imported symbols
fail linking or Windows loading; compatibility tests gate the recorded package.
FFmpeg uses LTO and function/data sections with linker garbage collection;
all codec, demuxer, filter and hardware selections from revision 1 are retained.

## Shared player build

`shared-build.lock.json` pins the source archives, ANGLE headers and compiler
image. `build-shared-ffmpeg.sh` retains the core input support and adds the
hardware decoders, audio filters, deinterlacing and screenshot output required
by playback. Two checksum-pinned upstream DVD-Audio patches retain the decoder
and demuxing support present in the previous standalone player. The mpv recipe
also supplies Vulkan surface entry points through the image's driver dispatcher
and pins compatible ANGLE headers. `build-shared-mpv.sh` builds the pinned mpv revision against those
DLLs while retaining its scripting, subtitle, disc, archive and GPU support.

```powershell
.\scripts\windows\Build-SharedMediaRuntime.ps1
node scripts/windows/Test-CoreMediaTools.mjs <previous-bin> src-tauri/target/shared-runtime/build/prefix/bin <fixtures> shared-player
python scripts/windows/Test-SharedPlayback.py src-tauri/target/shared-runtime/build/prefix/bin/libmpv-2.dll --baseline <baseline-capabilities.json> --fixtures <fixtures> --require-shared --gpu --output <result.json>
node scripts/media-tools/record-shared-package.mjs src-tauri/target/shared-runtime/build/prefix <new-package.zip>
.\scripts\windows\Get-MediaTools.ps1 -ArchivePath <new-package.zip>
.\scripts\windows\Get-LibmpvRuntime.ps1 -Frozen
```

Record a new package only after compatibility checks pass. The schema-3 media
lock pins both native recipes, the source lock and every shipped binary/notice.
The schema-2 libmpv lock delegates provisioning to that atomic package;
independently updating libmpv is rejected. The previous standalone engine is
backed up outside resources so installers contain no duplicate engine.

The shared support recipe is pinned alongside the FFmpeg and mpv recipes.
For a new optimization experiment, use a fresh `-OutputDirectory` and retain
the previous package as a baseline. `Test-NativeMediaPerformance.py` compares
interleaved decode/thumbnail runs with an empty PATH; `Test-SharedPlayback.py`
also checks the support DLL's loaded path and produces subtitle screenshots
for visual comparison. Accept the package only after compatibility and
performance checks pass, then rebuild and extract both installers.

## Earlier metadata-only core build

`core-build.lock.json` pins FFmpeg source and the BtbN compiler/dependency image
by SHA-256. `build-core.sh` retains native and external input decoders, parsers
and file demuxers, while disabling capture devices, export encoders and muxers,
and unused effects. Rawvideo output, scaling, format conversion and orientation
filters remain enabled. The compatibility script compares decoded codec IDs
and file demuxers with the previous full package before testing real media.

```powershell
.\scripts\windows\Build-CoreMediaTools.ps1
node scripts/windows/Test-CoreMediaTools.mjs <previous-full-bin> src-tauri/target/core-package/build/prefix/bin <test-artifacts>
```

Docker is only needed when rebuilding the native tools. It is never part of
the application. `Get-MediaTools.ps1` reuses checksum-verified installed tools
or a cached core archive; `-ArchivePath` accepts a previously built archive.
If neither is available, provisioning rebuilds the pinned source and verifies
the resulting files against `resources/media-tools/ffmpeg.lock.json`.

The build output includes the exact configuration, compiler version and image
dependency versions. Keep the archive, source reference, notices and package
manifest with a release. Updating source, builder or build options requires
regenerating the package pin and rerunning compatibility checks.

## Adding the editor later

Create a separate FFmpeg build profile with the editor's required encoders,
muxers and filters. Package its executables and complete matching DLL set
together. Give its manifest `"profile": "editor"`; the core manifest uses
`"profile": "core"`. All existing version, source, license and hash fields
remain mandatory. No editor binaries or editor UI are shipped in the core.

The future editor module should install its runtime under the application's
data directory, for example `media-packages/editor/<package-version>/`.
Authenticate the archive against a trusted release descriptor, stage and
verify it, then switch the active version only after validation succeeds.
Retain the preceding version for rollback and allow an offline archive import.

Pass that exact package directory to `MediaTools::from_editing_package`.
This entry point verifies all payload hashes and rejects core manifests,
missing packages and paths escaping the selected directory. Launch editing
jobs as separate FFmpeg processes with these absolute executable paths.
Keep the package's DLLs beside its executables; never replace the core DLLs or
add either package to the global PATH. Playback and thumbnails continue using
the core tools, even when an editor package is missing, updated or removed.

Runtime download, installation UI and export features belong to the future
editor module; this change prepares package identity and isolated resolution.
