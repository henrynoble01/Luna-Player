# Native dependency manifest

This is the release record for the native playback package. It must be
completed from the exact binaries copied into the installer resources before a
Windows build is called release-ready.

## Approved libmpv package

| Field | Value |
| --- | --- |
| Backend | libmpv |
| Library | `libmpv-2.dll` |
| Architecture | x86_64 / PE machine `0x8664` |
| Version/build | pending approved artifact |
| Source URL or archive | pending approved artifact |
| License | pending legal review; include libmpv and transitive notices |
| SHA-256 | pending approved artifact |
| Transitive DLLs | pending approved artifact |
| GPU path | `vo=gpu`, `gpu-api=d3d11`, `hwdec=auto-safe` |
| Compatibility evidence | `docs/qa/native-playback-compatibility.md` |

The loader validates the x64 PE header and loads only from the packaged
`resources/playback` location or an explicit `LUNA_PLAYER_LIBMPV` development
override. The missing values above are a release blocker until the approved
runtime package is supplied; no DLL is intentionally committed to source
control.

## libVLC comparison

The libVLC adapter remains available as the comparison seam in
`src-tauri/src/player/vlc.rs`. If the spike selects libVLC instead, replace the
approved package record with the exact x64 `libvlc.dll`/plugin set and rerun the
same matrix. The production default remains libmpv because the native surface
and D3D11 path are implemented there.
