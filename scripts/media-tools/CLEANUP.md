# Distribution build cleanup

This procedure removes generated distribution-build files without removing Luna's
source, current installers or provisioned playback runtime. Run it after native
builds, packaging and release validation have finished.

## Cleanup performed on 9 November 2026

- Removed **10,083,772,977 bytes (10.08 GB)** of generated project files: old native
  build trees, superseded packages, extraction directories, optimization backups,
  compression experiments, Rust debug/release compilation caches and installer
  tool/staging caches.
- Removed the unused, digest-pinned FFmpeg Docker image:
  `ghcr.io/btbn/ffmpeg-builds/win64-gpl@sha256:5bba0b6c56813c2be53dbe5179a58944d6ccb7c12df9b585c985f8088db57734`.
- Kept all **102 unrelated Docker cache records**, reported as **20.42 GB**. Their
  creation dates were January/February 2026 and their descriptions identified
  Python/CAD builds. Their IDs were compared before and after cleanup.
- Waited for an active release build and installer packaging to finish before
  deleting compiler outputs. No build processes were killed.
- Archived 606 small evidence files and reproduction helpers before deletion,
  checking SHA-256 hashes of the copies. The audit occupies about 9.46 MB.
- Verified retained installer hashes, every pinned native-runtime file, and the
  approved runtime ZIP after cleanup. The release media-tools validator passed.
- Stopped idle Docker Desktop after confirming there were no running containers.
  No Docker/WSL processes remained at the final check; Windows reported 15.04 GB
  of free RAM.

The recorded cleanup snapshot reported approximately **302.03 GB free before**, **311.76 GB after
project cleanup**, and **325.93 GB after Docker shutdown**: an observed increase
of **23.90 GB**. Docker's virtual disk automatically shrank from 38.45 GB to
23.83 GB during shutdown; no manual disk compaction was performed. Observed
free-space changes differ from summed file lengths because of hard links,
filesystem allocation, previously freed virtual-disk blocks and concurrent system
activity. Docker image sizes are not added again to this measured recovery.

Detailed records, relative to the repository root:

- `artifacts/distribution-cleanup/2026-11-09T222722Z/cleanup.json`: exact deleted
  paths, byte counts, retained installer hashes and archived evidence hashes.
- `artifacts/distribution-cleanup/2026-11-09T222722Z/evidence/`: historical reports,
  logs, screenshots, manifests and helper scripts. Paths inside historical reports
  describe their original build locations, which may now be deleted.
- `artifacts/distribution-cleanup/2026-11-09/docker-before.json` and
  `docker-after.json`: Docker inventory and free-space snapshots.
- `artifacts/distribution-cleanup/2026-11-09/docker-image-removal.log`: the exact
  image-removal result. `docker-stop.log` records the subsequent idle shutdown.
- `artifacts/distribution-cleanup/2026-11-09/final-system-state.json`: the final
  available disk space, free RAM and remaining Docker process inventory.

## Files retained

- All application source, build recipes, lockfiles, licenses and configuration.
- `src-tauri/resources/`, including FFmpeg, FFprobe, libmpv and shared DLLs.
- `src-tauri/target/release/bundle/`: the latest EXE and MSI installers.
- The release application, its adjacent runtime resources and validator example.
- `src-tauri/target/media-tools-provision/luna-shared-player-win64-r2-d6ab3a6f.zip`:
  the 48.74 MB package pinned by `ffmpeg.lock.json`, retained for offline recovery.
- Rust/Node toolchains, Docker Desktop, 7-Zip, `node_modules`, global package caches
  and unrelated Docker data. These are shared development dependencies.

## Repeat the project cleanup

Run from the repository root in PowerShell. The first command is a preview and
does not write or delete anything:

```powershell
.\scripts\windows\Clean-DistributionBuildArtifacts.ps1 -IncludeCargoCache
```

After builds and any player running from the build directory have exited:

```powershell
.\scripts\windows\Clean-DistributionBuildArtifacts.ps1 -Execute -IncludeCargoCache
```

Omit `-IncludeCargoCache` to retain compiler and installer-tool caches. Each
execution writes a new timestamped audit under `artifacts/distribution-cleanup/`.
The script checks for active build/player processes, verifies the approved native
package, restricts deletion to an explicit allowlist under `src-tauri/target`,
rejects reparse points and preserves current installers. It stops if it cannot
query processes or verify the files it must retain.

The next build will take longer because dependencies must compile again and
installer tools may need downloading. Existing runtime resources and the pinned
ZIP avoid rebuilding the native libraries just to package the player.
Use this targeted script instead of deleting all of `target` if the installers
and offline runtime package should be retained.

## Repeat the Docker cleanup

First inspect `docker ps -a`, `docker system df` and `docker buildx du --verbose`.
Only remove containers and images attributable to this project's completed build.
For the current pinned image:

```powershell
$lunaImage = (Get-Content .\scripts\media-tools\shared-build.lock.json -Raw |
    ConvertFrom-Json).image
docker ps -a --filter "ancestor=$lunaImage"
# Continue only when no dependent build containers remain.
docker image rm $lunaImage
```

When `docker ps` confirms that no containers are running and Docker is no longer
needed, `docker desktop stop --timeout 45` releases its background resources.
Start Docker Desktop again before rebuilding the native libraries; the pinned
image will need downloading again.

Avoid blanket `docker system prune --all --volumes` for this cleanup. Unrelated
images, caches and volumes can belong to other work. Docker supports targeting
specific cache records through [buildx prune filters](https://docs.docker.com/reference/cli/docker/buildx/prune/).

Docker's `docker_data.vhdx` is a shared virtual disk, not an optimization temporary
file. It was approximately 38.45 GB before cleanup and 23.83 GB after idle shutdown;
the retained disk contains unrelated data. Do not delete it. Removing an image frees space inside Docker; a dynamic
virtual disk does not necessarily shrink its Windows file immediately. If physical
compaction is later needed, stop Docker, confirm the disk is detached, and follow
Microsoft's [compact vdisk requirements](https://learn.microsoft.com/en-us/windows-server/administration/windows-commands/compact-vdisk)
from an administrator session. This cleanup does not reset or delete Docker's
shared virtual disk.

## Recover or rebuild later

Provision the existing approved native package without recompiling it:

```powershell
.\scripts\windows\Get-MediaTools.ps1 -ArchivePath `
  .\src-tauri\target\media-tools-provision\luna-shared-player-win64-r2-d6ab3a6f.zip
.\scripts\windows\Get-LibmpvRuntime.ps1 -Frozen
```

For a fresh native build, start Docker and follow `scripts/media-tools/README.md`.
Source versions, download URLs, compiler-image digest and checksums remain in
`shared-build.lock.json`; the supported build recipes remain in this directory.
