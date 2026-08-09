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
    libmpv-2.dll
    <approved libmpv transitive DLLs>
    native-runtime.json
```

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
