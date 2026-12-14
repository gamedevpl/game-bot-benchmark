#!/bin/bash
# build_engine.sh -- build the patched OpenSWOS (headless bot-league engine) + the swosdata installer CLI.
# Linux x86_64 only (tested). Output: engine/build/openswos/bin/SWOS.x86_64
#   engine/build/openswos/tools/swosdata/build/swosdata
#
# Needs: gcc, make, patch, tar, python3, libsdl2-dev (headers+libSDL2.so) and at run time libSDL2-2.0.so.0.
#   Debian/Ubuntu:  sudo apt install build-essential patch libsdl2-dev pkg-config bubblewrap python3
# No root / no libsdl2-dev?  Unpack the .debs of libsdl2-dev and make somewhere and set
#   SDL_SYSROOT=/path/to/unpacked/root   (it must contain usr/include/SDL2, usr/include/x86_64-linux-gnu/SDL2/_real_SDL_config.h
#   and usr/lib/x86_64-linux-gnu/libSDL2.so; plus the system's libSDL2-2.0.so.0 at run time)
#   and, if make is not installed, put its directory on PATH. This is how the first build on the author's box was made.
#
# Source: by default the bundled snapshot of upstream (upstream/openswos-ab1a4b3-subset.tar.gz = a git-archive subset
# of https://github.com/benbaker76/OpenSWOS at commit ab1a4b3355a943f1ee686639b17b0a5ee41ac3a4 + third_party/swosgfx
# at 4853d81 + third_party/swos-competition-engine at 87b6527). To build from the real upstream instead:  UPSTREAM=git ./build_engine.sh  (needs network + git).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
BUILD="${BUILD_DIR:-$HERE/build}"
SRC="$BUILD/openswos"
REV=ab1a4b3355a943f1ee686639b17b0a5ee41ac3a4
rm -rf "$SRC"; mkdir -p "$BUILD"
if [ "${UPSTREAM:-snapshot}" = git ]; then
  git clone https://github.com/benbaker76/OpenSWOS "$SRC"
  git -C "$SRC" checkout "$REV"
  rm -rf "$SRC/third_party/swosgfx"
  git clone https://github.com/benbaker76/swosgfx "$SRC/third_party/swosgfx"
  git -C "$SRC/third_party/swosgfx" checkout 4853d81535880f9e3e0996eeedae6fb3b53b7ca1
  rm -rf "$SRC/third_party/swos-competition-engine"
  git clone https://github.com/aminta/swos-competition-engine "$SRC/third_party/swos-competition-engine"
  git -C "$SRC/third_party/swos-competition-engine" checkout 87b65278a15007223ec4f387f1027eb4d5cd7625
else
  tar xzf "$HERE/upstream/openswos-ab1a4b3-subset.tar.gz" -C "$BUILD"
  mv "$BUILD/openswos-ab1a4b3" "$SRC"
fi
patch -p1 -d "$SRC" < "$HERE/patches/0001-swos-bot-league.patch"
MAKEVARS=()
if [ -n "${SDL_SYSROOT:-}" ]; then
  MAKEVARS+=("SDL2_CFLAGS=-I$SDL_SYSROOT/usr/include/SDL2 -I$SDL_SYSROOT/usr/include/x86_64-linux-gnu -D_REENTRANT" "SDL2_LIBS=-L$SDL_SYSROOT/usr/lib/x86_64-linux-gnu -lSDL2")
fi
make -C "$SRC" X86_64=1 NETPLAY=0 SHADERCC=0 -j"$(nproc)" "${MAKEVARS[@]}"
make -C "$SRC/tools/swosdata" -j"$(nproc)"
ls -la "$SRC/bin/SWOS.x86_64" "$SRC/tools/swosdata/build/swosdata"
echo "OK. Next: operator/install_data.sh <folder with your SWOS 96/97>, then operator/check_data.py"
