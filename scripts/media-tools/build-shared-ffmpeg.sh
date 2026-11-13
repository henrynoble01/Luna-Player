#!/usr/bin/env bash
# Run in the digest-pinned BtbN Windows x64 build image. /out contains the
# pinned source archive; only build results and provenance are written there.
set -euo pipefail
exec > >(tee /out/ffmpeg-build.log) 2>&1
export SOURCE_DATE_EPOCH=1793448000
export LC_ALL=C
export TZ=UTC
mkdir -p /tmp/luna-bzip2
tar -xf /out/bzip2-source.tar.gz -C /tmp/luna-bzip2 --strip-components=1
cd /tmp/luna-bzip2
make -j"${LUNA_BUILD_JOBS:-6}" libbz2.a CC="$CC" AR="$AR" RANLIB="$RANLIB" CFLAGS="$FF_CFLAGS"
install -m 644 libbz2.a "$FFBUILD_PREFIX/lib/"
install -m 644 bzlib.h "$FFBUILD_PREFIX/include/"
bash /recipe/build-shared-support.sh
# The image disables zvbi on Windows; retain the existing teletext decoder by
# building the same upstream dependency from its separately checksum-pinned
# source using BtbN's configure recipe.
mkdir -p /tmp/luna-zvbi
tar -xf /out/zvbi-source.tar.gz -C /tmp/luna-zvbi --strip-components=1
cd /tmp/luna-zvbi
./autogen.sh
./configure --prefix="$FFBUILD_PREFIX" --host="$FFBUILD_TOOLCHAIN" \
  --disable-shared --enable-static --with-pic --without-doxygen --without-x \
  --disable-dvb --disable-bktr --disable-nls --disable-proxy
make -C src -j"${LUNA_BUILD_JOBS:-6}"
make -C src install
make SUBDIRS=. install

mkdir -p /tmp/luna-ffmpeg
tar -xf /out/ffmpeg-source.tar.gz -C /tmp/luna-ffmpeg --strip-components=1
cd /tmp/luna-ffmpeg

# The stable FFmpeg branch predates the DVD-Audio decoder in the existing mpv
# build. Backport the exact upstream decoder and demuxer changes so sharing
# libraries does not remove this format. Keep the stable branch's ABI version.
git apply --include=libavcodec/Makefile --include=libavcodec/allcodecs.c \
  --include=libavcodec/codec_desc.c --include=libavcodec/codec_id.h \
  --include=libavcodec/pcm-dvda.c /out/patches/ffmpeg-pcm-dvda.patch
git apply --include=libavformat/mpeg.c /out/patches/ffmpeg-dvda-demux.patch

# Keep all native decoders/parsers/demuxers and the external input codecs in
# the previous full package. Encoding, effects and device capture are not
# needed by the player's metadata / raw RGBA thumbnail operations.
input_libraries=(
  --enable-libdav1d --enable-libvorbis --enable-librsvg
  --enable-liblcevc-dec --enable-libaom --enable-avisynth
  --enable-libdavs2 --enable-libdvdread --enable-libdvdnav
  --enable-libgme --enable-libaribb24 --enable-libaribcaption
  --enable-libbluray --enable-libjxl --enable-libopus --enable-libtheora
  --enable-libvpx --enable-libwebp --enable-liboapv
  --enable-libopencore-amrnb --enable-libopencore-amrwb
  --enable-libopenh264 --enable-libopenjpeg --enable-libopenmpt
  --enable-libuavs3d --enable-vapoursynth --enable-libzvbi
)
./configure --prefix=/out/prefix --pkg-config-flags=--static \
  $FFBUILD_TARGET_FLAGS \
  --enable-gpl --enable-version3 --disable-autodetect \
  --enable-iconv --enable-zlib --enable-bzlib --enable-lzma \
  --enable-libxml2 --enable-gmp --enable-schannel \
  --disable-w32threads --enable-pthreads \
  --enable-shared --disable-static --disable-debug --disable-doc \
  --enable-small --enable-lto=4 --disable-ffplay --disable-avdevice \
  --enable-d3d11va --enable-d3d12va --enable-dxva2 \
  --enable-ffnvcodec --enable-cuda-llvm --enable-amf --enable-libvpl \
  --enable-vaapi --enable-vulkan --enable-opencl --enable-libsoxr \
  --enable-libsnappy --enable-librist --enable-libsrt --enable-libssh \
  --disable-encoders --enable-encoder=rawvideo,ac3,png,mjpeg \
  --disable-muxers --enable-muxer=rawvideo,spdif,image2 \
  --disable-filters \
  --enable-filter=buffer,buffersink,scale,format,transpose,hflip,vflip,rotate,null,trim,setpts,setsar,abuffer,abuffersink,aformat,aresample,anull,atempo,volume,equalizer,highpass,lowpass,afftdn,dynaudnorm,acompressor,pan,atrim,asetpts,bwdif,yadif,bwdif_cuda,bwdif_vulkan,yadif_cuda,hwupload,hwdownload,hwmap \
  "${input_libraries[@]}" \
  --extra-cflags="$FF_CFLAGS -ffunction-sections -fdata-sections" \
  --extra-cxxflags="$FF_CXXFLAGS -ffunction-sections -fdata-sections" \
  --extra-libs="$FF_LIBS" --extra-ldflags="$FF_LDFLAGS -Wl,--gc-sections" \
  --extra-ldexeflags="$FF_LDEXEFLAGS" \
  --cc="$CC" --cxx="$CXX" --ar="$AR" --ranlib="$RANLIB" --nm="$NM" \
  --extra-version=luna-shared-3 || { cp ffbuild/config.log /out/config-failure.log; tail -n 30 ffbuild/config.log; exit 1; }
make -j"${LUNA_BUILD_JOBS:-6}"
make install
cp COPYING.GPLv3 /out/prefix/LICENSE.txt
mkdir -p /out/prefix/licenses
cp /tmp/luna-bzip2/LICENSE /out/prefix/licenses/bzip2.LICENSE.txt
cp /tmp/luna-zvbi/COPYING.md /out/prefix/licenses/zvbi.COPYING.md
cp ffbuild/config.mak config.h config_components.h /out/
"$CC" --version > /out/compiler-version.txt
pkg-config --list-all | sort > /out/dependency-packages.txt
for package in $(pkg-config --list-all | awk '{print $1}' | sort); do
  printf '%s=%s\n' "$package" "$(pkg-config --modversion "$package")"
done > /out/dependency-versions.txt
find /out/prefix/bin -type f -printf '%f %s bytes\n'
