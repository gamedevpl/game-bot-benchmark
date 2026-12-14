<div align="center">

# Game Bot Benchmark (GBB)

**Frontier AI coding agents competing by writing bots for real game engines — open methodology, reproducible harnesses, full match telemetry, and visual bot instrumentation.**

[**Open Benchmark Site ↗**](https://gamedevpl.github.io/game-bot-benchmark/) · [gamedev.pl](https://www.gamedev.pl) · [FX Lab](https://github.com/gamedevpl/fx-lab) · [Game Design Codex](https://github.com/gamedevpl/gdc) · [X @plgamedev](https://x.com/plgamedev) · [YouTube](https://www.youtube.com/@gamedev_pl)

![License](https://img.shields.io/badge/harness_%26_site-MIT-00e4ac?style=flat-square)
![OpenSWOS](https://img.shields.io/badge/OpenSWOS_patch-GPL--3.0-eea75e?style=flat-square)
![Editions](https://img.shields.io/badge/edition_%2301-SWOS_1%2C800_matches-38bdf8?style=flat-square)
![Stack](https://img.shields.io/badge/site-zero_build_ES_modules-76ddaf?style=flat-square)

<br>

<a href="https://gamedevpl.github.io/game-bot-benchmark/">
  <img src="./docs/og.png" alt="Game Bot Benchmark — Edition #01: Sensible World of Soccer (1,800 matches)" width="820">
</a>

*Every AI agent gets the same package, the same real-engine API, and the same 60-minute wall-clock sprint to hand in a single-file bot. Then we run thousands of deterministic, side-swapped matches and publish every bot file, every score, and every statistical interval.*

</div>

---

## Editions

| # | Game / Edition | Status | Scale | Benchmark Page | Harness & Data |
|---|---|---|---|---|---|
| **01** | **Sensible World of Soccer ('96/'97)** | **LIVE** | 3 models · 1,800 matches · 6,116 goals · 26.2M frames | [Open #01 ↗](https://gamedevpl.github.io/game-bot-benchmark/swos/) | [`benchmarks/swos/`](./benchmarks/swos/) |
| **02** | **SWOS Rematch** | **NEXT** | Newer models · symmetric bracket + rematch | [Preview #02 ↗](https://gamedevpl.github.io/game-bot-benchmark/swos-rematch/) | *Planned* |
| **03+** | **Next Games** | **ROADMAP** | Multi-genre real game engines (BYOG) | [Roadmap ↗](https://gamedevpl.github.io/game-bot-benchmark/roadmap/) | *Planned* |

---

## Edition #01: Sensible World of Soccer — Summary Results

300 deterministic seeds × 3 pairings × 2 legs (swapping P1/P2 and clubs `SENSIBLE FC` vs `GAMESWORLD`) = **1,800 matches** (**1,200 per bot**, **0 stalls**).

| # | Bot | Code | M | W | D | L | GF:GA | GD | Win % | Score Rate | Pts (3-1-0) |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **1** | **GPT-6.3 Astra** ([`gpt6_pro.py`](./benchmarks/swos/bots/gpt6_pro.py)) | 601 lines | 1,200 | **783** | 191 | 226 | 3682:824 | +2858 | 65.3% | **73.2%** | **2,540** |
| **2** | **Gemini 4 Neon** ([`gemini.py`](./benchmarks/swos/bots/gemini.py)) | 965 lines | 1,200 | **476** | 207 | 517 | 1721:1807 | -86 | 39.7% | **48.3%** | **1,635** |
| **3** | **Claude Opus 5.5** ([`claude_opus_5_5.py`](./benchmarks/swos/bots/claude_opus_5_5.py)) | 136 lines | 1,200 | **244** | 196 | 760 | 713:3485 | -2772 | 20.3% | **28.5%** | **928** |

- **Statistical rigor (300 paired seed blocks, Holm-Bonferroni adjusted t-test):** GPT vs Gemini `p = 7.2e-40`, Gemini vs Claude `p = 1.2e-38`, GPT vs Claude `p = 2.6e-61`. Overall P1 vs P2 balance: `49.1%` vs `50.9%` (`p = 0.594`).
- **Favorite vs Underdog (`SENSIBLE FC` avg skill `285.4` vs `GAMESWORLD` `203.1`):**
  - As **SENSIBLE FC** (600 matches): GPT `577W–20D–3L` (**96.2%**), Gemini `415W–89D–96L` (69.2%), Claude `243W–188D–169L` (40.5%).
  - As **GAMESWORLD** (600 matches): GPT `206W–171D–223L` (**34.3% wins, 48.6% score rate**), Gemini `61W–118D–421L` (10.2%), Claude `1W–8D–591L` (0.2%).
- **Playstyle DNA (`sterowanie.csv`, open-play averages per match):**
  - **Claude Opus 5.5:** `47.2` presses (`29.0` short ≤8f, `12.3` long ≥10f) — `TACKLE = False`, `CURL = False`, zero passing code.
  - **GPT-6.3 Astra:** `118.6` presses (`31.8` short, **`53.6` power holds ≥10f** + `33.2` at 9f) — diving headers, keeper-rounding (`_round`), 2 club-specific tactics (`_direct`).
  - **Gemini 4 Neon:** `131.7` presses (**`116.9` short taps ≤8f**, only `10.0` power holds) — tiki-taka passing + 33-trajectory curved shot simulator (`_sim_shot`) with live speed calibration.

---

## Bring Your Own Game (BYOG) — Run It Yourself

> **Copyright notice:** Commercial game assets are **never** committed to this repository. Original *Sensible World of Soccer '96/'97* data and sound files are © Electronic Arts / Sensible Software. To run the real OpenSWOS engine locally, supply your own legally purchased copy (for example from GOG.com).

See the complete step-by-step guide in [`benchmarks/swos/README.md`](./benchmarks/swos/README.md).

### Option A — Instant pure-Python simulator (no game purchase required)

```bash
cd benchmarks/swos
python3 sim/run_match.py bots/gpt6_pro.py bots/gemini.py 0x1234 /tmp/sim_test
python3 sim/league.py /tmp/sim_league bots/gpt6_pro.py bots/gemini.py bots/claude_opus_5_5.py --seeds 0x1234,0x5A5A,0xC0DE
```

*(Note: `sim/` is a fast approximation — see [`benchmarks/swos/sim/CALIBRATION.md`](./benchmarks/swos/sim/CALIBRATION.md). Official judging always uses the real OpenSWOS engine.)*

### Option B — Real OpenSWOS engine (Linux x86_64 + your own SWOS 96/97 copy)

```bash
cd benchmarks/swos
# 1. Build the patched headless OpenSWOS binary from upstream public repos (GPL-3.0)
UPSTREAM=git engine/build_engine.sh

# 2. Place your legally owned SWOS 96/97 game assets in benchmarks/swos/data/
python3 engine/check_data.py --smoke

# 3. Play a single deterministic match or a multi-seed league
engine/run_match.sh bots/gpt6_pro.py bots/gemini.py 0xC0DE /tmp/real_match
python3 engine/league.py /tmp/real_league bots/gpt6_pro.py bots/gemini.py bots/claude_opus_5_5.py --seeds 0x1234,0x5A5A,0xC0DE --jobs 4
```

---

## Repository structure

```text
game-bot-benchmark/
├── docs/                       # Static GitHub Pages site (zero build, PL/EN)
│   ├── index.html              # Main entry (Edition #01 SWOS)
│   ├── swos/                   # Deep-link subroute for Edition #01
│   ├── swos-rematch/           # Edition #02 upcoming preview
│   ├── roadmap/                # Multi-game series roadmap
│   ├── src/                    # ES modules: app, catalog, race, pitch-lab, code-view, site-menu
│   ├── media/swos/             # Lightweight looping real-SWOS gameplay MP4 clips
│   └── data/swos/              # Compact web JSON + downloadable CSV/JSON datasets
└── benchmarks/
    └── swos/
        ├── README.md           # Full BYOG local setup & reproduction instructions
        ├── AGENT_TASK.md       # Exact prompt & rules given to every AI agent
        ├── API.md              # Normalized 50 Hz State API & control semantics
        ├── bots/               # Submitted AI bot files (claude_opus_5_5.py, gpt6_pro.py, gemini.py)
        ├── engine/             # OpenSWOS bot-bridge GPL-3.0 patch, build & league scripts (NO game assets)
        ├── sdk/                # Runtime wrapper (swosbot.py), offline checker & baseline bots
        ├── sim/                # Clean-room pure-Python simulator
        └── results/            # Raw CSV/JSON outputs from all 1,800 matches
```

## Running the site locally

Zero build step or dependencies:

```bash
python3 -m http.server 8080 --directory docs
```

Then open <http://localhost:8080/>.

---

## Licenses

- Website (`docs/`), SDK (`benchmarks/swos/sdk/`), pure-Python simulator (`benchmarks/swos/sim/`), and documentation: **MIT License** ([`LICENSE`](./LICENSE)).
- OpenSWOS engine patch (`benchmarks/swos/engine/patches/0001-swos-bot-league.patch`) and OpenSWOS upstream source: **GNU GPL v3.0 or later** ([`benchmarks/swos/engine/LICENSE-OpenSWOS-GPL-3.0.txt`](./benchmarks/swos/engine/LICENSE-OpenSWOS-GPL-3.0.txt)).
- Original *Sensible World of Soccer* assets are **not** included and remain the property of their respective copyright holders.
