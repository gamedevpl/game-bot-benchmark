#!/usr/bin/env bash
# Reproducible build script for docs/wasm/openswos_match.{js,wasm}
# Compiles OpenSWOS (pinned commit, GNU GPL v3.0+) + wasm_match.c to WebAssembly
# with ZERO copyrighted SWOS assets.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../../.." && pwd)"
OPENSWOS_COMMIT="ab1a4b3355a943f1ee686639b17b0a5ee41ac3a4"
OPENSWOS_DIR="${OPENSWOS_DIR:-/tmp/openswos_wasm_4f5ac84b/openswos}"
BUILD_DIR="${BUILD_DIR:-/tmp/openswos_wasm_4f5ac84b/build}"
OUT_DIR="${OUT_DIR:-$REPO_ROOT/docs/wasm}"

if ! command -v emcc >/dev/null 2>&1; then
  echo "Error: emcc not found on PATH. Source your emsdk_env.sh first." >&2
  exit 1
fi

if [ ! -d "$OPENSWOS_DIR/src" ]; then
  echo "Cloning OpenSWOS @ $OPENSWOS_COMMIT into $OPENSWOS_DIR..."
  mkdir -p "$(dirname "$OPENSWOS_DIR")"
  git clone --no-checkout https://github.com/benbaker76/OpenSWOS.git "$OPENSWOS_DIR"
  git -C "$OPENSWOS_DIR" checkout "$OPENSWOS_COMMIT"
fi

mkdir -p "$BUILD_DIR" "$OUT_DIR"

SRC="$OPENSWOS_DIR/src"
INC="$OPENSWOS_DIR/include"

CFLAGS=(
  -O2 -std=gnu11 -fno-strict-aliasing -fno-builtin
  -DSWOS_SDL_BUILD=1 -DSWOS_WASM_BUILD=1
  -DTACTICS_DATA_C=1 -DSPRITE_DATA_C=1 -DPLAYER_DATA_C=1
  -DGENERAL_DATA_C=1 -DSIMULATION_DATA_C=1
  -Wno-unused-function -Wno-unused-variable -Wno-unused-but-set-variable
  -Wno-attributes -Wno-unknown-attributes -Wno-unknown-warning-option
  -Wno-multichar -Wno-builtin-declaration-mismatch
  -Wno-pointer-sign -Wno-int-conversion -Wno-incompatible-pointer-types
  -Wno-braces -Wno-address-of-packed-member
  -Wno-strict-aliasing -Wno-array-bounds -Wno-stringop-overflow
  -include "$INC/swos_platform.h"
  -I"$SRC" -I"$INC"
)

FILES=(
  ai.c
  ball_physics.c
  ball_possession.c
  camera.c
  dos_gameplay.c
  game_init.c
  game_loop.c
  game_state.c
  game_timers.c
  game_utils.c
  general_data.c
  goal_scored.c
  goalkeeper.c
  headers.c
  input.c
  match_setup.c
  match_step.c
  math68k.c
  move_camera.c
  player_anim.c
  player_data.c
  player_positioning.c
  player_sprites.c
  random.c
  referee.c
  simulation_data.c
  sprite_data.c
  string_utils.c
  swos_amiga_data_imports.c
  swos_amiga_data_stubs.c
  swos_amiga_ptr_imports.c
  swos_data_bulk_imports.c
  swos_data_typed_stubs.c
  swos_globals.c
  tackle_foul.c
  tactics_data.c
  team_control.c
  tweaks.c
  update_players.c
)

OBJS=()
echo "Compiling ${#FILES[@]} OpenSWOS match-core C files..."
for f in "${FILES[@]}"; do
  obj="$BUILD_DIR/${f%.c}.o"
  if [ ! -f "$obj" ] || [ "$SRC/$f" -nt "$obj" ]; then
    emcc "${CFLAGS[@]}" -c "$SRC/$f" -o "$obj"
  fi
  OBJS+=("$obj")
done

echo "Compiling wasm_match.c..."
emcc "${CFLAGS[@]}" -c "$SCRIPT_DIR/wasm_match.c" -o "$BUILD_DIR/wasm_match.o"
OBJS+=("$BUILD_DIR/wasm_match.o")

echo "Linking $OUT_DIR/openswos_match.js + openswos_match.wasm..."
emcc -O2 \
  -sMODULARIZE=1 \
  -sEXPORT_ES6=1 \
  -sENVIRONMENT=web,node \
  -sALLOW_MEMORY_GROWTH=1 \
  -sINITIAL_MEMORY=16777216 \
  -sEMULATE_FUNCTION_POINTER_CASTS=1 \
  -sEXPORTED_FUNCTIONS='["_swos_init","_swos_step","_swos_skip_intro","_swos_state_ptr","_swos_state_ints"]' \
  -sEXPORTED_RUNTIME_METHODS='["HEAP32"]' \
  "${OBJS[@]}" \
  -o "$OUT_DIR/openswos_match.js"

ls -lh "$OUT_DIR/openswos_match.js" "$OUT_DIR/openswos_match.wasm"
echo "Done!"
