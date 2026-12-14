# swossim — calibration against the real engine (and its honest limits)

Real data used (all from the patched OpenSWOS engine with the original game data, pinned `SWOS.ini`, same bridge):
* 2 matches recorded **every frame** from player 1's view (chaser v rusher, seeds 0x1234 and 0x7777; 33,541 states, 740k player-states),
* `sdk/sample_states.jsonl.gz` (6,506 states, every 10th frame) and earlier probe matches (fire-hold probe, kick-off timeline),
* a real league: chaser, rusher, idle × 6 seeds (0x1234, 0x5A5A, 0x7777, 0xBEEF, 0x2468, 0x1357) × both legs = 36 matches, traces + results,
* OpenSWOS `GAMEPLAY.md` (in `../reference/`) for the constants it documents.
The same measurement scripts were run on simulator output (same JSON) — the "sim" column.

## 1. Constants and per-frame physics (units: px, frames; 50 frames = 1 s)

| quantity | real (measured or GAMEPLAY.md) | sim |
|---|---|---|
| ball friction on the ground | 16/516 = 0.031 per frame (doc); measured free ball: 0.027–0.031 (most frames), p90 0.09–0.14 incl. contacts | 0.030 (p50 0.03) |
| ball friction in the air | 10/516 = 0.019 (doc); measured p50 0.02 | 0.0194 |
| gravity | 4608/65536 = 0.0703 (doc); measured 0.07 | 0.0703 |
| bounce | measured dz −1.195 → 0.753, −2.219 → 1.361 (×0.61–0.70); settles below ~0.6 | ×0.63, settle < 0.6 |
| shot / long kick | 2208/516 = 4.28 + skill, dz 1.25 (doc); measured airborne v0 p90 4.31, max 4.75, dz 1.18 after 1 frame; peak z p50 11 | 4.28–4.53, dz 1.25; peak z 11 (no aftertouch) |
| chip | dz 2.0 (doc); measured max z 36–37 | dz 2.0 via aftertouch pull-back, max z ≈ 28–37 |
| free pass / kick-off tap | 1792/516 = 3.47 (doc); measured kick-off ball dy 3.473 | 3.47 |
| restart taps (goal kick, corner, throw, free kick) | measured 3.23–3.51 / 4.13–4.23 / 3.5–3.9 / 3.6–4.0, ground (throws dz −0.07) | pass table 2.6 + 0.008·dist, 2.2–4.2 |
| keeper throw | measured 2.99–3.68, dz 0.64–0.70 | ≤ 3.0, dz 0.7 |
| player run speed | 928–1250/516 = 1.80–2.42 (doc); measured outfield p50 2.16, p90 2.35 | per slot uniform 1.95–2.40 (p50 2.10, p90 2.30) |
| with the ball | −12.5 % (doc); measured controlled+ball p50 1.82–1.97, max 2.15 | ×0.875 |
| keeper | measured p50 1.99–2.00, dive max 3.97–4.00 | 2.0, dive ≤ 3.8 |
| sliding tackle | measured 3.5 px/f, −0.094 per frame, 62 frames in state 1 (18–44 when it meets ball/man) | 3.5, −0.094, 62 / 44 |
| dribble: ball ahead of the player | measured p50 5.0, p90 6.4 px | 3.6–6.4 (p50 5.0, p90 6.3–7.0) |
| `has_ball` | true ⇔ a player within ~6–7 px (true: nearest p90 6.3; false: nearest p10 8.2); both teams true 26–43 % of in-play frames | radius 7 px; both true 48–58 % |
| game clock | exactly 98 in-play frames per game minute; stops when the ball is dead | 98 |
| input | each team read at 25 Hz on alternate frames; shot fires on the 5th held team update (9–10 frames); ≤ 8 frames = tap | same |
| goal | `x−1` in 302..366 and z ≤ 15 at the line; crossbar 15, net top 19; posts 296–372 | same |

## 2. Match structure (frames)

| | real | sim |
|---|---|---|
| walk-out, kick-off | gs 21/101 frames 0–99; 0/101 at 100; 0/0 101–352; 0/102 at 353; play 355 | identical (0/102 at 353–354) |
| kick-off after a goal | conceding side; walk 252–296 | conceding side; walk 257–295 |
| restart walks | goal kick 152–197, corner 133–134, throw 134–145, keeper 3, foul 274–680 | 182–220, 125–163, 132–170, 3, 298–678 |
| half-time | 29/101 99 → 23/101 250 → 25/101 700 → 22/101 100 → kick-off by P2 | identical |
| in-play frames per half (chaser v rusher) | 4,582–5,149 | 4,427–4,561 |
| match length chaser v rusher | 14,636–17,717 (mean 16,269) | 13,146–17,708 (mean 15,319) |
| with `idle` | 29,392–40,000, 16 of 24 capped at 40,000 | 19,665–40,000, 14 of 24 capped |

## 3. Behaviour comparison (2 full-frame matches each, chaser v rusher 0x1234 / 0x7777)

| | real | sim |
|---|---|---|
| exclusive-possession changes per 1000 in-play frames | 12.0 / 14.1 | 15.0 / 11.0 |
| nearest NON-controlled defender to the ball, p10/p50/p90 | 7–8 / 26–31 / 61–64 px | 11–12 / 22–30 / 55–60 px (one "presser" per team; without it 23/44/79) |
| airborne kicks (shots, long balls) per match | 74 / 76 | 86 / 50 |
| sliding tackles per match | 22 / 23 (won ~25 %, fouls 10–20 %) | 27 / 26 (won ~55 %, fouls ~4 %) |
| team formation | off-ball players fitted per slot to ball position + possession (least squares, residual 5 px keeper, 33–67 px outfield) | that fit (`FORMATION` in swossim.py) |

## 4. Sim-to-real check: the same 36 matches in both (6 seeds × 3 pairs × 2 legs)

League table:

| bot | real P | W-D-L | GF:GA | **Pts** | | sim P | W-D-L | GF:GA | **Pts** |
|---|---|---|---|---|---|---|---|---|---|
| rusher | 24 | 18-3-3 | 53:9 | **57** | | 24 | 12-3-9 | 54:23 | **39** |
| chaser | 24 | 15-2-7 | 80:20 | **47** | | 24 | 21-3-0 | 82:7 | **66** |
| idle | 24 | 0-1-23 | 1:105 | **1** | | 24 | 0-0-24 | 0:106 | **0** |

Per pair (sum of 12 matches):

| pair | real goals | real W-D-L / goals per match | sim goals | sim W-D-L / goals per match |
|---|---|---|---|---|
| chaser v idle | 71:1 | 12-0-0 / 1–14 | 59:0 | 12-0-0 / 1–7 |
| rusher v idle | 34:0 | 11-1-0 / 0–6 | 47:0 | 12-0-0 / 1–9 |
| chaser v rusher | **9:19** | 3-2-7 / 0–6 | **23:7** | 9-3-0 / 0–5 |

Match by match, chaser v rusher (score as P1:P2):

| seed | chaser (P1) v rusher real | sim | rusher (P1) v chaser real | sim |
|---|---|---|---|---|
| 0x1234 | 0:4 | 1:0 | 1:5 | 1:3 |
| 0x5A5A | 1:1 | 1:1 | 1:0 | 0:2 |
| 0x7777 | 1:0 | 3:0 | 3:0 | 0:1 |
| 0xBEEF | 1:0 | 0:0 | 3:1 | 1:1 |
| 0x2468 | 0:1 | 3:2 | 2:0 | 1:3 |
| 0x1357 | 0:0 | 2:1 | 3:0 | 0:3 |

**What matches:** idle loses every match in both (sim 0:106, real 1:105); total goals per bot are close (chaser 82 v 80, rusher 54 v 53);
goals per match and score ranges are in the real range; match lengths, restart sequences and walk durations, stall counts of idle (sim 2,013, real 1,662 over its 24 matches).
**What does not:** the head-to-head of the two active bots is **inverted** (real rusher 19:9, sim chaser 23:7), so the sim ranks chaser first.
I did not find the cause in the time available; candidates: keeper catches far more often in the sim (keeper holds per match: real 16 chaser-rusher / 48 chaser-idle / 65 rusher-idle, sim 29 / 104 / 41)
and the real game sends many more shots wide or over (goal kicks per match real 9.6 / 11.6 / 28, sim 5.8 / 2.7 / 9.2), sliding tackles win the ball more often in the sim,
`has_ball` is true for both teams more often in the sim (which blocks rusher's shooting rule), and real rusher shoots ~20 times a match from 0–250 px against ~6 in the sim.
Side bias: the real game favours player 2 (20 mirror matches chaser v chaser: P1 16 goals, P2 28); the sim has identical squads and no side bias
(chaser mirror 14:11, rusher mirror 39:37 over 20 seeds).

## 5. Determinism and speed

* Deterministic: same bots + same seed → byte-identical `trace.jsonl` (checked: two runs of chaser v rusher 0x5A5A, md5 ea99de11…).
  Randomness = one `random.Random(seed)` inside the sim (keeper saves, 50/50s, tackles, restart walk lengths, per-slot speeds).
* Wall time per match on the 8-core box (two Python bot processes included): **1.7–2.8 s** for active bots (~15,000 frames), 3–6 s for
  40,000-frame matches with `idle`; a 36-match league with 6 parallel jobs: 27–30 s. `--gif` adds ~6 s per match.
  The real engine: 6–9 s per match, 12–59 s with `idle`.

## 6. Not modelled at all

Penalties (a foul in the box gives a free kick on the box line), cards, injuries, substitutions, offside, player skills/stamina and the two real teams'
different strength, keeper distribution choices, free-kick walls, heading duels (headers are a crude redirect), ball spin beyond a simple aftertouch curl,
the pitch-type friction term, the referee's advantage rule, SWOS's exact "last minute" rule (the sim ends the half when, after 45/90 min, the ball is back
in the last toucher's own half or goes dead).
