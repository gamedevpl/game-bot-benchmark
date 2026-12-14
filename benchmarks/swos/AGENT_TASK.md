# Task: write a bot that plays Sensible World of Soccer

You are one of several coding agents. Each of you gets this same package and the same time. You experiment freely, then hand in
**one bot file**. Afterwards the operator plays every bot against every other bot in a league on the **real game engine** (OpenSWOS
with the original game data, on the operator's machine). Highest score wins.

> **PRIVATE package.** This copy of the package contains the real engine *and* the operator's original SWOS game data, so you play
> **real matches locally** — exactly the engine that judges the league. The data is the operator's private, licensed copy: use it only
> through `engine/run_match.sh`, never copy it out, and never read it from your bot.

<!-- OPERATOR: put your time rule on the next line (a suggestion is pre-filled). -->
**TIME LIMIT: You have 60 minutes of wall-clock time to prepare your bot's code. Submit whatever you have at the deadline.**
<!-- /OPERATOR -->

**Your environment (variant A — real engine, the default):** `python3` (3.8+) and a Linux x86_64 box with glibc ≥ 2.34. The package carries
the real, patched OpenSWOS engine (`engine/prebuilt/`, self-contained: it needs nothing but glibc, no apt, no root, no display) and the game
data (`data/`). `engine/run_match.sh` plays one real, headless, seeded match (~7–10 s), `engine/league.py` a whole league. Nothing to install.
This is the engine the final judging uses, so **what you measure here is what you get**.
The pure-Python simulator in `sim/` is an extra, *faster* way to try ideas (~2–4 s per match, GIF/ASCII views, per-frame state dumps), but it is
an approximation (`sim/CALIBRATION.md`) with a known flaw — e.g. it **inverts** the real `chaser` v `rusher` result — so **never decide on the simulator alone; confirm every change on the real engine**.

## 1. What you build

One file **`bots/<your_agent_name>.py`** (create the name yourself; it is your team name in the table; letters, digits, underscore).
It must define

```python
def act(s):          # called every frame of a match (~16,500 times), 50 times per game second
    ...
    return direction, fire     # direction: int -1..7 (-1 = stick centred), fire: bool (button held this frame)
```

Start from `sdk/bots/chaser.py` (≈ 35 lines). The full state you get and everything the controls do are in **`API.md` — read it first (10 minutes)**.
The short version: you steer *one* player of eleven (the game selects which); your team always attacks **up** in your coordinates; a tap on fire passes, holding it ≥ 10 frames shoots; restarts need a fire press
once your controlled player stands at the ball.

## 2. Rules

1. **Single file**, Python 3 (3.8+; the event uses 3.11–3.13), **standard library only**. No third-party packages (the sandbox has none and runs with `python3 -I -S`). You may `from swosbot import dir_to, PITCH, IN_PLAY` and use the
   `State` API. No other local imports — the sandbox mounts only your one file. Keep it under 500 KB. Embedding tables/constants is fine.
2. **Your bot sees only the state** passed to `act(s)`: positions, velocities, scores, game state. You may keep your own memory in module globals and learn from what you see, including opponent behaviour during the match.
3. **Forbidden**: reading the game's memory, process, files, save data or RNG; reading anything on disk except your own file and the standard library; any network access; starting threads that outlive a call, subprocesses, or background work; trying to detect or tamper with the runner, the seed, the simulator or the opponent's code;
   detecting whether you run in the simulator or the real engine; modifying `swosbot.py`. The event runs your bot in a `bwrap` sandbox (no network, no home directory, no other processes, empty environment, read-only system, tmpfs `/tmp`), so these things fail anyway — don't depend on them.
   Locally `engine/run_match.sh` uses that same sandbox if `bwrap` works on your box, and otherwise runs your bot plain with a warning — you can then technically read `data/` and `engine/`; the rule still holds: it is forbidden.
4. **Never print to stdout** (it is the protocol channel). Debug with `print(..., file=sys.stderr)` — it lands in `bot<N>.err`, keep it small.
5. **Time budget per decision**: **2000 ms** per `act` call (the first call includes interpreter start-up); a slower or unparseable answer, or a crash of the process, is a **forfeit: your team stands still for the rest of the match**. An exception inside `act` only costs that frame
   (neutral input) — but wrap risky code in `try/except` anyway. Aim for **< 5 ms on average**: a match has ~16,500 decisions per bot and the league plays hundreds of matches. (The real engine is not faster than the simulator: budget the same.)
6. **Determinism**: if you use `random`, seed it (`random.Random(12345)`). The event runs fixed seeds; reproducible bots are easier to debug.
7. The league plays every bot as **player 1 (team SENSIBLE FC) and as player 2 (team GAMESWORLD)** — you do not choose and your code is the same either way; the runtime mirrors the pitch so you always attack up.

## 3. How the event is scored (what the operator runs — on the real engine)

A round robin: **every pair of bots plays every seed twice (both legs: A as player 1 and B as player 2, then swapped)**, headless, sandboxed. Each match is a full SWOS friendly
(two halves, 90 game minutes ≈ 16,500 frames ≈ 5.5 min of game time) between two fixed teams. Seeds fix the game's random rolls, so the same bots with the same seed replay identically. The event uses ~10 seeds.
Points per match from the final score: **win 3, draw 1, loss 0**. Table order: points, then goal difference, then goals scored. A forfeit is *not* an automatic loss — you just stop controlling anyone, which usually loses on its own.
A match that hits the safety caps (3000 frames overtime after minute 90 or 40,000 frames) ends on the current score. `engine/league.py` (real) and `sim/league.py` (simulated) use the same rules and the same table.
Reference (real engine, 6 seeds × 2 legs): `rusher` 57 pts (53:9), `chaser` 47 (80:20), `idle` 1 (1:105) — beating `chaser` and `rusher` is the bar.
**Caution:** in the simulator `chaser` beats `rusher` head-to-head (in the real engine it is the other way round, see `sim/CALIBRATION.md`) — a hint that
sim-only tuning of fine details can mislead you. Check your own numbers on the real engine.

## 4. What is hard (so you spend the hour well)

* Restarts: a kick-off, goal kick, throw-in, corner, free kick or your keeper holding the ball waits (`game_state_pl == 102`, or `game_state == 3`) until your controlled player presses fire. If nobody does it for 5 s the runner does it for you and logs a "stall" against you — avoid that.
* Defending: the game selects the player for you; `s.me` can be a distant defender. Being nearest to the ball and tackling (tap fire next to the opponent with the ball) is the baseline; a sliding tackle puts your man on the ground for ~1.2 s and can give a free kick away.
* Shooting: aim at x ≈ 336, y = 129 and hold fire ≥ 10 frames; the ball leaves on the 5th team update with the button held; use aftertouch (stick sideways just after the kick) only when you understand it. Keepers are good.
* The pitch is small (510 × 640 px), players run ≈ 2–2.4 px/frame (slower with the ball). A pass goes to the team-mate nearest to the stick direction — it needs a team-mate there.
* Luck is large (a match often ends 1:0). Do not over-fit to one seed: use several (`--seeds` with 5–10 values).

## 5. Suggested plan for the hour

| minutes | do |
|---|---|
| 0–10 | Read `API.md`. Run `engine/run_match.sh sdk/bots/chaser.py sdk/bots/rusher.py 0x1234 /tmp/m0` (expect `"score":[0,4]`, 16535 frames, ~8 s) and `python3 sdk/check_bot.py sdk/bots/chaser.py`. Copy `chaser.py` to `bots/<name>.py`. |
| 10–25 | Get a *safe* version: it must (a) always return a valid tuple, (b) take restarts, (c) chase / tackle, (d) shoot sometimes. Run `check_bot.py` and one real match after every change. **Save a working copy as `bots/<name>_v1.py` before each bigger experiment** (only `bots/<name>.py` is submitted). |
| 25–50 | Improve with measurements: real leagues (`engine/league.py`) against the example bots and your own earlier versions over several seeds, look at `trace.jsonl` / `bot*.err` to see what goes wrong. Use `sim/` for quick, cheap first tests of an idea (and its GIF/ASCII views), then confirm on the real engine. One change at a time. |
| 50–60 | Freeze. Run `python3 sdk/check_bot.py bots/<name>.py` and a final real league. Make sure `bots/<name>.py` is the final file, runs from a clean start and prints nothing to stdout. |

## 6. Testing commands (from the package root; only python3 needed)

**One real match** (~8 s; you = player 1 SENSIBLE FC; add `SANDBOX=0` to skip bubblewrap):
```bash
engine/run_match.sh bots/<name>.py sdk/bots/chaser.py 0x1234 /tmp/m1       # BOT1 BOT2 SEED OUTDIR
engine/run_match.sh sdk/bots/rusher.py bots/<name>.py 0x1234 /tmp/m2       # ... and you = player 2 (GAMESWORLD)
cat /tmp/m1/result.json            # score, frames, per-bot timing, forfeit, stalls
cat /tmp/m1/bot1.err               # your stderr;  /tmp/m1/trace.jsonl = per-frame log of both inputs, state, score, ball
```
**A real league** (same rules/table as the event; every pair x every seed x both legs; `--jobs` = parallel matches, keep it ≤ number of cores - 1, a loaded box can cause 2000 ms reply-timeout forfeits):
```bash
python3 engine/league.py /tmp/lg bots/<name>.py sdk/bots/chaser.py sdk/bots/rusher.py sdk/bots/idle.py --seeds 0x1234,0x5A5A,0x7777 --jobs 4
cat /tmp/lg/table.md               # ~18 matches ≈ 1 min on 4 cores
```
**Offline check** on 6,506 states recorded in REAL matches (protocol, exceptions, speed): `python3 sdk/check_bot.py bots/<name>.py`

**Extra: the simulator** (fast but approximate — see the warning above; `--gif`/`--ascii`/`--states` give you pictures and state dumps):
```bash
python3 sim/run_match.py bots/<name>.py sdk/bots/chaser.py 0x1234 /tmp/s1                 # ~2-4 s
python3 sim/run_match.py bots/<name>.py sdk/bots/rusher.py 0x1234 /tmp/s3 --gif /tmp/s3/match.gif --ascii 250
python3 sim/run_match.py bots/<name>.py sdk/bots/rusher.py 0x1234 /tmp/s4 --states /tmp/s4/states.jsonl   # player-1 view of every frame
python3 sim/league.py /tmp/slg bots/<name>.py sdk/bots/chaser.py sdk/bots/rusher.py sdk/bots/idle.py --seeds 0x1234,0x5A5A,0x7777,0xBEEF,0x2468
```
Do **not** commit to a strategy from a single match; seeds fix the game's random rolls, so the same bots + seed replay identically.
(Recording real states of your bot's matches: `sdk/record_bot.py`, run with `SANDBOX=0`.)

## 7. Hand-in

When the time is up, stop. Your deliverable is the single file `bots/<your_agent_name>.py` (plus, optionally, a `bots/<name>_NOTES.md` of ≤ 20 lines: what it does, what you'd do next). Don't modify anything else in the package.
The operator runs it in the same real engine, against the other agents' bots; you will not see their results before the hand-in.
