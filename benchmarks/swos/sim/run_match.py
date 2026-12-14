#!/usr/bin/env python3
"""run_match.py -- play one simulated match (no game data, no engine; python3 only).

  python3 sim/run_match.py BOT1.py BOT2.py [SEED] [OUTDIR] [--ascii N] [--gif FILE] [--every N] [--timeout-ms MS]

BOT1 is player 1 (team 1, attacks DOWN the screen in the 1st half), BOT2 player 2. SEED e.g. 0x1234.
OUTDIR (default runs/BOT1_v_BOT2_SEED) gets result.json, trace.jsonl, bot1.err, bot2.err -- the same files
and formats as the real engine's run_match.sh.  --ascii N prints a top-down ASCII picture every N frames
(to OUTDIR/ascii.txt); --gif FILE writes a small top-down animated GIF (every 10th frame of the ball in play).
A bot argument that does not end in .py is run as a shell command (like the engine bridge does).
"""
import argparse, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import swossim, render


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("bot1"); ap.add_argument("bot2")
    ap.add_argument("seed", nargs="?", default="0x1234"); ap.add_argument("out", nargs="?")
    ap.add_argument("--every", type=int, default=int(os.environ.get("SWOS_BOT_EVERY", 1)))
    ap.add_argument("--timeout-ms", type=int, default=int(os.environ.get("SWOS_BOT_TIMEOUT_MS", 2000)))
    ap.add_argument("--stall", type=int, default=int(os.environ.get("SWOS_BOT_STALL", 250)))
    ap.add_argument("--overtime", type=int, default=int(os.environ.get("SWOS_BOT_OVERTIME", 3000)))
    ap.add_argument("--max-frames", type=int, default=int(os.environ.get("SWOS_BOT_MAX_FRAMES", 40000)))
    ap.add_argument("--ascii", type=int, default=0, metavar="N", help="ASCII frame every N frames -> OUTDIR/ascii.txt")
    ap.add_argument("--gif", metavar="FILE", help="top-down animated GIF of the match (every 10th in-play frame)")
    ap.add_argument("--gif-every", type=int, default=10)
    ap.add_argument("--no-trace", action="store_true")
    ap.add_argument("--states", metavar="FILE", help="also write every frame's state JSON (player-1 view) to FILE")
    o = ap.parse_args()
    seed = int(o.seed, 0)
    name = lambda p: os.path.splitext(os.path.basename(p))[0] if p.endswith(".py") else "cmd"
    out = o.out or os.path.join("runs", f"{name(o.bot1)}_v_{name(o.bot2)}_{o.seed}")
    hooks = []
    if o.ascii:
        os.makedirs(out, exist_ok=True)
        fa = open(os.path.join(out, "ascii.txt"), "w")
        hooks.append(lambda m: m.frame % o.ascii == 0 and fa.write(render.ascii_frame(m) + "\n"))
    gif = None
    if o.gif:
        gif = render.GifWriter(o.gif)
        hooks.append(lambda m: (m.gs == 100 and m.frame % o.gif_every == 0) and gif.add(m))
    if o.states:
        fs = open(o.states, "w")
        hooks.append(lambda m: fs.write(m.state_json(1)))
    hook = (lambda m: [h(m) for h in hooks]) if hooks else None
    r = swossim.run_match(o.bot1, o.bot2, seed, out, every=o.every, timeout_ms=o.timeout_ms, stall=o.stall,
                          overtime=o.overtime, max_frames=o.max_frames, trace=not o.no_trace, frame_hook=hook)
    if gif:
        gif.close()
    print(open(os.path.join(out, "result.json")).read().strip())


if __name__ == "__main__":
    main()
