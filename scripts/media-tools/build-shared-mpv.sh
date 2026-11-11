#!/usr/bin/env bash
# All source archives are verified against shared-build.lock.json by the host.
set -euo pipefail
exec > >(tee /out/mpv-build.log) 2>&1
export SOURCE_DATE_EPOCH=1793448000 LC_ALL=C TZ=UTC
jobs=${LUNA_BUILD_JOBS:-4}
unpack() {
  mkdir -p "/tmp/luna-$1"
  tar -xf "/out/$2" -C "/tmp/luna-$1" --strip-components=1
  cd "/tmp/luna-$1"
}
unpack bzip2 bzip2-source.tar.gz
make -j"$jobs" libbz2.a CC="$CC" AR="$AR" RANLIB="$RANLIB" CFLAGS="$CFLAGS"
install -m 644 libbz2.a "$FFBUILD_PREFIX/lib/"
install -m 644 bzlib.h "$FFBUILD_PREFIX/include/"
bash /recipe/build-shared-support.sh

unpack libarchive libarchive-source.tar.gz
cmake -S . -B build -GNinja -DCMAKE_TOOLCHAIN_FILE="$FFBUILD_CMAKE_TOOLCHAIN" \
  -DCMAKE_BUILD_TYPE=MinSizeRel -DCMAKE_INSTALL_PREFIX="$FFBUILD_PREFIX" \
  -DBUILD_SHARED_LIBS=OFF -DENABLE_CAT=OFF -DENABLE_CPIO=OFF -DENABLE_TAR=OFF \
  -DENABLE_TEST=OFF -DENABLE_UNZIP=OFF -DENABLE_LIBXML2=OFF -DENABLE_OPENSSL=OFF \
  -DENABLE_PCREPOSIX=OFF -DENABLE_PCRE2POSIX=OFF
cmake --build build -j"$jobs"
cmake --install build

unpack uchardet uchardet-source.tar.xz
cmake -S . -B build -GNinja -DCMAKE_TOOLCHAIN_FILE="$FFBUILD_CMAKE_TOOLCHAIN" \
  -DCMAKE_BUILD_TYPE=MinSizeRel -DCMAKE_INSTALL_PREFIX="$FFBUILD_PREFIX" \
  -DCMAKE_POLICY_VERSION_MINIMUM=3.5 -DBUILD_SHARED_LIBS=OFF -DBUILD_BINARY=OFF
cmake --build build -j"$jobs"
cmake --install build

unpack luajit luajit-source.tar.gz
sed -i '/^Libs\.private/d' etc/luajit.pc
make TARGET_SYS=Windows PREFIX="$FFBUILD_PREFIX" HOST_CC=gcc \
  CFLAGS="$HOST_CFLAGS" CROSS="$FFBUILD_CROSS_PREFIX" TARGET_CFLAGS="$CFLAGS" \
  BUILDMODE=static XCFLAGS=-DLUAJIT_ENABLE_LUA52COMPAT FILE_T=luajit.exe \
  INSTALL_DEP=src/luajit.exe amalg install

unpack mujs mujs-source-pinned.tar.gz
make -j"$jobs" CC="$CC" AR="$AR" RANLIB="$RANLIB" prefix="$FFBUILD_PREFIX" \
  CFLAGS="$CFLAGS" HAVE_READLINE=no VERSION=1.3.10 build/release/libmujs.a
install -m 644 build/release/libmujs.a "$FFBUILD_PREFIX/lib/"
install -m 644 mujs.h "$FFBUILD_PREFIX/include/"
cat > "$FFBUILD_PREFIX/lib/pkgconfig/mujs.pc" <<EOF
Name: mujs
Description: MuJS embeddable Javascript interpreter
Version: 1.3.10
Cflags: -I$FFBUILD_PREFIX/include
Libs: -L$FFBUILD_PREFIX/lib -lmujs
Libs.private: -lm
EOF

unpack libsixel libsixel-source.tar.gz
meson setup build --prefix="$FFBUILD_PREFIX" --libdir=lib --cross-file /cross.meson \
  --buildtype=release --default-library=static -Doptimization=s \
  -Dimg2sixel=disabled -Dsixel2png=disabled -Dpython=disabled -Djpeg=disabled \
  -Dlibcurl=disabled -Dpng=disabled -Dgd=disabled -Dtests=disabled
meson compile -C build -j"$jobs"
meson install -C build

unpack libjpeg libjpeg-source.tar.gz
cmake -S . -B build -GNinja -DCMAKE_TOOLCHAIN_FILE="$FFBUILD_CMAKE_TOOLCHAIN" \
  -DCMAKE_BUILD_TYPE=MinSizeRel -DCMAKE_INSTALL_PREFIX="$FFBUILD_PREFIX" \
  -DENABLE_SHARED=OFF -DENABLE_STATIC=ON -DWITH_TURBOJPEG=OFF
cmake --build build -j"$jobs"
cmake --install build

cp -r /out/angle-headers/EGL /out/angle-headers/KHR "$FFBUILD_PREFIX/include/"

# The compiler image's Vulkan shim exposes compute entry points only. Resolve
# the two window-surface entry points through that same driver's instance
# dispatcher, preserving optional Vulkan presentation without a hard DLL import.
cat > /tmp/luna-vulkan-wsi.c <<'C'
#define VK_USE_PLATFORM_WIN32_KHR
#include <vulkan/vulkan.h>
VKAPI_ATTR VkResult VKAPI_CALL vkCreateWin32SurfaceKHR(
    VkInstance instance, const VkWin32SurfaceCreateInfoKHR *info,
    const VkAllocationCallbacks *allocator, VkSurfaceKHR *surface)
{
    PFN_vkCreateWin32SurfaceKHR fn = (PFN_vkCreateWin32SurfaceKHR)
        vkGetInstanceProcAddr(instance, "vkCreateWin32SurfaceKHR");
    return fn ? fn(instance, info, allocator, surface) : VK_ERROR_EXTENSION_NOT_PRESENT;
}
VKAPI_ATTR void VKAPI_CALL vkDestroySurfaceKHR(
    VkInstance instance, VkSurfaceKHR surface, const VkAllocationCallbacks *allocator)
{
    PFN_vkDestroySurfaceKHR fn = (PFN_vkDestroySurfaceKHR)
        vkGetInstanceProcAddr(instance, "vkDestroySurfaceKHR");
    if (fn) fn(instance, surface, allocator);
}
C
$CC $CFLAGS -Os -c /tmp/luna-vulkan-wsi.c -o /tmp/luna-vulkan-wsi.o
$AR rcs /tmp/libluna-vulkan-wsi.a /tmp/luna-vulkan-wsi.o

unpack subrandr subrandr-source.tar.gz
export CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER="$CC"
export PKG_CONFIG_ALLOW_CROSS=1
export CARGO_BUILD_JOBS="$jobs"
cargo run --locked --package xtask -- install --prefix "$FFBUILD_PREFIX" \
  --target "$FFBUILD_RUST_TARGET" --static-library true --shared-library false
cp Cargo.lock /out/subrandr-Cargo.lock

echo 'Waiting for the shared FFmpeg stage to finish...'
until test -f /out/ffmpeg-complete; do sleep 2; done
export PKG_CONFIG_PATH="/out/prefix/lib/pkgconfig:${PKG_CONFIG_PATH:-}"

unpack mpv mpv-source.tar.gz
# Force only the FFmpeg dependencies to dynamic linkage. Other dependencies
# retain static linkage; their private libraries must not pull a second FFmpeg
# implementation into libmpv. This patch changes linkage, not playback code.
python3 - <<'PY'
from pathlib import Path
import re
p = Path('meson.build')
s = p.read_text()
s, count = re.subn(r"dependency\('(libavcodec|libavfilter|libavformat|libavutil|libswresample|libswscale)',", r"dependency('\1', static: false,", s)
assert count == 6, count
p.write_text(s)
PY
meson setup build --reconfigure --prefix=/out/prefix --libdir=lib --cross-file /cross.meson \
  --buildtype=release --prefer-static --default-library=shared --wrap-mode=nodownload \
  -Doptimization=s -Db_lto=true -Dstrip=true -Dbuild-date=false -Dcplayer=false -Dlibmpv=true \
  -Dc_link_args="$LDFLAGS $FF_LIBS -L$FFBUILD_PREFIX/lib -liconv /tmp/libluna-vulkan-wsi.a" \
  -Dcpp_link_args="$LDFLAGS $FF_LIBS -L$FFBUILD_PREFIX/lib -liconv /tmp/libluna-vulkan-wsi.a" \
  -Dgpl=true -Dlua=luajit -Djavascript=enabled -Dlibarchive=enabled -Duchardet=enabled \
  -Dsubrandr=enabled -Dsixel=enabled -Djpeg=enabled -Dlibbluray=enabled -Ddvdnav=enabled \
  -Drubberband=enabled -Dlcms2=enabled -Dopenal=enabled -Dsdl2-gamepad=enabled \
  -Dspirv-cross=enabled -Dshaderc=enabled -Dvulkan=enabled -Dvapoursynth=enabled \
  -Dgl=enabled -Degl-angle=enabled -Dlibcurl=enabled -Dzimg=enabled \
  -Dd3d11=enabled -Dd3d-hwaccel=enabled -Dd3d9-hwaccel=enabled \
  -Dcuda-hwaccel=enabled -Dcuda-interop=enabled -Damf=enabled -Dwasapi=enabled \
  -Dlibavdevice=disabled -Dc_args="$CFLAGS -Os -Wno-error=int-conversion" -Dcpp_args="$CXXFLAGS -Os"
meson compile -C build -j"$jobs"
install -m 755 build/libmpv-2.dll /out/prefix/bin/libmpv-2.dll
"${FFBUILD_CROSS_PREFIX}strip" /out/prefix/bin/libmpv-2.dll
cp build/config.h /out/mpv-config.h
cp build/meson-info/intro-buildoptions.json /out/mpv-build-options.json
cp build/meson-logs/meson-log.txt /out/mpv-meson.log
mkdir -p /out/prefix/licenses
cp LICENSE.GPL /out/prefix/licenses/libmpv.GPL.txt
cp Copyright /out/prefix/licenses/libmpv.Copyright.txt
cp /tmp/luna-libarchive/COPYING /out/prefix/licenses/libarchive.COPYING.txt
cp /tmp/luna-uchardet/COPYING /out/prefix/licenses/uchardet.COPYING.txt
cp /tmp/luna-luajit/COPYRIGHT /out/prefix/licenses/LuaJIT.COPYRIGHT.txt
cp /tmp/luna-mujs/COPYING /out/prefix/licenses/MuJS.COPYING.txt
cp /tmp/luna-libsixel/LICENSE /out/prefix/licenses/libsixel.LICENSE.txt
cp /tmp/luna-libjpeg/LICENSE.md /out/prefix/licenses/libjpeg.LICENSE.md
cp /tmp/luna-subrandr/LICENSE /out/prefix/licenses/subrandr.LICENSE.txt
pkg-config --list-all | sort > /out/mpv-dependency-packages.txt
python3 - <<'PY'
from pathlib import Path
import hashlib, json
prefix = Path('/out/prefix')
digest = lambda p: hashlib.sha256(p.read_bytes()).hexdigest()
manifest = dict(library='libmpv-2.dll', architecture='x86_64', approved=True,
                sha256=digest(prefix / 'bin/libmpv-2.dll'), runtimeFiles=[
    dict(path=p.name, sha256=digest(p)) for p in sorted((prefix / 'bin').glob('*.dll'))
    if p.name != 'libmpv-2.dll'])
(prefix / 'native-runtime.json').write_text(json.dumps(manifest, indent=2) + '\n')
PY
find /out/prefix/bin -name '*.dll' -printf '%f %s bytes\n'
