// Bot Brain Lab — Clean-room visual instrumentation of the 3 real submitted SWOS bots.
// Runs exact ported decision geometry from claude_opus_5_5.py, gpt6_pro.py, and gemini.py at 60 FPS.

const PITCH = { x0: 81, x1: 590, y0: 129, y1: 769, cx: 336, cy: 449 };
const VIEW = { x0: 81, x1: 590, y0: 108, y1: 515 }; // attacking half + goal net
const INV_S2 = 0.7071067811865475;
const DIR_VEC = [
  [0, -1], [INV_S2, -INV_S2], [1, 0], [INV_S2, INV_S2],
  [0, 1], [-INV_S2, INV_S2], [-1, 0], [-INV_S2, -INV_S2],
];
const DIR_NAMES = ["↑ UP", "↗ UR", "→ R", "↘ DR", "↓ DN", "↙ DL", "← L", "↖ UL"];
const DEF_DEST = [
  [0, -1000], [1000, -1000], [1000, 0], [1000, 1000],
  [0, 1000], [-1000, 1000], [-1000, 0], [-1000, -1000],
];
const KICK_SPIN = [
  [[-32, 0], [32, 0]],
  [[0, -23], [23, 0]],
  [[0, -32], [0, 32]],
  [[23, 0], [0, 23]],
  [[32, 0], [-32, 0]],
  [[0, 23], [-23, 0]],
  [[0, 32], [0, -32]],
  [[-23, 0], [0, -23]],
];
const SPIN_MULT = [5, 4, 3, 2, 2, 2, 2, 1, 1, 1];
const JUMPS = [[0, 0, -1], [1, 0.707, -0.707], [7, -0.707, -0.707], [2, 1, 0], [6, -1, 0]];

function dirTo(x0, y0, x1, y1) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  if (dx === 0 && dy === 0) return -1;
  const a = Math.atan2(dx, -dy);
  return ((Math.floor(a / (Math.PI / 4) + 0.5) % 8) + 8) % 8;
}

// --- 1. Exact Claude Opus 5.5 geometry (claude_opus_5_5.py) ---
function evalClaude(st) {
  const GX = PITCH.cx;
  const GY = PITCH.y0;
  const me = st.striker;
  const ox = me.x - GX;
  const h = me.y - GY;
  let sd = -1;
  let md = 0;
  if (Math.abs(ox) <= 22) {
    sd = 0; md = 0;
  } else if (Math.abs(Math.abs(ox) - h) <= 22) {
    sd = ox > 0 ? 7 : 1; md = 0;
  } else if (Math.abs(ox) > h) {
    sd = -1; md = ox > 0 ? 6 : 2;
  }

  // _dribble_dir defender check
  const def = st.defender;
  let dodgeDir = null;
  if (def.y < me.y + 4 && def.y > me.y - 45 && Math.abs(def.x - me.x) < 30) {
    dodgeDir = (def.x > me.x || (def.x === me.x && me.x > GX)) ? 7 : 1;
  }

  const inAimZone = me.y < GY + 400;
  const inShootZone = me.y < GY + 300;
  if (inAimZone && sd >= 0) {
    return { mode: "SHOOT_RAY", dir: sd, fire: true, sd, md, dodgeDir, note: `LOCKED RAY · dir=${sd} · CURL=False` };
  }
  if (inAimZone && sd < 0 && (inShootZone || md !== 0)) {
    return { mode: "ALIGN", dir: md, fire: false, sd, md, dodgeDir, note: `ALIGNING INTO 8-WAY RAY · step=${DIR_NAMES[md]}` };
  }
  if (dodgeDir != null) {
    return { mode: "DODGE", dir: dodgeDir, fire: false, sd, md, dodgeDir, note: `SIDESTEP DEFENDER · TACKLE=False` };
  }
  const d = dirTo(me.x, me.y, GX, GY);
  return { mode: "DRIBBLE", dir: d, fire: false, sd, md, dodgeDir, note: `STRAIGHT DRIBBLE · 0 PASS LOGIC` };
}

// --- 2. Exact GPT-6.3 Astra geometry (gpt6_pro.py) ---
function gptRound(st) {
  const b = st.striker;
  const k = st.keeper;
  if (!(144 < b.y && b.y < 203) || k.y < b.y - 41 || k.y > b.y + 2) return null;
  const dx = b.x - k.x;
  if (Math.abs(dx) > 16 || Math.abs(b.x - PITCH.cx) > 29) return null;
  const side = Math.abs(dx) > 2 ? (dx > 0 ? 1 : -1) : (b.x > PITCH.cx ? 1 : -1);
  if (Math.abs(b.x - PITCH.cx) > 25 && (b.x - PITCH.cx) * side > 0) return 0;
  return (b.y - k.y > 21) ? (side > 0 ? 1 : 7) : (side > 0 ? 2 : 6);
}

function gptFinishTrace(st, speed = 4.65) {
  const x0 = st.striker.x;
  const y0 = st.striker.y;
  const kx = st.keeper.x;
  const ky = st.keeper.y;
  const GOAL = PITCH.y0;
  const length = Math.max(1, y0 - GOAL + 2);
  let best = null;
  const all = [];

  for (const direction of [0, 7, 1]) {
    const vx = direction === 1 ? 1 : (direction === 7 ? -1 : 0);
    for (const sign of [-1, 1]) {
      const sx = vx === -sign ? 0 : sign * (vx ? 23 : 32);
      const sy = vx === -sign ? -23 : 0;
      for (let delay = 0; delay < 11; delay++) {
        let xx = x0, yy = y0;
        let a = 1000 * vx, b = -1000;
        const pts = [[xx, yy]];
        const distance = 0.9 * speed + (2 * delay * (speed - 0.02 * delay));
        const along = Math.min(length, distance * (vx ? 0.707 : 1));
        xx += vx * along;
        yy -= along;
        a -= vx * along;
        b += along;
        pts.push([xx, yy]);
        for (let j = delay; j < 10; j++) {
          if (yy <= GOAL) break;
          a += SPIN_MULT[j] * sx;
          b += SPIN_MULT[j] * sy;
          const sc = Math.min((2 * speed - 0.08 * j) / Math.hypot(a, b), (GOAL - 1 - yy) / b);
          xx += sc * a;
          yy += sc * b;
          a *= 1 - sc;
          b *= 1 - sc;
          pts.push([xx, yy]);
        }
        const path = xx + (GOAL - 1 - yy) * a / b;
        pts.push([path, GOAL]);
        const post = path - 334;
        const through = x0 + (path - x0) * Math.min(1, Math.max(0.1, (y0 - ky) / length));
        const reach = Math.abs(through - kx);
        let value = Math.min(reach, 39) + Math.abs(post) * 0.46 - 10 * Math.max(0, Math.abs(post) - 28);
        if (length > 45) value += 0.14 * Math.min(Math.abs(post), 26);
        const turn = ((direction + sign) % 8 + 8) % 8;
        const item = { value, direction, delay, turn, path, reach, pts, onTarget: Math.abs(post) <= 30 };
        all.push(item);
        if (!best || value > best.value) best = item;
      }
    }
  }
  return { best, all };
}

function gptHeaderCheck(st) {
  if (st.ballZ <= 7) return null;
  const bz = st.ballZ;
  const bdz = 0.55;
  const p = st.striker;
  const bx0 = p.x + 12, by0 = p.y - 26;
  const bdx = -0.9, bdy = 1.9;
  const arc = [];
  let hit = null;
  for (let t = 0; t <= 16; t++) {
    const z = bz + bdz * t - 0.035 * t * (t + 1);
    const bx = bx0 + bdx * t;
    const by = by0 + bdy * t;
    const inBand = z >= 7.7 && z <= 15.1;
    arc.push({ t, x: bx, y: by, z: Math.max(0, z), inBand });
    if (!hit && t >= 2 && t <= 12 && t % 2 === 0 && inBand) {
      const reach = (3.99 - 0.034 * t) * t;
      for (const [jump, vx, vy] of JUMPS) {
        if (Math.hypot((bx - p.x) - reach * vx, (by - p.y) - reach * vy) < 18) {
          hit = { jump, t, x: bx, y: by, z, reach };
          break;
        }
      }
    }
  }
  return { arc, hit };
}

function evalGpt(st) {
  const header = gptHeaderCheck(st);
  if (header?.hit) {
    return {
      mode: "HEADER", dir: header.hit.jump, fire: true, header, finish: null, roundDir: null,
      note: `DIVING HEADER · z=${header.hit.z.toFixed(1)} ∈ [7.7,15.1] · t=${header.hit.t}f`,
    };
  }
  const direct = st.gptSide === "p1";
  const roundDir = !direct ? gptRound(st) : null;
  const finish = gptFinishTrace(st);
  if (roundDir != null) {
    return {
      mode: "ROUND_GK", dir: roundDir, fire: true, header, finish, roundDir,
      note: `P2 GAMESWORLD · _round() STEP AROUND KEEPER (${DIR_NAMES[roundDir]})`,
    };
  }
  return {
    mode: "FINISH", dir: finish.best.direction, fire: true, header, finish, roundDir: null,
    note: `${direct ? "P1 DIRECT" : "P2 WIDE"} · _finish() dir=${finish.best.direction} delay=${finish.best.delay} turn=${finish.best.turn}`,
  };
}

// --- 3. Exact Gemini 4 Neon 33-trajectory physics simulator & pass radar (gemini.py) ---
function geminiSimShot(x0, y0, sdir, spinSide, spinStart, baseSpeed, gkY) {
  let x = x0, y = y0, z = 0;
  const [ddx, ddy] = DEF_DEST[sdir];
  let destX = x + ddx, destY = y + ddy;
  let spd = baseSpeed;
  let dz = 1.25;
  let spinLocked = false;
  const [sx, sy] = spinSide !== 0 ? KICK_SPIN[sdir][spinSide < 0 ? 0 : 1] : [0, 0];
  const gkYClamped = Math.max(PITCH.y0 + 1, Math.min(y0 - 1, gkY));
  let gotGk = false, tGk = 0, xGk = x, zGk = 0;
  const pts = [[x, y]];

  for (let f = 1; f < 68; f++) {
    if ((f & 1) === 0) {
      const stIdx = (f >> 1) - 1;
      if (stIdx < 10) {
        if (spinSide !== 0 && stIdx >= spinStart) spinLocked = true;
        if (spinLocked) {
          const m = SPIN_MULT[stIdx];
          destX += sx * m;
          destY += sy * m;
        }
      }
    }
    const vxd = destX - x;
    const vyd = destY - y;
    const norm = Math.hypot(vxd, vyd);
    if (norm < 1e-6) return { pts, res: null };
    const step = spd * 0.001953125;
    const vx = step * vxd / norm;
    const vy = step * vyd / norm;
    spd -= z > 0 ? 10.0 : 16.0;
    if (spd < 128) return { pts, res: null };
    const px = x, py = y, pz = z;
    x += vx; y += vy;
    dz -= 0.0703125; z += dz;
    if (z < 0) {
      z = 0; spd *= 0.75; dz = -dz * 0.625;
      if (dz < 0.625) dz = 0;
    }
    if (!gotGk && y <= gkYClamped) {
      const denom = py - y;
      const t = denom > 1e-6 ? (py - gkYClamped) / denom : 1;
      xGk = px + (x - px) * t;
      zGk = pz + (z - pz) * t;
      tGk = f;
      gotGk = true;
    }
    if (y <= PITCH.y0) {
      const denom = py - y;
      const t = denom > 1e-6 ? (py - PITCH.y0) / denom : 1;
      const cx = px + (x - px) * t;
      const cz = pz + (z - pz) * t;
      pts.push([cx, PITCH.y0]);
      if (!gotGk) { tGk = f; xGk = cx; zGk = cz; }
      return { pts, res: { tf: f, cx, cz, tGk, xGk, zGk } };
    }
    pts.push([x, y]);
    if (x < PITCH.x0 - 10 || x > PITCH.x1 + 10) return { pts, res: null };
  }
  return { pts, res: null };
}

function evalGemini(st) {
  const me = st.striker;
  const gk = st.keeper;
  const def = st.defender;
  const tm = st.teammate;
  const gx0 = 303, gx1 = 367, gcx = 335;

  const candDirs = me.x < 280 ? [1, 0] : me.x > 392 ? [7, 0] : [0, 1, 7];
  const combos = [
    [0, 0], [-1, 0], [-1, 1], [-1, 2], [-1, 3], [-1, 4],
    [1, 0], [1, 1], [1, 2], [1, 3], [1, 4],
  ];

  const curves = [];
  let best = null;
  let gkPredBest = gk.x;

  for (const sdir of candDirs) {
    const [ux, uy] = DIR_VEC[sdir];
    const rx = me.x + ux * 15;
    const ry = me.y + uy * 15;
    if (ry <= PITCH.y0 + 4 || ry > 365) continue;
    const inFinish = rx >= 241 && rx <= 431 && ry < 204;
    const estSpd = inFinish ? 2300 : 2160;

    // Defender ray block
    let blkPen = 0;
    const ddx = def.x - rx, ddy = def.y - ry;
    const proj = ddx * ux + ddy * uy;
    if (proj > 3 && proj < Math.min(48, ry - PITCH.y0)) {
      const perp = Math.abs(ddx * uy - ddy * ux);
      if (perp < 11) blkPen += (11 - perp) * 3.8;
    }

    const dyToGk = Math.max(1, ry - Math.max(PITCH.y0 + 1, gk.y));
    const straightGkX = rx + ux * (dyToGk / Math.max(0.1, -uy));

    for (const [side, start] of combos) {
      const { pts, res } = geminiSimShot(rx, ry, sdir, side, start, estSpd, gk.y);
      if (!res) {
        curves.push({ pts, kind: "miss", sdir, side, start });
        continue;
      }
      const { tf, cx, cz, tGk, xGk, zGk } = res;
      if (cx < gx0 + 4.6 || cx > gx1 - 4.6 || cz > 13.8) {
        curves.push({ pts, kind: "miss", sdir, side, start, cx });
        continue;
      }
      const gkAim = Math.max(gx0 + 4, Math.min(gx1 - 4, 0.55 * gk.x + 0.45 * straightGkX));
      const walkT = Math.max(0, tGk - 2);
      const maxMove = Math.min(walkT * 1.4, Math.abs(gkAim - gk.x));
      const gkPredX = Math.max(gx0 + 3, Math.min(gx1 - 3, gk.x + Math.sign(gkAim - gk.x) * maxMove));

      const sepGkPred = Math.abs(xGk - gkPredX);
      const sepGkNow = Math.abs(xGk - gk.x);
      const sepGoal = Math.abs(cx - gkPredX);
      const distCenter = Math.abs(cx - gcx);
      let cornerScore = distCenter * 1.2;
      if (distCenter < 9 && sepGkPred < 14) cornerScore -= 16;
      const curlBend = Math.min(20, Math.abs(xGk - straightGkX) * 0.5 + Math.abs(cx - xGk) * 0.45);
      const catchPen = (zGk > 12 && zGk <= 22 && sepGkPred < 16) ? 12 : 0;

      let score = sepGkPred * 2.35 + sepGkNow * 0.85 + sepGoal + cornerScore + curlBend + (inFinish ? 22 : 0) - tf * 0.8 - blkPen - catchPen;
      if (sdir === 1 || sdir === 7) score += 4.5;

      const kind = (sepGkPred < 14 || catchPen > 0) ? "saved" : "safe";
      const entry = { pts, kind, score, sdir, side, start, cx, sepGkPred, gkPredX };
      curves.push(entry);
      if (!best || score > best.score) {
        best = entry;
        gkPredBest = gkPredX;
      }
    }
  }

  // Pass radar (_teammate_in_dir + lane block check)
  const dxTm = tm.x - me.x, dyTm = tm.y - me.y;
  const distTm = Math.hypot(dxTm, dyTm);
  let passDir = -1, passBlocked = false;
  if (distTm >= 15 && distTm <= 260) {
    for (const d of [0, 1, 7, 2, 6, 3, 5, 4]) {
      const [ux, uy] = DIR_VEC[d];
      if ((dxTm * ux + dyTm * uy) / distTm >= 0.9238) {
        passDir = d;
        const rxu = dxTm / distTm, ryu = dyTm / distTm;
        const odx = def.x - me.x, ody = def.y - me.y;
        const pr = odx * rxu + ody * ryu;
        if (pr > 9 && pr < distTm - 8) {
          const perp = Math.abs(odx * ryu - ody * rxu);
          if (perp < 12.5 + pr * 0.15) passBlocked = true;
        }
        break;
      }
    }
  }

  const canShoot = me.y <= 234 && best && best.score >= 30;
  return {
    mode: canShoot ? "SIM_SHOT" : (passDir >= 0 && !passBlocked ? "PASS_RADAR" : "DRIBBLE_KILLZONE"),
    dir: canShoot ? best.sdir : (passDir >= 0 && !passBlocked ? passDir : dirTo(me.x, me.y, 336, 178)),
    fire: !!(canShoot || (passDir >= 0 && !passBlocked && me.y > 208)),
    curves, best, gkPredBest, passDir, passBlocked,
    note: canShoot
      ? `${curves.length} PATHS SIMULATED · BEST dir=${best.sdir} spin=${best.side > 0 ? "+1" : best.side < 0 ? "-1" : "0"} delay=${best.start} · sepGK=${best.sepGkPred.toFixed(1)}px`
      : `OUTSIDE FINISH BOX · ${curves.length} PREVIEW ARCS · PASS ${passDir >= 0 ? (passBlocked ? "BLOCKED ×" : `OPEN dir=${passDir}`) : "NONE"}`,
  };
}

export const PRESETS = {
  box: { striker: { x: 348, y: 214 }, keeper: { x: 326, y: 147 }, defender: { x: 392, y: 226 }, teammate: { x: 248, y: 192 }, ballZ: 0 },
  flank: { striker: { x: 432, y: 248 }, keeper: { x: 350, y: 148 }, defender: { x: 386, y: 224 }, teammate: { x: 288, y: 196 }, ballZ: 0 },
  rush: { striker: { x: 334, y: 186 }, keeper: { x: 331, y: 162 }, defender: { x: 266, y: 220 }, teammate: { x: 410, y: 184 }, ballZ: 0 },
  air: { striker: { x: 324, y: 228 }, keeper: { x: 338, y: 146 }, defender: { x: 374, y: 242 }, teammate: { x: 236, y: 215 }, ballZ: 13 },
  press: { striker: { x: 306, y: 318 }, keeper: { x: 336, y: 146 }, defender: { x: 312, y: 288 }, teammate: { x: 422, y: 224 }, ballZ: 0 },
};

export function createPitchLab({ canvas, telemetryEl, onUpdate }) {
  const ctx = canvas.getContext("2d");
  const state = {
    bot: "gemini", // "claude" | "gpt" | "gemini" | "all"
    gptSide: "p2",
    ballZ: 0,
    striker: { ...PRESETS.box.striker },
    keeper: { ...PRESETS.box.keeper },
    defender: { ...PRESETS.box.defender },
    teammate: { ...PRESETS.box.teammate },
  };

  let dragging = null;

  function toScreen(wx, wy, W, H) {
    return [
      ((wx - VIEW.x0) / (VIEW.x1 - VIEW.x0)) * W,
      ((wy - VIEW.y0) / (VIEW.y1 - VIEW.y0)) * H,
    ];
  }
  function toWorld(sx, sy, W, H) {
    return [
      VIEW.x0 + (sx / W) * (VIEW.x1 - VIEW.x0),
      VIEW.y0 + (sy / H) * (VIEW.y1 - VIEW.y0),
    ];
  }

  function resize() {
    const r = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(320, Math.round(r.width * dpr));
    const h = Math.max(260, Math.round(r.height * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    return { W: w / dpr, H: h / dpr, dpr };
  }

  function drawPitch(W, H) {
    // Mowed retro grass stripes
    const stripes = 10;
    const sh = H / stripes;
    for (let i = 0; i < stripes; i++) {
      ctx.fillStyle = i % 2 === 0 ? "#245420" : "#1f491c";
      ctx.fillRect(0, i * sh, W, sh + 1);
    }

    const p = (x, y) => toScreen(x, y, W, H);

    // Goal net (above y=129)
    const [gx0, gyTop] = p(303, 111);
    const [gx1, gyLine] = p(367, 129);
    ctx.fillStyle = "rgba(18,24,36,0.65)";
    ctx.fillRect(gx0, gyTop, gx1 - gx0, gyLine - gyTop);
    ctx.strokeStyle = "rgba(255,255,255,0.22)";
    ctx.lineWidth = 1;
    for (let x = gx0; x <= gx1; x += 6) {
      ctx.beginPath(); ctx.moveTo(x, gyTop); ctx.lineTo(x, gyLine); ctx.stroke();
    }
    for (let y = gyTop; y <= gyLine; y += 5) {
      ctx.beginPath(); ctx.moveTo(gx0, y); ctx.lineTo(gx1, y); ctx.stroke();
    }
    ctx.strokeStyle = "#f4f6fb";
    ctx.lineWidth = 3;
    ctx.strokeRect(gx0, gyTop, gx1 - gx0, gyLine - gyTop);

    // White pitch markings
    ctx.strokeStyle = "rgba(255,255,255,0.68)";
    ctx.lineWidth = 2;
    const [lx0, ly0] = p(81, 129);
    const [lx1, lyBot] = p(590, 515);
    ctx.strokeRect(lx0, ly0, lx1 - lx0, lyBot - ly0);

    // Penalty box (SWOS box approx x: 193..478, y: 129..228)
    const [bx0, by0] = p(193, 129);
    const [bx1, by1] = p(478, 228);
    ctx.strokeRect(bx0, by0, bx1 - bx0, by1 - by0);

    // 6-yard box
    const [sx0, sy0] = p(266, 129);
    const [sx1, sy1] = p(406, 166);
    ctx.strokeRect(sx0, sy0, sx1 - sx0, sy1 - sy0);

    // Penalty arc
    const [px, py] = p(336, 198);
    const arcR = ((56) / (VIEW.x1 - VIEW.x0)) * W;
    ctx.beginPath();
    ctx.arc(px, py, arcR, 0.22 * Math.PI, 0.78 * Math.PI);
    ctx.stroke();

    // Halfway line & centre circle
    const [hx0, hy] = p(81, 449);
    const [hx1] = p(590, 449);
    ctx.beginPath(); ctx.moveTo(hx0, hy); ctx.lineTo(hx1, hy); ctx.stroke();
    const [cx, cy] = p(336, 449);
    const cR = ((66) / (VIEW.x1 - VIEW.x0)) * W;
    ctx.beginPath(); ctx.arc(cx, cy, cR, 0, Math.PI * 2); ctx.stroke();
  }

  function drawArrow(x0, y0, x1, y1, color, width = 3, dashed = false) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = width;
    if (dashed) ctx.setLineDash([7, 5]);
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    ctx.setLineDash([]);
    const a = Math.atan2(y1 - y0, x1 - x0);
    const head = 10;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x1 - head * Math.cos(a - 0.42), y1 - head * Math.sin(a - 0.42));
    ctx.lineTo(x1 - head * Math.cos(a + 0.42), y1 - head * Math.sin(a + 0.42));
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function drawClaudeOverlay(W, H, ev) {
    const p = (x, y) => toScreen(x, y, W, H);
    const corridors = [
      { id: 0, poly: [[314, 129], [358, 129], [358, 429], [314, 429]], axis: [[336, 129], [336, 429]] },
      { id: 1, poly: [[314, 129], [358, 129], [103, 384], [81, 362]], axis: [[336, 129], [81, 384]] },
      { id: 7, poly: [[314, 129], [358, 129], [590, 361], [568, 383]], axis: [[336, 129], [590, 383]] },
    ];
    for (const c of corridors) {
      const locked = ev.mode === "SHOOT_RAY" && ev.sd === c.id;
      ctx.save();
      ctx.fillStyle = locked ? "rgba(78, 240, 168, 0.25)" : "rgba(249, 115, 22, 0.14)";
      ctx.strokeStyle = locked ? "#4ef0a8" : "rgba(249, 115, 22, 0.5)";
      ctx.lineWidth = locked ? 2.5 : 1.2;
      ctx.beginPath();
      c.poly.forEach(([wx, wy], idx) => {
        const [sx, sy] = p(wx, wy);
        if (idx === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
      });
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      const [ax0, ay0] = p(...c.axis[0]);
      const [ax1, ay1] = p(...c.axis[1]);
      ctx.setLineDash([5, 5]);
      ctx.beginPath(); ctx.moveTo(ax0, ay0); ctx.lineTo(ax1, ay1); ctx.stroke();
      ctx.restore();
    }

    const [sx, sy] = p(state.striker.x, state.striker.y);
    if (ev.dir >= 0) {
      const [ux, uy] = DIR_VEC[ev.dir];
      const len = ev.fire ? 140 : 48;
      const [tx, ty] = p(state.striker.x + ux * len, Math.max(129, state.striker.y + uy * len));
      drawArrow(sx, sy, tx, ty, ev.fire ? "#4ef0a8" : "#ffd15c", 3.2, !ev.fire);
    }
  }

  function drawGptOverlay(W, H, ev) {
    const p = (x, y) => toScreen(x, y, W, H);
    // Keeper rush zone for _round
    if (state.gptSide === "p2") {
      const [kx, ky] = p(state.keeper.x, state.keeper.y);
      ctx.save();
      ctx.fillStyle = "rgba(255, 107, 122, 0.22)";
      ctx.strokeStyle = "#ff6b7a";
      ctx.lineWidth = 1.6;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.ellipse(kx, ky + 10, 28, 22, 0, 0, Math.PI * 2);
      ctx.fill(); ctx.stroke();
      ctx.restore();
    }

    // Finish curved solver paths
    if (ev.finish) {
      for (let i = 0; i < ev.finish.all.length; i += 2) {
        const c = ev.finish.all[i];
        if (!c.onTarget) continue;
        ctx.strokeStyle = "rgba(78, 240, 168, 0.20)";
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        c.pts.forEach(([wx, wy], k) => {
          const [sx, sy] = p(wx, wy);
          if (k === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
        });
        ctx.stroke();
      }
      const b = ev.finish.best;
      ctx.save();
      ctx.strokeStyle = "#4ef0a8";
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      b.pts.forEach(([wx, wy], k) => {
        const [sx, sy] = p(wx, wy);
        if (k === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
      });
      ctx.stroke();
      const [gx, gy] = p(b.path, 129);
      ctx.fillStyle = "#4ef0a8";
      ctx.beginPath(); ctx.arc(gx, gy, 5, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }

    // Round-the-keeper sidestep arrow
    if (ev.roundDir != null) {
      const [sx, sy] = p(state.striker.x, state.striker.y);
      const [ux, uy] = DIR_VEC[ev.roundDir];
      const [tx, ty] = p(state.striker.x + ux * 42, state.striker.y + uy * 42);
      drawArrow(sx, sy, tx, ty, "#ffe1a2", 3.5, false);
    }

    // Ballistic header arc
    if (ev.header) {
      ctx.save();
      ctx.lineWidth = 2.5;
      for (let i = 1; i < ev.header.arc.length; i++) {
        const a = ev.header.arc[i - 1], b = ev.header.arc[i];
        const [x0, y0] = p(a.x, a.y - a.z * 1.6);
        const [x1, y1] = p(b.x, b.y - b.z * 1.6);
        ctx.strokeStyle = b.inBand ? "#ffd15c" : "rgba(255,255,255,0.45)";
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
      }
      if (ev.header.hit) {
        const [hx, hy] = p(ev.header.hit.x, ev.header.hit.y);
        ctx.strokeStyle = "#ffd15c";
        ctx.lineWidth = 2.2;
        ctx.beginPath(); ctx.arc(hx, hy, 12, 0, Math.PI * 2); ctx.stroke();
        const [sx, sy] = p(state.striker.x, state.striker.y);
        drawArrow(sx, sy, hx, hy, "#ffd15c", 3, true);
      }
      ctx.restore();
    }
  }

  function drawGeminiOverlay(W, H, ev) {
    const p = (x, y) => toScreen(x, y, W, H);
    const [sx, sy] = p(state.striker.x, state.striker.y);

    // Pass radar cone (±22.5 deg)
    if (ev.passDir >= 0) {
      const [tx, ty] = p(state.teammate.x, state.teammate.y);
      const ang = Math.atan2(ty - sy, tx - sx);
      const rad = Math.hypot(tx - sx, ty - sy);
      ctx.save();
      ctx.fillStyle = ev.passBlocked ? "rgba(255, 107, 122, 0.18)" : "rgba(56, 189, 248, 0.16)";
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.arc(sx, sy, rad + 12, ang - 0.39, ang + 0.39);
      ctx.closePath();
      ctx.fill();
      drawArrow(sx, sy, tx, ty, ev.passBlocked ? "#ff6b7a" : "#38bdf8", 2.2, true);
      ctx.restore();
    }

    // 33-trajectory fan (layered: miss -> saved -> safe -> golden best)
    const styles = {
      miss: { c: "rgba(180, 198, 224, 0.20)", w: 1 },
      saved: { c: "rgba(255, 92, 118, 0.40)", w: 1.5 },
      safe: { c: "rgba(80, 180, 255, 0.45)", w: 1.6 },
    };
    for (const kind of ["miss", "saved", "safe"]) {
      ctx.strokeStyle = styles[kind].c;
      ctx.lineWidth = styles[kind].w;
      for (const c of ev.curves) {
        if (c.kind !== kind || c === ev.best) continue;
        ctx.beginPath();
        c.pts.forEach(([wx, wy], k) => {
          const [px, py] = p(wx, wy);
          if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        });
        ctx.stroke();
      }
    }

    // GK predicted reach bar
    if (ev.best) {
      const [gkpx, gkpy] = p(ev.gkPredBest, state.keeper.y);
      const halfBar = (14 / (VIEW.x1 - VIEW.x0)) * W;
      ctx.save();
      ctx.strokeStyle = "#ff73b9";
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(gkpx - halfBar, gkpy);
      ctx.lineTo(gkpx + halfBar, gkpy);
      ctx.stroke();

      // Golden winning curve
      ctx.strokeStyle = "rgba(255, 225, 102, 0.35)";
      ctx.lineWidth = 8;
      ctx.beginPath();
      ev.best.pts.forEach(([wx, wy], k) => {
        const [px, py] = p(wx, wy);
        if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      });
      ctx.stroke();

      ctx.strokeStyle = "#ffe566";
      ctx.lineWidth = 3;
      ctx.stroke();

      const [gx, gy] = p(ev.best.cx, 129);
      ctx.fillStyle = "#ffe566";
      ctx.strokeStyle = "#151423";
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(gx, gy, 6, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.restore();
    }
  }

  function drawHandle(W, H, pos, label, fill, ring) {
    const [x, y] = toScreen(pos.x, pos.y, W, H);
    ctx.save();
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.beginPath(); ctx.ellipse(x, y + 8, 12, 5, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = fill;
    ctx.strokeStyle = ring || "#151423";
    ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(x, y, 11, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = fill === "#f3f5fb" ? "#151423" : "#ffffff";
    ctx.font = '700 10px "Courier New",monospace';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, x, y + 0.5);
    ctx.restore();
  }

  function render() {
    const { W, H, dpr } = resize();
    ctx.save();
    ctx.scale(dpr, dpr);
    drawPitch(W, H);

    const cl = evalClaude(state);
    const gp = evalGpt(state);
    const gm = evalGemini(state);

    if (state.bot === "claude") drawClaudeOverlay(W, H, cl);
    else if (state.bot === "gpt") drawGptOverlay(W, H, gp);
    else if (state.bot === "gemini") drawGeminiOverlay(W, H, gm);
    else {
      drawClaudeOverlay(W, H, cl);
      drawGptOverlay(W, H, gp);
      drawGeminiOverlay(W, H, gm);
    }

    const strikerFill = state.bot === "claude" ? "#f97316" : state.bot === "gpt" ? "#f3f5fb" : "#2563eb";
    drawHandle(W, H, state.keeper, "GK", "#151423", "#ff73b9");
    drawHandle(W, H, state.defender, "D", "#b91c1c", "#ffe1a2");
    drawHandle(W, H, state.teammate, "11", "#0284c7", "#76ddaf");
    drawHandle(W, H, state.striker, "10", strikerFill, "#ffe566");

    ctx.restore();

    // Update live telemetry strip
    if (state.bot === "all") {
      telemetryEl.innerHTML = `
        <span style="color:#ff73b9">CLAUDE: ${cl.mode} (${cl.fire ? "FIRE" : DIR_NAMES[cl.dir] || "—"})</span>
        <span style="color:#4ef0a8">GPT: ${gp.mode} (${gp.fire ? "FIRE" : DIR_NAMES[gp.dir] || "—"})</span>
        <span style="color:#ffd15c">GEMINI: ${gm.mode} (${gm.curves.length} arcs)</span>
      `;
    } else {
      const ev = state.bot === "claude" ? cl : state.bot === "gpt" ? gp : gm;
      const dTxt = ev.dir >= 0 ? DIR_NAMES[ev.dir] : "NEUTRAL";
      telemetryEl.innerHTML = `
        <span>#10 (${Math.round(state.striker.x)}, ${Math.round(state.striker.y)})</span>
        <span>STICK: ${dTxt}</span>
        <span class="badge-fire ${ev.fire ? "on" : ""}">FIRE: ${ev.fire ? "ON" : "OFF"}</span>
        <span style="color:#ffe1a2">${ev.note}</span>
      `;
    }
    onUpdate?.({ state, cl, gp, gm });
  }

  function pickHandle(ev) {
    const r = canvas.getBoundingClientRect();
    const sx = ev.clientX - r.left;
    const sy = ev.clientY - r.top;
    const keys = ["striker", "keeper", "defender", "teammate"];
    let best = null, bestD = 26;
    for (const k of keys) {
      const [hx, hy] = toScreen(state[k].x, state[k].y, r.width, r.height);
      const d = Math.hypot(sx - hx, sy - hy);
      if (d < bestD) { bestD = d; best = k; }
    }
    return best;
  }

  canvas.addEventListener("pointerdown", (ev) => {
    const hit = pickHandle(ev);
    if (!hit) return;
    dragging = hit;
    canvas.setPointerCapture(ev.pointerId);
  });
  canvas.addEventListener("pointermove", (ev) => {
    if (!dragging) return;
    const r = canvas.getBoundingClientRect();
    const [wx, wy] = toWorld(ev.clientX - r.left, ev.clientY - r.top, r.width, r.height);
    if (dragging === "keeper") {
      state.keeper.x = Math.max(296, Math.min(376, wx));
      state.keeper.y = Math.max(134, Math.min(205, wy));
    } else {
      state[dragging].x = Math.max(92, Math.min(578, wx));
      state[dragging].y = Math.max(138, Math.min(490, wy));
    }
    render();
  });
  canvas.addEventListener("pointerup", () => { dragging = null; });
  canvas.addEventListener("pointercancel", () => { dragging = null; });

  const ro = new ResizeObserver(() => render());
  ro.observe(canvas);
  render();

  return {
    setBot(b) { state.bot = b; render(); },
    setGptSide(s) { state.gptSide = s; render(); },
    setBallZ(z) { state.ballZ = Number(z); render(); },
    applyPreset(name) {
      const pr = PRESETS[name];
      if (!pr) return;
      state.striker = { ...pr.striker };
      state.keeper = { ...pr.keeper };
      state.defender = { ...pr.defender };
      state.teammate = { ...pr.teammate };
      state.ballZ = pr.ballZ;
      render();
      return pr;
    },
    destroy() { ro.disconnect(); },
  };
}
