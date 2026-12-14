/**
 * bots-js.js — Faithful JavaScript ports of all 3 benchmarked SWOS bots:
 *   - claude_opus_5_5.py (136 lines)
 *   - gpt6_pro.py        (601 lines)
 *   - gemini.py          (965 lines)
 *
 * Verified bit-for-bit against the original Python bots across real OpenSWOS
 * match traces, plus lightweight live X-Ray telemetry (zero impact on control
 * decisions) for real-time visualization on the pitch canvas.
 */

export const IN_PLAY = 100;
export const PITCH = {
  x0: 81, x1: 590, y0: 129, y1: 769,
  cx: 336, cy: 449, goal_x0: 306, goal_x1: 366,
};

export function mod8(x) {
  return ((x % 8) + 8) % 8;
}

export function dirTo(x0, y0, x1, y1) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  if (dx === 0 && dy === 0) return -1;
  const a = Math.atan2(dx, -dy);
  return mod8(Math.floor(a / (Math.PI / 4) + 0.5));
}

function copysign(x, y) {
  return (y < 0 || Object.is(y, -0)) ? -Math.abs(x) : Math.abs(x);
}

function cmpTuple(a, b) {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  }
  return 0;
}

/**
 * Normalize a raw state object (same schema as bot_bridge.c / swosbot.py)
 * into attacking-up coordinates.
 */
export function makeBotState(raw) {
  const flip = !raw.own.attacking_up;
  const normPlayer = (p, i) => {
    if (!p) return null;
    let [x, y, dx, dy, d, st, so] = p;
    if (flip) {
      x = 672 - x;
      y = 898 - y;
      dx = -dx;
      dy = -dy;
      d = (d >= 0 && d <= 7) ? ((d + 4) & 7) : d;
    }
    return {
      i, x, y, dx, dy, dir: d, state: st, sent_off: so,
      dist(tx, ty) { return Math.hypot(this.x - tx, this.y - ty); },
    };
  };
  const normTeam = (t) => {
    const players = t.players.map((p, i) => normPlayer(p, i));
    const ctrl = t.controlled;
    return {
      goals: t.goals,
      has_ball: t.has_ball,
      controlled: ctrl,
      players,
      me: ctrl >= 0 ? players[ctrl] : null,
    };
  };
  const b = raw.ball;
  const ball = flip
    ? { x: 672 - b.x, y: 898 - b.y, z: b.z, dx: -b.dx, dy: -b.dy, dz: b.dz }
    : { x: b.x, y: b.y, z: b.z, dx: b.dx, dy: b.dy, dz: b.dz };

  const own = normTeam(raw.own);
  const opp = normTeam(raw.opp);
  return {
    raw,
    flip,
    frame: raw.frame,
    game_state: raw.game_state,
    game_state_pl: raw.game_state_pl,
    half: raw.half,
    minute: raw.minute,
    ball,
    own,
    opp,
    me: own.me,
  };
}

/** Convert a normalized (attacking-up) point back to world coordinates. */
function unflipPt(x, y, flip) {
  return flip ? [672 - x, 898 - y] : [x, y];
}

function unflipDir(d, flip) {
  return (flip && d >= 0) ? ((d + 4) & 7) : d;
}

/**
 * Build raw bot-bridge state directly from openswos_match.wasm HEAP32 view.
 * playerNum: 1 or 2.
 */
export function readWasmBotRawState(heap32, baseIdx, playerNum) {
  const h = heap32;
  const b = baseIdx;
  const p1Up = h[b + 16] !== 0;
  const isP1 = playerNum === 1;
  const ownOff = isP1 ? 0 : 11;
  const oppOff = isP1 ? 11 : 0;

  const readSquad = (slotOffset) => {
    const arr = new Array(11);
    for (let i = 0; i < 11; i++) {
      const p = b + 48 + (slotOffset + i) * 12;
      arr[i] = [
        h[p],
        h[p + 1],
        h[p + 3] / 65536.0,
        h[p + 4] / 65536.0,
        h[p + 5],
        h[p + 6],
        h[p + 7],
      ];
    }
    return arr;
  };

  return {
    frame: h[b + 0],
    player: playerNum,
    game_state: h[b + 1],
    game_state_pl: h[b + 2],
    half: h[b + 3],
    minute: h[b + 4],
    ball: {
      x: h[b + 9],
      y: h[b + 10],
      z: h[b + 11],
      dx: h[b + 12] / 65536.0,
      dy: h[b + 13] / 65536.0,
      dz: h[b + 14] / 65536.0,
    },
    own: {
      team_number: isP1 ? h[b + 17] : h[b + 18],
      attacking_up: isP1 ? p1Up : !p1Up,
      goals: isP1 ? h[b + 5] : h[b + 6],
      has_ball: (isP1 ? h[b + 21] : h[b + 22]) !== 0,
      controlled: isP1 ? h[b + 19] : h[b + 20],
      players: readSquad(ownOff),
    },
    opp: {
      team_number: isP1 ? h[b + 18] : h[b + 17],
      attacking_up: isP1 ? !p1Up : p1Up,
      goals: isP1 ? h[b + 6] : h[b + 5],
      has_ball: (isP1 ? h[b + 22] : h[b + 21]) !== 0,
      controlled: isP1 ? h[b + 20] : h[b + 19],
      players: readSquad(oppOff),
    },
  };
}

/* ============================================================================
 * 1. CLAUDE OPUS 5.5 BOT (exact port of benchmarks/swos/bots/claude_opus_5_5.py)
 * ============================================================================ */

export function createClaudeBot() {
  const SHOOT_Y = 300;
  const SHOT_HOLD = 11;
  const LEAD = 8;
  const TACKLE = false;
  const TACKLE_D = 8;
  const AVOID = true;
  const LONG_RESTART_Y = 449;
  const GX = PITCH.cx;
  const GY = PITCH.y0;
  const CURL = false;
  const AIM = true;
  const AIM_TOL = 22;
  const AIM_FAR_Y = 400;
  const AFTER_N = 18;
  const DX = { 0: 0, 1: 1, 2: 1, 3: 1, 4: 0, 5: -1, 6: -1, 7: -1 };

  let _hold = 0;
  let _hdir = 0;
  let _cool = 0;
  let _after = 0;
  let _curl = -1;
  let _lastFrame = -1;

  function reset() {
    _hold = 0; _hdir = 0; _cool = 0; _after = 0; _curl = -1; _lastFrame = -1;
  }

  function _shotDir(me) {
    return dirTo(me.x, me.y, GX, GY);
  }

  function _dribbleDir(s, me, xray) {
    const d = dirTo(me.x, me.y, GX, GY);
    if (!AVOID) return d;
    let best = null;
    let bd = 1e9;
    for (const p of s.opp.players) {
      if (p === null) continue;
      if (p.y < me.y + 4 && p.y > me.y - 45 && Math.abs(p.x - me.x) < 30) {
        const dd = (p.x - me.x) ** 2 + (p.y - me.y) ** 2;
        if (dd < bd) {
          bd = dd;
          best = p;
        }
      }
    }
    if (best === null) return d;
    if (xray) xray.avoidPt = unflipPt(best.x, best.y, s.flip);
    if (best.x > me.x || (best.x === me.x && me.x > GX)) return 7;
    return 1;
  }

  function _curlDir(me, d) {
    const xg = me.x + (DX[d] || 0) * (me.y - GY);
    if (xg < 312) return 2;
    if (xg > 360) return 6;
    return -1;
  }

  function _aim(me) {
    const ox = me.x - GX;
    const h = me.y - GY;
    if (Math.abs(ox) <= AIM_TOL) return [0, 0];
    if (Math.abs(Math.abs(ox) - h) <= AIM_TOL) return [ox > 0 ? 7 : 1, 0];
    if (Math.abs(ox) > h) return [-1, ox > 0 ? 6 : 2];
    return [-1, 0];
  }

  function actNormalized(s, collectXray = false) {
    if (s.frame <= _lastFrame) {
      _hold = 0; _hdir = 0; _cool = 0; _after = 0; _curl = -1;
    }
    _lastFrame = s.frame;

    const xray = collectXray ? { bot: "claude", label: "SCAN", flip: s.flip } : null;
    const me = s.me;
    const b = s.ball;

    if (me === null) {
      _after = 0;
      if (xray) xray.label = "WAIT";
      return [-1, false, xray];
    }

    if (xray) {
      // Exact 3 laser corridors into goal mouth
      xray.mePt = unflipPt(me.x, me.y, s.flip);
      xray.goalPt = unflipPt(GX, GY, s.flip);
      xray.corridors = [
        [unflipPt(GX, GY, s.flip), unflipPt(GX, GY + 340, s.flip)],
        [unflipPt(GX, GY, s.flip), unflipPt(GX - 250, GY + 250, s.flip)],
        [unflipPt(GX, GY, s.flip), unflipPt(GX + 250, GY + 250, s.flip)],
      ];
    }

    if (_cool) _cool -= 1;
    if (_hold) {
      _hold -= 1;
      if (_hold === 0 && _curl >= 0) _after = AFTER_N;
      if (xray) {
        xray.label = "FIRE CHARGE";
        xray.lockedDir = unflipDir(_hdir, s.flip);
      }
      return [_hdir, true, xray];
    }
    if (_after) {
      _after -= 1;
      if (s.game_state_pl === IN_PLAY) {
        if (xray) xray.label = "AFTERTOUCH";
        return [_curl, false, xray];
      }
    }

    const pl = s.game_state_pl;
    const near = me.dist(b.x, b.y) < 10 && b.z < 8;
    if (pl !== IN_PLAY) {
      if (near && _cool === 0) {
        const d = _shotDir(me);
        if (b.y > LONG_RESTART_Y && s.game_state !== 0) {
          _hold = SHOT_HOLD - 1; _hdir = d; _cool = 30;
        } else {
          _hold = 1; _hdir = d; _cool = 30;
        }
        if (xray) xray.label = "RESTART KICK";
        return [d, true, xray];
      }
      const d = dirTo(me.x, me.y, b.x, b.y);
      if (xray) xray.label = "RESTART WALK";
      return [d >= 0 ? d : _shotDir(me), false, xray];
    }

    if (near && !s.opp.has_ball) {
      if (AIM && me.y < GY + AIM_FAR_Y) {
        const [sd, md] = _aim(me);
        if (sd < 0) {
          if (me.y < GY + SHOOT_Y || md !== 0) {
            if (xray) xray.label = "ALIGN TO LASER";
            return [md, false, xray];
          }
          const dd = _dribbleDir(s, me, xray);
          if (xray) xray.label = xray.avoidPt ? "SIDESTEP" : "DRIBBLE";
          return [dd, false, xray];
        }
        if (_cool === 0) {
          _hold = SHOT_HOLD - 1; _hdir = sd; _cool = 30;
          _curl = -1;
          if (xray) {
            xray.label = "LASER LOCK · SHOOT";
            xray.lockedDir = unflipDir(sd, s.flip);
          }
          return [sd, true, xray];
        }
      }
      if (me.y < GY + SHOOT_Y && _cool === 0) {
        const d = _shotDir(me);
        _hold = SHOT_HOLD - 1; _hdir = d; _cool = 30;
        _curl = CURL ? _curlDir(me, d) : -1;
        if (xray) {
          xray.label = "LONG SHOT";
          xray.lockedDir = unflipDir(d, s.flip);
        }
        return [d, true, xray];
      }
      const dd = _dribbleDir(s, me, xray);
      if (xray) xray.label = xray.avoidPt ? "SIDESTEP" : "DRIBBLE";
      return [dd, false, xray];
    }

    if (TACKLE && s.opp.has_ball && _cool === 0 && me.dist(b.x, b.y) < TACKLE_D) {
      _cool = 30;
      const d = dirTo(me.x, me.y, b.x, b.y);
      _hold = 1; _hdir = d >= 0 ? d : 0;
      return [_hdir, true, xray];
    }

    let t = Math.min(25.0, me.dist(b.x, b.y) / 2.5);
    if (t < LEAD) t = LEAD;
    const tx = b.x + b.dx * t;
    const ty = b.y + b.dy * t;
    if (xray) {
      xray.label = "INTERCEPT";
      xray.targetPt = unflipPt(tx, ty, s.flip);
    }
    const d = dirTo(me.x, me.y, tx, ty);
    return [d >= 0 ? d : _shotDir(me), false, xray];
  }

  return {
    id: "claude",
    name: "Claude Opus 5.5",
    reset,
    act(raw, collectXray = false) {
      const s = makeBotState(raw);
      const [d, f, xray] = actNormalized(s, collectXray);
      const outDir = (d >= 0 && d <= 7) ? unflipDir(d, s.flip) : -1;
      return { dir: outDir, fire: f ? 1 : 0, xray };
    },
  };
}

/* ============================================================================
 * 2. GPT-6.3 ASTRA / GPT-6 PRO BOT (exact port of benchmarks/swos/bots/gpt6_pro.py)
 * ============================================================================ */

export function createGptBot() {
  const CX = PITCH.cx;
  const GOAL = PITCH.y0;
  const UNSET = -100;
  const DRIBBLE = 5.66;
  const KICK = 8.49;
  const SPIN = [5, 4, 3, 2, 2, 2, 2, 1, 1, 1];
  const JUMPS = [
    [0, 0, -1],
    [1, 0.707, -0.707],
    [7, -0.707, -0.707],
    [2, 1, 0],
    [6, -1, 0],
  ];
  const FORWARD = {
    0: [0, -1],
    1: [0.707, -0.707],
    7: [-0.707, -0.707],
  };

  function _trap(b) {
    return b.dy > 0 && b.y > 260 && b.y < 395 && Math.abs(b.x - CX) > 35 && Math.abs(b.x - CX) < 90 && Math.abs(b.dx) < 1.1;
  }

  function _direct(s) {
    const p = s.raw.player !== undefined ? s.raw.player : 1;
    return p === 1;
  }

  function _carry(s, p, b) {
    if (_direct(s)) {
      if (!(b.y > 164 && b.y < 585)) return null;
      const d = dirTo(b.x, b.y, CX, GOAL + 15);
      const x = b.x + (d === 1 ? 8 : (d === 7 ? -8 : 0));
      for (const o of s.opp.players) {
        if (o !== null && o.state === 0 && o.dist(x, b.y - 10) <= 14) return null;
      }
      return d;
    }

    const options = [];
    const crowd = [];
    for (const q of s.opp.players) {
      if (q && q.state === 0 && q.dist(b.x, b.y) < 67) crowd.push(q);
    }
    for (const [d, dx, dy] of JUMPS) {
      const x = b.x + dx * 20;
      const y = b.y + dy * 20;
      if (!(x > 90 && x < 581) || y < 139) continue;
      const direct = Math.hypot(b.x - CX, b.y - GOAL) - Math.hypot(x - CX, y - GOAL);
      let value = direct + (d === p.dir ? 1.6 : 0);
      if (Math.abs(x - CX) > 148) value -= (Math.abs(x - CX) - 148) * 0.16;
      let gap = 80;
      for (const o of crowd) {
        const sh = Math.hypot(o.x + 3 * o.dx - (b.x + 8 * dx), o.y + 3 * o.dy - (b.y + 8 * dy));
        const far = Math.hypot(o.x + 6 * o.dx - x, o.y + 6 * o.dy - y);
        if (sh < gap) gap = sh;
        if (far < gap) gap = far;
        value -= Math.max(0, 20 - sh) * 1.3 + Math.max(0, 25 - far) * 1.1;
      }
      if (gap > 10 && value > 5) options.push([value, d]);
    }
    if (!options.length) return null;
    let best = options[0];
    for (let i = 1; i < options.length; i++) {
      if (cmpTuple(options[i], best) > 0) best = options[i];
    }
    return best[1];
  }

  function _sidestep(s, p, b, d) {
    const o = s.opp.me;
    if (!o || o.state !== 0 || o.dist(b.x, b.y) > 29 || b.y < 193) return d;
    let bestLane = JUMPS[0];
    let bestScore = -Infinity;
    for (const lane of JUMPS) {
      const [a, u, v] = lane;
      let gap = Math.min(
        Math.hypot(b.x - o.x + u * 5 - 2 * o.dx, b.y - o.y + v * 5 - 2 * o.dy),
        Math.hypot(b.x - o.x + u * 10 - 4 * o.dx, b.y - o.y + v * 10 - 4 * o.dy),
      );
      if (a === d) gap += 2;
      if (a === p.dir) gap += 1;
      const sc = Math.min(gap, 20) - (0.12 * Math.abs(b.x - CX + u * 12)) - 4.2 * v;
      if (sc > bestScore) {
        bestScore = sc;
        bestLane = lane;
      }
    }
    return bestLane[0];
  }

  function _intercept(p, b, vary = false, xray = null, flip = false) {
    const speed = Math.hypot(b.dx, b.dy);
    if (speed < 0.1) return dirTo(p.x, p.y, b.x, b.y);

    if (b.z >= 16 || (b.z >= 9 && b.dz > 1)) {
      const gravity = 0.0703125;
      const vz = b.dz - gravity * 0.5;
      const cushion = vary && _trap(b);
      const height = cushion ? 8.5 : 14.4;
      const disc = vz * vz + 2 * gravity * (b.z - height);
      const t = (vz + Math.sqrt(Math.max(0, disc))) / gravity;
      if (t >= 2) {
        const travel = t * (1 - 0.0098 * t / speed);
        let x = b.x + b.dx * travel;
        let y = b.y + b.dy * travel;
        if (b.dy > 0 && !cushion) y += Math.min(t, 10) * 3.9;
        x = Math.max(PITCH.x0, Math.min(PITCH.x1, x));
        y = Math.max(GOAL, Math.min(PITCH.y1, y));
        if (xray) xray.targetPt = unflipPt(x, y, flip);
        return dirTo(p.x, p.y, x, y);
      }
    }

    const close = p.dist(b.x, b.y) < 15;
    const drag = b.z ? 0.010 : 0.015;
    let tx = b.x, ty = b.y, bestGap = Infinity;
    for (let t = 2; t < 45; t += 2) {
      const travel = t * (1 - Math.min(0.5, drag * t / speed));
      const x = Math.max(PITCH.x0, Math.min(PITCH.x1, b.x + b.dx * travel));
      const y = Math.max(GOAL, Math.min(PITCH.y1, b.y + b.dy * travel));
      const gap = p.dist(x, y) - 2.08 * t;
      if (gap < bestGap) {
        tx = x; ty = y; bestGap = gap;
      }
      if (gap <= 3 || (close && t >= 6)) break;
    }
    if (xray) xray.targetPt = unflipPt(tx, ty, flip);
    return dirTo(p.x, p.y, tx, ty);
  }

  function _aim(x, y) {
    if (Math.abs(x - CX) < Math.max(12, (y - GOAL) * 0.57)) return 0;
    return x > CX ? 7 : 1;
  }

  function _firstTouch(s) {
    const b = s.ball;
    const x = b.x + 7.6 * b.dx;
    const y = b.y + 7.6 * b.dy;
    if (Math.abs(x - CX) >= (y - GOAL) * 1.5 + 25) return null;
    if (b.z + b.dz * 8 >= 7.6 && !s.opp.has_ball) return null;
    const d = _aim(x, y);
    const dx = d === 1 ? 3 : (d === 7 ? -3 : 0);
    const dy = dx ? -3 : -4;
    if (s.me.dist(x - dx, y - dy) < 16) return d;
    return null;
  }

  function _header(p, b) {
    for (let t = 2; t < 13; t += 2) {
      const z = b.z + b.dz * t - 0.035 * t * (t + 1);
      if (z < 7.7) break;
      if (z > 15.1) continue;
      const x = b.x + b.dx * t - p.x;
      const y = b.y + b.dy * t - p.y;
      const reach = (3.99 - 0.034 * t) * t;
      for (const [jump, vx, vy] of JUMPS) {
        if (Math.hypot(x - reach * vx, y - reach * vy) < 6.7) {
          let out = jump === 2 ? 1 : (jump === 6 ? 7 : 0);
          if (b.y > 325 && (jump === 7 || jump === 0 || jump === 1)) {
            out = jump === 0 ? 4 : (jump === 7 ? 2 : 6);
          }
          if (b.y < 240) {
            const a = _aim(b.x + b.dx * t, b.y + b.dy * t);
            const diff = mod8(a - jump);
            if (diff === 0 || diff === 1 || diff === 7) out = a;
          }
          return [jump, out, t];
        }
      }
      if (t <= 6 && Math.hypot(x, y) < 6) return [-1, 0, t];
    }
    return null;
  }

  function _round(s) {
    const b = s.ball;
    const k = s.opp.players[0];
    if (!k || k.state !== 0 || !(b.y > 144 && b.y < 203) || k.y < b.y - 41 || k.y > b.y + 2) return null;
    const dx = b.x - k.x;
    if (Math.abs(dx) > 16 || Math.abs(b.x - CX) > 29) return null;
    const side = Math.abs(dx) > 2 ? (dx > 0 ? 1 : -1) : (b.x > CX ? 1 : -1);
    if (Math.abs(b.x - CX) > 25 && (b.x - CX) * side > 0) return 0;
    return (b.y - k.y > 21) ? (side > 0 ? 1 : 7) : (side > 0 ? 2 : 6);
  }

  function _finish(s, x, y, speed, forced = null, traceOut = null) {
    const k = s.opp.players[0];
    const kx = k ? k.x : CX;
    const ky = k ? k.y : GOAL + 12;
    const length = Math.max(1, y - GOAL + 2);
    let best = null;
    let bestArc = null;
    const dirs = forced !== null ? [forced] : [0, 7, 1];
    for (const direction of dirs) {
      const vx = direction === 1 ? 1 : (direction === 7 ? -1 : 0);
      for (const sign of [-1, 1]) {
        const sx = vx === -sign ? 0 : sign * (vx ? 23 : 32);
        const sy = vx === -sign ? -23 : 0;
        for (let delay = 0; delay < 11; delay++) {
          let xx = x, yy = y;
          let a = 1000 * vx, b = -1000;
          const pace = speed;
          const distance = 0.9 * pace + (2 * delay * (pace - 0.02 * delay));
          const along = Math.min(length, distance * (vx ? 0.707 : 1));
          xx += vx * along;
          yy -= along;
          a -= vx * along;
          b += along;
          const pts = traceOut ? [unflipPt(x, y, s.flip), unflipPt(xx, yy, s.flip)] : null;
          for (let j = delay; j < 10; j++) {
            if (yy <= GOAL) break;
            a += SPIN[j] * sx;
            b += SPIN[j] * sy;
            const scale = Math.min((2 * pace - 0.08 * j) / Math.hypot(a, b), (GOAL - 1 - yy) / b);
            xx += scale * a;
            yy += scale * b;
            a *= 1 - scale;
            b *= 1 - scale;
            if (pts) pts.push(unflipPt(xx, yy, s.flip));
          }
          const path = xx + (GOAL - 1 - yy) * a / b;
          if (pts) pts.push(unflipPt(path, GOAL, s.flip));
          const post = path - (s.flip ? 338 : 334);
          const through = x + (path - x) * Math.min(1, Math.max(0.1, (y - ky) / length));
          const reach = Math.abs(through - kx);
          let value = Math.min(reach, 39) + Math.abs(post) * 0.46 - 10 * Math.max(0, Math.abs(post) - 28);
          if (length > 45) value += 0.14 * Math.min(Math.abs(post), 26);
          const key = [value, direction, delay, mod8(direction + sign)];
          if (best === null || cmpTuple(key, best) > 0) {
            best = key;
            if (pts) bestArc = pts;
          }
        }
      }
    }
    if (traceOut && bestArc) traceOut.bestArc = bestArc;
    return [best[1], best[2], best[3]];
  }

  function _curl(s, d) {
    const b = s.ball;
    const dy = b.y - GOAL;
    const dx = d === 0 ? 0 : (d === 1 ? 1 : -1);
    let best = null;
    for (const side of [-1, 1]) {
      for (let n = 0; n < 11; n++) {
        let spin = 0, change = 0;
        for (let i = n; i < SPIN.length; i++) {
          const v = SPIN[i];
          spin += v;
          const left = Math.max(0, dy - (i + 1) * (dx ? 6 : 8));
          if (!dx) change += left * v * 0.032;
          else if (dx === side) change += left * v * 0.023;
          else change += left * v * 0.023 / ((1 + spin * 0.023) * (1 + (spin - v) * 0.023));
        }
        const x = b.x + dx * dy + side * change;
        let miss = Math.abs(x - CX);
        if (dy <= 210) miss += 4 * Math.max(0, Math.abs(x - CX) - 25);
        const tup = [miss, n, side];
        if (best === null || cmpTuple(tup, best) < 0) best = tup;
      }
    }
    return [best[1], mod8(d + best[2])];
  }

  function _advance(s, d) {
    const b = s.ball;
    const own = [];
    for (let i = 1; i < s.own.players.length; i++) {
      const p = s.own.players[i];
      if (p && !p.sent_off && p.state === 0 && p !== s.me) own.push(p);
    }
    const rivals = [];
    for (let i = 1; i < s.opp.players.length; i++) {
      const p = s.opp.players[i];
      if (p && !p.sent_off && p.state === 0) rivals.push(p);
    }
    let best = null;
    const [sx, sy] = FORWARD[d];
    for (const side of [-1, 1]) {
      for (let delay = 0; delay < 11; delay++) {
        let dx = d === 0 ? 0 : (d === 1 ? 1 : -1);
        let dy = -1;
        let spin = 0;
        for (let k = delay; k < SPIN.length; k++) spin += SPIN[k];
        if (d === 0) dx += spin * 0.033 * side;
        else if (dx === side) dx += spin * 0.024 * side;
        else dy -= spin * 0.024;
        const speed = Math.hypot(dx, dy);
        const length = d === 0 ? 214 : 248;
        const start = 26 + delay * 6;
        const tx = b.x + start * sx + (length - start) * dx / speed;
        const ty = b.y + start * sy + (length - start) * dy / speed;
        let gap = 100;
        if (rivals.length) {
          gap = Infinity;
          for (const o of rivals) { const dd = o.dist(tx, ty); if (dd < gap) gap = dd; }
        }
        let support = 100;
        if (own.length) {
          support = Infinity;
          for (const p of own) { const dd = p.dist(tx, ty); if (dd < support) support = dd; }
        }
        const wide = Math.abs(tx - CX);
        let score = (b.y - ty) * 0.72 - wide * 0.20;
        score += 0.82 * Math.min(110, gap) - 0.70 * Math.min(130, support);
        score -= Math.max(0, wide - 185) * 2 + Math.max(0, 196 - ty) * 2;
        if (ty < 260) score -= Math.max(0, wide - 25) * 0.35;
        const key = [score, delay, mod8(d + side)];
        if (best === null || cmpTuple(key, best) > 0) best = key;
      }
    }
    return [best[1], best[2]];
  }

  function _outlet(s) {
    const b = s.ball;
    let bestD = 0;
    let bestCost = Infinity;
    for (const d of [0, 1, 7]) {
      const [vx, vy] = FORWARD[d];
      let cost = !d ? 0 : 12 + Math.max(0, (b.x - CX) * vx) * 0.16;
      for (const o of s.opp.players) {
        if (!o || o.state !== 0) continue;
        const x = o.x - b.x;
        const y = o.y - b.y;
        const along = x * vx + y * vy;
        const side = Math.abs(x * vy - y * vx);
        if (along > -3 && along < 115) {
          cost += Math.max(0, 20 + 0.36 * along - side) * (1.3 - along * 0.009);
        }
      }
      if (cost < bestCost) {
        bestCost = cost;
        bestD = d;
      }
    }
    return bestD;
  }

  function _restartDirection(s) {
    if (s.game_state === 3) return _outlet(s);
    if (s.game_state === 4 || s.game_state === 5) return s.ball.x < CX ? 2 : 6;
    if (s.game_state === 0 || s.game_state === 1 || s.game_state === 2) return 0;
    if (s.game_state >= 15 && s.game_state <= 20) return s.ball.x < CX ? 1 : 7;
    return _aim(s.ball.x, s.ball.y);
  }

  let release = UNSET, flight = UNSET, bend = UNSET, headerEnd = UNSET;
  let aim = 0, turn = 0;
  let slide = UNSET;
  let last = -1;
  let lastGoalKick = -1000;
  let varyUntil = UNSET;
  let counter = UNSET;
  let kick = UNSET;
  let wasLive = false;
  let lastArc = null;

  function reset() {
    release = flight = bend = headerEnd = UNSET;
    aim = turn = 0;
    slide = UNSET;
    last = -1;
    lastGoalKick = -1000;
    varyUntil = UNSET;
    counter = UNSET;
    kick = UNSET;
    wasLive = false;
    lastArc = null;
  }

  function restart(s, xray) {
    const t = s.frame, p = s.me, b = s.ball;
    flight = headerEnd = UNSET;
    if (p === null) {
      release = UNSET;
      return [-1, false];
    }
    if (p.dist(b.x, b.y) > 10 && s.game_state_pl !== 102) {
      if (xray) xray.label = "RESTART APPROACH";
      return [dirTo(p.x, p.y, b.x, b.y), false];
    }
    if (s.game_state === 3 && p.i === 0 && t < release) {
      aim = _outlet(s);
    }
    if (t >= release + 6) {
      aim = _restartDirection(s);
      const longKick = (s.game_state >= 1 && s.game_state <= 5) || (s.game_state === 0 && !_direct(s));
      release = t + (longKick ? 10 : 2);
    }
    if (xray) xray.label = s.game_state === 0 ? "KICKOFF SCRIPT" : "SET PIECE";
    return [aim, t < release];
  }

  function sequence(s, vary, xray) {
    const t = s.frame, p = s.me, b = s.ball;
    const elapsed = t - kick;
    if (elapsed > 0 && elapsed <= 20) {
      if (xray) xray.label = "KICKOFF CURL";
      if (elapsed === 9 || elapsed === 10) return [4, false];
      return [elapsed > 12 ? 7 : 0, false];
    }
    if (t - counter > 0 && t - counter <= 38 && t - kick > 50 && b.dy > 0 && p && (p.i === 9 || p.i === 10)) {
      if (xray) xray.label = "COUNTER TRAP";
      return [0, false];
    }
    if (
      t - counter > 0 && t - counter <= 84 &&
      t - kick > 90 &&
      p &&
      release < t - 2 &&
      b.y > 490 &&
      p.i !== 9 && p.i !== 10 &&
      p.dist(b.x, b.y) < DRIBBLE &&
      b.z <= 4
    ) {
      if (t - counter <= 58) return [1, false];
      aim = 0;
      release = t + 10;
      if (xray) xray.label = "COUNTER LAUNCH";
      return [0, true];
    }
    if (t - slide > 0 && t - slide <= 8 && (_direct(s) ? (t - slide <= 4) : (t < release))) {
      if (xray) xray.label = "SLIDE LUNGE";
      return [aim, true];
    }
    const left = release - t;
    if ((aim === 2 || aim === 6) && left > -20 && left <= 0 && b.z > 0 && b.y < 200 && Math.abs(b.dx) > 3) {
      if (xray) xray.label = "CORNER LOFT";
      return [(aim + 4) & 7, false];
    }
    if (t <= headerEnd) {
      if (xray) xray.label = "DIVING HEADER";
      return [aim, false];
    }

    if ((left === 0 || left === 1) && p === null && b.dz > 1.1 && b.dy < -1 && (aim === 0 || aim === 1 || aim === 7)) {
      flight = t;
      let delay;
      if (b.y < 305) {
        aim = dirTo(0, 0, b.dx, b.dy);
        const tr = xray ? {} : null;
        [, delay, turn] = _finish(s, b.x, b.y, Math.hypot(b.dx, b.dy), aim, tr);
        if (tr && tr.bestArc) lastArc = tr.bestArc;
      } else if (b.y > 440 && !_direct(s)) {
        [delay, turn] = _advance(s, aim);
      } else {
        [delay, turn] = _curl(s, aim);
      }
      bend = t + 2 * delay;
      release = t - 2;
    } else if (left > 0) {
      if (p && left > 4 && left <= 8 && p.dist(b.x, b.y) <= DRIBBLE && b.z <= 4 && !_direct(s)) {
        const cut = _round(s);
        if (cut !== null) {
          if (xray) xray.label = "ROUND KEEPER";
          return [cut, true];
        }
        if (xray) xray.label = "SIDESTEP CHARGE";
        return [_sidestep(s, p, b, aim), true];
      }
      if (p && left > 4 && left <= 8 && p.dist(b.x, b.y) > DRIBBLE) {
        const d = _intercept(p, b, vary, xray, s.flip);
        if (d >= 0) {
          if (xray) xray.label = "PRE-CHARGE RUN";
          return [d, true];
        }
      }
      if (
        p &&
        (left === 3 || left === 4) &&
        ((t + (s.flip ? 1 : 0)) % 2) &&
        (aim === 0 || aim === 1 || aim === 7) &&
        b.y < 300 &&
        p.dist(b.x, b.y) < 15
      ) {
        const tr = xray ? {} : null;
        [aim] = _finish(s, b.x, b.y - 3, 4.65, null, tr);
        if (tr && tr.bestArc) lastArc = tr.bestArc;
      }
      if (xray) {
        xray.label = "SHOT WINDUP";
        if (lastArc) xray.bestArc = lastArc;
      }
      return [aim, true];
    } else if (left >= -1) {
      return [aim, false];
    }

    const age = t - flight;
    if (age >= 0 && age < 20 && b.z > 0 && b.dy < -1) {
      if (xray) {
        xray.label = (age === 9 || age === 10) && b.y > 320 ? "CHIP OVER MID" : "AFTERTOUCH BEND";
        if (lastArc) xray.bestArc = lastArc;
      }
      if ((age === 9 || age === 10) && b.y > 320) return [(aim + 4) & 7, false];
      return [t >= bend ? turn : aim, false];
    }
    return null;
  }

  function challenge(s, dist, vary, xray) {
    const t = s.frame, p = s.me, b = s.ball;
    if (p.i && dist > KICK && dist < 43 && b.z <= 8 && _direct(s)) {
      const o = s.opp.me;
      if (
        (b.y > 580 || (o && o.dist(b.x, b.y) < 13 && b.y > 240)) &&
        dist < 24 &&
        b.z + 2 * b.dz < 8.6
      ) {
        const x = b.x + 2 * b.dx - p.x;
        const y = b.y + 2 * b.dy - p.y;
        const d = dirTo(0, 0, x, y);
        if ((d === 0 || d === 1 || d === 2 || d === 6 || d === 7) && Math.hypot(x, y) < 13.4) {
          aim = d === 2 ? 1 : (d === 6 ? 7 : 0);
          slide = t;
          release = t + 5;
          if (xray) {
            xray.label = "SLIDE INTERCEPT";
            xray.targetPt = unflipPt(b.x + 2 * b.dx, b.y + 2 * b.dy, s.flip);
          }
          return [d, true];
        }
      }
    } else if (p.i && dist > KICK && dist < 43 && b.z <= 8) {
      const o = s.opp.me;
      const chase = o && o.dist(b.x, b.y) < 14 && b.y > 240;
      if (b.y > 580 || chase) {
        for (const tick of [2, 4, 6, 8]) {
          if (b.z + tick * b.dz - 0.035 * tick * (tick + 1) >= 8.6) break;
          const x = b.x + tick * b.dx - p.x;
          const y = b.y + tick * b.dy - p.y;
          const reach = tick * (3.5 - 0.047 * (tick - 2));
          for (const [degree, vx, vy] of JUMPS) {
            if (Math.hypot(x - vx * reach, y - vy * reach) < (tick === 2 ? 7.4 : 6.6)) {
              aim = degree === 2 ? 1 : (degree === 6 ? 7 : 0);
              slide = t;
              release = t + Math.max(5, tick + 1);
              if (xray) {
                xray.label = "FRICTION SLIDE";
                xray.targetPt = unflipPt(b.x + tick * b.dx, b.y + tick * b.dy, s.flip);
              }
              return [degree, true];
            }
          }
          if (!chase || b.dy < -0.1) break;
        }
      }
    }
    if (
      dist > KICK && dist < 49 && b.z <= 8 &&
      (b.y > 585 || b.y < 164 || s.opp.players.some((o) => o && o.state === 0 && o.dist(b.x, b.y) < 24))
    ) {
      const d = _firstTouch(s);
      if (d !== null) {
        aim = d; release = t + 10;
        if (xray) xray.label = "FIRST-TOUCH VOLLEY";
        return [-1, true];
      }
    }
    if (b.z > 8 && b.dy > 0.3 && dist < 49.5 && p.i) {
      let hit;
      if (vary && _trap(b)) {
        if (b.z <= 12 && dist <= DRIBBLE) {
          if (xray) xray.label = "CUSHION TRAP";
          return [_aim(b.x, b.y), false];
        }
        hit = null;
      } else {
        hit = _header(p, b);
      }
      if (hit) {
        const [jump, outAim, delay] = hit;
        aim = outAim;
        headerEnd = t + delay;
        if (xray) {
          xray.label = "DIVING HEADER";
          xray.headerPt = unflipPt(b.x + b.dx * delay, b.y + b.dy * delay, s.flip);
        }
        return [jump, true];
      }
    }
    return null;
  }

  function run(s, dist, vary, xray) {
    const t = s.frame, p = s.me, b = s.ball;
    if (dist <= KICK && b.z <= 8) {
      if (b.dy > 0.6 && dist > DRIBBLE && (b.y > p.y + 1 || b.y + 4 * b.dy > p.y + 10)) {
        if (xray) xray.label = "INTERCEPT";
        return [_intercept(p, b, false, xray, s.flip), false];
      }
      if (b.y < 200 && p.i && dist <= DRIBBLE && b.z <= 4 && !_direct(s)) {
        const cut = _round(s);
        if (cut !== null && !s.opp.players.slice(1).some((o) => o && o.state === 0 && o.dist(b.x, b.y) < 15)) {
          if (xray) xray.label = "ROUND KEEPER";
          return [cut, false];
        }
      }
      if (b.y > 163 && b.y < 589 && p.i) {
        const d = _carry(s, p, b);
        if (d !== null) {
          if (dist <= DRIBBLE || (b.dy < -1 && p.dy < -1 && Math.hypot(b.dx, b.dy) < 2.65)) {
            if (xray) xray.label = "CARRY LANE";
            return [d, false];
          }
          if (xray) xray.label = "INTERCEPT";
          return [_intercept(p, b, false, xray, s.flip), false];
        }
      }
      if (Math.abs(b.x - CX) < (b.y - GOAL) * 1.5 + 28) {
        aim = _aim(b.x, b.y);
        release = t + 10;
        if (xray) {
          const tr = {};
          _finish(s, b.x, b.y, 4.65, aim, tr);
          if (tr.bestArc) { lastArc = tr.bestArc; xray.bestArc = tr.bestArc; }
          xray.label = "CURLED FINISH";
        }
        if (dist <= DRIBBLE && !_direct(s)) {
          const cut = _round(s);
          if (cut !== null) return [cut, true];
          return [_sidestep(s, p, b, aim), true];
        }
        return [aim, true];
      }

      let d = dirTo(b.x, b.y, CX, GOAL + 35);
      if (d !== 0 && d !== 1 && d !== 7) d = b.x < CX ? 2 : 6;
      if (s.opp.players.some((o) => o && o.state === 0 && o.dist(b.x, b.y) < 22)) {
        aim = d; release = t + 2;
        if (xray) xray.label = "CUTBACK CROSS";
        return [d, true];
      }
      if (dist <= DRIBBLE) {
        if (xray) xray.label = "CUT INSIDE";
        return [d, false];
      }
    }
    const d = _intercept(p, b, vary, xray, s.flip);
    if (xray) xray.label = "DRAG INTERCEPT";
    return [Math.max(d, 0), false];
  }

  function actNormalized(s, collectXray = false) {
    const t = s.frame, p = s.me;
    if (t <= last) reset();
    last = t;
    const xray = collectXray ? { bot: "gpt", label: "TRACK", flip: s.flip } : null;
    if (xray && p) xray.mePt = unflipPt(p.x, p.y, s.flip);

    if (s.game_state_pl !== IN_PLAY) {
      if (wasLive && (s.game_state === 1 || s.game_state === 2)) {
        if (t - lastGoalKick < 400) varyUntil = t + 370;
        lastGoalKick = t;
      }
      wasLive = false;
      if (s.game_state === 0 && !_direct(s)) {
        if (s.me === null) counter = t;
        else kick = t;
      }
      const [d, f] = restart(s, xray);
      return [d, f, xray];
    }
    wasLive = true;
    const vary = t < varyUntil;

    const seq = sequence(s, vary, xray);
    if (seq !== null) return [seq[0], seq[1], xray];
    if (p === null) return [-1, false, xray];

    const dist = p.dist(s.ball.x, s.ball.y);
    if ((t + (s.flip ? 1 : 0)) % 2) {
      const ch = challenge(s, dist, vary, xray);
      if (ch !== null) return [ch[0], ch[1], xray];
    }
    const [d, f] = run(s, dist, vary, xray);
    return [d, f, xray];
  }

  return {
    id: "gpt",
    name: "GPT-6.3 Astra",
    reset,
    act(raw, collectXray = false) {
      const s = makeBotState(raw);
      const [d, f, xray] = actNormalized(s, collectXray);
      const outDir = (d >= 0 && d <= 7) ? unflipDir(d, s.flip) : -1;
      return { dir: outDir, fire: f ? 1 : 0, xray };
    },
  };
}

/* ============================================================================
 * 3. GEMINI 4 NEON BOT (exact port of benchmarks/swos/bots/gemini.py)
 * ============================================================================ */

export function createGeminiBot() {
  const INV_S2 = 0.7071067811865475;
  const DIR_VEC = [
    [0.0, -1.0],
    [INV_S2, -INV_S2],
    [1.0, 0.0],
    [INV_S2, INV_S2],
    [0.0, 1.0],
    [-INV_S2, INV_S2],
    [-1.0, 0.0],
    [-INV_S2, -INV_S2],
  ];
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
  const COMBOS = [
    [0, 0],
    [-1, 0], [-1, 1], [-1, 2], [-1, 3], [-1, 4],
    [1, 0], [1, 1], [1, 2], [1, 3], [1, 4],
  ];

  const X0 = PITCH.x0, X1 = PITCH.x1, Y0 = PITCH.y0, Y1 = PITCH.y1, CX = PITCH.cx;

  let _prevFrame = -1;
  let _mode = 0;
  let _modeT = 0;
  let _modeMax = 0;
  let _actDir = 0;
  let _spinSide = 0;
  let _spinStart = 0;
  let _keepFireAt = 0;
  let _cool = 0;
  let _wait102 = 0;
  let _prevBz = 0.0;
  let _lastDribDir = -1;
  let _estFinishSpd = 2300.0;
  let _estLongSpd = 2160.0;
  let _shotSamples = 0;
  let _restartCount = 0;
  let _lastRestartF = -1000;
  let _lastRestartGs = -1;
  let _lastFan = null;
  let _lastBestArc = null;
  let _lastGkPredPt = null;

  function _resetModes() {
    _mode = 0; _modeT = 0; _modeMax = 0;
    _spinSide = 0; _spinStart = 0; _keepFireAt = 0;
  }

  function reset() {
    _prevFrame = -1;
    _resetModes();
    _actDir = 0; _cool = 0; _wait102 = 0; _prevBz = 0.0; _lastDribDir = -1;
    _estFinishSpd = 2300.0; _estLongSpd = 2160.0; _shotSamples = 0;
    _restartCount = 0; _lastRestartF = -1000; _lastRestartGs = -1;
    _lastFan = null; _lastBestArc = null; _lastGkPredPt = null;
  }

  function _goalBounds(flip) {
    return flip ? [305.0, 369.0, 337.0] : [303.0, 367.0, 335.0];
  }

  function _simShot(x0, y0, sdir, spinSide, spinStart, baseSpeed, gkY, tracePts = null, flip = false) {
    let x = x0, y = y0, z = 0.0;
    const [ddx, ddy] = DEF_DEST[sdir];
    let destX = x + ddx, destY = y + ddy;
    let spd = baseSpeed;
    let dz = 1.25;
    let spinLocked = false;
    const [sx, sy] = spinSide !== 0 ? KICK_SPIN[sdir][spinSide < 0 ? 0 : 1] : [0, 0];

    const gkYClamped = Math.max(Y0 + 1.0, Math.min(y0 - 1.0, gkY));
    let gotGk = false;
    let tGk = 0, xGk = x, zGk = 0.0;

    if (tracePts) tracePts.push(unflipPt(x, y, flip));

    for (let f = 1; f < 68; f++) {
      if ((f & 1) === 0) {
        const st = (f >> 1) - 1;
        if (st < 10) {
          if (spinSide !== 0 && st >= spinStart) spinLocked = true;
          if (spinLocked) {
            const m = SPIN_MULT[st];
            destX += sx * m;
            destY += sy * m;
          }
        }
      }
      const vxD = destX - x;
      const vyD = destY - y;
      const norm = Math.hypot(vxD, vyD);
      if (norm < 1e-6) return null;
      const step = spd * 0.001953125;
      const vx = step * vxD / norm;
      const vy = step * vyD / norm;
      spd -= z > 0.0 ? 10.0 : 16.0;
      if (spd < 128.0) return null;
      const px = x, py = y, pz = z;
      x += vx;
      y += vy;
      dz -= 0.0703125;
      z += dz;
      if (z < 0.0) {
        z = 0.0;
        spd *= 0.75;
        dz = -dz * 0.625;
        if (dz < 0.625) dz = 0.0;
      }
      if (tracePts && (f % 3 === 0)) tracePts.push(unflipPt(x, y, flip));
      if (!gotGk && y <= gkYClamped) {
        const denom = py - y;
        const t = denom > 1e-6 ? (py - gkYClamped) / denom : 1.0;
        xGk = px + (x - px) * t;
        zGk = pz + (z - pz) * t;
        tGk = f;
        gotGk = true;
      }
      if (y <= Y0) {
        const denom = py - y;
        const t = denom > 1e-6 ? (py - Y0) / denom : 1.0;
        const cx = px + (x - px) * t;
        const cz = pz + (z - pz) * t;
        if (tracePts) tracePts.push(unflipPt(cx, Y0, flip));
        if (!gotGk) { tGk = f; xGk = cx; zGk = cz; }
        return [f, cx, cz, tGk, xGk, zGk];
      }
      if (x < X0 - 10 || x > X1 + 10) return null;
    }
    return null;
  }

  function _rayBlocked(x0, y0, sdir, opps, maxDist = 50.0) {
    const [ux, uy] = DIR_VEC[sdir];
    let pen = 0.0;
    for (const p of opps) {
      if (p === null || p.i === 0 || p.sent_off) continue;
      const dx = p.x - x0;
      const dy = p.y - y0;
      const proj = dx * ux + dy * uy;
      if (proj > 3.0 && proj < maxDist) {
        const perp = Math.abs(dx * uy - dy * ux);
        if (perp < 11.0) pen += (11.0 - perp) * 3.8;
      }
    }
    return pen;
  }

  function _bestShot(me, b, s, fromCurrent = false, fixedDir = null, liveSpeed = null, collectFan = null) {
    const [gx0, gx1, gcx] = _goalBounds(s.flip);
    const gk = s.opp.players[0];
    const gkX = gk !== null ? gk.x : gcx;
    const gkY = gk !== null ? gk.y : (Y0 + 18.0);
    const gkDx = gk !== null ? gk.dx : 0.0;

    let candDirs;
    if (fixedDir !== null) {
      candDirs = [fixedDir];
    } else {
      const px = fromCurrent ? b.x : me.x;
      if (px < 280) candDirs = [1, 0];
      else if (px > 392) candDirs = [7, 0];
      else candDirs = [0, 1, 7];
    }

    let best = null;
    let bestPts = null;
    let bestGkPred = null;
    const fan = collectFan ? [] : null;

    for (const sdir of candDirs) {
      const [ux, uy] = DIR_VEC[sdir];
      const rx = fromCurrent ? b.x : me.x + ux * 15.0;
      const ry = fromCurrent ? b.y : me.y + uy * 15.0;
      if (ry <= Y0 + 4.0 || ry > 325.0) continue;

      const inFinish = (rx >= 241.0 && rx <= 431.0) && (ry < 204.0);
      const estSpd = liveSpeed !== null ? liveSpeed : (inFinish ? _estFinishSpd : _estLongSpd);
      const blkPen = fromCurrent ? 0.0 : _rayBlocked(rx, ry, sdir, s.opp.players, Math.min(48.0, ry - Y0));

      const dyToGk = Math.max(1.0, ry - Math.max(Y0 + 1.0, gkY));
      const straightGkX = rx + ux * (dyToGk / Math.max(0.1, -uy));

      for (const [side, st] of COMBOS) {
        const pts = fan ? [] : null;
        const res = _simShot(rx, ry, sdir, side, st, estSpd, gkY, pts, s.flip);
        if (res === null) continue;
        const [tf, cx, cz, tGk, xGk, zGk] = res;
        const margin = fromCurrent ? 2.6 : 4.6;
        if (cx < gx0 + margin || cx > gx1 - margin || cz > 13.8) continue;

        let widePen = 0.0;
        if (!fromCurrent && side !== 0) {
          const resSlow = _simShot(rx, ry, sdir, side, st, Math.max(1800.0, estSpd - 160.0), gkY);
          if (resSlow === null || resSlow[1] < gx0 + 1.2 || resSlow[1] > gx1 - 1.2) widePen = 16.0;
        }

        const gkAim = Math.max(gx0 + 4.0, Math.min(gx1 - 4.0, 0.55 * gkX + 0.45 * straightGkX));
        const walkT = Math.max(0.0, tGk - 2.0);
        const maxMove = Math.min(walkT * 1.4, Math.abs(gkAim - gkX));
        let gkPredX = gkX + copysign(maxMove, gkAim - gkX) + gkDx * 1.5;
        gkPredX = Math.max(gx0 + 3.0, Math.min(gx1 - 3.0, gkPredX));

        const sepGkPred = Math.abs(xGk - gkPredX);
        const sepGkNow = Math.abs(xGk - gkX);
        const sepGoal = Math.abs(cx - gkPredX);

        const distFromCenter = Math.abs(cx - gcx);
        let cornerScore = distFromCenter * 1.2;
        if (distFromCenter < 9.0 && sepGkPred < 14.0) cornerScore -= 16.0;

        const curlBend = Math.min(20.0, Math.abs(xGk - straightGkX) * 0.5 + Math.abs(cx - xGk) * 0.45);
        const catchPen = (zGk > 12.0 && zGk <= 22.0 && sepGkPred < 16.0) ? 12.0 : 0.0;

        let score = (
          sepGkPred * 2.35
          + sepGkNow * 0.85
          + sepGoal * 1.0
          + cornerScore
          + curlBend
          + (inFinish ? 22.0 : 0.0)
          - tf * 0.8
          - blkPen
          - catchPen
          - widePen
        );
        if (!fromCurrent && me !== null && sdir === me.dir) score += 4.5;
        if (sdir === 1 || sdir === 7) score += 4.5;

        if (fan && pts.length > 1) fan.push(pts);
        if (best === null || score > best[0]) {
          best = [score, sdir, side, st, sepGkPred, sepGoal, blkPen, cx];
          if (pts) {
            bestPts = pts;
            bestGkPred = unflipPt(gkPredX, gkY, s.flip);
          }
        }
      }
    }
    if (collectFan) {
      collectFan.fan = fan;
      collectFan.bestArc = bestPts;
      collectFan.gkPredPt = bestGkPred;
    }
    return best;
  }

  function _teammateInDir(b, me, s, d, minDist = 15.0, maxDist = 260.0) {
    const [ux, uy] = DIR_VEC[d];
    let target = null;
    let bestD2 = maxDist * maxDist;
    const minD2 = minDist * minDist;
    for (const tm of s.own.players) {
      if (tm === null || tm.i === me.i || tm.sent_off || tm.state !== 0) continue;
      const dx = tm.x - b.x;
      const dy = tm.y - b.y;
      const d2 = dx * dx + dy * dy;
      if (d2 < minD2 || d2 >= bestD2) continue;
      const dist = Math.sqrt(d2);
      if ((dx * ux + dy * uy) / dist >= 0.9238) {
        bestD2 = d2;
        target = tm;
      }
    }
    return target;
  }

  function _findPassTarget(b, me, s, allowedDirs = null, safeBounds = false) {
    const dirs = allowedDirs || [0, 1, 7, 2, 6, 3, 5, 4];
    let best = null;
    for (const d of dirs) {
      const target = _teammateInDir(b, me, s, d);
      if (target === null || target.i === 0) continue;
      const tx = target.x, ty = target.y;
      if (safeBounds && (tx < 118 || tx > 554 || ty < 165 || ty > 730)) continue;
      const dx = tx - b.x, dy = ty - b.y;
      const dist = Math.hypot(dx, dy);
      const rxU = dx / dist, ryU = dy / dist;

      let minOppRecv = 999.0;
      let laneBlocked = false;
      for (const op of s.opp.players) {
        if (op === null || op.sent_off) continue;
        const od = Math.hypot(op.x - tx, op.y - ty);
        if (od < minOppRecv) minOppRecv = od;
        const odx = op.x - b.x, ody = op.y - b.y;
        const proj = odx * rxU + ody * ryU;
        if (proj > 9.0 && proj < dist - 8.0) {
          const perp = Math.abs(odx * ryU - ody * rxU);
          if (perp < 12.5 + proj * 0.15) {
            laneBlocked = true;
            break;
          }
        }
      }
      if (laneBlocked) continue;

      const gainY = me.y - ty;
      const openness = Math.min(80.0, minOppRecv);
      const centerBonus = Math.max(0.0, 140.0 - Math.abs(tx - CX)) * 0.16;
      const boxBonus = (ty < 215 && tx > 235 && tx < 437) ? 50.0 : 0.0;
      const score = gainY * 0.65 + openness * 1.2 + centerBonus + boxBonus - Math.abs(dist - 100.0) * 0.12;
      if (best === null || score > best[0]) {
        best = [score, d, target, minOppRecv];
      }
    }
    return best;
  }

  function _bestClearDir(b, me, s) {
    const cands = me.x < CX ? [7, 0, 1, 6, 2] : [1, 0, 7, 2, 6];
    let bestD = me.x < CX ? 7 : 1;
    let bestSc = -1e9;
    for (const d of cands) {
      const [ux, uy] = DIR_VEC[d];
      if ((me.x < X0 + 35 && ux < -0.5) || (me.x > X1 - 35 && ux > 0.5)) continue;
      const blk = _rayBlocked(b.x, b.y, d, s.opp.players, 65.0);
      let sc = -uy * 18.0 - blk * 2.5;
      if ((me.x < CX && ux < 0) || (me.x >= CX && ux > 0)) sc += 6.0;
      if (sc > bestSc) { bestSc = sc; bestD = d; }
    }
    return bestD;
  }

  function _dribbleDir(me, b, s, xray) {
    const gk = s.opp.players[0];
    const gkX = gk !== null ? gk.x : CX;
    let tgtX, tgtY;

    if (me.y < 170) {
      if (me.x < 285) { tgtX = 316.0; tgtY = 146.0; }
      else if (me.x > 387) { tgtX = 356.0; tgtY = 146.0; }
      else { tgtX = gkX > CX ? 312.0 : 360.0; tgtY = Y0 + 8.0; }
    } else if (me.y < 310) {
      if (me.x < 255) { tgtX = 294.0; tgtY = 180.0; }
      else if (me.x > 417) { tgtX = 378.0; tgtY = 180.0; }
      else if (me.x < 318) { tgtX = 292.0; tgtY = 178.0; }
      else if (me.x > 354) { tgtX = 380.0; tgtY = 178.0; }
      else {
        let leftDen = 0, rightDen = 0;
        for (const op of s.opp.players) {
          if (op && op.i !== 0 && op.y < me.y) {
            if (op.x < CX && op.dist(292, 185) < 75) leftDen++;
            if (op.x >= CX && op.dist(380, 185) < 75) rightDen++;
          }
        }
        if (leftDen < rightDen) { tgtX = 292.0; tgtY = 178.0; }
        else if (rightDen < leftDen) { tgtX = 380.0; tgtY = 178.0; }
        else { tgtX = gkX > CX ? 292.0 : 380.0; tgtY = 178.0; }
      }
    } else {
      tgtX = Math.max(165.0, Math.min(505.0, 0.65 * me.x + 0.35 * CX));
      tgtY = Math.max(180.0, me.y - 150.0);
    }

    if (xray) xray.targetPt = unflipPt(tgtX, tgtY, s.flip);

    const distToTgt = Math.hypot(tgtX - me.x, tgtY - me.y);
    if (distToTgt < 1e-3) return 0;
    const tuX = (tgtX - me.x) / distToTgt;
    const tuY = (tgtY - me.y) / distToTgt;

    let bestD = dirTo(me.x, me.y, tgtX, tgtY);
    if (bestD < 0) bestD = 0;
    let bestScore = -1e9;

    for (let d = 0; d < 8; d++) {
      const [ux, uy] = DIR_VEC[d];
      const nx = me.x + ux * 28.0;
      const ny = me.y + uy * 28.0;
      if (nx < X0 + 12 || nx > X1 - 12 || ny < Y0 + 10 || ny > Y1 - 12) continue;

      const align = ux * tuX + uy * tuY;
      let score = align * 44.0;
      if (uy > 0.3) score -= 24.0;

      for (const op of s.opp.players) {
        if (op === null || op.sent_off) continue;
        const ox = op.x + op.dx * 4.0;
        const oy = op.y + op.dy * 4.0;
        const dx = ox - me.x;
        const dy = oy - me.y;
        const od = Math.hypot(dx, dy);
        if (od > 72.0) continue;
        const dNext = Math.hypot(ox - nx, oy - ny);
        if (dNext < 38.0) {
          const weight = op.i !== 0 ? 1.8 : 2.2;
          score -= (38.0 - dNext) * weight;
        }
        if (od > 1.0) {
          const into = (dx * ux + dy * uy) / od;
          if (into > 0.55 && od < 52.0) score -= (52.0 - od) * into * 0.95;
        }
      }

      if (d === me.dir) score += 6.5;
      else if (d === _lastDribDir) score += 3.5;

      if (score > bestScore) { bestScore = score; bestD = d; }
    }

    _lastDribDir = bestD;
    return bestD;
  }

  function _canCleanHeadonStabTackle(me, b, s, oppNear, dMe, dOpp) {
    if (me.i === 0 || oppNear === null || oppNear.i === 0) return -1;
    if (b.z > 4 || dOpp > 9.0 || !(dMe >= 9.3 && dMe <= 17.0)) return -1;
    if (oppNear.y >= 642 && oppNear.x >= 172 && oppNear.x <= 500) return -1;
    if (me.y >= 642 && me.x >= 172 && me.x <= 500) return -1;
    if (me.y <= 215) return -1;

    const dMeOpp = me.dist(oppNear.x, oppNear.y);
    if (dMe > dMeOpp + 0.8) return -1;

    const tx = b.x + b.dx * 2.0;
    const ty = b.y + b.dy * 2.0;
    const tdir = dirTo(me.x, me.y, tx, ty);
    if (tdir < 0) return -1;

    const angDiff = (tdir - oppNear.dir) & 7;
    if (angDiff !== 3 && angDiff !== 4 && angDiff !== 5) return -1;

    const [ux, uy] = DIR_VEC[tdir];
    const perpBall = Math.abs((tx - me.x) * uy - (ty - me.y) * ux);
    if (perpBall > 4.8) return -1;

    if (oppNear.y > 420) {
      const oppG2 = (oppNear.x - CX) ** 2 + (oppNear.y - Y1) ** 2;
      let hasCover = false;
      for (const tm of s.own.players) {
        if (tm === null || tm.i === 0 || tm.i === me.i || tm.sent_off) continue;
        const tmG2 = (tm.x - CX) ** 2 + (tm.y - Y1) ** 2;
        if (tmG2 + 120.0 < oppG2) { hasCover = true; break; }
      }
      if (!hasCover) return -1;
    }
    return tdir;
  }

  function _chaseDir(me, b, s, oppNear, dOpp, xray) {
    if (oppNear !== null && dOpp <= 11.5 && b.z <= 5) {
      const dMeOpp = me.dist(oppNear.x, oppNear.y);
      const lead = Math.min(6.0, dMeOpp * 0.14);
      let tx = oppNear.x + oppNear.dx * lead;
      let ty = oppNear.y + oppNear.dy * lead;

      const gAnchorX = Math.max(308.0, Math.min(364.0, tx));
      const gxV = gAnchorX - tx;
      const gyV = Y1 - ty;
      const gn = Math.hypot(gxV, gyV);
      if (gn > 1.0) {
        let offset = me.y < oppNear.y + 4
          ? Math.max(7.0, Math.min(20.0, dMeOpp * 0.38))
          : Math.max(2.5, Math.min(9.0, dMeOpp * 0.15));
        if (me.y >= oppNear.y && (dMeOpp < 14.0 || (oppNear.y > 520 && dMeOpp < 26.0))) offset = 0.0;
        tx += (gxV / gn) * offset;
        ty += (gyV / gn) * offset;
      }

      tx = Math.max(X0 + 4, Math.min(X1 - 4, tx));
      ty = Math.max(Y0 + 4, Math.min(Y1 - 4, ty));
      if (xray) {
        xray.label = "GOAL-SIDE BLOCK";
        xray.targetPt = unflipPt(tx, ty, s.flip);
      }
      const d = dirTo(me.x, me.y, tx, ty);
      return d >= 0 ? d : dirTo(me.x, me.y, b.x, b.y);
    }

    let bx = b.x, by = b.y, bz = b.z;
    let bdx = b.dx, bdy = b.dy, bdz = b.dz;
    let spd = Math.hypot(bdx, bdy);
    const ux = spd > 1e-4 ? bdx / spd : 0.0;
    const uy = spd > 1e-4 ? bdy / spd : 0.0;
    const playerSpd = 2.35;

    let bestTx = bx, bestTy = by;
    for (let t = 1; t < 28; t++) {
      const fric = bz > 0 ? 0.020 : 0.032;
      spd = Math.max(0.0, spd - fric);
      bx += ux * spd;
      by += uy * spd;
      if (bz > 0 || bdz !== 0) {
        bdz -= 0.0703125;
        bz += bdz;
        if (bz < 0) {
          bz = 0.0;
          spd *= 0.75;
          bdz = -bdz * 0.625;
          if (bdz < 0.625) bdz = 0.0;
        }
      }
      const cbx = Math.max(X0 + 2, Math.min(X1 - 2, bx));
      const cby = Math.max(Y0 + 2, Math.min(Y1 - 2, by));
      bestTx = cbx; bestTy = cby;
      if (bz <= 8.0 && Math.hypot(cbx - me.x, cby - me.y) <= playerSpd * t + 4.0) break;
    }

    if (xray) {
      xray.label = "PREDICTIVE CHASE";
      xray.targetPt = unflipPt(bestTx, bestTy, s.flip);
    }
    const d = dirTo(me.x, me.y, bestTx, bestTy);
    return d >= 0 ? d : dirTo(me.x, me.y, CX, Y0);
  }

  function _handleRestart(s, me, b, xray) {
    const gs = s.game_state;
    const gspl = s.game_state_pl;

    if (gspl === 101) {
      _resetModes();
      _wait102 = 0;
      return [-1, false];
    }

    if (_mode === 4) {
      _modeT += 1;
      if (_modeT >= _modeMax) {
        _resetModes();
        _cool = 18;
        return [_actDir, false];
      }
      return [_actDir, true];
    }

    const dMe = me.dist(b.x, b.y);
    if (gspl !== 102 && gs !== 3) {
      _wait102 = 0;
      const d = dirTo(me.x, me.y, b.x, b.y);
      return [d >= 0 ? d : -1, false];
    }

    if (dMe > 11.0 && gs !== 3) {
      const d = dirTo(me.x, me.y, b.x, b.y);
      return [d >= 0 ? d : -1, false];
    }

    _wait102 += 1;
    if (_cool > 0) return [dirTo(me.x, me.y, CX, Y0), false];

    if (gs === _lastRestartGs && (s.frame - _lastRestartF) < 700) _restartCount += 1;
    else _restartCount = 0;
    _lastRestartF = s.frame;
    _lastRestartGs = gs;

    if (gs === 14) {
      const gk = s.opp.players[0];
      const gkX = gk !== null ? gk.x : CX;
      _actDir = gkX >= CX ? 7 : 1;
      _spinSide = _actDir === 7 ? -1 : 1;
      _spinStart = 2;
      _mode = 1; _modeT = 0; _modeMax = 11;
      return [_actDir, true];
    }

    if (gs === 4 || gs === 5) {
      if (b.x < CX) { _actDir = 3; _spinSide = -1; }
      else { _actDir = 5; _spinSide = 1; }
      _spinStart = 1;
      _mode = 1; _modeT = 0; _modeMax = 11;
      return [_actDir, true];
    }

    if (gs === 0) {
      const p = _findPassTarget(b, me, s, [1, 7, 2, 6, 0]);
      _actDir = p !== null ? p[1] : 1;
      _mode = 4; _modeT = 0; _modeMax = 2;
      return [_actDir, true];
    }

    if (gs === 1 || gs === 2 || gs === 3) {
      const safeDirs = (gs === 3 && b.x >= 295 && b.x <= 377)
        ? [7, 0, 1]
        : (b.x < CX ? [0, 1] : [0, 7]);
      if (_restartCount > 0) {
        _actDir = 0; _mode = 4; _modeT = 0; _modeMax = 10;
        return [_actDir, true];
      }
      const p = _findPassTarget(b, me, s, safeDirs, true);
      if (p !== null && p[3] > 34.0 && _rayBlocked(b.x, b.y, p[1], s.opp.players, 55.0) < 1.0) {
        _actDir = p[1];
        const distTm = Math.hypot(p[2].x - b.x, p[2].y - b.y);
        _mode = 4; _modeT = 0; _modeMax = distTm > 140 ? 10 : 2;
      } else {
        let bestD = safeDirs[0], bestSc = -1e9;
        for (const d of safeDirs) {
          const blk = _rayBlocked(b.x, b.y, d, s.opp.players, 60.0);
          const pref = ((b.x < CX - 15 && d === 1) || (b.x > CX + 15 && d === 7)) ? 2.0 : 0.0;
          const sc = pref - blk * 3.0;
          if (sc > bestSc) { bestSc = sc; bestD = d; }
        }
        _actDir = bestD; _mode = 4; _modeT = 0; _modeMax = 10;
      }
      return [_actDir, true];
    }

    if (gs >= 15 && gs <= 20) {
      const inwardLegal = b.x < CX ? [1, 2, 3] : [7, 6, 5];
      if (_restartCount > 0) {
        _actDir = b.x < CX ? 2 : 6;
        _mode = 4; _modeT = 0; _modeMax = 2;
        return [_actDir, true];
      }
      const p = _findPassTarget(b, me, s, inwardLegal, true);
      if (p !== null) _actDir = p[1];
      else if (b.y < 230) _actDir = b.x < CX ? 2 : 6;
      else _actDir = b.x < CX ? 1 : 7;
      _mode = 4; _modeT = 0; _modeMax = 2;
      return [_actDir, true];
    }

    if (gs >= 6 && gs <= 12 && b.y < 310) {
      const shot = _bestShot(me, b, s, true);
      if (shot !== null) {
        _actDir = shot[1]; _spinSide = shot[2]; _spinStart = shot[3];
        _mode = 1; _modeT = 0; _modeMax = 11;
        return [_actDir, true];
      }
    }

    const p = _findPassTarget(b, me, s, [0, 1, 7, 2, 6], true);
    if (p !== null) {
      _actDir = p[1]; _mode = 4; _modeT = 0; _modeMax = 2;
    } else {
      _actDir = dirTo(me.x, me.y, CX, Y0);
      if (_actDir < 0) _actDir = 0;
      _mode = 4; _modeT = 0; _modeMax = b.y > 420 ? 10 : 2;
    }
    if (xray) xray.label = "SET PIECE";
    return [_actDir, true];
  }

  function _startAftertouch(me, b, s, bSpd, xray) {
    let liveSpd = null;
    if (bSpd > 2.8) {
      const obs = Math.max(1750.0, Math.min(2900.0, bSpd * 512.0));
      liveSpd = obs;
      const inFinish = (b.x >= 241.0 && b.x <= 431.0) && (b.y < 204.0);
      const alpha = _shotSamples < 3 ? 0.5 : 0.25;
      if (inFinish) _estFinishSpd = (1.0 - alpha) * _estFinishSpd + alpha * obs;
      else _estLongSpd = (1.0 - alpha) * _estLongSpd + alpha * obs;
      _shotSamples += 1;
    }

    if (b.y < 330 && (_actDir === 0 || _actDir === 1 || _actDir === 7)) {
      const fanObj = xray ? {} : null;
      const shotLive = _bestShot(me, b, s, true, _actDir, liveSpd, fanObj);
      if (shotLive !== null) {
        _spinSide = shotLive[2];
        _spinStart = shotLive[3];
      }
      if (fanObj) {
        _lastFan = fanObj.fan;
        _lastBestArc = fanObj.bestArc;
        _lastGkPredPt = fanObj.gkPredPt;
      }
    }

    _mode = 2; _modeT = 0; _modeMax = 18; _cool = 16;
    let stick;
    if (_spinSide !== 0 && _spinStart === 0) {
      stick = _spinSide < 0 ? ((_actDir - 1) & 7) : ((_actDir + 1) & 7);
    } else {
      stick = _actDir;
    }
    if (xray) {
      xray.label = "LIVE CALIBRATED CURL";
      xray.fan = _lastFan;
      xray.bestArc = _lastBestArc;
      xray.gkPredPt = _lastGkPredPt;
    }
    return [stick, _keepFireAt > 0];
  }

  function actNormalized(s, collectXray = false) {
    if (s.frame <= _prevFrame) {
      _resetModes();
      _cool = 0; _wait102 = 0; _lastDribDir = -1;
      _estFinishSpd = 2300.0; _estLongSpd = 2160.0; _shotSamples = 0;
      _restartCount = 0; _lastRestartF = -1000; _lastRestartGs = -1;
    }
    _prevFrame = s.frame;

    const xray = collectXray ? { bot: "gemini", label: "SCAN", flip: s.flip } : null;
    const b = s.ball;
    const me = s.me;
    if (xray && me) xray.mePt = unflipPt(me.x, me.y, s.flip);

    if (_cool > 0) _cool -= 1;

    const bSpd = Math.hypot(b.dx, b.dy);
    const justLaunched = (b.dz > 0.45 && _prevBz <= 4.5) || (bSpd > 3.6 && b.z > 0);
    _prevBz = b.z;

    // 1. AFTERTOUCH MODE
    if (_mode === 2) {
      const deflected = (_modeT >= 2 && (_actDir === 0 || _actDir === 1 || _actDir === 7) && (b.dy > -0.25 || bSpd < 1.8));
      if (s.game_state_pl !== IN_PLAY || _modeT >= _modeMax || b.y <= Y0 + 1 || deflected) {
        _resetModes();
      } else {
        const stNow = _modeT >> 1;
        let stick;
        if (_spinSide !== 0 && stNow >= _spinStart) {
          stick = _spinSide < 0 ? ((_actDir - 1) & 7) : ((_actDir + 1) & 7);
        } else {
          stick = _actDir;
        }
        const fireOut = _modeT < _keepFireAt;
        _modeT += 1;
        if (xray) {
          xray.label = "45° AFTERTOUCH CURL";
          xray.fan = _lastFan;
          xray.bestArc = _lastBestArc;
          xray.gkPredPt = _lastGkPredPt;
        }
        return [stick, fireOut, xray];
      }
    }

    if (me === null) {
      if (_mode === 1 && s.game_state_pl === IN_PLAY) {
        const [d, f] = _startAftertouch(null, b, s, bSpd, xray);
        return [d, f, xray];
      }
      if (s.game_state_pl !== IN_PLAY) _resetModes();
      return [-1, false, xray];
    }

    // 2. RESTARTS
    if (s.game_state_pl !== IN_PLAY) {
      if (_mode === 1 && s.game_state_pl === 102 && (s.game_state === 4 || s.game_state === 5 || s.game_state === 14 || (s.game_state >= 6 && s.game_state <= 12))) {
        _modeT += 1;
        if (_modeT <= _modeMax) return [_actDir, true, xray];
        _resetModes();
        _cool = 18;
      }
      const [d, f] = _handleRestart(s, me, b, xray);
      return [d, f, xray];
    }

    _wait102 = 0;

    if (me.state === 8 || me.state === 9) {
      if (b.y < 260) {
        if (me.state === 9 && (me.dir === 7 || me.dir === 0 || me.dir === 1)) {
          if (xray) xray.label = "BULLET HEADER";
          return [me.dir, false, xray];
        }
        const gk = s.opp.players[0];
        const gx = (gk !== null && gk.x > CX) ? 314 : 358;
        const hd = dirTo(me.x, me.y, gx, Y0);
        if (xray) xray.label = "BULLET HEADER";
        return [hd >= 0 ? hd : 0, false, xray];
      }
      return [me.x > CX ? 1 : 7, false, xray];
    }

    if (me.state === 1) {
      _resetModes();
      if (xray) xray.label = "TACKLE CLEAR";
      return [me.y > 380 ? 0 : dirTo(me.x, me.y, CX, Y0), false, xray];
    }

    const dMe = me.dist(b.x, b.y);
    let oppNear = null;
    let dOpp = 999.0;
    for (const op of s.opp.players) {
      if (op === null || op.sent_off) continue;
      const od = op.dist(b.x, b.y);
      if (od < dOpp) { dOpp = od; oppNear = op; }
    }

    // 3. CONTINUE ACTIVE SHOT CHARGE
    if (_mode === 1) {
      if (justLaunched || (dMe > 11.5 && bSpd > 3.1)) {
        const [d, f] = _startAftertouch(me, b, s, bSpd, xray);
        return [d, f, xray];
      }
      _modeT += 1;
      if (_modeT > _modeMax || dMe > 14.0 || b.z > 6) {
        _resetModes();
        _cool = 10;
      } else {
        if (xray) {
          xray.label = "33-ARC SHOT CHARGE";
          xray.fan = _lastFan;
          xray.bestArc = _lastBestArc;
          xray.gkPredPt = _lastGkPredPt;
        }
        return [_actDir, true, xray];
      }
    }

    // 4. CONTINUE ACTIVE PASS TAP
    if (_mode === 3) {
      _modeT += 1;
      if (_modeT <= 2) {
        if (xray) xray.label = "PASS TAP";
        return [_actDir, true, xray];
      }
      if (_modeT <= 4 && dMe <= 11.0) return [_actDir, false, xray];
      _resetModes();
      _cool = 10;
    }

    // 4b. CONTINUE CLEAN STAB TACKLE
    if (_mode === 5) {
      _modeT += 1;
      if (_modeT <= 2) {
        if (xray) xray.label = "HEAD-ON STAB";
        return [_actDir, true, xray];
      }
      _resetModes();
      _cool = 26;
      return [_actDir, false, xray];
    }

    // 5. POSSESSION / IN-PLAY LOGIC
    const canKick = (dMe <= 8.1 && b.z <= 4);
    const iHaveBall = (dMe <= 8.6 && b.z <= 5 && (dMe <= dOpp + 1.5 || !s.opp.has_ball));

    // 5a. Airborne headers
    if (_cool === 0 && me.i !== 0 && b.z >= 9 && b.z <= 17 && dMe <= 30.0) {
      if (b.y < 235 && b.x > 225 && b.x < 445) {
        const gk = s.opp.players[0];
        const gx = (gk !== null && gk.x > CX) ? 314 : 358;
        const hd = dirTo(me.x, me.y, gx, Y0);
        _cool = 20;
        if (xray) xray.label = "BOX HEADER";
        return [hd >= 0 ? hd : 0, true, xray];
      }
      if (b.y > 650 && dOpp < 36.0) {
        _cool = 20;
        if (xray) xray.label = "DEFENSIVE HEADER";
        return [me.x > CX ? 1 : 7, true, xray];
      }
    }

    // 5b. With the ball
    if (iHaveBall) {
      if (me.i === 0 && canKick && _cool === 0) {
        const p = _findPassTarget(b, me, s, [0, 1, 7], true);
        if (p !== null && p[3] > 28.0) {
          _mode = 3; _modeT = 1; _actDir = p[1];
          if (xray) { xray.label = "GK OUTLET PASS"; xray.passPt = unflipPt(p[2].x, p[2].y, s.flip); }
          return [_actDir, true, xray];
        }
        _mode = 3; _modeT = 1; _actDir = _bestClearDir(b, me, s);
        if (xray) xray.label = "GK CLEARANCE";
        return [_actDir, true, xray];
      }

      if (canKick && _cool === 0 && me.y > 635 && dOpp < 34.0) {
        const p = _findPassTarget(b, me, s, [0, 1, 7, 2, 6], true);
        if (p !== null && p[3] > 28.0) {
          _mode = 3; _modeT = 1; _actDir = p[1];
          if (xray) { xray.label = "BOX ESCAPE PASS"; xray.passPt = unflipPt(p[2].x, p[2].y, s.flip); }
          return [_actDir, true, xray];
        }
        _mode = 3; _modeT = 1; _actDir = _bestClearDir(b, me, s);
        if (xray) xray.label = "CLEARANCE";
        return [_actDir, true, xray];
      }

      if (canKick && _cool === 0 && me.y <= 234) {
        const fanObj = xray ? {} : null;
        const shot = _bestShot(me, b, s, false, null, null, fanObj);
        if (fanObj) {
          _lastFan = fanObj.fan;
          _lastBestArc = fanObj.bestArc;
          _lastGkPredPt = fanObj.gkPredPt;
          xray.fan = fanObj.fan;
          xray.bestArc = fanObj.bestArc;
          xray.gkPredPt = fanObj.gkPredPt;
        }
        if (shot !== null) {
          const [sc, sdir, side, st, sepGk, sepGoal, blkPen] = shot;
          const gk = s.opp.players[0];
          const gkDist = gk !== null ? me.dist(gk.x, gk.y) : 999.0;
          const gkRushing = (gkDist < 46.0 && me.y <= 212);
          const inFinish = (me.y <= 206 && me.x >= 236 && me.x <= 436);
          const deepBox = (me.y <= 192 && me.x >= 245 && me.x <= 427);
          const veryClose = (me.y <= 172);
          const pressured = (dOpp < 32.0);

          if (me.y <= 158 && dOpp < 10.5 && _teammateInDir(b, me, s, sdir) === null && sepGk >= 8.0) {
            _mode = 3; _modeT = 1; _actDir = sdir;
            if (xray) xray.label = "TAP FINISH";
            return [_actDir, true, xray];
          }

          const shouldShoot = (
            veryClose
            || (gkRushing && blkPen < 12.0 && (sepGk >= 9.0 || sepGoal >= 13.0))
            || (deepBox && blkPen < 12.0 && (sepGk >= 8.5 || sepGoal >= 13.0))
            || (inFinish && blkPen < 10.0 && (sepGk >= 12.0 || sepGoal >= 16.0 || pressured))
            || (me.y <= 232 && blkPen < 6.0 && (sepGk >= 15.0 || (pressured && sepGk >= 11.0)) && sc >= 44.0)
          );
          if (shouldShoot) {
            _mode = 1; _modeT = 0; _modeMax = 11;
            _actDir = sdir; _spinSide = side; _spinStart = st;
            _keepFireAt = me.y < 198 ? 6 : 0;
            if (xray) xray.label = "33-ARC SOLVER · SHOOT";
            return [_actDir, true, xray];
          }
        }
      } else if (xray && me.y <= 280) {
        // Show live preview fan while approaching the finish box (purely visual, does not alter bot state)
        const fanObj = {};
        _bestShot(me, b, s, false, null, null, fanObj);
        xray.fan = fanObj.fan;
        xray.bestArc = fanObj.bestArc;
        xray.gkPredPt = fanObj.gkPredPt;
      }

      const inPrimeShoot = (me.y <= 208 && me.x >= 245 && me.x <= 427);
      if (canKick && _cool === 0 && !inPrimeShoot && me.y > 165) {
        const p = _findPassTarget(b, me, s, [0, 1, 7, 2, 6]);
        if (p !== null) {
          const [psc, pdir, tm, oppRecv] = p;
          if (xray) xray.passPt = unflipPt(tm.x, tm.y, s.flip);
          const pressured = (dOpp < 28.0 && oppNear !== null && oppNear.y < me.y + 12);
          const blockedAhead = (
            me.y > 215 && me.y < 590
            && oppNear !== null
            && dOpp < 36.0
            && oppNear.y < me.y - 2
            && Math.abs(oppNear.x - me.x) < 26
            && tm.y < me.y - 35
            && oppRecv > 28.0
          );
          const wingCutback = ((me.x < 225 || me.x > 447) && me.y < 245 && tm.y < 220 && tm.x > 245 && tm.x < 427 && oppRecv > 20.0);
          const bigBreak = (tm.y < me.y - 70 && oppRecv > 34.0 && psc > 120.0);
          if ((pressured && oppRecv > 25.0 && psc > 52.0) || blockedAhead || wingCutback || bigBreak) {
            _mode = 3; _modeT = 1; _actDir = pdir;
            if (xray) xray.label = wingCutback ? "WING CUTBACK" : "PRESS-BREAK PASS";
            return [_actDir, true, xray];
          }
        }
      }

      const dd = _dribbleDir(me, b, s, xray);
      if (xray) xray.label = me.y < 310 ? "KILL-ZONE DRIBBLE" : "ADVANCE DRIBBLE";
      return [dd, false, xray];
    }

    // 5c. Defending
    if (_cool === 0) {
      const tdir = _canCleanHeadonStabTackle(me, b, s, oppNear, dMe, dOpp);
      if (tdir >= 0) {
        _mode = 5; _modeT = 1; _actDir = tdir;
        if (xray) {
          xray.label = "HEAD-ON STAB TACKLE";
          xray.targetPt = unflipPt(b.x + b.dx * 2, b.y + b.dy * 2, s.flip);
        }
        return [_actDir, true, xray];
      }
    }

    const cd = _chaseDir(me, b, s, oppNear, dOpp, xray);
    return [cd, false, xray];
  }

  return {
    id: "gemini",
    name: "Gemini 4 Neon",
    reset,
    act(raw, collectXray = false) {
      const s = makeBotState(raw);
      const [d, f, xray] = actNormalized(s, collectXray);
      const outDir = (d >= 0 && d <= 7) ? unflipDir(d, s.flip) : -1;
      return { dir: outDir, fire: f ? 1 : 0, xray };
    },
  };
}

export function createBotById(id) {
  if (id === "claude") return createClaudeBot();
  if (id === "gpt") return createGptBot();
  if (id === "gemini") return createGeminiBot();
  throw new Error(`Unknown bot id: ${id}`);
}
