#!/usr/bin/env python3
"""check_data.py [ASSETS_DIR] [--smoke] -- is the operator's OpenSWOS game data in place and the right one?

ASSETS_DIR defaults to $SWOS_ASSETS, else ../data (this package). Compares every file with engine/assets.md5 (the md5 of
each file OpenSWOS Setup makes from the GOG PC release 2.0.0.1; the files themselves are NOT shipped).
  REQUIRED to start a headless match (tested): data/, grafs_dos/, grafs_aga/, amiga/   (~2 MB)
  OPTIONAL (tested, a match runs without them; left out of the PRIVATE package to keep it small): sound_dos/, grafs_2020/, data_json/
--smoke  also plays a 1,200-frame match (24 s of game time, ~1 s wall) with two idle bots to prove the engine starts.
Without data the engine does NOT print an error: it spins at 100% CPU before the main menu and never answers,
so this check (and --smoke's 30 s timeout) is the way to know.
"""
import hashlib, os, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
REQUIRED = ("data/", "grafs_dos/", "grafs_aga/", "amiga/")


def md5(p):
    h = hashlib.md5()
    with open(p, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    root = os.path.expanduser(args[0] if args else os.environ.get("SWOS_ASSETS") or os.path.join(HERE, "..", "data"))
    root = os.path.normpath(root)
    smoke = "--smoke" in sys.argv
    exp = {}
    for line in open(os.path.join(HERE, "assets.md5")):
        h, p = line.split(None, 1)
        exp[p.strip()] = h
    print(f"assets dir: {root}")
    if not os.path.isdir(root):
        print("MISSING: folder does not exist -> the data/ folder of this package is missing")
        sys.exit(1)
    missing, wrong = [], []
    for p, h in exp.items():
        fp = os.path.join(root, p)
        if not os.path.isfile(fp):
            missing.append(p)
        elif md5(fp) != h:
            wrong.append(p)
    req_missing = [p for p in missing if p.startswith(REQUIRED)]
    req_wrong = [p for p in wrong if p.startswith(REQUIRED)]
    print(f"files expected {len(exp)}: ok {len(exp) - len(missing) - len(wrong)}, missing {len(missing)}, different {len(wrong)}")
    for p in req_missing[:10]:
        print("  REQUIRED MISSING:", p)
    for p in req_wrong[:10]:
        print("  REQUIRED DIFFERENT (other edition/language?):", p)
    opt = [p for p in missing + wrong if not p.startswith(REQUIRED)]
    if opt:
        print(f"  optional parts missing/different: {len(opt)} (e.g. {opt[0]}) -- matches still run")
    ok = not req_missing and not req_wrong
    if ok and smoke:
        engine = HERE
        idle = os.path.join(HERE, "..", "sdk", "bots", "idle.py")
        out = "/tmp/swos_check_data_smoke"
        env = dict(os.environ, SWOS_ASSETS=root, SWOS_BOT_MAX_FRAMES="1200", TIMEOUT="30", SANDBOX="0")
        r = subprocess.run([os.path.join(engine, "run_match.sh"), idle, idle, "0x1234", out], env=env, capture_output=True, text=True)
        if '"score"' in r.stdout:
            print("SMOKE: engine started and played 1,200 frames:", r.stdout.strip()[:80], "...")
        else:
            ok = False
            print("SMOKE FAILED (no result in 30 s): engine not built / data unusable. Last log lines:\n" + (r.stdout + r.stderr)[-600:])
    print("RESULT:", "OK" if ok else "FAIL")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
