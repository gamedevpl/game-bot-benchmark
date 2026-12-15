/**
 * swos-arena.js — Interactive 50 Hz OpenSWOS WebAssembly playable arena.
 *
 * Supports:
 *   - YOU vs AI (Keyboard Arrows/WASD + Space/Z/J/Enter, Gamepad API, Touch D-pad)
 *   - AI vs AI Live (watch any pair of benchmarked bots play on real OpenSWOS WASM)
 *   - Live AI X-Ray overlay (ON/OFF via button or 'X' key)
 *   - Original procedural Web Audio SFX (ON/OFF via button or 'M' key)
 *   - Equal Squads (5/7 vs 5/7) vs Benchmark Split (Favorite 6/7 vs Underdog 4/7)
 */

import { createBotById, readWasmBotRawState } from "./bots-js.js?v=1";
import { createSwosAudio, SFX } from "./swos-audio.js?v=1";
import { createSwosRenderer, TEAM_KITS } from "./swos-renderer.js?v=3";

const DEFAULT_SEEDS = [0x1234, 0x5A5A, 0xC0DE, 0xBEEF, 0x7777, 0x2026, 0xCAFE, 0x9999];

function encode8Way(up, down, left, right) {
  const dx = (right ? 1 : 0) - (left ? 1 : 0);
  const dy = (down ? 1 : 0) - (up ? 1 : 0);
  if (dx === 0 && dy === 0) return -1;
  if (dx === 0 && dy < 0) return 0;
  if (dx > 0 && dy < 0) return 1;
  if (dx > 0 && dy === 0) return 2;
  if (dx > 0 && dy > 0) return 3;
  if (dx === 0 && dy > 0) return 4;
  if (dx < 0 && dy > 0) return 5;
  if (dx < 0 && dy === 0) return 6;
  return 7;
}

function readFullWasmState(heap32, baseIdx) {
  const h = heap32;
  const b = baseIdx;
  const p1 = new Array(11);
  const p2 = new Array(11);
  for (let i = 0; i < 11; i++) {
    const o1 = b + 48 + i * 12;
    p1[i] = {
      x: h[o1], y: h[o1 + 1], z: h[o1 + 2],
      dx: h[o1 + 3] / 65536, dy: h[o1 + 4] / 65536,
      dir: h[o1 + 5], state: h[o1 + 6], sentOff: h[o1 + 7] !== 0,
      ord: h[o1 + 8], img: h[o1 + 9], cards: h[o1 + 10], isMoving: h[o1 + 11],
    };
    const o2 = b + 48 + (11 + i) * 12;
    p2[i] = {
      x: h[o2], y: h[o2 + 1], z: h[o2 + 2],
      dx: h[o2 + 3] / 65536, dy: h[o2 + 4] / 65536,
      dir: h[o2 + 5], state: h[o2 + 6], sentOff: h[o2 + 7] !== 0,
      ord: h[o2 + 8], img: h[o2 + 9], cards: h[o2 + 10], isMoving: h[o2 + 11],
    };
  }
  return {
    frame: h[b + 0],
    gs: h[b + 1],
    gspl: h[b + 2],
    half: h[b + 3],
    minute: h[b + 4],
    g1: h[b + 5],
    g2: h[b + 6],
    camX: h[b + 7],
    camY: h[b + 8],
    ball: {
      x: h[b + 9], y: h[b + 10], z: h[b + 11],
      dx: h[b + 12] / 65536, dy: h[b + 13] / 65536, dz: h[b + 14] / 65536,
      speed: h[b + 15],
    },
    p1Up: h[b + 16] !== 0,
    t1Num: h[b + 17],
    t2Num: h[b + 18],
    c1: h[b + 19],
    c2: h[b + 20],
    hb1: h[b + 21] !== 0,
    hb2: h[b + 22] !== 0,
    sfxMask: h[b + 23],
    evMask: h[b + 24],
    lastGoalTeam: h[b + 25],
    lastGoalSlot: h[b + 26],
    goalScored: h[b + 27] !== 0,
    playGame: h[b + 28] !== 0,
    fansCounter: h[b + 29],
    ref: { x: h[b + 30], y: h[b + 31], dir: h[b + 32], visible: h[b + 33] !== 0 },
    poss1: h[b + 34],
    poss2: h[b + 35],
    shots1: h[b + 36],
    shots2: h[b + 37],
    sot1: h[b + 38],
    sot2: h[b + 39],
    corners1: h[b + 40],
    corners2: h[b + 41],
    fouls1: h[b + 42],
    fouls2: h[b + 43],
    ended: false,
    p1,
    p2,
  };
}

export function createSwosArena({
  rootEl,
  base = "./",
  getLang = () => "en",
}) {
  const canvas = rootEl.querySelector("#arenaCanvas");
  const overlayEl = rootEl.querySelector("#arenaOverlay");
  const statusEl = rootEl.querySelector("#arenaStatus");
  const statsEl = rootEl.querySelector("#arenaStats");
  const oppRow = rootEl.querySelector("#arenaHumanPick");
  const aiRow = rootEl.querySelector("#arenaAiPick");
  const speedBtn = rootEl.querySelector("#arenaSpeed");
  const pauseBtn = rootEl.querySelector("#arenaPause");
  const xrayBtn = rootEl.querySelector("#arenaXray");
  const soundBtn = rootEl.querySelector("#arenaSound");
  const zoomBtn = rootEl.querySelector("#arenaZoom");
  const touchEl = rootEl.querySelector("#arenaTouch");

  const renderer = createSwosRenderer(canvas);
  const audio = createSwosAudio();

  // State
  let mod = null;
  let statePtrIdx = 0;
  let loading = false;
  let destroyed = false;

  let mode = "human";        // "human" | "ai"
  let humanOpp = "gemini";   // "claude" | "gemini" | "gpt"
  let aiP1 = "gpt";          // "gpt" | "gemini" | "claude"
  let aiP2 = "gemini";       // "gpt" | "gemini" | "claude"
  let balance = "equal";     // "equal" (5 vs 5) | "bench" (6 vs 4)
  let matchLen = 4;          // 4 = quick 2 min, 0 = classic 3 min
  let speedMult = 1;         // 1 | 2
  let showXray = true;
  let zoomMode = "classic";  // "classic" | "tactical"
  let seedIdx = 0;
  let seed = DEFAULT_SEEDS[0];

  let started = false;       // overlay dismissed & match active
  let paused = false;
  let matchEnded = false;
  let inViewport = true;
  let rafId = 0;
  let lastTs = 0;
  let accMs = 0;
  let wait102 = 0;
  let statsTick = 0;

  let bot1 = null;
  let bot2 = null;
  let lastXrays = { p1: null, p2: null };
  let lastState = null;

  // Human input state (Keyboard + Touch + Gamepad)
  const keys = { up: false, down: false, left: false, right: false, fire: false, pass: false };
  const touch = { up: false, down: false, left: false, right: false, fire: false, pass: false };
  let fireHoldFrames = 0;
  let fireTapLatch = 0;      // guarantees sub-40ms taps hit OpenSWOS's 25 Hz P1 poll
  let passPulse = 0;         // dedicated pass: 2-frame fire=1 pulse...
  let passRelease = 0;       // ...followed by 2-frame forced fire=0 release (never turns into shot!)
  let fireReleaseGrace = 0;  // preserves aim dir across the 2 release frames if arrows lifted with Space
  let lastAimDir = -1;
  let lastHumanDir = -1;
  let prevOutFire = 0;
  let gpPrevFire = false;
  let gpPrevPass = false;
  let keyboardActive = false;

  function setStatus(txt) {
    if (statusEl) statusEl.textContent = txt;
  }

  function updateToolbarUI() {
    const isPl = getLang() === "pl";
    rootEl.querySelectorAll("[data-arena-mode]").forEach((b) => {
      b.setAttribute("aria-pressed", String(b.dataset.arenaMode === mode));
    });
    rootEl.querySelectorAll("[data-human-opp]").forEach((b) => {
      b.setAttribute("aria-pressed", String(b.dataset.humanOpp === humanOpp));
    });
    rootEl.querySelectorAll("[data-ai-p1]").forEach((b) => {
      b.setAttribute("aria-pressed", String(b.dataset.aiP1 === aiP1));
    });
    rootEl.querySelectorAll("[data-ai-p2]").forEach((b) => {
      b.setAttribute("aria-pressed", String(b.dataset.aiP2 === aiP2));
    });
    rootEl.querySelectorAll("[data-arena-bal]").forEach((b) => {
      b.setAttribute("aria-pressed", String(b.dataset.arenaBal === balance));
    });
    rootEl.querySelectorAll("[data-arena-len]").forEach((b) => {
      b.setAttribute("aria-pressed", String(Number(b.dataset.arenaLen) === matchLen));
    });
    if (oppRow) oppRow.hidden = mode !== "human";
    if (aiRow) aiRow.hidden = mode !== "ai";
    if (speedBtn) {
      speedBtn.hidden = mode !== "ai";
      speedBtn.textContent = `${speedMult}×`;
    }
    if (xrayBtn) {
      xrayBtn.setAttribute("aria-pressed", String(showXray));
      xrayBtn.textContent = `X-Ray: ${showXray ? "ON" : "OFF"}`;
    }
    if (soundBtn) {
      const m = audio.isMuted();
      soundBtn.setAttribute("aria-pressed", String(!m));
      soundBtn.textContent = m ? (isPl ? "🔇 Cisza" : "🔇 Muted") : (isPl ? "🔊 Dźwięk" : "🔊 Sound");
    }
    if (zoomBtn) {
      zoomBtn.textContent = zoomMode === "tactical"
        ? (isPl ? "Kamera: Szeroka" : "Cam: Wide")
        : (isPl ? "Kamera: Klasyk" : "Cam: Classic");
    }
    if (pauseBtn) {
      pauseBtn.textContent = paused ? (isPl ? "▶ Wznów" : "▶ Resume") : (isPl ? "⏸ Pauza" : "⏸ Pause");
    }
  }

  function updateStatsBar(st) {
    if (!statsEl || !st) return;
    const isPl = getLang() === "pl";
    const tot = Math.max(1, st.poss1 + st.poss2);
    const p1Pct = Math.round((100 * st.poss1) / tot);
    const k1 = mode === "human" ? TEAM_KITS.human : TEAM_KITS[aiP1];
    const k2 = mode === "human" ? TEAM_KITS[humanOpp] : TEAM_KITS[aiP2];
    statsEl.innerHTML = `
      <span><b style="color:${k1.accent}">${k1.short} ${st.g1} : ${st.g2} ${k2.short}</b></span>
      <span>${isPl ? "Posiadanie" : "Poss"}: <b>${p1Pct}% / ${100 - p1Pct}%</b></span>
      <span>${isPl ? "Strzały" : "Shots"}: <b>${st.shots1} – ${st.shots2}</b> (${st.sot1}–${st.sot2} ${isPl ? "celne" : "on target"})</span>
      <span>${isPl ? "Rożne" : "Corners"}: <b>${st.corners1}–${st.corners2}</b></span>
      <span>Seed: <b>0x${seed.toString(16).toUpperCase()}</b></span>
    `;
  }

  async function ensureWasm() {
    if (mod) return mod;
    if (loading) {
      while (loading && !destroyed) await new Promise((r) => setTimeout(r, 25));
      return mod;
    }
    loading = true;
    const isPl = getLang() === "pl";
    setStatus(isPl ? "Ładowanie silnika OpenSWOS WASM (130 KB)…" : "Loading real OpenSWOS WASM engine (130 KB)…");
    try {
      const wasmModUrl = new URL("../wasm/openswos_match.js?v=1", import.meta.url).href;
      const { default: createSwos } = await import(wasmModUrl);
      mod = await createSwos({
        locateFile: (p) => new URL(`../wasm/${p}?v=1`, import.meta.url).href,
      });
      statePtrIdx = mod._swos_state_ptr() >> 2;
      setStatus("OpenSWOS 96/97 WASM · 50 Hz · 0 EA assets");
      return mod;
    } catch (err) {
      console.error("[swos-arena] Failed to load OpenSWOS WASM:", err);
      setStatus(isPl ? "Błąd ładowania WASM" : "Failed to load WASM");
      return null;
    } finally {
      loading = false;
    }
  }

  function setupKitsAndBots() {
    if (mode === "human") {
      renderer.setKits(TEAM_KITS.human, TEAM_KITS[humanOpp]);
      bot1 = null;
      bot2 = createBotById(humanOpp);
    } else {
      renderer.setKits(TEAM_KITS[aiP1], TEAM_KITS[aiP2]);
      bot1 = createBotById(aiP1);
      bot2 = createBotById(aiP2);
    }
    lastXrays = { p1: null, p2: null };
  }

  function initMatch({ skipIntro = true, autoStart = true } = {}) {
    if (!mod) return;
    setupKitsAndBots();
    renderer.resetEffects();
    const s1 = balance === "bench" ? 6 : 5;
    const s2 = balance === "bench" ? 4 : 5;
    // Human always starts attacking UP in 1st half for intuitive play
    mod._swos_init(seed >>> 0, s1, s2, matchLen, 1);
    if (skipIntro) {
      mod._swos_skip_intro();
      // Fast-forward players walking from tunnel to 4-4-2 kickoff formation (~1.5 ms in WASM)
      for (let i = 0; i < 420; i++) {
        mod._swos_step(-1, 0, -1, 0);
        if (mod.HEAP32[statePtrIdx + 2] === 102) break;
      }
    }
    matchEnded = false;
    wait102 = 0;
    fireHoldFrames = 0;
    fireTapLatch = 0;
    passPulse = 0;
    passRelease = 0;
    fireReleaseGrace = 0;
    lastAimDir = -1;
    lastHumanDir = -1;
    prevOutFire = 0;
    lastState = readFullWasmState(mod.HEAP32, statePtrIdx);
    updateStatsBar(lastState);

    if (autoStart) {
      started = true;
      paused = false;
      keyboardActive = mode === "human";
      if (overlayEl) overlayEl.hidden = true;
      audio.unlock();
      audio.startAmbience();
      audio.triggerFromMasks(SFX.WHISTLE, 0);
    }
    updateToolbarUI();
    renderer.render(lastState, {
      xrays: lastXrays,
      showXray,
      isHumanP1: mode === "human",
      humanChargeRatio: 0,
      humanAimDir: -1,
    });
  }

  function triggerFireTap() {
    if (fireTapLatch === 0) fireTapLatch = 2;
  }

  function triggerInstantPass() {
    if (passPulse === 0 && passRelease === 0) {
      passPulse = 2;
    }
  }

  function readHumanInput() {
    let up = keys.up || touch.up;
    let down = keys.down || touch.down;
    let left = keys.left || touch.left;
    let right = keys.right || touch.right;
    let fireHeld = keys.fire || touch.fire;

    // Optional Gamepad API support (A = Fire tap/hold, B/X = guaranteed Pass)
    let gpFire = false;
    let gpPass = false;
    if (navigator.getGamepads) {
      const pads = navigator.getGamepads();
      for (let i = 0; i < pads.length; i++) {
        const gp = pads[i];
        if (!gp) continue;
        const ax = gp.axes[0] || 0;
        const ay = gp.axes[1] || 0;
        if (ax < -0.35 || gp.buttons[14]?.pressed) left = true;
        if (ax > 0.35 || gp.buttons[15]?.pressed) right = true;
        if (ay < -0.35 || gp.buttons[12]?.pressed) up = true;
        if (ay > 0.35 || gp.buttons[13]?.pressed) down = true;
        if (gp.buttons[0]?.pressed) gpFire = true;
        if (gp.buttons[1]?.pressed || gp.buttons[2]?.pressed) gpPass = true;
        break;
      }
    }
    if (gpFire && !gpPrevFire) triggerFireTap();
    if (gpPass && !gpPrevPass) triggerInstantPass();
    gpPrevFire = gpFire;
    gpPrevPass = gpPass;
    fireHeld = fireHeld || gpFire;

    // Resolve fire output:
    // 1. Dedicated instant-PASS pulse: 2 frames HIGH + 2 frames LOW => always DoPass(), never shoots.
    // 2. Standard SWOS 1-button Fire: 2-frame tap latch guarantees even a 15ms tap hits OpenSWOS's
    //    alternating 25 Hz Player 1 poll, while holding >= 9 frames charges an authentic curved shot.
    let outFire = 0;
    if (passPulse > 0) {
      outFire = 1;
      passPulse--;
      if (passPulse === 0) passRelease = 2;
    } else if (passRelease > 0) {
      outFire = 0;
      passRelease--;
    } else if (fireTapLatch > 0) {
      outFire = 1;
      fireTapLatch--;
    } else if (fireHeld) {
      outFire = 1;
    }

    if (prevOutFire === 1 && outFire === 0) {
      fireReleaseGrace = 2;
    } else if (fireReleaseGrace > 0) {
      fireReleaseGrace--;
    }
    prevOutFire = outFire;

    if (outFire) fireHoldFrames = Math.min(14, fireHoldFrames + 1);
    else fireHoldFrames = 0;

    let dir = encode8Way(up, down, left, right);
    if (dir >= 0) {
      lastAimDir = dir;
    } else if (lastState && lastState.c1 >= 0) {
      // OpenSWOS aborts DoPass() / PlayerKickingBall() if direction == -1 on the poll frame.
      // Preserve last aim / player facing while pressing Fire OR during the 2-frame pass release
      // window (only while still in possession or at a restart so neutral-stick shot aftertouch stays pure).
      const hasBallOrRestart = lastState.hb1 || lastState.gspl !== 100;
      if (outFire === 1 || (fireReleaseGrace > 0 && hasBallOrRestart)) {
        const me = lastState.p1[lastState.c1];
        const facing = me && me.dir >= 0 && me.dir <= 7 ? me.dir : 0;
        dir = lastAimDir >= 0 ? lastAimDir : facing;
      }
    }

    lastHumanDir = dir;
    return { dir, fire: outFire };
  }

  function stepOneFrame() {
    if (!mod || matchEnded) return;
    const h = mod.HEAP32;
    let d1 = -1, f1 = 0, d2 = -1, f2 = 0;
    let xr1 = null, xr2 = null;

    if (mode === "human") {
      const inp = readHumanInput();
      d1 = inp.dir;
      f1 = inp.fire;
      const raw2 = readWasmBotRawState(h, statePtrIdx, 2);
      const out2 = bot2.act(raw2, showXray);
      d2 = out2.dir;
      f2 = out2.fire;
      xr2 = out2.xray;
    } else {
      const raw1 = readWasmBotRawState(h, statePtrIdx, 1);
      const raw2 = readWasmBotRawState(h, statePtrIdx, 2);
      const out1 = bot1.act(raw1, showXray);
      const out2 = bot2.act(raw2, showXray);
      d1 = out1.dir; f1 = out1.fire; xr1 = out1.xray;
      d2 = out2.dir; f2 = out2.fire; xr2 = out2.xray;

      // Exact bot_bridge.c stall watchdog for AI vs AI
      if (h[statePtrIdx + 2] === 102) {
        if (++wait102 > 240) {
          f1 = 1; f2 = 1;
          if (wait102 > 244) wait102 = 0;
        }
      } else {
        wait102 = 0;
      }
    }

    const res = mod._swos_step(d1, f1, d2, f2);
    const st = readFullWasmState(mod.HEAP32, statePtrIdx);
    if (res === 1 || !st.playGame) {
      matchEnded = true;
      st.ended = true;
      audio.stopAmbience();
    }
    lastXrays = { p1: xr1, p2: xr2 };
    lastState = st;

    if (st.sfxMask || st.evMask) {
      audio.triggerFromMasks(st.sfxMask, st.evMask);
      renderer.onEvents(st, st.evMask);
    }

    statsTick++;
    if (statsTick >= 10 || st.ended || st.evMask) {
      statsTick = 0;
      updateStatsBar(st);
    }
  }

  function loop(ts) {
    if (destroyed) return;
    rafId = requestAnimationFrame(loop);

    if (!lastTs) lastTs = ts;
    const dt = Math.min(80, ts - lastTs);
    lastTs = ts;

    if (!mod || !started || paused || !inViewport || document.hidden) {
      return;
    }

    const mult = mode === "ai" ? speedMult : 1;
    accMs += dt * mult;
    let steps = 0;
    while (accMs >= 20 && steps < 4 && !matchEnded) {
      stepOneFrame();
      accMs -= 20;
      steps++;
    }
    if (accMs > 80) accMs = 0;

    if (lastState) {
      renderer.render(lastState, {
        xrays: lastXrays,
        showXray,
        isHumanP1: mode === "human",
        humanChargeRatio: mode === "human" && fireHoldFrames > 0 ? Math.min(1, fireHoldFrames / 9) : 0,
        humanAimDir: mode === "human" ? lastHumanDir : -1,
      });
    }
  }

  // Keyboard handling — only intercepts arrows/Space when actively playing YOU vs AI!
  function onKeyDown(ev) {
    if (destroyed) return;
    if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
    const tag = (ev.target && ev.target.tagName) || "";
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

    const code = ev.code;
    if (started && inViewport) {
      if (code === "KeyX") {
        showXray = !showXray;
        updateToolbarUI();
        return;
      }
      if (code === "KeyM") {
        audio.setMuted(!audio.isMuted());
        updateToolbarUI();
        return;
      }
      if (code === "KeyP" || code === "Escape") {
        if (started && !matchEnded) {
          paused = !paused;
          if (paused) { keyboardActive = false; audio.stopAmbience(); }
          else { keyboardActive = mode === "human"; audio.startAmbience(); }
          updateToolbarUI();
        }
        return;
      }
    }

    if (!started || paused || !keyboardActive || mode !== "human" || !inViewport) return;

    let handled = true;
    if (code === "ArrowUp" || code === "KeyW") keys.up = true;
    else if (code === "ArrowDown" || code === "KeyS") keys.down = true;
    else if (code === "ArrowLeft" || code === "KeyA") keys.left = true;
    else if (code === "ArrowRight" || code === "KeyD") keys.right = true;
    else if (code === "Space" || code === "KeyZ" || code === "KeyJ" || code === "Enter") {
      if (!keys.fire && !ev.repeat) triggerFireTap();
      keys.fire = true;
    } else if (code === "KeyC" || code === "KeyK" || code === "ShiftLeft" || code === "ShiftRight") {
      if (!keys.pass && !ev.repeat) triggerInstantPass();
      keys.pass = true;
    } else {
      handled = false;
    }

    if (handled) {
      ev.preventDefault();
      audio.unlock();
    }
  }

  function onKeyUp(ev) {
    const code = ev.code;
    if (code === "ArrowUp" || code === "KeyW") keys.up = false;
    else if (code === "ArrowDown" || code === "KeyS") keys.down = false;
    else if (code === "ArrowLeft" || code === "KeyA") keys.left = false;
    else if (code === "ArrowRight" || code === "KeyD") keys.right = false;
    else if (code === "Space" || code === "KeyZ" || code === "KeyJ" || code === "Enter") keys.fire = false;
    else if (code === "KeyC" || code === "KeyK" || code === "ShiftLeft" || code === "ShiftRight") keys.pass = false;
  }

  function onBlur() {
    keys.up = keys.down = keys.left = keys.right = keys.fire = keys.pass = false;
    touch.up = touch.down = touch.left = touch.right = touch.fire = touch.pass = false;
    fireTapLatch = 0;
    passPulse = 0;
    passRelease = 0;
    fireReleaseGrace = 0;
    prevOutFire = 0;
  }

  // Bind UI controls
  async function startGame(newMode, opts = {}) {
    if (newMode) mode = newMode;
    if (opts.opp) humanOpp = opts.opp;
    if (opts.aiP1) aiP1 = opts.aiP1;
    if (opts.aiP2) aiP2 = opts.aiP2;
    if (opts.newSeed) {
      seedIdx = (seedIdx + 1) % DEFAULT_SEEDS.length;
      seed = DEFAULT_SEEDS[seedIdx];
    }
    const m = await ensureWasm();
    if (!m || destroyed) return;
    initMatch({ skipIntro: true, autoStart: true });
  }

  rootEl.addEventListener("click", (ev) => {
    const btn = ev.target.closest("button");
    if (!btn) return;
    if (ev.detail > 0) btn.blur();

    if (btn.id === "arenaStartHuman") {
      startGame("human");
      return;
    }
    if (btn.id === "arenaStartAi") {
      startGame("ai");
      return;
    }
    if (btn.dataset.arenaMode) {
      const next = btn.dataset.arenaMode;
      if (next !== mode) {
        mode = next;
        speedMult = 1;
        if (started) startGame(mode);
        else { setupKitsAndBots(); updateToolbarUI(); }
      }
      return;
    }
    if (btn.dataset.humanOpp) {
      humanOpp = btn.dataset.humanOpp;
      if (started && mode === "human") startGame("human");
      else { setupKitsAndBots(); updateToolbarUI(); }
      return;
    }
    if (btn.dataset.aiP1) {
      aiP1 = btn.dataset.aiP1;
      if (started && mode === "ai") startGame("ai");
      else { setupKitsAndBots(); updateToolbarUI(); }
      return;
    }
    if (btn.dataset.aiP2) {
      aiP2 = btn.dataset.aiP2;
      if (started && mode === "ai") startGame("ai");
      else { setupKitsAndBots(); updateToolbarUI(); }
      return;
    }
    if (btn.dataset.arenaBal) {
      balance = btn.dataset.arenaBal;
      if (started) startGame(mode);
      else updateToolbarUI();
      return;
    }
    if (btn.dataset.arenaLen) {
      matchLen = Number(btn.dataset.arenaLen);
      if (started) startGame(mode);
      else updateToolbarUI();
      return;
    }
    if (btn.id === "arenaXray") {
      showXray = !showXray;
      updateToolbarUI();
      return;
    }
    if (btn.id === "arenaSound") {
      audio.setMuted(!audio.isMuted());
      if (!audio.isMuted() && started && !paused) audio.startAmbience();
      updateToolbarUI();
      return;
    }
    if (btn.id === "arenaZoom") {
      zoomMode = zoomMode === "classic" ? "tactical" : "classic";
      renderer.setZoom(zoomMode);
      updateToolbarUI();
      if (lastState) {
        renderer.render(lastState, { xrays: lastXrays, showXray, isHumanP1: mode === "human", humanChargeRatio: 0 });
      }
      return;
    }
    if (btn.id === "arenaSpeed") {
      speedMult = speedMult === 1 ? 2 : 1;
      updateToolbarUI();
      return;
    }
    if (btn.id === "arenaPause") {
      if (!started) { startGame(mode); return; }
      if (matchEnded) { startGame(mode, { newSeed: true }); return; }
      paused = !paused;
      keyboardActive = !paused && mode === "human";
      if (paused) audio.stopAmbience();
      else audio.startAmbience();
      updateToolbarUI();
      return;
    }
    if (btn.id === "arenaRestart") {
      startGame(mode, { newSeed: true });
      return;
    }
  });

  // Clicking on the canvas activates keyboard control for YOU vs AI
  canvas.addEventListener("pointerdown", () => {
    if (started && mode === "human") {
      keyboardActive = true;
      audio.unlock();
    }
  });

  // Touch D-Pad + Fire button support for mobile/tablet
  if (touchEl) {
    const bindTouch = (el, prop) => {
      if (!el) return;
      const down = (ev) => {
        ev.preventDefault();
        if (prop === "fire" && !touch.fire) triggerFireTap();
        if (prop === "pass" && !touch.pass) triggerInstantPass();
        touch[prop] = true;
        audio.unlock();
        if (!started) startGame("human");
      };
      const up = (ev) => {
        ev.preventDefault();
        touch[prop] = false;
      };
      el.addEventListener("pointerdown", down);
      el.addEventListener("pointerup", up);
      el.addEventListener("pointercancel", up);
      el.addEventListener("pointerleave", up);
    };
    bindTouch(touchEl.querySelector("[data-t='up']"), "up");
    bindTouch(touchEl.querySelector("[data-t='down']"), "down");
    bindTouch(touchEl.querySelector("[data-t='left']"), "left");
    bindTouch(touchEl.querySelector("[data-t='right']"), "right");
    bindTouch(touchEl.querySelector("[data-t='pass']"), "pass");
    bindTouch(touchEl.querySelector("[data-t='fire']"), "fire");
  }

  window.addEventListener("keydown", onKeyDown, { passive: false });
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("blur", onBlur);

  // Pause automatically when scrolled out of view to save battery/CPU
  const visObs = new IntersectionObserver((entries) => {
    const vis = entries.some((e) => e.isIntersecting);
    inViewport = vis;
    if (!vis) {
      keyboardActive = false;
      onBlur();
      audio.stopAmbience();
    } else if (started && !paused && !matchEnded) {
      audio.startAmbience();
    }
  }, { threshold: 0.12 });
  visObs.observe(rootEl);

  // Pre-load WASM and render crisp live stadium preview immediately!
  updateToolbarUI();
  ensureWasm().then((m) => {
    if (!m || destroyed) return;
    initMatch({ skipIntro: true, autoStart: false });
  });
  rafId = requestAnimationFrame(loop);

  return {
    playAgainst(botId) {
      mode = "human";
      humanOpp = botId;
      rootEl.scrollIntoView({ behavior: "smooth", block: "start" });
      startGame("human", { opp: botId, newSeed: false });
    },
    destroy() {
      destroyed = true;
      cancelAnimationFrame(rafId);
      visObs.disconnect();
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      audio.stopAmbience();
    },
  };
}
