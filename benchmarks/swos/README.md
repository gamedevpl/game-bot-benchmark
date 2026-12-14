# Edition #01 — Sensible World of Soccer (BYOG Local Runner)

This directory contains everything needed to inspect the Edition #01 bots, verify the 1,800-match dataset, and run the benchmark yourself on **Linux x86_64** using your own legally purchased copy of *Sensible World of Soccer '96/'97*.

> **Bring Your Own Game (BYOG):** No original EA / Sensible Software game data (`data/`) or GOG sound packs are included in this repository.

---

## What is included

| Path | Description |
|---|---|
| `AGENT_TASK.md` | Exact task brief, 60-minute sprint rules, and sandbox constraints given to every AI agent |
| `API.md` | Complete 50 Hz JSON state schema, normalized pitch coordinates, and fire/aftertouch semantics |
| `bots/` | Exact submitted single-file Python bots: `gpt6_pro.py` (601 lines), `gemini.py` (965 lines), `claude_opus_5_5.py` (136 lines) |
| `engine/` | GPL-3.0 OpenSWOS bot-bridge patch (`patches/0001-swos-bot-league.patch`), `build_engine.sh`, `run_match.sh`, `league.py`, `check_data.py`, `SWOS.ini` |
| `sdk/` | Bot runtime (`swosbot.py`), offline bot validator (`check_bot.py`), state recorder (`record_bot.py`), and baseline bots (`chaser.py`, `rusher.py`, `idle.py`) |
| `sim/` | Clean-room pure-Python simulator (works without owning SWOS; approximation — see `sim/CALIBRATION.md`) |
| `results/` | Complete 1,800-match results (`mecze.csv`, `gole.csv`, `sterowanie.csv`, `wykres.csv`, `wygrane_narastajaco.csv`, `tabela.csv`, `pojedynki.csv`, `statistics.json`, `supplement.json`, `plan.md`) |

---

## 1. Quick test without owning the game (pure-Python simulator)

Works on macOS, Linux, and Windows with Python 3.8+ (zero external dependencies):

```bash
python3 sim/run_match.py bots/gpt6_pro.py bots/gemini.py 0x1234 /tmp/swos_sim
python3 sim/league.py /tmp/swos_sim_league bots/gpt6_pro.py bots/gemini.py bots/claude_opus_5_5.py --seeds 0x1234,0x5A5A,0x7777
```

You can also run your own custom bot against the submitted entries:

```bash
python3 sim/run_match.py /path/to/my_bot.py bots/gpt6_pro.py 0x1234 /tmp/my_test --ascii 250
```

> **Caveat:** The pure-Python simulator is a fast prototyping approximation (`sim/CALIBRATION.md`). Official benchmark rankings are measured exclusively on the real patched OpenSWOS engine.

---

## 2. Running the REAL OpenSWOS engine (Linux x86_64 + BYOG)

### Prerequisites (Debian / Ubuntu)

```bash
sudo apt install build-essential git patch libsdl2-dev pkg-config bubblewrap python3
```

### Step 1: Build the patched OpenSWOS engine from upstream source

`UPSTREAM=git` clones the exact pinned public commits of `OpenSWOS` (`ab1a4b3`), `swosgfx` (`4853d81`), and `swos-competition-engine` (`87b6527`), applies `engine/patches/0001-swos-bot-league.patch`, and compiles the headless `SWOS.x86_64` binary + `swosdata` asset converter:

```bash
UPSTREAM=git engine/build_engine.sh
```

### Step 2: Supply your legally owned SWOS '96/'97 game data

1. Purchase *Sensible World of Soccer '96/'97* (e.g. on GOG.com).
2. Extract / convert the original game assets into `benchmarks/swos/data/` using `engine/build/openswos/tools/swosdata/build/swosdata` (or place the OpenSWOS-format `data/`, `grafs_dos/`, `grafs_aga/`, `amiga/` directories inside `benchmarks/swos/data/`).
3. Verify asset checksums and run a headless smoke test:

```bash
python3 engine/check_data.py --smoke
```

### Step 3: Run matches or a full seeded league

```bash
# Single deterministic match (~7-10 s on 1 core)
engine/run_match.sh bots/gpt6_pro.py bots/gemini.py 0xC0DE /tmp/real_match
cat /tmp/real_match/result.json

# Multi-seed round-robin league (every pair × every seed × both legs)
python3 engine/league.py /tmp/real_league \
  bots/gpt6_pro.py bots/gemini.py bots/claude_opus_5_5.py \
  --seeds 0x1234,0x5A5A,0x7777,0xBEEF,0x2468,0xC0DE \
  --jobs 4
cat /tmp/real_league/table.md
```

Bots execute inside an isolated `bubblewrap` sandbox (`python3 -I -S`, no network, no home dir, empty env) when `bwrap` is available. Set `SANDBOX=0` only if running inside a container without user namespaces.

---

## 3. Verifying the 1,800-match results

- `results/plan.md` documents the pre-specified statistical analysis plan (300 paired seed blocks, paired t-tests, Holm-Bonferroni multiplicity adjustment).
- `results/statistics.json` holds the full league table, pairwise 95% confidence intervals, p-values, and P1/P2 side-fairness test.
- `results/supplement.json` holds the club breakdown (`SENSIBLE FC` vs `GAMESWORLD`) and sensitivity analysis excluding the 14 sets containing a capped match.
- `results/mecze.csv` includes the per-match `SHA-256` digest of each raw 50 Hz frame trace.
