#!/bin/bash
# run_match.sh BOT1.py BOT2.py SEED OUTDIR [render]
#
# One headless, seeded friendly: SENSIBLE FC (player 1) v GAMESWORLD (player 2), the original game's two
# custom teams, both PLAYER-COACH, each driven by one bot. Result: OUTDIR/result.json (+ trace.jsonl, game.log,
# bot1.err, bot2.err = what your bot wrote to stderr).
#
# Env: SANDBOX=1 (default) runs every bot in a bubblewrap sandbox; SANDBOX=0 runs it plain (needed e.g. by
#      sdk/record_bot.py, which writes files).    SWOS_BOT_TIMEOUT_MS (default 2000), SWOS_BOT_EVERY (default 1),
#      SWOS_BOT_STALL (250), SWOS_BOT_OVERTIME (3000), SWOS_BOT_MAX_FRAMES (40000): see API.md section 8.
#      SWOS_ASSETS = the game data folder (default: ../data of THIS package).   TIMEOUT = wall-clock kill, seconds
#      (default 1800).    SWOS_GAME_DIR = engine tree (default: engine/build/openswos if you ran build_engine.sh, else the
#      prebuilt engine/prebuilt/openswos, which has no dependencies beyond glibc >= 2.34).
#      PRIVATE package: without bubblewrap (or where it cannot start) the bots run WITHOUT the sandbox, with a warning.
#      render=1 additionally films the match -> OUTDIR/match.mp4 (2560x1440, 50 fps, H.264 + AAC stereo 48 kHz, with the
#      game's own sound and its HUD: clock, team names, score). Render mode uses engine/SWOS_render.ini (same as SWOS.ini
#      but [video] subpixel_scroll=false, which keeps the HUD in the captured picture; it does not change the match: the
#      score and frame count are identical to a non-render run) and needs the PC game's sound in data/sound_dos/ (see
#      RENDER.md; without it the film is silent and a warning is printed).   CRF (default 18), PRESET (default veryfast).
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
RT="$HERE/../sdk/swosbot.py"
if [ -n "${SWOS_GAME_DIR:-}" ]; then GAME="$SWOS_GAME_DIR"
elif [ -x "$HERE/build/openswos/bin/SWOS.x86_64" ]; then GAME="$HERE/build/openswos"
else GAME="$HERE/prebuilt/openswos"; fi
B1="$(realpath "$1")"; B2="$(realpath "$2")"; SEED="${3:-0x1234}"; OUT="$(realpath -m "$4")"; RENDER="${5:-0}"
[ -x "$GAME/bin/SWOS.x86_64" ] || { echo "engine missing or not executable: $GAME/bin/SWOS.x86_64 (run engine/build_engine.sh as a fallback)" >&2; exit 2; }
mkdir -p "$OUT"
# The game reads its settings from $HOME/.swos/SWOS.ini and the operator's data from $SWOS_ASSETS (default ~/.swos/assets).
# Matches must not depend on the operator's personal settings: [video] widescreen decides the simulation (measured:
# default settings -> a different match, 17,390 frames and 1:3, instead of 0:4 in 16,535, and 2.5x slower), so every
# match gets a private HOME holding the pinned engine/SWOS.ini. (Also makes parallel matches independent.)
export SWOS_ASSETS="$(realpath "${SWOS_ASSETS:-$HERE/../data}")"
[ -d "$SWOS_ASSETS/data" ] || { echo "game data not found in $SWOS_ASSETS (expected data/, grafs_dos/, grafs_aga/, amiga/)" >&2; exit 2; }
INI="$HERE/SWOS.ini"
if [ "$RENDER" = 1 ]; then
  if [ -f "${RENDER_INI:-$HERE/SWOS_render.ini}" ]; then INI="${RENDER_INI:-$HERE/SWOS_render.ini}"
  else echo "WARNING: engine/SWOS_render.ini missing -- the HUD (clock, names, score) will NOT be in the film" >&2; fi
  [ -d "$SWOS_ASSETS/sound_dos/fx" ] || echo "WARNING: $SWOS_ASSETS/sound_dos missing -- the film will be SILENT (unzip the render add-on over the package, see RENDER.md)" >&2
fi
mkdir -p "$OUT/gamehome/.swos"; cp "$INI" "$OUT/gamehome/.swos/SWOS.ini"
export HOME="$OUT/gamehome"
TEAM_A="${TEAM_A:-SENSIBLE FC}"; TEAM_B="${TEAM_B:-GAMESWORLD}"
export SDL_VIDEODRIVER=dummy SDL_AUDIODRIVER=dummy SWOS_HARNESS_TURBO=1
export SWOS_CAPTURE_SEED="$SEED"
export SWOS_CAPTURE_PATH="FRIENDLY/OK/CHOOSE TEAMS/ORIGINAL CUSTOM TEAMS/${TEAM_A}*2/${TEAM_B}*2/PLAY FRIENDLY/#9/@40/!P2PLAY"
SANDBOX="${SANDBOX:-1}"
if [ "$SANDBOX" = 1 ]; then
  # sandbox is optional here: no bwrap, or bwrap cannot start (containers without user namespaces, python3 outside /usr/bin) -> run plain
  WHY=""
  if ! command -v bwrap >/dev/null 2>&1; then WHY="bubblewrap (bwrap) is not installed"
  elif ! bwrap --ro-bind /usr /usr --symlink usr/lib /lib --symlink usr/lib64 /lib64 --symlink usr/bin /bin --proc /proc --dev /dev --tmpfs /tmp \
         --unshare-all --die-with-parent --new-session --clearenv --setenv PATH /usr/bin python3 -I -S -c pass >/dev/null 2>&1; then
    WHY="bubblewrap cannot start a sandbox here (no user namespaces, or python3 is not /usr/bin/python3)"
  fi
  if [ -n "$WHY" ]; then
    SANDBOX=0; echo "WARNING: $WHY -- bots run WITHOUT the sandbox (fine for your own bots; the real event sandboxes them)" | tee "$OUT/sandbox_warning.txt" >&2
  fi
fi
if [ "$SANDBOX" = 1 ]; then
  # bubblewrap: no network, no other processes visible, read-only /usr, only the runtime and this
  # one bot file mounted, empty env, tmpfs /tmp. (Same uid; add --uid/--cap-drop/seccomp for a hostile event.)
  SB="bwrap --ro-bind /usr /usr --symlink usr/lib /lib --symlink usr/lib64 /lib64 --symlink usr/bin /bin --proc /proc --dev /dev --tmpfs /tmp --unshare-all --die-with-parent --new-session --clearenv --setenv PATH /usr/bin --ro-bind $RT /rt/swosbot.py"
  export SWOS_BOT1="$SB --ro-bind $B1 /bot/bot.py python3 -u -I -S /rt/swosbot.py /bot/bot.py 2>>$OUT/bot1.err"
  export SWOS_BOT2="$SB --ro-bind $B2 /bot/bot.py python3 -u -I -S /rt/swosbot.py /bot/bot.py 2>>$OUT/bot2.err"
else
  export SWOS_BOT1="python3 -u $RT $B1 2>>$OUT/bot1.err"
  export SWOS_BOT2="python3 -u $RT $B2 2>>$OUT/bot2.err"
fi
export SWOS_BOT_RESULT="$OUT/result.json" SWOS_BOT_TRACE="$OUT/trace.jsonl"
rm -f "$OUT/result.json"
if [ "$RENDER" = 1 ]; then
  # frames go through a FIFO straight into ffmpeg (a full match is ~6 GB of raw BGRA)
  rm -f "$OUT/frames.bgra"; mkfifo "$OUT/frames.bgra"
  # sound: the engine mixes 960 stereo samples (s16le, 48 kHz) per captured frame into this file; muxed in after the match
  rm -f "$OUT/audio.s16le" "$OUT/video_only.mp4"
  export SWOS_CAPTURE_RAW="$OUT/frames.bgra" SWOS_CAPTURE_LOG="$OUT/capture.jsonl" SWOS_CAPTURE_WAV="$OUT/audio.s16le"
  ffmpeg -loglevel error -y -f rawvideo -pix_fmt bgra -s 336x272 -r 50 -i "$OUT/frames.bgra" \
    -vf "scale=iw*5:ih*5:flags=neighbor,pad=2560:1440:(ow-iw)/2:(oh-ih)/2" -an \
    -c:v libx264 -preset ${PRESET:-veryfast} -crf ${CRF:-18} -pix_fmt yuv420p "$OUT/video_only.mp4" &
  FF=$!
fi
cd "$GAME"
( TIMEFORMAT="%R s wall, %U s user, %S s sys"; time timeout -k 5 "${TIMEOUT:-1800}" ./bin/SWOS.x86_64 > "$OUT/game.log" 2>&1 ) 2> "$OUT/time.txt" || true
cat "$OUT/result.json" 2>/dev/null || { echo "no result"; tail -5 "$OUT/game.log"; }
if [ "$RENDER" = 1 ]; then
  wait $FF; rm -f "$OUT/frames.bgra"
  # mux: video copied untouched, the engine's audio encoded to AAC (frame N of the video = samples N*960..N*960+959)
  ffmpeg -loglevel error -y -i "$OUT/video_only.mp4" -f s16le -ar 48000 -ac 2 -i "$OUT/audio.s16le" \
    -map 0:v -map 1:a -c:v copy -c:a aac -b:a ${ABR:-192k} -movflags +faststart "$OUT/match.mp4" \
    && rm -f "$OUT/video_only.mp4" "$OUT/audio.s16le"
  ls -la "$OUT/match.mp4"
fi
