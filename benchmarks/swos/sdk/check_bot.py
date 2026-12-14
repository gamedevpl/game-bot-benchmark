#!/usr/bin/env python3
"""check_bot.py -- offline conformance + speed test for a bot. Needs NO game and NO game data.

    python3 sdk/check_bot.py mybot.py [--states sdk/sample_states.jsonl.gz] [--bwrap] [--limit N]

It starts your bot exactly the way the match runner does (python3 -u -I -S sdk/swosbot.py mybot.py,
optionally inside the bwrap sandbox), pipes real recorded game states into it (6506 states recorded from
real matches, both teams' views, both halves, restarts, set pieces) and checks: every reply is "<dir> <fire>"
with dir in -1..7, no exceptions, and how long each decision takes. It does NOT play a match and does not
tell you whether your bot is any good -- states are replayed, your answers do not change them (and the
states are 10 frames apart, so a bot that counts frames of a button hold will see jumps).
Exit code 0 = OK, 1 = a rule would have been broken in a real match.
"""
import argparse, gzip, json, os, shutil, subprocess, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
HARD_MS = 2000          # the bridge's default per-decision limit (SWOS_BOT_TIMEOUT_MS): slower -> forfeit


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("bot")
    ap.add_argument("--states", default=os.path.join(HERE, "sample_states.jsonl.gz"))
    ap.add_argument("--limit", type=int, default=0, help="only the first N states")
    ap.add_argument("--bwrap", action="store_true", help="run inside the same bubblewrap sandbox as a match")
    ap.add_argument("--avg-budget-ms", type=float, default=5.0,
                    help="advisory: average ms per decision you should stay under (a match is ~16,500 decisions)")
    o = ap.parse_args()
    bot = os.path.abspath(o.bot)
    op = gzip.open if o.states.endswith(".gz") else open
    states = [l for l in op(o.states, "rt") if l.strip()]
    if o.limit:
        states = states[:o.limit]
    rt = os.path.join(HERE, "swosbot.py")
    if o.bwrap:
        if not shutil.which("bwrap"):
            sys.exit("bwrap not installed (apt install bubblewrap) -- run without --bwrap")
        cmd = ["bwrap", "--ro-bind", "/usr", "/usr", "--symlink", "usr/lib", "/lib", "--symlink", "usr/lib64", "/lib64",
               "--symlink", "usr/bin", "/bin", "--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp", "--unshare-all",
               "--die-with-parent", "--new-session", "--clearenv", "--setenv", "PATH", "/usr/bin",
               "--ro-bind", rt, "/rt/swosbot.py", "--ro-bind", bot, "/bot/bot.py",
               "python3", "-u", "-I", "-S", "/rt/swosbot.py", "/bot/bot.py"]
    else:
        cmd = [sys.executable, "-u", "-I", "-S", rt, bot]
    t_start = time.perf_counter()
    p = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, bufsize=1)
    lat, bad, dirs, fires = [], [], {}, 0
    forfeit = None
    for i, line in enumerate(states):
        t0 = time.perf_counter()
        try:
            p.stdin.write(line if line.endswith("\n") else line + "\n")
            p.stdin.flush()
            r = p.stdout.readline()
        except BrokenPipeError:
            r = ""
        dt = (time.perf_counter() - t0) * 1000
        if not r:
            forfeit = f"state {i}: bot process died / closed stdout (=> forfeit in a match)"
            break
        lat.append(dt)
        parts = r.split()
        try:
            d, f = int(parts[0]), int(parts[1])
            assert -1 <= d <= 7 and f in (0, 1) and len(parts) == 2
            dirs[d] = dirs.get(d, 0) + 1
            fires += f
        except Exception:
            bad.append((i, r.strip()))
        if dt > HARD_MS and not forfeit:
            forfeit = f"state {i}: decision took {dt:.0f} ms > {HARD_MS} ms (=> forfeit in a match)"
    p.stdin.close()
    try:
        p.wait(timeout=5)
    except subprocess.TimeoutExpired:
        p.kill()
    err = p.stderr.read()
    n_err = err.count("bot error")
    lat_s = sorted(lat)
    pc = lambda q: lat_s[min(len(lat_s) - 1, int(q * len(lat_s)))] if lat_s else float("nan")
    avg = sum(lat) / len(lat) if lat else float("nan")
    print(f"bot: {bot}\nstates answered: {len(lat)}/{len(states)}   total {time.perf_counter() - t_start:.1f} s")
    print(f"decision time ms: first {lat[0]:.1f} (includes interpreter start + import)  avg {avg:.2f}  p50 {pc(.5):.2f}  "
          f"p95 {pc(.95):.2f}  p99 {pc(.99):.2f}  max {max(lat):.1f}" if lat else "no answers")
    print(f"stick directions used: {dict(sorted(dirs.items()))}   fire held in {fires} of {len(lat)} replies")
    print(f"exceptions inside act() (each = neutral input that frame): {n_err}")
    ok = True
    if err.strip():
        print("--- bot stderr (first 15 lines) ---\n" + "\n".join(err.splitlines()[:15]))
    if bad:
        ok = False
        print(f"BAD REPLIES: {len(bad)} e.g. state {bad[0][0]}: {bad[0][1]!r} (an unparsable reply = forfeit)")
    if forfeit:
        ok = False
        print("FORFEIT: " + forfeit)
    if avg > o.avg_budget_ms:
        print(f"WARNING: average {avg:.1f} ms > advisory {o.avg_budget_ms} ms. A match is ~16,500 decisions per bot "
              f"(~{avg * 16500 / 1000:.0f} s of your bot's time); slow bots make the championship slow.")
    if n_err:
        print("WARNING: exceptions in act() -> fix them; the bot plays blind on those frames.")
    print("RESULT:", "OK" if ok else "FAIL")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
