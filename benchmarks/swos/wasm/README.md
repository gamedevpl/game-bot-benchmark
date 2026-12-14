# OpenSWOS Zero-Asset WebAssembly Core

This directory contains the C harness (`wasm_match.c`) and reproducible build script (`build_wasm.sh`) that compile the real [OpenSWOS](https://github.com/benbaker76/OpenSWOS) 50 Hz match engine (pinned commit `ab1a4b3355a943f1ee686639b17b0a5ee41ac3a4`, GNU GPL v3.0 or later) into `docs/wasm/openswos_match.{js,wasm}` (~130 KB).

## Zero Copyrighted Assets
- **No original SWOS graphics, palettes, pitch maps, audio samples, or `TEAM.*` files are compiled or shipped.**
- Both squads are populated in memory with synthetic 4-4-2 rosters.
- All match visuals (Canvas 2D pixel art) and sound effects (Web Audio API synthesis) are 100% original code driven by the live exported simulation state and per-frame SFX/event bitmasks.

## License (GNU GPL v3.0+)
OpenSWOS is licensed under the GNU General Public License v3.0 or later. Full license text is included in [`LICENSE-OpenSWOS-GPL-3.0.txt`](./LICENSE-OpenSWOS-GPL-3.0.txt), and `wasm_match.c` is provided under the same license so anyone can inspect or rebuild `docs/wasm/openswos_match.wasm`.

## Rebuilding
```bash
# Requires Emscripten SDK (emcc on PATH)
./build_wasm.sh
```
