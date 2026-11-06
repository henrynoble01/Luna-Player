# Media-tool notices and source records

FFmpeg and FFprobe are unmodified Windows x64 executables from BtbN's
`autobuild-2026-10-31-12-59` GPL shared release, based on FFmpeg
`n9.0.2-39-g7adfbe40dc`. Both tools use the same seven FFmpeg DLLs. The package's
original GPL license text is preserved in `FFmpeg.GPL-3.0.txt`; binary version
output, build configuration and source locations are in `FFmpeg.BUILD.txt`.
Core library versions and the pinned aggregate dependency provenance appear
in `../dependency-versions.json`. This archive does not report individual
external-library revisions. Individual components retain their upstream
licenses; the aggregate GPL entry does not replace those licenses.

- Binary package: https://github.com/BtbN/FFmpeg-Builds/releases/download/autobuild-2026-10-31-12-59/ffmpeg-n9.0.2-39-g7adfbe40dc-win64-gpl-shared-9.0.zip
- Published checksums: https://github.com/BtbN/FFmpeg-Builds/releases/download/autobuild-2026-10-31-12-59/checksums.sha256
- Upstream release: https://github.com/BtbN/FFmpeg-Builds/releases/tag/autobuild-2026-10-31-12-59
- FFmpeg source: https://github.com/FFmpeg/FFmpeg/tree/7adfbe40dc
- Build recipes: https://github.com/BtbN/FFmpeg-Builds/tree/autobuild-2026-10-31-12-59

Archive SHA-256:
`1d9823c35c7a7e2f54d1438cf61030d6efabe3278de01c191309d1e828bb74df`

Third-party codec libraries are linked into the FFmpeg DLLs. Windows system
libraries and optional GPU drivers come from the operating system. The unused
`ffplay.exe`, headers, import libraries and development documentation are not
shipped. The libmpv playback engine is a separate, unchanged runtime.

This software is based in part on the work of the Independent JPEG Group.
Luna Player makes no modifications to the upstream FFmpeg executables.

The provisioner verifies the archive and installed-file hashes in
`../ffmpeg.lock.json`. The release validator also verifies the manifest, notices,
executable and DLL hashes, and that both tools execute with an empty PATH.
