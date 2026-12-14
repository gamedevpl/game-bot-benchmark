# SWOS Bot League — API reference (what your bot sees and what it can do)

Everything here was checked against the real engine's bot bridge (`src/bot_bridge.c` of the patched OpenSWOS
engine; in this PRIVATE package the engine is in `engine/`, its source snapshot in `engine/upstream/` + `engine/patches/`), the SDK (`sdk/swosbot.py`) and about 363,000 real player-states
recorded from real matches (`sdk/sample_states.jsonl.gz` holds 6,506 of them). Where something is an *observation*
rather than read from the code, it says so. Where the OpenSWOS game documentation backs a rule, it is cited as
`GAMEPLAY.md §x` (= `reference/OPENSWOS_GAMEPLAY.md`, optional reading, 380 KB, GPL).
**This describes the REAL engine** (where the event is played). The simulator in `sim/` implements the same protocol
and rules; where it differs in behaviour, §9 says so.

## 1. The whole contract in one paragraph

You write **one Python 3 file** with a function `act(s)`. A runtime (`sdk/swosbot.py`) reads one JSON line per
decision from stdin, wraps it in a `State` object, calls `act(s)` and writes `"<dir> <fire>"` back. The game
**waits** for your answer every frame (synchronous), so a seeded match is exactly reproducible. You control
**one player at a time** — the one the game has selected for you (`s.me`). You do not choose which
player that is (SWOS auto-selects, mostly the one nearest the ball); you only move the stick and press/hold
the one button. All other players of your team move by the game's own formation/AI.

```python
from swosbot import dir_to, PITCH, IN_PLAY      # helpers (the runtime provides this module)

def act(s):                       # called ~16,500 times per match
    me = s.me                     # your controlled Player, or None
    if me is None:
        return -1, False          # (direction -1..7, fire True/False)
    ...
```
Return value: `(direction, fire)`; `direction` an int `0..7` or `-1` (stick centred), `fire` truthy/falsy.
Anything else, an exception, or `None` → that frame is neutral input `(-1, False)`; the exception text goes to
stderr (`bot<N>.err`) and the match continues (no forfeit). Directions outside `-1..7` become `-1`.

**Never write to stdout.** It is the protocol channel (the runtime now redirects stray `print()` to stderr, but
use `sys.stderr` on purpose). Module-level state (globals) persists across calls — that is how you remember things.

## 2. The state your `act(s)` receives (SDK view — normalised)

The runtime mirrors the pitch so that **your team always attacks UP** (towards y = 129) and defends the goal at
y = 769. It un-mirrors your answer. Mirroring is `x' = 672 − x`, `y' = 898 − y`, velocities negated, directions
`(d + 4) % 8`. You never need to think about which half or which side you are on.

| attribute | meaning |
|---|---|
| `s.frame` | match frame number, 0 at the very first frame, +1 per 1/50 s of game time (~16,500 in a match) |
| `s.game_state` | the game's main state, see §6 (`100` = ball in play) |
| `s.game_state_pl` | the "play" sub-state, see §6 (`100` in play, `101` stopped, `102` waiting for a player's fire, else the restart type) |
| `s.half` | 1 or 2 |
| `s.minute` | game minute 0..90 (it is a 90-minute match squeezed into ~5.5 min of real game time) |
| `s.ball` | `Ball`: `x y z dx dy dz` (see §3) |
| `s.own`, `s.opp` | `Team` for your side / the opponent: `goals`, `has_ball`, `controlled`, `players` (list of 11, `Player` or `None`), `.me` |
| `s.me` | `s.own.me` — your controlled `Player`, or `None` if none is selected right now (`own.controlled == -1`) |
| `s.flip` | True if the runtime mirrored this state (your team was attacking down on the raw screen) |
| `s.raw` | the unmirrored raw JSON dict, §7 |

`Player` fields: `i` (slot 0..10 in the team list), `x y` (pixels), `dx dy` (pixels per frame), `dir`
(facing 0..7), `state` (§5), `sent_off` (0/1); method `dist(x, y)`.
Helpers: `dir_to(x0, y0, x1, y1)` → 8-way direction from a point towards another, `-1` if identical;
`PITCH` = `dict(x0=81, x1=590, y0=129, y1=769, cx=336, cy=449, goal_x0=306, goal_x1=366)`; `IN_PLAY = 100`.

## 3. Coordinates, units, pitch (normalised, y grows DOWN the screen)

* x → right, y → down (screen coordinates). `y` small = top of the screen.
* Pitch playing area: **x 81 … 590, y 129 … 769** (observed ranges of players/ball in play: x 78–593, y 129–769).
  Centre spot **(336, 449)**. Pitch is 510 × 640 px; a player runs ≤ ~4 px/frame (≈ 200 px/s), the ball ≤ ~4.7 px/frame.
* **You attack the goal on the line y = 129** (top) and **defend y = 769** (bottom). Goal lines are y = 129 / 769.
* **Goal mouth**: raw x 302 … 366 for both goals (the ball counts as in when `x−1` is in 302…366 and `z ≤ 15`,
  `src/game_timers.c`). After mirroring, the mouth you attack is x 302…366 *or* 306…370 depending on which team you are, so
  **x 306 … 366 is safe for both**; the crossbar is z = 15. Aim for x≈336 and you are inside either way.
* `ball.z` = height above ground in pixels (0 … ~37 seen); `dz` its vertical speed per frame. Players have no z.
  `dx dy dz` are per-frame velocities (fractions: the game stores 16.16 fixed point).
* Positions are integers; velocities floats with 3 decimals.
* The ball can be far outside the pitch while play is stopped (e.g. x = 1672 at the half-time break): ignore
  positions unless `game_state_pl` is `100` (or you are about to take a restart).

## 4. Directions and the one button

`0` = up (towards your goal-to-attack at y=129), `1` = up-right, `2` = right, `3` = down-right, `4` = down,
`5` = down-left, `6` = left, `7` = up-left, `-1` = stick centred. Diagonals mean both axes pressed. Player `dir` uses the same
numbering (the way the sprite faces; 0..7 in all recorded data).

**Fire** is "the button is held this frame". Semantics (empirically measured with probe bots at matches, consistent with
`GAMEPLAY.md §6.3, §12.2–12.5` and `docs/CONTROLS.md`):

| what you do | what happens |
|---|---|
| fire held **1 … 8 frames** and released, player has the ball | **tap = pass** (short pass to the team-mate lying nearest *along the stick direction*; with nobody there: a free pass along the stick). A tap near an opponent who has the ball = tackle/slide; with the ball dead it takes the restart (throw-in, free kick, corner…) |
| fire held **≥ 10 frames** (9 depends on frame parity), player has the ball | **shot / long kick**: the ball leaves **while the button is still held** (it does not wait for release), airborne (`dz` 1.25 up), at a *fixed* kick speed (+ the kicker's finishing/shooting skill). **Holding longer adds no power.** Measured: ball height `z>0` after 9–24 frames held, never after ≤ 8 frames. |
| stick direction during the next ~10 team updates (≈ 20 frames) after a pass/kick | **aftertouch**: pushing the stick sideways relative to the kick curls the ball (strongest in the first frames); pulling it *back* ~4 team-updates into a shot lifts it (chip/lob: 2.0 vs 1.25 dz). Keep fire as you like; the stick is what counts. |
| fire with no ball / opponent has it, near | tackle (sliding) |
| a restart is waiting (`game_state_pl == 102`) | the controlled player must walk to the ball and press fire (tap) — direction while pressing aims the kick |

**25 Hz detail.** The game only reads each team's input on every second frame (the two teams alternate, one per frame,
`GAMEPLAY.md §5.1`). A 1-frame press can fall on the frame that is not read and be lost: **hold a tap for ≥ 2
consecutive frames** (the example bots use 2). Fire counting is in team updates, i.e. 2 match frames each.

## 5. `Player.state` (sprite state)

`0` normal · `1` tackling (sliding) · `3` tackled · `4` goalkeeper catching · `5` throw-in · `6` keeper diving high ·
`7` keeper diving low · `8` static heading · `9` jump heading · `10` down · `11` keeper claimed ball · `12` booked ·
`13` rolling injured · `14` sad · `15` happy. (`2` is not named in the source. Seen in recorded matches: 0,1,3,5,6,7,12,13,14,15.)
`sent_off` 1 = red card (always 0 in all recorded matches).

**Slots.** `players[0]` is the goalkeeper; `1-4` defenders, `5-8` midfielders, `9-10` forwards (both teams played 4-4-2 in all recorded matches;
formation and line-up are fixed by the game — you cannot change tactics or substitute). At kick-off your slot 10 or 9 is the
kicker. The slot order never changes during a match.

**`team.controlled`**: slot index (0..10) of the player you steer, `-1` when none is selected (all of the pre-kick-off,
most of the dead-ball positioning phase, ~1.5 % of in-play frames). The game re-selects automatically when the ball changes
hands/moves; it is not something you request. Input while `-1` is ignored.
`has_ball`: **at least one player of that team is in contact with the ball this frame** (`playerHasBall`,
`GAMEPLAY.md §5`) — both teams can be `true` at once (≈ 40 % of in-play frames in recorded matches!). Do your own distance test if you need possession.

## 6. `game_state` and `game_state_pl`

`game_state` = what the match is doing; `game_state_pl` = the play sub-state. Observed combinations (frames per match in parentheses
for one 16,535-frame match):

| `game_state` | meaning | seen as `game_state_pl` |
|---|---|---|
| **100** | **ball in play** | `100` (9,744) |
| 0 | players going to initial positions (kick-off set-up; after goals/half-time) | `101` (stopped, 6) → `0` (walking in, 1,619) → `102` (kick-off ready, waits for fire, 28) |
| 1 / 2 | goal kick, left / right goal | `101` → same number (walking) → `102` |
| 3 | keeper holds the ball | `101` → `3` → `102` (waiting for the keeper's release; the bridge also treats this as a restart that can stall) |
| 4 / 5 | corner, left / right | `101` → same → `102` |
| 6–12 | free kicks (left 1-3, centre, right 1-3) | `101` → same → `102` |
| 13 | foul | `101` → `13` (referee, cards: long, ~680 frames) → `102` |
| 14 | penalty | not recorded |
| 15–20 | throw-ins: forward/centre/back × right(15,16,17) and left(18,19,20) | `101` → same → `102` |
| 21 | starting game (frames 0–99, players walk out) | `101` |
| 22 | camera going to showers (end of match) | `101` |
| 23 / 25 | going to half-time / result on half-time | `101` |
| 24 / 26 | players going to shower / result after the game | `101` |
| 27 / 28 | first extra time starting / ended | not used in a friendly |
| 29 | first half ended | `101` |
| 30 | game ended (final whistle; the engine writes the result 100 frames later) | `101` |
| 31 | penalties | not used |

`game_state_pl`: **`100`** = in play, **`101`** = stopped (referee/transition — nothing to do), **`102`** = *waiting on a
player*: a restart is ready and **needs a fire press** from the team that has the controlled player (`own.controlled >= 0`) — and
only that team's bot has to act —, any other value (= the `game_state`) = players are still walking to positions: walk your controlled player towards the ball.
If a restart waits > 250 frames (5 s) for a fire the bridge takes it for the bot whose controlled player is nearest the ball and charges a
"stall" to that bot (see §8). Kick-off of the 1st half: player 1; after a goal: the conceding side.

## 7. Raw JSON (what the bridge actually writes to stdin; also in `s.raw`)

One line per call, UTF-8, ~1 KB. Coordinates are **raw screen coordinates: y grows down, and "up the screen" is where team 2
attacks in the 1st half** — if you bypass `swosbot.py` you must do the mirroring yourself.

```json
{"frame":355,"player":1,"game_state":100,"game_state_pl":100,"half":1,"minute":0,
 "ball":{"x":336,"y":452,"z":0,"dx":0.000,"dy":3.473,"dz":0.000},
 "own":{"team_number":1,"attacking_up":false,"goals":0,"has_ball":false,"controlled":-1,
        "players":[[336,130,0.000,0.000,4,0,0], … 11 entries … ]},
 "opp":{ … same shape … }}
```
`player` 1 or 2 (which bot you are), `own/opp.team_number` equals it for `own`. `attacking_up`: true if this team attacks the goal at raw y≈129;
it flips at half-time (P1 attacks DOWN in the 1st half, UP in the 2nd). `players[i]` = `[x, y, dx, dy, dir, state, sent_off]` or `null` if the slot is
empty (never seen). `own.controlled`: slot index, `-1` none (`-2` = debug value "controlled sprite is not among the 11", never seen).
`opp.controlled` is given too (the opponent's selected player).
`minute` is read from the game clock digits (hundreds, tens, ones).

**Not in the state** (you must infer it): whose restart it is, the referee, stamina/skills of players, the score history, the remaining time other than
`minute`, which keeper is where beyond slot 0, the other bot's stick/fire. Opponent players' positions *are* in the state.

## 8. When `act` is called, timing, forfeits, match end (exactly as the bridge enforces)

* **Every match frame**, starting at `frame = 0` (before the kick-off: frames 0–99 are the walk-out, ~350 are pre-whistle), until the end. Operator can set
  `SWOS_BOT_EVERY=N` (default **1**): then you are called only when `frame % N == 0` and your last answer is **held** on the other frames.
  The championship uses 1. Player 1 is asked first, then player 2, **sequentially** — the game waits for both.
* **Per-decision time limit: 2000 ms** (`SWOS_BOT_TIMEOUT_MS`, default 2000), measured from writing the state to receiving the newline. The first call
  includes Python start-up and your imports. A slower reply, a reply that is not parseable (`sscanf("%d %d")` must read at least the first integer),
  a bot that exits/closes stdout, or a write failure → **forfeit: your process is killed, your team gets neutral input for the rest of the match**
  (the match goes on; the other bot keeps playing; the forfeit is listed in the result and the table, no automatic goals). Direction outside `-1..7` → `-1`; fire is `!= 0`.
* **Be fast anyway**: ~16,500 decisions per bot per match; the example bots use 0.05 ms on average. Keep your *average* under ~5 ms (advisory, not enforced); a 100 ms
  bot makes a single match take > 55 s of your bot's time alone. There is no CPU/memory limit beyond the sandbox's (none), so don't be silly.
* **Stall watchdog**: a restart waiting for fire > `SWOS_BOT_STALL` = 250 frames is taken by the bridge for the bot nearest the ball (fire for 3 frames); counted in `stalls`.
* **End**: after the final whistle (`game_state` 30) the bridge waits 100 more frames and writes `result.json` (`score [p1, p2]`, `match_frames`, `capped`, per-bot
  `calls ms_total ms_max stalls forfeit`). Caps (deterministic, both end the match on the current score, `capped: true`): `SWOS_BOT_OVERTIME` = 3000 frames after minute 90
  in the 2nd half (SWOS keeps the half going while the last team to touch the ball is in its attacking half — two passive bots can freeze that), and
  `SWOS_BOT_MAX_FRAMES` = 40000 absolute.
* **Determinism**: with the same two bot files, the same seed and a deterministic bot, matches are bit-identical (same trace). Bots that use `random` without a fixed
  seed, wall-clock time or anything else non-deterministic make their own matches non-reproducible — allowed, but the event runs fixed seeds.

## 9. The simulator (`sim/`) — what is the same, what is not

`sim/run_match.py BOT1 BOT2 SEED OUTDIR` / `sim/league.py` are a faster, approximate stand-in for the engine's `engine/run_match.sh` / `engine/league.py` (in this package both exist; the real engine is the default and the judge)
(python3 only, ~2–4 s per match). **Identical to the real bridge:** the JSON line (keys, order, number formats, raw coordinates), being asked
every frame (`--every N` = `SWOS_BOT_EVERY`), bots started as `python3 -u -I -S sdk/swosbot.py bot.py` with stderr to `bot<N>.err`, the
2000 ms reply limit and every forfeit reason (`reply timeout`, `unparsable reply`, `bot closed stdout`, `write failed`), the stall watchdog
(250 frames, fire for the bot whose controlled player is nearest the ball, counted in `stalls`), the overtime/max-frame caps, the 100-frame
end tail, `result.json` (+ `"engine": "swossim (approximation)"`, `"seed"`) and `trace.jsonl`. Also the same: 25 Hz input per team on
alternate frames, fire semantics (tap ≤ 4 team updates = pass to the team-mate along the stick or a free pass at 3.47 px/f; held to the 5th
update = shot at a fixed 4.28–4.53 px/f, dz 1.25, also first-time onto a loose ball; aftertouch curl/chip), game states and restart
sequences (`X/101 → X/X → X/102`), kick-off rules, the 98-in-play-frames game minute, half-time sequence, pitch geometry, goal mouth/crossbar,
player and ball speeds, ball friction/gravity/bounce (numbers in `sim/CALIBRATION.md`).
**Simplified / different:** team-mates follow a formation fitted to real matches plus one presser; keeper saves are a probability model;
50/50s are 50 % (no player skills, both squads identical); sliding tackles win/miss/foul by fixed probabilities; no penalties (a foul in the
box gives a free kick on the box line), no cards, injuries, substitutions; headers are crude; free-kick walls do not exist; the real teams'
strength difference (SENSIBLE FC v GAMESWORLD) is not modelled. Example: real `rusher` beats `chaser` head-to-head, the sim says the
opposite. Use the simulator to get the bot *correct and sensible*; do not tune to its quirks.
