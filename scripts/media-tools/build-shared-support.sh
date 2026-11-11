#!/usr/bin/env bash
# Consolidate unchanged, digest-pinned compiler-image dependencies into one DLL.
# Keep every entry point referenced by the player and tools, and all reachable code.
set -euo pipefail
export SOURCE_DATE_EPOCH=1793448000 LC_ALL=C TZ=UTC
support=/out/prefix/support
mkdir -p "$support/static" /out/prefix/bin /out/prefix/licenses
libraries=(freetype harfbuzz fribidi fontconfig xml2 iconv z zstd lzma png18
           brotlidec brotlicommon ssl crypto lcms2 lcms2_fast_float lcms2_threaded
           bluray udfread dvdnav dvdread dvdcss)
python3 - <<'PY'
import hashlib, json
from pathlib import Path
pin = json.loads(Path('/recipe/shared-build.lock.json').read_text())['supportExports']
assert hashlib.sha256(Path('/recipe/shared-support.def').read_bytes()).hexdigest() == pin['sha256']
PY
cache_key=$(sha256sum /recipe/build-shared-support.sh /recipe/shared-support.def | sha256sum | cut -d' ' -f1)
if test -f "$support/complete" && test "$(cat "$support/complete")" != "$cache_key"; then
  echo 'Support cache uses an older recipe; use a fresh build output directory.' >&2
  exit 1
fi
if ! test -f "$support/complete"; then
  archives=()
  : > "$support/input-archives.sha256"
  for name in "${libraries[@]}"; do
    source="$FFBUILD_PREFIX/lib/lib$name.a"
    sha256sum "$source" >> "$support/input-archives.sha256"
    # Several archives carry their own Windows version resource. A combined
    # DLL cannot contain conflicting copies of the same resource identifier.
    cp -L "$source" "$support/static/lib$name.a"
    python3 - "$support/static/lib$name.a" <<'PY'
import os, re, subprocess, sys
prefix = os.environ['FFBUILD_CROSS_PREFIX']
archive = sys.argv[1]
listing = subprocess.check_output([prefix+'objdump', '-h', archive], text=True)
members = {}
for line in listing.splitlines():
    header = re.match(r'^(.+):\s+file format ', line)
    if header:
        name = header[1]
        members[name] = {}
    section = re.match(r'^\s*\d+\s+(\S+)\s+([0-9a-fA-F]+)\s', line)
    if section:
        members[name][section[1]] = int(section[2], 16)
for name, sections in members.items():
    if sections.get('.rsrc', 0):
        assert not any(size for key, size in sections.items() if key in ('.text','.data','.rdata','.bss')), (name, sections)
        subprocess.check_call([prefix+'ar', 'd', archive, name])
PY
    archives+=("$support/static/lib$name.a")
  done
  # The pinned export map is the union of all consumer import tables. Explicit
  # roots keep these APIs and their complete implementation/callback graphs;
  # archive extraction and GC omit functions that no player component references.
  anchors=()
  while read -r name; do anchors+=("-Wl,--undefined,$name"); done < <(awk '/@/ {print $1}' /recipe/shared-support.def)
  "$CXX" -shared -Os -o /out/prefix/bin/luna-support-1.dll \
    /recipe/shared-support.def "${anchors[@]}" \
    -Wl,--out-implib,"$support/libluna-support.dll.a" \
    -Wl,--output-def,"$support/luna-support.def" \
    -Wl,--exclude-all-symbols,--gc-sections,--nxcompat,--dynamicbase,--high-entropy-va \
    $LDFLAGS $FF_LIBS -Wl,--start-group "${archives[@]}" -lbz2 -lws2_32 -lcrypt32 -lbcrypt \
    -ladvapi32 -luser32 -lgdi32 -lole32 -lrpcrt4 -lusp10 -lshell32 -lshlwapi \
    -lwinmm -lsecur32 -lncrypt -lcharset -lpthread -lm -Wl,--end-group
  "${FFBUILD_CROSS_PREFIX}strip" /out/prefix/bin/luna-support-1.dll
  printf '%s\n' "${libraries[@]}" > "$support/libraries.txt"
  cat > /out/prefix/licenses/luna-support.NOTICE.txt <<'EOF'
Luna shared support library

This DLL consolidates the unchanged FreeType, HarfBuzz, FriBidi, Fontconfig,
libxml2, libiconv, zlib, Zstandard, XZ/liblzma, libpng, Brotli, OpenSSL, Little
CMS, libbluray, libudfread and DVD navigation/read/decryption libraries already
included in the player. All entry points referenced by the player and tools,
and the complete code reachable through those entry points, are retained.

The compiler/dependency image is pinned by SHA-256 in shared-build.lock.json.
Its corresponding source/build recipes are at https://github.com/BtbN/FFmpeg-Builds.
Versions and original static-archive hashes are recorded in dependency-versions.json.
Components retain their original licenses; the complete player runtime is
distributed under GPL-3.0-or-later. This packaging change does not relicense them.
EOF
  printf '%s\n' "$cache_key" > "$support/complete"
fi
for name in "${libraries[@]}"; do
  # Replace only isolated container copies. Explicit .a references from existing
  # pkg-config metadata and static consumers now resolve to this import library.
  cp "$support/libluna-support.dll.a" "$FFBUILD_PREFIX/lib/lib$name.a"
done
