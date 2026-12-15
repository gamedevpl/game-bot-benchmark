// Game Bot Benchmark (GBB) — Lean multi-edition SPA controller (zero-build ES modules).
import { initSiteMenu } from "./site-menu.js?v=3";
import { EDITIONS, BOT_META, jerseySvg, REPO_URL, T } from "./catalog.js?v=8";
import { createRaceWidget } from "./race.js?v=2";
import { createPitchLab } from "./pitch-lab.js?v=2";
import { createCodeViewer } from "./code-view.js?v=5";
import { createSwosArena } from "./swos-arena.js?v=5";

const BASE = document.documentElement.dataset.subroute === "1" ? "../" : "./";
let lang = localStorage.getItem("gdpl-lang") || ((navigator.language || "en").toLowerCase().startsWith("pl") ? "pl" : "en");
if (lang !== "pl" && lang !== "en") lang = "en";

let currentEdition = document.documentElement.dataset.entry || "swos";
let standingsSide = "all"; // "all" | "p1" | "p2" | "clean"
let spoilerFree = true;

let swosSummary = null;
let swosBots = null;
let raceWidget = null;
let pitchLab = null;
let swosArena = null;
let codeViewer = null;
let scrollObs = null;

const $ = (id) => document.getElementById(id);

const menu = initSiteMenu({
  currentSite: "game-bot-benchmark",
  getLang: () => lang,
  getGithubUrl: () => REPO_URL,
  githubSub: "game-bot-benchmark",
  onBeforeOpen: () => closeCatalog(),
});

const fmtNum = (n) => Number(n).toLocaleString(lang === "pl" ? "pl-PL" : "en-US");
const fmtPct = (v) => `${(v * 100).toFixed(1)}%`;
const fmtPval = (p) => (p < 1e-4 ? p.toExponential(1) : p.toFixed(3));

function renderChrome() {
  const tr = T[lang];
  const ed = EDITIONS.find((e) => e.id === currentEdition) || EDITIONS[0];
  const edIdx = EDITIONS.indexOf(ed);

  document.documentElement.lang = lang;
  $("lang").textContent = lang === "pl" ? "EN" : "PL";
  $("pickerDot").style.background = ed.accent;
  $("pickerName").textContent = ed.title[lang];
  $("pickerCount").textContent = `${edIdx + 1}/${EDITIONS.length}`;
  $("catalogTitle").textContent = tr.catalogTitle;
  $("catalogSub").textContent = tr.catalogSub;

  const statusLbl = (s) => (s === "live" ? tr.statusLive : s === "next" ? tr.statusNext : tr.statusPlanned);

  $("editionRibbon").innerHTML = EDITIONS.map((e) => `
    <button type="button" class="gbb-pill" data-ed="${e.id}" aria-current="${e.id === currentEdition ? "true" : "false"}">
      <span class="gbb-dot" style="background:${e.accent}"></span>
      <span>${e.short[lang]}</span>
      <span class="gbb-pill-tag">${statusLbl(e.status)}</span>
    </button>`).join("");

  $("catalogGrid").innerHTML = EDITIONS.map((e) => `
    <button type="button" class="cat-card" data-ed="${e.id}" aria-current="${e.id === currentEdition ? "true" : "false"}" style="--cat-accent:${e.accent}">
      <div class="cat-card-body">
        <div class="cat-card-top">
          <span>#${e.num} · ${e.engine}</span>
          <span class="gbb-pill-tag">${statusLbl(e.status)}</span>
        </div>
        <h3>${e.title[lang]}</h3>
        <p>${e.summary[lang]}</p>
      </div>
    </button>`).join("");

  menu?.render?.();
}

function openCatalog() {
  $("catalogModal").hidden = false;
  $("catalogBtn").setAttribute("aria-expanded", "true");
}
function closeCatalog() {
  $("catalogModal").hidden = true;
  $("catalogBtn").setAttribute("aria-expanded", "false");
}

function selectEdition(id, push = true) {
  if (!EDITIONS.some((e) => e.id === id)) id = "swos";
  currentEdition = id;
  closeCatalog();
  if (push && history.replaceState) {
    const targetUrl = id === "swos" && document.documentElement.dataset.subroute !== "1" ? "./" : `${BASE}${id}/`;
    try { history.replaceState({ id }, "", targetUrl); } catch {}
  }
  renderChrome();
  renderEditionView();
  window.scrollTo({ top: 0, behavior: "instant" });
}

async function ensureSwosData() {
  if (swosSummary && swosBots) return;
  const [s, b] = await Promise.all([
    fetch(`${BASE}data/swos/summary.json`).then((r) => r.json()),
    fetch(`${BASE}data/swos/bots.json`).then((r) => r.json()),
  ]);
  swosSummary = s;
  swosBots = b;
}

function cleanupSwosWidgets() {
  raceWidget?.destroy(); raceWidget = null;
  pitchLab?.destroy(); pitchLab = null;
  swosArena?.destroy(); swosArena = null;
  scrollObs?.disconnect(); scrollObs = null;
  codeViewer = null;
}

function renderStandingsTable() {
  const st = swosSummary.statistics;
  const clean = swosSummary.supplement.sensitivity;
  const rows = standingsSide === "clean" ? clean.table : st.table;
  const getSlice = (row) => (standingsSide === "p1" ? row.p1 : standingsSide === "p2" ? row.p2 : row);

  $("standingsBody").innerHTML = rows.map((row, idx) => {
    const m = BOT_META[row.bot];
    const d = getSlice(row);
    const gd = d.gf - d.ga;
    return `<tr class="${idx === 0 ? "is-winner" : ""}">
      <td>
        <span class="bot-chip">
          <span class="shape-badge" style="color:${m.accent}">${m.shape}</span>
          ${jerseySvg(m.jersey, m.trim, "10")}
          <span>${m.name}</span>
        </span>
      </td>
      <td>${fmtNum(d.n)}</td>
      <td><b>${fmtNum(d.w)}</b></td>
      <td>${fmtNum(d.d)}</td>
      <td>${fmtNum(d.l)}</td>
      <td>${fmtNum(d.gf)}:${fmtNum(d.ga)}</td>
      <td class="${gd >= 0 ? "pos" : "neg"}">${gd > 0 ? "+" : ""}${fmtNum(gd)}</td>
      <td>${fmtPct(d.win)}</td>
      <td class="hi">${fmtPct(d.rate)}</td>
      <td><b>${fmtNum(d.pts)}</b></td>
    </tr>`;
  }).join("");

  $("standingsTabs").querySelectorAll("button").forEach((b) => {
    b.setAttribute("aria-pressed", String(b.dataset.side === standingsSide));
  });
}

function renderH2HAndClubs() {
  const st = swosSummary.statistics;
  const clubs = swosSummary.supplement.clubs;

  $("h2hGrid").innerHTML = st.pairs.map((p) => {
    const a = BOT_META[p.bot];
    const b = BOT_META[p.opponent];
    const wPct = (p.w / p.n) * 100;
    const dPct = (p.d / p.n) * 100;
    const lPct = (p.l / p.n) * 100;
    const ci = p.interval;
    return `<article class="sub-card">
      <div class="h2h-top">
        <span class="bot-chip">${jerseySvg(a.jersey, a.trim, "10")} ${a.name}</span>
        <span style="color:var(--muted);font-family:var(--pix);font-size:11px">vs</span>
        <span class="bot-chip">${b.name} ${jerseySvg(b.jersey, b.trim, "10")}</span>
      </div>
      <div class="h2h-bar">
        <div class="h2h-seg" style="width:${wPct}%;background:${a.accent}"></div>
        <div class="h2h-seg" style="width:${dPct}%;background:#595174"></div>
        <div class="h2h-seg" style="width:${lPct}%;background:${b.accent}"></div>
      </div>
      <div class="h2h-nums">
        <div><b style="color:${a.accent}">${p.w}</b><small>${a.name.split(" ")[0]}</small></div>
        <div><b>${p.d}</b><small>${lang === "pl" ? "Remisy" : "Draws"}</small></div>
        <div><b style="color:${b.accent}">${p.l}</b><small>${b.name.split(" ")[0]}</small></div>
      </div>
      <div class="h2h-meta">
        <span>${lang === "pl" ? "Gole" : "Goals"}: <b>${p.gf} : ${p.ga}</b></span>
        <span>95% CI: ${fmtPct(ci.lo)}–${fmtPct(ci.hi)}</span>
        <span class="h2h-p">p = ${fmtPval(ci.adjusted_p)}</span>
      </div>
    </article>`;
  }).join("");

  const order = ["gpt6_pro", "gemini", "claude_opus_5_5"];
  const renderClubCard = (club, title) => `
    <article class="sub-card">
      <div style="font:700 12px var(--pix);color:var(--amber);letter-spacing:.07em;text-transform:uppercase">${title}</div>
      <div class="club-row">
        ${order.map((id) => {
          const m = BOT_META[id];
          const bs = club.bot_stats[id];
          return `<div class="club-bar-row">
            <span class="bot-chip">${jerseySvg(m.jersey, m.trim, "10")} <span style="font-size:12.5px">${m.name.split(" ")[0]}</span></span>
            <div class="bar-track"><div class="bar-fill" style="width:${(bs.win * 100).toFixed(1)}%;background:${m.accent}"></div></div>
            <span class="bar-val">${bs.w}W · ${fmtPct(bs.win)}</span>
          </div>`;
        }).join("")}
      </div>
      <div class="h2h-meta">
        <span>${lang === "pl" ? "Śr. goli klubu" : "Club avg GF"}: <b>${club.avgf.toFixed(2)}</b></span>
        <span>${lang === "pl" ? "Wygrane klubu" : "Club wins"}: <b>${club.w} / ${club.n}</b> (${fmtPct(club.win)})</span>
      </div>
    </article>`;

  const tr = T[lang];
  $("clubGrid").innerHTML = renderClubCard(clubs[0], tr.clubFav) + renderClubCard(clubs[1], tr.clubDog);
}

function renderDnaCards() {
  const tr = T[lang];
  const order = [
    { id: "claude_opus_5_5", labKey: "claude" },
    { id: "gpt6_pro", labKey: "gpt" },
    { id: "gemini", labKey: "gemini" },
  ];
  $("dnaGrid").innerHTML = order.map(({ id, labKey }) => {
    const m = BOT_META[id];
    const c = swosSummary.controls[id];
    const src = swosBots[id];
    const shortW = Math.min(100, (c.short_taps / 130) * 100);
    const powerW = Math.min(100, (c.power_holds / 60) * 100);
    return `<article class="dna-card" style="--bot-accent:${m.accent}">
      <div class="dna-head">
        <div>
          <div class="dna-arch">${m.archetype[lang]}</div>
          <div class="bot-chip" style="margin-top:4px;font-size:17px">${jerseySvg(m.jersey, m.trim, "10")} ${m.name}</div>
        </div>
        <span class="dna-lines">${src.lines} ${lang === "pl" ? "linii" : "lines"}</span>
      </div>
      <div class="bot-clip-wrap">
        <video src="${BASE}${m.video}" autoplay loop muted playsinline preload="metadata"></video>
        <div class="bot-clip-bar">
          <span class="bot-clip-cap">${m.videoCaption[lang]}</span>
          <button type="button" class="bot-sound-btn" data-sound-toggle aria-label="Toggle sound">🔇</button>
        </div>
      </div>
      <div class="dna-quote">${m.quote}</div>
      <div class="dna-bars">
        <div>
          <div class="dna-metric-lbl"><span>${tr.mShort}</span><strong>${c.short_taps.toFixed(1)}</strong></div>
          <div class="bar-track"><div class="bar-fill" style="width:${shortW}%;background:#38bdf8"></div></div>
        </div>
        <div>
          <div class="dna-metric-lbl"><span>${tr.mPower}</span><strong>${c.power_holds.toFixed(1)}</strong></div>
          <div class="bar-track"><div class="bar-fill" style="width:${powerW}%;background:${m.accent}"></div></div>
        </div>
      </div>
      <div class="dna-tags">${m.tags[lang].map((tg) => `<span class="dna-tag">${tg}</span>`).join("")}</div>
      <div class="dna-actions">
        <button type="button" class="btn-sm btn-accent btn-pix" data-play-bot="${labKey}">${tr.playVsBot}</button>
        <button type="button" class="btn-sm btn-pix" data-inspect-bot="${labKey}">${tr.inspectBot}</button>
      </div>
    </article>`;
  }).join("");
}

async function renderSwosEdition() {
  cleanupSwosWidgets();
  await ensureSwosData();
  const tr = T[lang];
  const meta = swosSummary.meta;
  const ed = EDITIONS[0];

  $("subnav").hidden = false;
  $("subnavInner").innerHTML = `
    <a href="#overview" class="active">${tr.navRace}</a>
    <a href="#play-arena">${tr.navArena}</a>
    <a href="#standings">${tr.navStandings}</a>
    <a href="#dna">${tr.navDna}</a>
    <a href="#brain-lab">${tr.navLab}</a>
    <a href="#methodology">${tr.navMethod}</a>
  `;

  const ytHtml = ed.youtubeUrl
    ? `<a class="yt-slot live" href="${ed.youtubeUrl}" target="_blank" rel="noopener">${tr.ytWatch}</a>`
    : `<span class="yt-slot">${tr.ytSoon}</span>`;

  const agentPrompt = tr.byogPrompt;
  const contendersHtml = ["claude_opus_5_5", "gpt6_pro", "gemini"].map((id) => {
    const m = BOT_META[id];
    const lines = swosBots[id].lines;
    return `<div class="versus-chip" style="--bot-col:${m.jersey}">
      ${jerseySvg(m.jersey, m.trim, "10")}
      <div class="versus-chip-txt">
        <strong>${m.name}</strong>
        <small>${lines} ${lang === "pl" ? "linii" : "lines"} · ${m.player}</small>
      </div>
    </div>`;
  }).join("");

  $("appRoot").innerHTML = `
    <section id="overview" class="panel-card accent-top">
      <div class="hero-grid">
        <div>
          <p class="kicker">${ed.subtitle[lang]}</p>
          <h2 class="hero-title">Sensible World of <em>Soccer</em></h2>
          <p class="hero-lede">${ed.summary[lang]}</p>
          <div class="versus-strip">${contendersHtml}</div>

          <div class="swos-preview-box">
            <video src="${BASE}${ed.previewVideo}" autoplay loop muted playsinline preload="auto"></video>
            <div class="swos-preview-cap">
              <div><b>${tr.whatIsSwos}</b> — ${tr.whatIsSwosDesc}</div>
              ${ytHtml}
            </div>
          </div>

          <div class="kpi-grid">
            <div class="kpi"><b>${fmtNum(meta.matches)}</b><span>${tr.kpiMatches}</span></div>
            <div class="kpi"><b>${fmtNum(meta.goals)}</b><span>${tr.kpiGoals}</span></div>
            <div class="kpi"><b>${fmtNum(meta.seeds)}</b><span>${tr.kpiSeeds}</span></div>
            <div class="kpi"><b>${meta.stalls}</b><span>${tr.kpiStalls}</span></div>
          </div>
          <div class="hero-actions">
            <button type="button" id="spoilerToggle" class="${spoilerFree ? "btn-reveal" : "btn-pix"}">${spoilerFree ? tr.spoilerHide : tr.spoilerShow}</button>
            <a class="btn-link btn-accent" href="#play-arena">${tr.btnPlayArena}</a>
            <a class="btn-link" href="#methodology">${tr.btnRun}</a>
            <a class="btn-link" href="${REPO_URL}" target="_blank" rel="noopener">${tr.btnGithub}</a>
          </div>
        </div>

        <div class="stage-box">
          <div class="stage-top">
            <span class="stage-title" id="raceStageTitle">${tr.raceTitle}</span>
            <div class="stage-tabs">
              <button type="button" class="btn-sm btn-pix" id="modeRace" aria-pressed="true">${tr.tabRace}</button>
              <button type="button" class="btn-sm btn-pix" id="modeCum" aria-pressed="false">${tr.tabCum}</button>
            </div>
          </div>
          <div class="canvas-wrap"><canvas id="raceCanvas" aria-label="1,800 match race chart"></canvas></div>
          <div class="race-controls">
            <button type="button" class="btn-sm btn-pix" id="racePlay">${tr.pause}</button>
            <button type="button" class="btn-sm btn-pix" id="raceReset">${tr.reset}</button>
            <button type="button" class="btn-sm btn-pix" id="raceSpeed">1×</button>
            <input type="range" id="raceScrub" class="race-scrub" min="0" max="90" value="0" aria-label="Timeline scrub">
            <span class="race-clock" id="raceClock">0'</span>
          </div>
          <div class="guess-bar" id="guessBar" ${spoilerFree ? "" : "hidden"}>
            <div style="width:100%">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
                <strong id="guessPrompt">${tr.guessPrompt}</strong>
                <div class="guess-btns" id="guessBtns">
                  <button type="button" class="btn-sm" data-guess="claude_opus_5_5">Claude (136L)</button>
                  <button type="button" class="btn-sm" data-guess="gpt6_pro">GPT-6.3 (601L)</button>
                  <button type="button" class="btn-sm" data-guess="gemini">Gemini 4 (965L)</button>
                </div>
              </div>
              <button type="button" class="btn-reveal-wide" id="bigRevealBtn" data-guess="reveal">${tr.revealBig}</button>
              <div class="guess-result" id="guessResult" style="margin-top:6px" hidden></div>
            </div>
          </div>
        </div>
      </div>
    </section>

    <section id="play-arena" class="panel-card mint-top">
      <div class="sec-head" style="margin-bottom:14px">
        <div>
          <p class="kicker">${tr.arenaKicker}</p>
          <h2>${tr.arenaTitle}</h2>
          <p class="sec-sub">${tr.arenaSub}</p>
        </div>
        <span class="arena-badge" id="arenaStatus">OpenSWOS 96/97 WASM · 50 Hz</span>
      </div>

      <div class="arena-shell">
        <div class="arena-toolbar">
          <div class="arena-group">
            <button type="button" class="btn-sm btn-pix" data-arena-mode="human" aria-pressed="true">${tr.arenaModeHuman}</button>
            <button type="button" class="btn-sm btn-pix" data-arena-mode="ai" aria-pressed="false">${tr.arenaModeAi}</button>
          </div>

          <div class="arena-group" id="arenaHumanPick">
            <span class="arena-lbl">${tr.arenaOppLbl}</span>
            <button type="button" class="btn-sm" data-human-opp="claude" aria-pressed="false">Claude (Easy)</button>
            <button type="button" class="btn-sm" data-human-opp="gemini" aria-pressed="true">Gemini 4</button>
            <button type="button" class="btn-sm" data-human-opp="gpt" aria-pressed="false">GPT-6.3 (Boss)</button>
          </div>

          <div class="arena-group" id="arenaAiPick" hidden>
            <button type="button" class="btn-sm" data-ai-p1="gpt" aria-pressed="true">GPT-6.3</button>
            <button type="button" class="btn-sm" data-ai-p1="gemini" aria-pressed="false">Gemini 4</button>
            <button type="button" class="btn-sm" data-ai-p1="claude" aria-pressed="false">Claude</button>
            <span class="arena-lbl">vs</span>
            <button type="button" class="btn-sm" data-ai-p2="gemini" aria-pressed="true">Gemini 4</button>
            <button type="button" class="btn-sm" data-ai-p2="gpt" aria-pressed="false">GPT-6.3</button>
            <button type="button" class="btn-sm" data-ai-p2="claude" aria-pressed="false">Claude</button>
          </div>

          <div class="arena-group arena-group-right">
            <button type="button" class="btn-sm btn-pix" data-arena-bal="equal" aria-pressed="true">${tr.arenaBalEqual}</button>
            <button type="button" class="btn-sm btn-pix" data-arena-bal="bench" aria-pressed="false">${tr.arenaBalBench}</button>
            <button type="button" class="btn-sm btn-pix" data-arena-len="4" aria-pressed="true">2m</button>
            <button type="button" class="btn-sm btn-pix" data-arena-len="0" aria-pressed="false">3m</button>
            <button type="button" class="btn-sm btn-pix" id="arenaXray" aria-pressed="true">X-Ray: ON</button>
            <button type="button" class="btn-sm btn-pix" id="arenaZoom">Cam: Classic</button>
            <button type="button" class="btn-sm btn-pix" id="arenaSound" aria-pressed="true">🔊 Sound</button>
            <button type="button" class="btn-sm btn-pix" id="arenaSpeed" hidden>1×</button>
            <button type="button" class="btn-sm btn-pix" id="arenaPause">⏸ Pause</button>
            <button type="button" class="btn-sm btn-pix" id="arenaRestart">${tr.arenaRestart}</button>
          </div>
        </div>

        <div class="arena-stage">
          <canvas id="arenaCanvas" width="760" height="475" aria-label="Live playable OpenSWOS WebAssembly match canvas"></canvas>
          <div class="arena-overlay" id="arenaOverlay">
            <div class="arena-overlay-card">
              <div class="arena-overlay-kicker">OPENSWOS 96/97 · LIVE WEBASSEMBLY</div>
              <div class="arena-overlay-btns">
                <button type="button" class="btn-reveal" id="arenaStartHuman">${tr.arenaKickHuman}</button>
                <button type="button" class="btn-accent btn-pix" id="arenaStartAi">${tr.arenaKickAi}</button>
              </div>
              <p class="arena-overlay-note">${tr.arenaOverlayNote}</p>
            </div>
          </div>
        </div>

        <div class="arena-touch" id="arenaTouch">
          <div class="touch-dpad">
            <button type="button" class="touch-btn t-up" data-t="up" aria-label="Up">▲</button>
            <button type="button" class="touch-btn t-left" data-t="left" aria-label="Left">◀</button>
            <button type="button" class="touch-btn t-right" data-t="right" aria-label="Right">▶</button>
            <button type="button" class="touch-btn t-down" data-t="down" aria-label="Down">▼</button>
          </div>
          <div class="touch-actions">
            <button type="button" class="touch-pass" data-t="pass">PASS<small>GROUND</small></button>
            <button type="button" class="touch-fire" data-t="fire">SHOOT<small>TAP / HOLD</small></button>
          </div>
        </div>

        <div class="arena-stats" id="arenaStats"></div>
        <div class="arena-foot">
          <span class="arena-keys">${tr.arenaControls}</span>
          <span class="arena-prov">${tr.arenaProvenance}</span>
        </div>
      </div>
    </section>

    <section id="standings" class="panel-card">
      <div id="standingsGate" ${spoilerFree ? "" : "hidden"}>
        <p class="kicker">${tr.spoilerGateKicker}</p>
        <h2 style="margin:0 0 8px;font:700 clamp(21px,2.4vw,29px)/1.1 var(--sans);color:var(--paper)">${tr.spoilerGateTitle}</h2>
        <p class="sec-sub" style="margin:0 0 16px">${tr.spoilerGateDesc}</p>
        <div class="guess-btns" id="gateGuessBtns">
          <button type="button" data-guess="claude_opus_5_5">Claude Opus 5.5 (136L)</button>
          <button type="button" data-guess="gpt6_pro">GPT-6.3 Astra (601L)</button>
          <button type="button" data-guess="gemini">Gemini 4 Neon (965L)</button>
          <button type="button" class="btn-primary" data-guess="reveal">${tr.guessReveal}</button>
        </div>
      </div>
      <div id="standingsContent" ${spoilerFree ? "hidden" : ""}>
      <div class="sec-head">
        <div>
          <p class="kicker">${tr.secStandingsKicker}</p>
          <h2>${tr.secStandingsTitle}</h2>
          <p class="sec-sub">${tr.secStandingsSub}</p>
        </div>
        <div class="tab-row" id="standingsTabs">
          <button type="button" class="btn-sm" data-side="all" aria-pressed="true">${tr.tabAll}</button>
          <button type="button" class="btn-sm" data-side="p1" aria-pressed="false">${tr.tabP1}</button>
          <button type="button" class="btn-sm" data-side="p2" aria-pressed="false">${tr.tabP2}</button>
          <button type="button" class="btn-sm" data-side="clean" aria-pressed="false">${tr.tabClean}</button>
        </div>
      </div>
      <div class="table-scroll">
        <table class="gbb-table">
          <thead>
            <tr>
              <th>${tr.thBot}</th><th>${tr.thPlayed}</th><th>${tr.thW}</th><th>${tr.thD}</th><th>${tr.thL}</th>
              <th>${tr.thGoals}</th><th>${tr.thGD}</th><th>${tr.thWinPct}</th><th>${tr.thRate}</th><th>${tr.thPts}</th>
            </tr>
          </thead>
          <tbody id="standingsBody"></tbody>
        </table>
      </div>
      <p class="ci-note">${tr.ciNote}</p>

      <div style="margin-top:22px">
        <p class="kicker">${tr.h2hTitle}</p>
        <div class="grid-3" id="h2hGrid"></div>
      </div>

      <div style="margin-top:22px">
        <p class="kicker">${tr.clubTitle}</p>
        <div class="grid-2" id="clubGrid"></div>
        <p class="ci-note" style="color:var(--cream)">${tr.clubNote}</p>
      </div>
      </div>
    </section>

    <section id="dna" class="panel-card mint-top">
      <div class="sec-head">
        <div>
          <p class="kicker">${tr.secDnaKicker}</p>
          <h2>${tr.secDnaTitle}</h2>
          <p class="sec-sub">${tr.secDnaSub}</p>
        </div>
      </div>
      <div class="dna-grid" id="dnaGrid"></div>
    </section>

    <section id="brain-lab" class="panel-card accent-top">
      <div class="sec-head">
        <div>
          <p class="kicker">${tr.secLabKicker}</p>
          <h2>${tr.secLabTitle}</h2>
          <p class="sec-sub">${tr.secLabSub}</p>
        </div>
      </div>

      <div class="lab-grid">
        <div class="pitch-shell">
          <div class="pitch-toolbar">
            <div class="tab-row" id="labBotTabs">
              <button type="button" class="btn-sm" data-lab-bot="claude" aria-pressed="false">Claude (136L)</button>
              <button type="button" class="btn-sm" data-lab-bot="gpt" aria-pressed="false">GPT-6.3 (601L)</button>
              <button type="button" class="btn-sm" data-lab-bot="gemini" aria-pressed="true">Gemini 4 (965L)</button>
              <button type="button" class="btn-sm btn-pix" data-lab-bot="all" aria-pressed="false">${tr.compareAll}</button>
            </div>
          </div>
          <div class="pitch-toolbar">
            <div class="tab-row" id="labPresets">
              <button type="button" class="btn-sm btn-pix" data-preset="box">${tr.presetBox}</button>
              <button type="button" class="btn-sm btn-pix" data-preset="flank">${tr.presetFlank}</button>
              <button type="button" class="btn-sm btn-pix" data-preset="rush">${tr.presetRush}</button>
              <button type="button" class="btn-sm btn-pix" data-preset="air">${tr.presetAir}</button>
              <button type="button" class="btn-sm btn-pix" data-preset="press">${tr.presetPress}</button>
            </div>
          </div>
          <div class="pitch-canvas-wrap">
            <canvas id="pitchCanvas" aria-label="Interactive SWOS bot instrumentation canvas"></canvas>
          </div>
          <div class="telemetry-bar" id="pitchTelemetry"></div>
          <div class="pitch-controls">
            <div class="ctrl-item">
              <label><span>${tr.lblBallZ}</span><strong id="ballZVal">0</strong></label>
              <input type="range" id="ballZRange" min="0" max="28" step="1" value="0">
            </div>
            <div class="ctrl-item">
              <label><span>${tr.lblGptSide}</span></label>
              <div class="tab-row" id="gptSideTabs">
                <button type="button" class="btn-sm" data-gside="p1" aria-pressed="false">${tr.sideP1}</button>
                <button type="button" class="btn-sm" data-gside="p2" aria-pressed="true">${tr.sideP2}</button>
              </div>
            </div>
          </div>
          <p class="ci-note" style="margin:0">${tr.dragHint}</p>
        </div>

        <div class="code-shell">
          <div class="code-top">
            <strong id="codeTitle" style="font:700 13px var(--pix);color:var(--amber)">gemini.py · 965 lines</strong>
            <div class="tab-row">
              <button type="button" class="btn-sm btn-pix" id="codeCopy">${tr.codeCopy}</button>
              <a class="btn-link btn-sm btn-pix" id="codeGh" href="${REPO_URL}" target="_blank" rel="noopener">${tr.codeGithub}</a>
            </div>
          </div>
          <div class="code-jumps" id="codeJumps"></div>
          <pre class="code-pre" id="codePre"></pre>
        </div>
      </div>
    </section>

    <section id="methodology" class="panel-card mint-top">
      <div class="sec-head" style="margin-bottom:14px">
        <div>
          <p class="kicker">${tr.secMethodKicker}</p>
          <h2>${tr.secMethodTitle}</h2>
        </div>
      </div>
      <div class="steps-grid">
        <div class="step-card"><span class="step-num">01</span><h3>${tr.m1t}</h3><p>${tr.m1b}</p></div>
        <div class="step-card"><span class="step-num">02</span><h3>${tr.m2t}</h3><p>${tr.m2b}</p></div>
        <div class="step-card"><span class="step-num">03</span><h3>${tr.m3t}</h3><p>${tr.m3b}</p></div>
        <div class="step-card"><span class="step-num">04</span><h3>${tr.m4t}</h3><p>${tr.m4b}</p></div>
      </div>
      <div class="prompt-box">
        <div class="prompt-head">
          <span>${tr.byogPromptTitle}</span>
          <button type="button" class="btn-sm btn-primary btn-pix" id="copyByog">${tr.byogCopy}</button>
        </div>
        <pre id="byogPre">${agentPrompt}</pre>
      </div>
      <div class="dl-row">
        <a class="btn-link btn-sm btn-accent btn-pix" href="${REPO_URL}/blob/main/benchmarks/swos/README.md" target="_blank" rel="noopener">${tr.byogManual}</a>
        <a class="btn-link btn-sm btn-pix" href="${BASE}data/swos/csv/mecze.csv" download>↓ mecze.csv (1,800)</a>
        <a class="btn-link btn-sm btn-pix" href="${BASE}data/swos/csv/gole.csv" download>↓ gole.csv (6,116)</a>
        <a class="btn-link btn-sm btn-pix" href="${BASE}data/swos/csv/sterowanie.csv" download>↓ sterowanie.csv</a>
        <a class="btn-link btn-sm btn-pix" href="${BASE}data/swos/csv/wykres.csv" download>↓ wykres.csv</a>
        <a class="btn-link btn-sm btn-pix" href="${BASE}data/swos/csv/statistics.json" download>↓ statistics.json</a>
        <a class="btn-link btn-sm btn-pix" href="${BASE}data/swos/csv/supplement.json" download>↓ supplement.json</a>
      </div>
      <p class="ci-note">${tr.byogFoot}</p>
    </section>
  `;

  renderStandingsTable();
  renderH2HAndClubs();
  renderDnaCards();

  $("standingsTabs").addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-side]");
    if (!b) return;
    standingsSide = b.dataset.side;
    renderStandingsTable();
  });

  raceWidget = createRaceWidget({
    canvas: $("raceCanvas"),
    scrub: $("raceScrub"),
    clockEl: $("raceClock"),
    playBtn: $("racePlay"),
    speedBtn: $("raceSpeed"),
    data: swosSummary,
    onStateChange: ({ playing }) => {
      $("racePlay").textContent = playing ? T[lang].pause : T[lang].play;
    },
  });
  raceWidget.setSpoilerFree(spoilerFree);

  $("racePlay").addEventListener("click", () => raceWidget.setPlaying(!raceWidget.isPlaying()));
  $("raceReset").addEventListener("click", () => raceWidget.reset());
  $("raceSpeed").addEventListener("click", () => raceWidget.toggleSpeed());
  $("modeRace").addEventListener("click", () => {
    raceWidget.setMode("race");
    $("modeRace").setAttribute("aria-pressed", "true");
    $("modeCum").setAttribute("aria-pressed", "false");
    $("raceStageTitle").textContent = T[lang].raceTitle;
  });
  $("modeCum").addEventListener("click", () => {
    raceWidget.setMode("cum");
    $("modeRace").setAttribute("aria-pressed", "false");
    $("modeCum").setAttribute("aria-pressed", "true");
    $("raceStageTitle").textContent = T[lang].cumTitle;
  });

  const applySpoilerUI = () => {
    const trNow = T[lang];
    $("spoilerToggle").className = spoilerFree ? "btn-reveal" : "btn-pix";
    $("spoilerToggle").textContent = spoilerFree ? trNow.spoilerHide : trNow.spoilerShow;
    $("standingsGate").hidden = !spoilerFree;
    $("standingsContent").hidden = spoilerFree;
    $("guessBar").hidden = !spoilerFree;
    $("bigRevealBtn").hidden = !spoilerFree;
    raceWidget.setSpoilerFree(spoilerFree);
  };

  $("spoilerToggle").addEventListener("click", () => {
    spoilerFree = !spoilerFree;
    $("guessResult").hidden = true;
    applySpoilerUI();
    if (spoilerFree) raceWidget.reset();
    else $("standings").scrollIntoView({ behavior: "smooth" });
  });

  const handleGuessClick = (ev) => {
    const b = ev.target.closest("[data-guess]");
    if (!b) return;
    const g = b.dataset.guess;
    spoilerFree = false;
    applySpoilerUI();
    if (g !== "reveal") {
      $("guessBar").hidden = false;
      $("bigRevealBtn").hidden = true;
      $("guessResult").hidden = false;
      $("guessResult").textContent = g === "gpt6_pro" ? T[lang].guessRight : T[lang].guessWrong;
    } else {
      $("standings").scrollIntoView({ behavior: "smooth" });
    }
  };
  $("guessBar").addEventListener("click", handleGuessClick);
  $("gateGuessBtns").addEventListener("click", handleGuessClick);

  swosArena = createSwosArena({
    rootEl: $("play-arena"),
    base: BASE,
    getLang: () => lang,
  });

  codeViewer = createCodeViewer({
    titleEl: $("codeTitle"),
    jumpsEl: $("codeJumps"),
    preEl: $("codePre"),
    copyBtn: $("codeCopy"),
    ghLink: $("codeGh"),
    botsData: swosBots,
    getLang: () => lang,
  });
  codeViewer.render("gemini");

  pitchLab = createPitchLab({
    canvas: $("pitchCanvas"),
    telemetryEl: $("pitchTelemetry"),
  });

  const selectLabBot = (key) => {
    $("labBotTabs").querySelectorAll("button").forEach((x) => {
      x.setAttribute("aria-pressed", String(x.dataset.labBot === key));
    });
    pitchLab.setBot(key);
    const idMap = { claude: "claude_opus_5_5", gpt: "gpt6_pro", gemini: "gemini" };
    if (idMap[key]) codeViewer.render(idMap[key]);
  };

  $("labBotTabs").addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-lab-bot]");
    if (b) selectLabBot(b.dataset.labBot);
  });

  // Bot cards: sound toggles + "Inspect in Brain Lab" buttons
  $("dnaGrid").addEventListener("click", (ev) => {
    const snd = ev.target.closest("[data-sound-toggle]");
    if (snd) {
      const vid = snd.closest(".bot-clip-wrap")?.querySelector("video");
      if (!vid) return;
      const willUnmute = vid.muted;
      $("dnaGrid").querySelectorAll("video").forEach((v) => { v.muted = true; });
      $("dnaGrid").querySelectorAll("[data-sound-toggle]").forEach((b) => { b.textContent = "🔇"; });
      if (willUnmute) {
        vid.muted = false;
        vid.volume = 0.7;
        vid.play().catch(() => {});
        snd.textContent = "🔊";
      }
      return;
    }
    const playBot = ev.target.closest("[data-play-bot]");
    if (playBot) {
      swosArena?.playAgainst(playBot.dataset.playBot);
      return;
    }
    const insp = ev.target.closest("[data-inspect-bot]");
    if (insp) {
      selectLabBot(insp.dataset.inspectBot);
      $("brain-lab").scrollIntoView({ behavior: "smooth" });
    }
  });

  $("labPresets").addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-preset]");
    if (!b) return;
    const pr = pitchLab.applyPreset(b.dataset.preset);
    if (pr) {
      $("ballZRange").value = String(pr.ballZ);
      $("ballZVal").textContent = String(pr.ballZ);
    }
  });

  $("ballZRange").addEventListener("input", () => {
    const v = $("ballZRange").value;
    $("ballZVal").textContent = v;
    pitchLab.setBallZ(v);
  });

  $("gptSideTabs").addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-gside]");
    if (!b) return;
    $("gptSideTabs").querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    pitchLab.setGptSide(b.dataset.gside);
  });

  $("copyByog").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(agentPrompt);
      const orig = $("copyByog").textContent;
      $("copyByog").textContent = T[lang].codeCopied;
      setTimeout(() => { $("copyByog").textContent = orig; }, 1400);
    } catch {}
  });

  const navLinks = [...$("subnavInner").querySelectorAll("a[href^='#']")];
  const sections = navLinks.map((a) => document.querySelector(a.getAttribute("href"))).filter(Boolean);
  scrollObs = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (e.isIntersecting) {
        navLinks.forEach((a) => a.classList.toggle("active", a.getAttribute("href") === `#${e.target.id}`));
      }
    }
  }, { rootMargin: "-25% 0px -65% 0px" });
  sections.forEach((s) => scrollObs.observe(s));
}

function renderRematchEdition() {
  cleanupSwosWidgets();
  const tr = T[lang];
  $("subnav").hidden = true;
  $("appRoot").innerHTML = `
    <section class="panel-card accent-top">
      <div class="upcoming-hero">
        <div>
          <p class="kicker">${tr.rematchKicker}</p>
          <h2 class="hero-title">SWOS <em>Rematch</em></h2>
          <p class="hero-lede">${tr.rematchBody}</p>
          <div class="hero-actions">
            <button type="button" class="btn-primary" id="goSwos">${tr.backToSwos}</button>
            <a class="btn-link" href="${REPO_URL}" target="_blank" rel="noopener">${tr.btnGithub}</a>
          </div>
        </div>
        <div class="sub-card">
          <div class="kicker">${lang === "pl" ? "Co testujemy w rewanżu" : "Planned Rematch Upgrades"}</div>
          <p style="margin:0;color:var(--cream);font-size:14px">
            ${lang === "pl"
              ? "• Nowe rewizje modeli i rozszerzona liga<br>• Wariant z równymi składami + porównanie z asymetrią Sensible FC / Gamesworld<br>• Pełny pakiet wideo X-Ray (33 krzywe, lasery, szczupaki) + otwarte dane<br>• Bezpośrednie porównanie progresu modeli na tym samym silniku OpenSWOS"
              : "• Updated frontier models & expanded challenger roster<br>• Symmetric club parity bracket alongside the classic Sensible FC / Gamesworld split<br>• Full AI X-Ray breakdown video + reproducible open dataset<br>• Direct benchmark delta against Edition #01 baselines on identical seeds"}
          </p>
        </div>
      </div>
    </section>
  `;
  $("goSwos").addEventListener("click", () => selectEdition("swos"));
}

function renderRoadmapEdition() {
  cleanupSwosWidgets();
  const tr = T[lang];
  $("subnav").hidden = true;
  $("appRoot").innerHTML = `
    <section class="panel-card mint-top">
      <p class="kicker">${tr.roadKicker}</p>
      <h2 class="hero-title">${tr.roadTitle}</h2>
      <p class="hero-lede">${tr.roadBody}</p>
      <div class="roadmap-list">
        <article class="road-card live">
          <span class="road-status">01 · ${tr.statusLive}</span>
          <h3>Sensible World of Soccer</h3>
          <p>${lang === "pl" ? "1 800 meczów na prawdziwym OpenSWOS · 3 modele · 60 min sprint · klipy z gry, Bot Brain Lab i otwarte dane." : "1,800 real OpenSWOS matches · 3 models · 60-min sprint · gameplay clips, Bot Brain Lab & open data."}</p>
          <button type="button" class="btn-sm btn-primary" data-jump-ed="swos" style="margin-top:auto">${lang === "pl" ? "Otwórz Edycję #01 →" : "Open Edition #01 →"}</button>
        </article>
        <article class="road-card next">
          <span class="road-status">02 · ${tr.statusNext}</span>
          <h3>SWOS Rematch</h3>
          <p>${lang === "pl" ? "Rewanż na tym samym silniku z nowymi modelami i bezpośrednim porównaniem postępu." : "Round two on OpenSWOS with newer models, symmetric-squad bracket, and progress tracking."}</p>
          <button type="button" class="btn-sm" data-jump-ed="swos-rematch" style="margin-top:auto">${lang === "pl" ? "Zobacz plan →" : "View plan →"}</button>
        </article>
        <article class="road-card">
          <span class="road-status">03+ · ${tr.statusPlanned}</span>
          <h3>${lang === "pl" ? "Kolejne klasyki i gatunki" : "Next Classic & Modern Games"}</h3>
          <p>${lang === "pl" ? "Wyścigi, RTS, zręcznościówki i gry akcji — ten sam protokół BYOG, stałe ziarna, kod botów, wideo i telemetria." : "Racing, RTS, arcade & action engines — same BYOG protocol, fixed seeds, open bot code, video & telemetry."}</p>
        </article>
      </div>
    </section>
  `;
  $("appRoot").querySelectorAll("[data-jump-ed]").forEach((b) => {
    b.addEventListener("click", () => selectEdition(b.dataset.jumpEd));
  });
}

async function renderEditionView() {
  $("footMade").textContent = T[lang].footMade;
  $("footSince").textContent = T[lang].footSince;
  if (currentEdition === "swos") await renderSwosEdition();
  else if (currentEdition === "swos-rematch") renderRematchEdition();
  else renderRoadmapEdition();
}

$("editionRibbon").addEventListener("click", (ev) => {
  const b = ev.target.closest("[data-ed]");
  if (b) selectEdition(b.dataset.ed);
});
$("catalogGrid").addEventListener("click", (ev) => {
  const b = ev.target.closest("[data-ed]");
  if (b) selectEdition(b.dataset.ed);
});
$("catalogBtn").addEventListener("click", () => {
  if ($("catalogModal").hidden) openCatalog(); else closeCatalog();
});
$("catalogClose").addEventListener("click", closeCatalog);
$("catalogModal").addEventListener("click", (ev) => {
  if (ev.target === $("catalogModal")) closeCatalog();
});
window.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape" && !$("catalogModal").hidden) closeCatalog();
});
$("lang").addEventListener("click", () => {
  lang = lang === "pl" ? "en" : "pl";
  localStorage.setItem("gdpl-lang", lang);
  renderChrome();
  renderEditionView();
});

renderChrome();
renderEditionView();
