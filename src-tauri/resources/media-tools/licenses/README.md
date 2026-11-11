# Media-tool notices and source records

FFmpeg and FFprobe are locally compiled Windows x64 tools using the Luna core
shared-player build configuration. They and libmpv share the packaged FFmpeg
DLLs. The upstream source
revision is unchanged; the build configuration removes unused output encoders,
effects and capture devices while retaining the player's input support.
The original GPL license text is preserved in `FFmpeg.GPL-3.0.txt`; binary
version output, configuration and source locations are in `FFmpeg.BUILD.txt`.
Library versions, compiler-image provenance and the build-image dependency
inventory appear in `../dependency-versions.json`. Individual components retain
their upstream licenses; the aggregate GPL entry does not replace them.

- FFmpeg source: https://github.com/FFmpeg/FFmpeg/tree/7adfbe40dcde598f93a6963d2f7b22cd75202ccc
- External-library build recipes: https://github.com/BtbN/FFmpeg-Builds
- Additional pinned sources and headers: `scripts/media-tools/shared-build.lock.json` and `../dependency-versions.json`
- Luna configuration and compiler-image pin: `scripts/media-tools/` in the Luna Player source distribution

FFmpeg source archive SHA-256:
`4babda050dcfccb1194dd2a9e75b5e5ec1aa33b3e99d4f6a7106b6337b6b4a0c`

Third-party codec libraries are linked into the FFmpeg DLLs. Windows system
libraries are also used. Repeated font, XML, compression, TLS and disc support
libraries are consolidated into `luna-support-1.dll`; the accompanying notice
and dependency inventory record their origins and original archive hashes.
Their upstream feature sets and licenses are unchanged. Other optional GPU
drivers come from the operating system. The unused
`ffplay.exe`, headers, import libraries and development documentation are not
shipped. The libmpv playback engine uses the same six shared FFmpeg DLLs.
Its source revision, dependency sources and exact build configuration are
recorded in `../dependency-versions.json`. Its upstream license and copyright
texts, and those of the additional native dependencies, accompany this file.

This software is based in part on the work of the Independent JPEG Group.
The custom executables are compiled from the pinned upstream sources.

The provisioner verifies the archive and installed-file hashes in
`../ffmpeg.lock.json`. The release validator also verifies the manifest, notices,
executable and DLL hashes, and that both tools execute with an empty PATH.
