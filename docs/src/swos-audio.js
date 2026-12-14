/**
 * swos-audio.js — 100% original procedural Web Audio synthesizer driven by
 * live OpenSWOS WASM SFX & event bitmasks. Zero copyrighted audio samples.
 */

export const SFX = {
  KICK:         1 << 0,
  PASS:         1 << 1,
  BOUNCE:       1 << 2,
  WHISTLE:      1 << 3,
  FOUL_WHISTLE: 1 << 4,
  END_WHISTLE:  1 << 5,
  GOAL_CROWD:   1 << 6,
  MISS_CROWD:   1 << 7,
  WOODWORK:     1 << 8,
  KEEPER_SAVE:  1 << 9,
  TACKLE:       1 << 10,
  HEADER:       1 << 11,
  CROWD_SWELL:  1 << 12,
};

export const EV = {
  GOAL:           1 << 0,
  OWN_GOAL:       1 << 1,
  WOODWORK:       1 << 2,
  NEAR_MISS:      1 << 3,
  KEEPER_SAVED:   1 << 4,
  KEEPER_CLAIMED: 1 << 5,
  FOUL:           1 << 6,
  GOOD_TACKLE:    1 << 7,
  CORNER:         1 << 8,
  THROW_IN:       1 << 9,
  YELLOW_CARD:    1 << 10,
  RED_CARD:       1 << 11,
  PENALTY:        1 << 12,
  HALFTIME:       1 << 13,
  FULLTIME:       1 << 14,
};

export function createSwosAudio() {
  let ctx = null;
  let master = null;
  let noiseBuf = null;
  let crowdGain = null;
  let crowdFilter = null;
  let crowdSrc = null;
  let muted = false;
  let lastBounceMs = 0;
  let lastKickMs = 0;
  let lastWhistleMs = 0;
  let lastRoarMs = 0;

  function ensureContext() {
    if (muted) return null;
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();

      // Master chain: subtle retro lowpass + limiter
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 7800;

      master = ctx.createGain();
      master.gain.value = 0.42;
      lp.connect(master);
      master.connect(ctx.destination);
      master._in = lp;

      // Pre-generate 2 seconds of pink-ish noise buffer
      const sr = ctx.sampleRate;
      const len = sr * 2;
      noiseBuf = ctx.createBuffer(1, len, sr);
      const data = noiseBuf.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + w * 0.029;
        b1 = 0.985 * b1 + w * 0.032;
        b2 = 0.950 * b2 + w * 0.048;
        data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + w * 0.14) * 1.4));
      }

      // Gentle ambient stadium crowd bed
      crowdSrc = ctx.createBufferSource();
      crowdSrc.buffer = noiseBuf;
      crowdSrc.loop = true;

      crowdFilter = ctx.createBiquadFilter();
      crowdFilter.type = "bandpass";
      crowdFilter.frequency.value = 620;
      crowdFilter.Q.value = 0.7;

      crowdGain = ctx.createGain();
      crowdGain.gain.value = 0.05;

      crowdSrc.connect(crowdFilter);
      crowdFilter.connect(crowdGain);
      crowdGain.connect(master._in);
      crowdSrc.start();
    }
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function unlock() {
    if (!muted) ensureContext();
  }

  function setMuted(m) {
    muted = !!m;
    if (master && ctx) {
      master.gain.setTargetAtTime(muted ? 0.0001 : 0.42, ctx.currentTime, 0.03);
    } else if (!muted) {
      ensureContext();
    }
  }

  function isMuted() {
    return muted;
  }

  function stopAmbience() {
    if (crowdGain && ctx) {
      crowdGain.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.08);
    }
  }

  function startAmbience() {
    if (!muted && crowdGain && ctx) {
      crowdGain.gain.setTargetAtTime(0.055, ctx.currentTime, 0.15);
    }
  }

  function playKick(isPass = false, isHeader = false) {
    const c = ensureContext();
    if (!c) return;
    const now = performance.now();
    if (now - lastKickMs < 45) return;
    lastKickMs = now;
    const t = c.currentTime;

    // Punchy leather thump
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = "triangle";
    const f0 = isHeader ? 125 : (isPass ? 205 : 165);
    const f1 = isHeader ? 48 : (isPass ? 72 : 44);
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(f1, t + (isPass ? 0.065 : 0.095));

    g.gain.setValueAtTime(isPass ? 0.35 : 0.55, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + (isPass ? 0.075 : 0.11));

    osc.connect(g);
    g.connect(master._in);
    osc.start(t);
    osc.stop(t + 0.12);

    // Short leather slap noise transient
    const n = c.createBufferSource();
    n.buffer = noiseBuf;
    const nf = c.createBiquadFilter();
    nf.type = "bandpass";
    nf.frequency.value = isPass ? 1600 : 1150;
    nf.Q.value = 1.2;
    const ng = c.createGain();
    ng.gain.setValueAtTime(isPass ? 0.18 : 0.28, t);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.045);
    n.connect(nf);
    nf.connect(ng);
    ng.connect(master._in);
    n.start(t, Math.random() * 1.2, 0.05);
  }

  function playBounce() {
    const c = ensureContext();
    if (!c) return;
    const now = performance.now();
    if (now - lastBounceMs < 85) return;
    lastBounceMs = now;
    const t = c.currentTime;

    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(145, t);
    osc.frequency.exponentialRampToValueAtTime(68, t + 0.06);
    g.gain.setValueAtTime(0.22, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.07);
    osc.connect(g);
    g.connect(master._in);
    osc.start(t);
    osc.stop(t + 0.075);
  }

  function playWhistleBlast(c, startT, dur, pitch = 2760) {
    const o1 = c.createOscillator();
    const o2 = c.createOscillator();
    const lfo = c.createOscillator();
    const lfoG = c.createGain();
    const g = c.createGain();

    o1.type = "sine";
    o2.type = "triangle";
    o1.frequency.setValueAtTime(pitch, startT);
    o2.frequency.setValueAtTime(pitch * 1.072, startT);

    // Classic referee pea trill
    lfo.frequency.value = 34;
    lfoG.gain.value = 125;
    lfo.connect(lfoG);
    lfoG.connect(o1.frequency);
    lfoG.connect(o2.frequency);

    g.gain.setValueAtTime(0.001, startT);
    g.gain.linearRampToValueAtTime(0.24, startT + 0.018);
    g.gain.setValueAtTime(0.22, startT + Math.max(0.025, dur - 0.035));
    g.gain.exponentialRampToValueAtTime(0.001, startT + dur);

    o1.connect(g);
    o2.connect(g);
    g.connect(master._in);

    o1.start(startT); o2.start(startT); lfo.start(startT);
    o1.stop(startT + dur + 0.01);
    o2.stop(startT + dur + 0.01);
    lfo.stop(startT + dur + 0.01);
  }

  function playWhistle(kind) {
    const c = ensureContext();
    if (!c) return;
    const now = performance.now();
    if (now - lastWhistleMs < 240) return;
    lastWhistleMs = now;
    const t = c.currentTime;

    if (kind === "end") {
      playWhistleBlast(c, t, 0.16, 2820);
      playWhistleBlast(c, t + 0.24, 0.16, 2820);
      playWhistleBlast(c, t + 0.48, 0.56, 2740);
    } else if (kind === "foul") {
      playWhistleBlast(c, t, 0.13, 2940);
      playWhistleBlast(c, t + 0.18, 0.24, 2860);
    } else {
      playWhistleBlast(c, t, 0.26, 2760);
    }
  }

  function playWoodwork() {
    const c = ensureContext();
    if (!c) return;
    const t = c.currentTime;
    const freqs = [590, 1135, 1840];
    freqs.forEach((f, idx) => {
      const o = c.createOscillator();
      const g = c.createGain();
      o.type = idx === 0 ? "triangle" : "sine";
      o.frequency.setValueAtTime(f, t);
      o.frequency.exponentialRampToValueAtTime(f * 0.96, t + 0.28);
      g.gain.setValueAtTime(0.26 / (idx + 1), t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.30 / (idx * 0.5 + 1));
      o.connect(g);
      g.connect(master._in);
      o.start(t);
      o.stop(t + 0.32);
    });
    swellCrowd("miss");
  }

  function playTackle() {
    const c = ensureContext();
    if (!c) return;
    const t = c.currentTime;
    const n = c.createBufferSource();
    n.buffer = noiseBuf;
    const f = c.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.setValueAtTime(1900, t);
    f.frequency.exponentialRampToValueAtTime(420, t + 0.16);
    f.Q.value = 1.5;
    const g = c.createGain();
    g.gain.setValueAtTime(0.22, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.17);
    n.connect(f);
    f.connect(g);
    g.connect(master._in);
    n.start(t, Math.random(), 0.18);
  }

  function playSave() {
    const c = ensureContext();
    if (!c) return;
    const t = c.currentTime;
    const n = c.createBufferSource();
    n.buffer = noiseBuf;
    const f = c.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.value = 900;
    f.Q.value = 0.9;
    const g = c.createGain();
    g.gain.setValueAtTime(0.32, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.10);
    n.connect(f);
    f.connect(g);
    g.connect(master._in);
    n.start(t, Math.random(), 0.11);
  }

  function swellCrowd(type) {
    const c = ensureContext();
    if (!c || !crowdGain || !crowdFilter) return;
    const now = performance.now();
    if (type === "goal" && now - lastRoarMs < 1200) return;
    if (type === "goal") lastRoarMs = now;
    const t = c.currentTime;

    crowdGain.gain.cancelScheduledValues(t);
    crowdFilter.frequency.cancelScheduledValues(t);

    if (type === "goal") {
      crowdGain.gain.setValueAtTime(crowdGain.gain.value, t);
      crowdGain.gain.linearRampToValueAtTime(0.46, t + 0.14);
      crowdGain.gain.setValueAtTime(0.42, t + 1.2);
      crowdGain.gain.exponentialRampToValueAtTime(0.055, t + 2.8);

      crowdFilter.frequency.setValueAtTime(620, t);
      crowdFilter.frequency.linearRampToValueAtTime(1450, t + 0.25);
      crowdFilter.frequency.exponentialRampToValueAtTime(620, t + 2.8);

      // Subtle retro stadium chord accent
      const chord = [523.25, 659.25, 783.99];
      chord.forEach((hz, i) => {
        const o = c.createOscillator();
        const g = c.createGain();
        o.type = "sawtooth";
        const flt = c.createBiquadFilter();
        flt.type = "lowpass";
        flt.frequency.value = 1800;
        o.frequency.setValueAtTime(hz, t + i * 0.045);
        g.gain.setValueAtTime(0.001, t + i * 0.045);
        g.gain.linearRampToValueAtTime(0.065, t + i * 0.045 + 0.04);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.65);
        o.connect(flt);
        flt.connect(g);
        g.connect(master._in);
        o.start(t + i * 0.045);
        o.stop(t + 0.7);
      });
    } else if (type === "miss") {
      crowdGain.gain.setValueAtTime(crowdGain.gain.value, t);
      crowdGain.gain.linearRampToValueAtTime(0.24, t + 0.12);
      crowdGain.gain.exponentialRampToValueAtTime(0.055, t + 0.95);
      crowdFilter.frequency.setValueAtTime(980, t);
      crowdFilter.frequency.exponentialRampToValueAtTime(420, t + 0.95);
    } else {
      crowdGain.gain.setValueAtTime(crowdGain.gain.value, t);
      crowdGain.gain.linearRampToValueAtTime(0.18, t + 0.2);
      crowdGain.gain.exponentialRampToValueAtTime(0.055, t + 1.2);
    }
  }

  function triggerFromMasks(sfxMask, evMask) {
    if (muted || (!sfxMask && !evMask)) return;
    if (!ctx) return; // wait until user gesture unlocked Web Audio

    if (sfxMask & SFX.END_WHISTLE) playWhistle("end");
    else if (sfxMask & SFX.FOUL_WHISTLE) playWhistle("foul");
    else if (sfxMask & SFX.WHISTLE) playWhistle("kickoff");

    if (evMask & (EV.GOAL | EV.OWN_GOAL) || (sfxMask & SFX.GOAL_CROWD)) {
      swellCrowd("goal");
    } else if (sfxMask & SFX.WOODWORK || evMask & EV.WOODWORK) {
      playWoodwork();
    } else if (sfxMask & SFX.MISS_CROWD || evMask & EV.NEAR_MISS) {
      swellCrowd("miss");
    } else if (sfxMask & SFX.CROWD_SWELL) {
      swellCrowd("swell");
    }

    if (sfxMask & SFX.KEEPER_SAVE || evMask & (EV.KEEPER_SAVED | EV.KEEPER_CLAIMED)) {
      playSave();
    }
    if (sfxMask & SFX.HEADER) {
      playKick(false, true);
    } else if (sfxMask & SFX.PASS) {
      playKick(true, false);
    } else if (sfxMask & SFX.KICK) {
      playKick(false, false);
    }
    if (sfxMask & SFX.TACKLE) {
      playTackle();
    }
    if (sfxMask & SFX.BOUNCE) {
      playBounce();
    }
  }

  return {
    unlock,
    setMuted,
    isMuted,
    startAmbience,
    stopAmbience,
    triggerFromMasks,
  };
}
