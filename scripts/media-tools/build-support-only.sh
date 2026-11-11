#!/usr/bin/env bash
# Verify the standalone support-library recipe in a fresh pinned image.
set -euo pipefail
export SOURCE_DATE_EPOCH=1793448000 LC_ALL=C TZ=UTC
mkdir -p /tmp/luna-bzip2
tar -xf /out/bzip2-source.tar.gz -C /tmp/luna-bzip2 --strip-components=1
cd /tmp/luna-bzip2
make -j4 libbz2.a CC="$CC" AR="$AR" RANLIB="$RANLIB" CFLAGS="$FF_CFLAGS"
install -m644 libbz2.a "$FFBUILD_PREFIX/lib/"
install -m644 bzlib.h "$FFBUILD_PREFIX/include/"
bash /recipe/build-shared-support.sh
