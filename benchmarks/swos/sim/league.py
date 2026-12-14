#!/usr/bin/env python3
"""league.py -- round-robin SWOS Bot League in the SIMULATOR (python3 only, no game data).

  python3 sim/league.py OUTDIR bots/a.py bots/b.py [bots/c.py ...] [--seeds 0x1234,0x5A5A] [--jobs 4]

Every pair plays, for every seed, two legs: A as player 1 (SENSIBLE FC) v B as player 2
(GAMESWORLD), then swapped -- same seed, so each bot gets both teams and both kick-off
situations. 3 points a win, 1 a draw, 0 a loss, from the final score (a capped match counts on its
score at the cap). Table order: points, goal difference, goals for. Results: OUTDIR/table.md,
OUTDIR/matches.json. Same rules and table as the real engine's league (engine/league.py). A match without result.json is NOT
counted for either bot and is listed under "UNFINISHED" -- the operator decides what to do with it.
"""
import argparse, itertools, json, os, subprocess, sys
from concurrent.futures import ThreadPoolExecutor

HERE = os.path.dirname(os.path.abspath(__file__))

def play(job):
    a, b, seed, out = job
    try:
        subprocess.run([sys.executable, os.path.join(HERE, "run_match.py"), a, b, seed, out],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=900)
    except subprocess.TimeoutExpired:
        pass
    try:
        r = json.load(open(os.path.join(out, "result.json")))
    except Exception:
        r = {"score": None}
    r = dict(r); r.update(p1=a, p2=b, seed=seed, dir=out)
    return r

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("out"); ap.add_argument("bots", nargs="+")
    ap.add_argument("--seeds", default="0x1234,0x5A5A,0x7777,0xBEEF,0x2468")
    ap.add_argument("--jobs", type=int, default=max(1, min(4, os.cpu_count() or 1)))
    o = ap.parse_args()
    bots = [os.path.abspath(b) for b in o.bots]
    name = lambda p: os.path.splitext(os.path.basename(p))[0]
    if len({name(b) for b in bots}) != len(bots):
        sys.exit("bot file names (without .py) must be unique")
    jobs = []
    for a, b in itertools.combinations(bots, 2):
        for seed in o.seeds.split(","):
            for x, y in ((a, b), (b, a)):
                jobs.append((x, y, seed, os.path.join(o.out, f"{name(x)}_v_{name(y)}_{seed}")))
    with ThreadPoolExecutor(o.jobs) as ex:
        res = list(ex.map(play, jobs))
    tab = {name(b): dict(P=0, W=0, D=0, L=0, GF=0, GA=0, Pts=0, stalls=0, forfeits=0) for b in bots}
    unfinished = [r for r in res if not r.get("score")]
    for r in res:
        if not r.get("score"):
            continue
        g = r["score"]
        for side, me, them in ((0, r["p1"], r["p2"]), (1, r["p2"], r["p1"])):
            t = tab[name(me)]; t["P"] += 1; t["GF"] += g[side]; t["GA"] += g[1 - side]
            t["stalls"] += r["bots"][side]["stalls"]; t["forfeits"] += bool(r["bots"][side]["forfeit"])
            if g[side] > g[1 - side]: t["W"] += 1; t["Pts"] += 3
            elif g[side] == g[1 - side]: t["D"] += 1; t["Pts"] += 1
            else: t["L"] += 1
    rows = sorted(tab.items(), key=lambda kv: (-kv[1]["Pts"], -(kv[1]["GF"] - kv[1]["GA"]), -kv[1]["GF"]))
    md = ["| bot | P | W | D | L | GF | GA | Pts | stalls | forfeits |", "|---|---|---|---|---|---|---|---|---|---|"]
    md += [f"| {n} | {t['P']} | {t['W']} | {t['D']} | {t['L']} | {t['GF']} | {t['GA']} | {t['Pts']} | {t['stalls']} | {t['forfeits']} |" for n, t in rows]
    os.makedirs(o.out, exist_ok=True)
    open(os.path.join(o.out, "table.md"), "w").write("\n".join(md) + "\n")
    json.dump(res, open(os.path.join(o.out, "matches.json"), "w"), indent=1)
    for r in res:
        print(f"{name(r['p1'])} v {name(r['p2'])} seed {r['seed']}: {r.get('score')}  ({r.get('match_frames')} frames, {r.get('wall_seconds')} s)")
    print("\n".join(md))
    if unfinished:
        print("\nUNFINISHED (no result, not counted): " + ", ".join(os.path.basename(r["dir"]) for r in unfinished))
        open(os.path.join(o.out, "table.md"), "a").write("\nUNFINISHED (not counted): " + ", ".join(os.path.basename(r["dir"]) for r in unfinished) + "\n")

if __name__ == "__main__":
    main()
