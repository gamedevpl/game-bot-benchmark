> **PRIVATE package note:** this copy ships a ready-to-run engine in `prebuilt/` (see `prebuilt/BUILD.md`) and the game data in `../data/`; `run_match.sh` defaults to them. The text below was written for the operator's from-source set-up (`build_engine.sh`, data via `install_data.sh`); `build_engine.sh` is kept as a fallback (its output `build/openswos` is preferred by `run_match.sh` once it exists; `install_data.sh` is not included because the data is already installed).

# engine/ — the patched OpenSWOS that runs the matches

## What it is, licence, provenance

* **OpenSWOS** (https://github.com/benbaker76/OpenSWOS, https://openswos.net) — a C port of Sensible World of Soccer (reverse-engineered Amiga game logic), SDL2.
  **Licence: GNU GPL v3 or later** (`LICENSE-OpenSWOS-GPL-3.0.txt`, copied from the repo; the README says the *game data is not covered*). GPL permits redistributing the source
  (and modified source) under the same licence, so this package includes it. `third_party/swosgfx` (MIT, benbaker76; for the `swosdata` converter) and `third_party/swos-competition-engine/rules` (MIT, Davide Lorigliola; compiled into the game) are included.
* **Exact revision:** `ab1a4b3355a943f1ee686639b17b0a5ee41ac3a4` ("Team training: the PLAY MATCH screen before kick-off (report 0061)", 2026-11-09), swosgfx at `4853d81535880f9e3e0996eeedae6fb3b53b7ca1`, swos-competition-engine at `87b65278a15007223ec4f387f1027eb4d5cd7625`.
* `upstream/openswos-ab1a4b3-subset.tar.gz` (4.9 MB) = `git archive` of just what the headless Linux build needs from that commit (`Makefile src include scripts third_party tools bin/data_json bin/data bin/setup`
  + swosgfx `lib/` + swos-competition-engine `rules/`). **It contains no game data** (it is the public repo's source; `bin/data_json` holds only menus/tactics/competition/translation JSON; no graphics, sound, teams).
  If you would rather not re-host it: delete it and run `UPSTREAM=git engine/build_engine.sh` (clones the three repos at the revisions above; needs network).
* `patches/0001-swos-bot-league.patch` (1,164 lines; **our changes, GPL-3.0-or-later like upstream**): adds `src/bot_bridge.c` (the bot protocol, this package's API) and `src/capture.c` (a headless menu driver
  that walks the menus to a seeded friendly, pins the RNG and owns the game clock so matches are deterministic; optional raw-frame/WAV capture for videos), plus ~25 lines of hooks in 8 existing files
  (`game_loop.c`, `platform_sdl.c`, `input_sdl.c`, `menu_system.c`, `move_camera.c`, `audio_sdl.c`, `replay_test.c`, `career_autopilot.c`). Gameplay code is untouched. It is a research prototype: `capture.c` still has debug
  leftovers (a SIGUSR1 backtrace handler).

## Build (Linux x86_64, tested on Debian 13 / gcc 14 / SDL 2.32)

```bash
sudo apt install build-essential patch libsdl2-dev pkg-config bubblewrap python3   # bubblewrap = the bot sandbox
engine/build_engine.sh          # unpack snapshot -> apply patch -> make X86_64=1 NETPLAY=0 SHADERCC=0 (~10 s) + swosdata CLI
# result: engine/build/openswos/bin/SWOS.x86_64   and   engine/build/openswos/tools/swosdata/build/swosdata
```
Dependencies actually used: gcc, **GNU make**, `patch`, `tar`, python3 (bots/runner), SDL2 development files for linking and `libSDL2-2.0.so.0` at run time (SDL's own run-time deps are pulled
in by the distro package; the engine runs with `SDL_VIDEODRIVER=dummy`/`SDL_AUDIODRIVER=dummy`, no display or sound card needed), `bwrap` for the sandbox, `ffmpeg` only for optional video rendering.
`NETPLAY=0 SHADERCC=0` avoid needing g++, glslang and SPIRV-Cross. On a machine without root/libsdl2-dev (how the author's box was built) unpack the `libsdl2-dev` and `make` `.deb`s into a folder and
`SDL_SYSROOT=/that/folder PATH=/that/folder/usr/bin:$PATH engine/build_engine.sh`.
**Not tested:** macOS, Windows (OpenSWOS itself supports them, but this patch and `bwrap` were only run on Linux; `bwrap` is Linux-only — on a Mac run the whole thing in a Linux VM/container, mount your game data in).

## Files here

| file | what |
|---|---|
| `build_engine.sh` | the build above |
| `SWOS.ini` | **pinned engine settings** (the game's own default file). `run_match.sh` gives every match a private `HOME` with this file. Needed: with the engine's *built-in* defaults (no ini) the simulation differs — `[video] widescreen` changes the match (measured: 1:3 in 17,390 frames instead of 0:4 in 16,535, 2.5× slower) — so results are only comparable with this file. |
| `run_match.sh BOT1 BOT2 SEED OUTDIR [render]` | one match, sandboxed bots (`SANDBOX=0` plain). Teams SENSIBLE FC (player 1) v GAMESWORLD (player 2), the game's "original custom teams". Writes `result.json trace.jsonl game.log bot1.err bot2.err time.txt` |
| `league.py OUTDIR bots… [--seeds a,b,c] [--jobs 4]` | round robin, every pair × every seed × both legs, 3/1/0; writes `table.md matches.json`; lists unfinished matches |
| `patches/`, `upstream/`, `LICENSE-OpenSWOS-GPL-3.0.txt` | source provenance |
| `reference/OPENSWOS_GAMEPLAY.md` | upstream's 380 KB gameplay specification (GPL, optional reading) |

## The sandbox command (what `run_match.sh` wraps around each bot; same uid, no root needed)

```
bwrap --ro-bind /usr /usr --symlink usr/lib /lib --symlink usr/lib64 /lib64 --symlink usr/bin /bin \
      --proc /proc --dev /dev --tmpfs /tmp --unshare-all --die-with-parent --new-session --clearenv \
      --setenv PATH /usr/bin --ro-bind sdk/swosbot.py /rt/swosbot.py --ro-bind <bot.py> /bot/bot.py \
      python3 -u -I -S /rt/swosbot.py /bot/bot.py 2>>bot1.err
```
Tested with a probe bot that tried to read/connect/write: inside, `$HOME`, `/workspace`, `/etc`, the game data and other processes are invisible (only pids 1–2), the network is unreachable, `/usr`/runtime are read-only, `/tmp` is a private
tmpfs, the environment is empty. **Not limited:** CPU, memory, stderr size (`bot<N>.err` grows without bound — a hostile bot can fill the disk), process count. For a hostile event add `--rlimit`s / `prlimit`, a cgroup
or a container, `--cap-drop ALL`, and a seccomp filter; for a friendly agent contest this is plenty. `python3 -I -S` means no site-packages and no user site: bots are stdlib-only by construction.

## Engine env vars you may tune (all read in `src/bot_bridge.c` / `src/capture.c`)

`SWOS_BOT1`, `SWOS_BOT2` (shell commands), `SWOS_BOT_EVERY` (1), `SWOS_BOT_TIMEOUT_MS` (2000), `SWOS_BOT_STALL` (250), `SWOS_BOT_OVERTIME` (3000), `SWOS_BOT_MAX_FRAMES` (40000), `SWOS_BOT_END_TAIL` (100),
`SWOS_BOT_RESULT`, `SWOS_BOT_TRACE`; `SWOS_CAPTURE_SEED`, `SWOS_CAPTURE_PATH` (menu path), `SWOS_CAPTURE_RAW`/`LOG`/`WAV` (video capture), `SWOS_ASSETS` (data folder). `run_match.sh` sets the first group's defaults and the seed/path.
