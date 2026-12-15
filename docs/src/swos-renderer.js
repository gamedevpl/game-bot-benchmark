/**
 * swos-renderer.js — 100% original 16-bit pixel-art Canvas 2D renderer
 * for live OpenSWOS WebAssembly gameplay + real-time AI X-Ray overlay.
 *
 * Renders the authentic OpenSWOS coordinate space (pitch x=81..590, y=129..769,
 * center 336,449, goals x=302..368 at y=129 and y=769) using completely original
 * procedural pixel-art stadiums, animated fans, 3D-style goals with rippling nets,
 * directional animated player sprites, dynamic ball shadow/spin, retro broadcast
 * scoreboard, and live AI bot X-Ray visualizations.
 */

import { EV } from "./swos-audio.js?v=1";

// Pitch geometry matching OpenSWOS exactly
const WORLD_W = 672;
const WORLD_H = 898;
const P_X0 = 81;
const P_X1 = 590;
const P_Y0 = 129;
const P_Y1 = 769;
const P_CX = 336;
const P_CY = 449;
const GOAL_X0 = 302;
const GOAL_X1 = 368;
const GOAL_DEPTH = 20;
const GOAL_HEIGHT = 15;

// Direction unit vectors (0=N, 1=NE, ..., 7=NW)
const DIR_XY = [
  [0, -1], [0.707, -0.707], [1, 0], [0.707, 0.707],
  [0, 1], [-0.707, 0.707], [-1, 0], [-0.707, -0.707],
];

// Skin & hair palettes per squad slot (100% original procedural look)
const SKINS = ["#f1c29b", "#e8b087", "#d89c72", "#8d5836", "#f4c9a8", "#c68658"];
const HAIRS = ["#2a1d14", "#5c3b20", "#c9973b", "#181414", "#7b4322", "#3b281c"];

export const TEAM_KITS = {
  human: {
    name: "YOU",
    short: "YOU",
    shirt: "#23f5c0",
    trim: "#0d735c",
    shorts: "#151c2e",
    socks: "#23f5c0",
    gkShirt: "#fbbf24",
    accent: "#23f5c0",
    numColor: "#0c1220",
    roster: [
      "JOHN C.", "TIM S.", "JON H.", "CHRIS Y.", "ANDREJ K.",
      "ILYA S.", "YANN L.", "GEOFF H.", "FEI-FEI L.", "YOU", "LINUS T.",
    ],
  },
  gpt: {
    name: "GPT-6.3",
    short: "GPT",
    shirt: "#f4f6fb",
    trim: "#23f5c0",
    shorts: "#162038",
    socks: "#f4f6fb",
    gkShirt: "#ef4444",
    accent: "#23f5c0",
    numColor: "#141827",
    roster: [
      "BRAD L.", "KEVIN W.", "SRINIVAS N.", "WOJCIECH Z.", "JAKUB P.",
      "MARK C.", "NOAM B.", "FIDJI S.", "BOB M.", "SAM A.", "GREG B.",
    ],
  },
  gemini: {
    name: "GEMINI 4",
    short: "GEM",
    shirt: "#2563eb",
    trim: "#ffbf57",
    shorts: "#132347",
    socks: "#ffbf57",
    gkShirt: "#22c55e",
    accent: "#ffbf57",
    numColor: "#ffffff",
    roster: [
      "SHANE L.", "KORAY K.", "SUNDAR P.", "NOAM S.", "DAVID S.",
      "ORIOL V.", "JEFF D.", "SERGEY B.", "LOGAN K.", "DEMIS H.", "JOSH W.",
    ],
  },
  claude: {
    name: "CLAUDE 5.5",
    short: "CLD",
    shirt: "#f97316",
    trim: "#151423",
    shorts: "#24172b",
    socks: "#f97316",
    gkShirt: "#a3e635",
    accent: "#ff73b9",
    numColor: "#151423",
    roster: [
      "TOM B.", "JACK C.", "BEN M.", "SAM M.", "JARED K.",
      "AMANDA A.", "CHRIS O.", "MIKE K.", "BORIS C.", "DARIO A.", "DANIELA A.",
    ],
  },
};

function playerLabel(kit, slotIdx) {
  if (slotIdx < 0) return "";
  const r = kit && kit.roster;
  const nm = (r && r[slotIdx]) ? r[slotIdx] : `PLAYER ${slotIdx + 1}`;
  return `${slotIdx + 1} ${nm}`;
}

function deterministicRand(seed) {
  let s = seed | 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) | 0;
    return ((s >>> 0) / 4294967296);
  };
}

/**
 * Build offscreen static stadium + pitch canvas (672 x 898) once per kit combo.
 */
function buildStadiumLayer(kit1, kit2) {
  const c = document.createElement("canvas");
  c.width = WORLD_W;
  c.height = WORLD_H;
  const ctx = c.getContext("2d");

  // Outer stadium concrete apron
  ctx.fillStyle = "#171c28";
  ctx.fillRect(0, 0, WORLD_W, WORLD_H);

  // Dark surround track
  ctx.fillStyle = "#1f2e24";
  ctx.fillRect(42, 74, WORLD_W - 84, WORLD_H - 148);

  // Lush mowed grass surround + alternating stripes inside pitch
  const stripeH = 26;
  for (let y = 84; y < WORLD_H - 84; y += stripeH) {
    const idx = Math.floor((y - P_Y0) / stripeH);
    ctx.fillStyle = (idx & 1) === 0 ? "#2b8a3e" : "#257b36";
    ctx.fillRect(50, y, WORLD_W - 100, Math.min(stripeH, WORLD_H - 84 - y));
  }

  // Subtle pixel-art grass grain texture
  const rnd = deterministicRand(0x50502026);
  for (let i = 0; i < 4200; i++) {
    const gx = 54 + Math.floor(rnd() * (WORLD_W - 108));
    const gy = 88 + Math.floor(rnd() * (WORLD_H - 176));
    ctx.fillStyle = rnd() > 0.5 ? "rgba(255,255,255,0.035)" : "rgba(0,0,0,0.05)";
    ctx.fillRect(gx, gy, 2, 1);
  }

  // Penalty box turf wear patches right in front of goal mouths
  ctx.fillStyle = "rgba(130, 108, 62, 0.22)";
  ctx.fillRect(P_CX - 22, P_Y0 + 1, 44, 14);
  ctx.fillRect(P_CX - 22, P_Y1 - 15, 44, 14);

  // Advertising hoardings along top & bottom behind goals
  const drawBoardRow = (y) => {
    const panels = [
      { bg: "#1a1728", fg: "#23f5c0", txt: "GAMEDEV.PL" },
      { bg: "#271b38", fg: "#ffbf57", txt: "GAME BOT BENCHMARK" },
      { bg: "#14262c", fg: "#f4f6fb", txt: "OPENSWOS WASM" },
      { bg: "#2a162a", fg: "#f472b6", txt: "50 HZ LIVE" },
      { bg: "#1a1728", fg: "#23f5c0", txt: "GAMEDEV.PL" },
      { bg: "#1d2740", fg: "#ffbf57", txt: "AI ARENA" },
    ];
    const bw = 96;
    const startX = 48;
    ctx.font = "bold 7px monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (let i = 0; i < 6; i++) {
      const p = panels[i];
      const bx = startX + i * bw;
      ctx.fillStyle = "#0b0d14";
      ctx.fillRect(bx, y, bw, 12);
      ctx.fillStyle = p.bg;
      ctx.fillRect(bx + 1, y + 1, bw - 2, 10);
      ctx.fillStyle = p.fg;
      ctx.fillRect(bx + 1, y + 1, bw - 2, 1);
      ctx.fillText(p.txt, bx + bw / 2, y + 6.5);
    }
  };
  drawBoardRow(82);
  drawBoardRow(WORLD_H - 94);

  // Side hoardings
  ctx.fillStyle = "#161926";
  ctx.fillRect(46, 98, 9, WORLD_H - 196);
  ctx.fillRect(WORLD_W - 55, 98, 9, WORLD_H - 196);
  for (let y = 110; y < WORLD_H - 110; y += 44) {
    ctx.fillStyle = (y / 44) % 2 === 0 ? "#23f5c0" : "#ffbf57";
    ctx.fillRect(53, y, 2, 30);
    ctx.fillRect(WORLD_W - 55, y, 2, 30);
  }

  // Stadium stands / concrete steps behind hoardings
  const drawStand = (x, y, w, h) => {
    ctx.fillStyle = "#202536";
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = "#171b29";
    for (let sy = y + 3; sy < y + h; sy += 7) {
      ctx.fillRect(x, sy, w, 2);
    }
  };
  drawStand(42, 8, WORLD_W - 84, 70);
  drawStand(42, WORLD_H - 78, WORLD_W - 84, 70);
  drawStand(4, 86, 38, WORLD_H - 172);
  drawStand(WORLD_W - 42, 86, 38, WORLD_H - 172);

  // Crisp chalk pitch markings (matching OpenSWOS geometry!)
  ctx.strokeStyle = "rgba(244, 250, 244, 0.9)";
  ctx.fillStyle = "rgba(244, 250, 244, 0.9)";
  ctx.lineWidth = 2;

  // Outer pitch boundary
  ctx.strokeRect(P_X0, P_Y0, P_X1 - P_X0, P_Y1 - P_Y0);

  // Halfway line & center circle
  ctx.beginPath();
  ctx.moveTo(P_X0, P_CY);
  ctx.lineTo(P_X1, P_CY);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(P_CX, P_CY, 58, 0, Math.PI * 2);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(P_CX, P_CY, 3, 0, Math.PI * 2);
  ctx.fill();

  // Top & bottom penalty areas (OpenSWOS: x=193..478, y=129..216 / 682..769)
  ctx.strokeRect(193, P_Y0, 478 - 193, 216 - P_Y0);
  ctx.strokeRect(193, 682, 478 - 193, P_Y1 - 682);

  // Top & bottom 6-yard boxes
  ctx.strokeRect(264, P_Y0, 408 - 264, 34);
  ctx.strokeRect(264, P_Y1 - 34, 408 - 264, 34);

  // Penalty spots
  ctx.beginPath();
  ctx.arc(P_CX, P_Y0 + 61, 2.5, 0, Math.PI * 2);
  ctx.arc(P_CX, P_Y1 - 61, 2.5, 0, Math.PI * 2);
  ctx.fill();

  // Penalty arcs (D)
  ctx.beginPath();
  ctx.arc(P_CX, P_Y0 + 61, 46, 0.62, Math.PI - 0.62);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(P_CX, P_Y1 - 61, 46, Math.PI + 0.62, Math.PI * 2 - 0.62);
  ctx.stroke();

  // Corner arcs
  const cr = 12;
  ctx.beginPath(); ctx.arc(P_X0, P_Y0, cr, 0, Math.PI / 2); ctx.stroke();
  ctx.beginPath(); ctx.arc(P_X1, P_Y0, cr, Math.PI / 2, Math.PI); ctx.stroke();
  ctx.beginPath(); ctx.arc(P_X0, P_Y1, cr, -Math.PI / 2, 0); ctx.stroke();
  ctx.beginPath(); ctx.arc(P_X1, P_Y1, cr, Math.PI, Math.PI * 1.5); ctx.stroke();

  // Pre-build crowd spectator coordinates for animated cheering
  const fans = [];
  const fanColors = [
    kit1.shirt, kit1.shirt, kit1.trim,
    kit2.shirt, kit2.shirt, kit2.trim,
    "#9ca3af", "#e2e8f0", "#cbd5e1", "#64748b",
  ];
  const addFansInRect = (rx, ry, rw, rh, teamBias) => {
    for (let fy = ry + 4; fy < ry + rh - 3; fy += 7) {
      for (let fx = rx + 5; fx < rx + rw - 4; fx += 7) {
        if (rnd() < 0.22) continue;
        const jitterX = Math.floor(rnd() * 3) - 1;
        const pick = rnd();
        let col;
        if (teamBias === 1 && pick < 0.55) col = kit1.shirt;
        else if (teamBias === 2 && pick < 0.55) col = kit2.shirt;
        else col = fanColors[Math.floor(rnd() * fanColors.length)];
        fans.push({
          x: fx + jitterX,
          y: fy,
          col,
          skin: SKINS[Math.floor(rnd() * SKINS.length)],
          phase: Math.floor(rnd() * 16),
          team: teamBias,
        });
      }
    }
  };
  addFansInRect(48, 12, WORLD_W - 96, 62, 2);
  addFansInRect(48, WORLD_H - 74, WORLD_W - 96, 62, 1);
  addFansInRect(6, 94, 34, WORLD_H - 188, 1);
  addFansInRect(WORLD_W - 40, 94, 34, WORLD_H - 188, 2);

  return { canvas: c, fans };
}

export function createSwosRenderer(canvas) {
  const ctx = canvas.getContext("2d", { alpha: false });
  ctx.imageSmoothingEnabled = false;

  let kit1 = TEAM_KITS.human;
  let kit2 = TEAM_KITS.gpt;
  let stadium = buildStadiumLayer(kit1, kit2);

  // Smooth camera & visual effects state
  let camX = 168;
  let camY = 349;
  let camInit = false;
  let shakeTicks = 0;
  let goalBanner = null; // { text, sub, color, ticks }
  let callout = null;    // { text, color, ticks }
  let netShakeTop = 0;
  let netShakeBot = 0;
  let woodworkFlash = 0;
  let ballTrail = [];
  let zoomMode = "classic"; // "classic" (440x275) or "tactical" (560x350)

  function setKits(k1, k2) {
    // Prevent identical kit clashes
    kit1 = k1 || TEAM_KITS.human;
    kit2 = k2 || TEAM_KITS.gpt;
    if (kit1.shirt === kit2.shirt) {
      kit2 = { ...kit2, shirt: "#ffbf57", trim: "#1a1728", numColor: "#141827" };
    }
    stadium = buildStadiumLayer(kit1, kit2);
  }

  function setZoom(mode) {
    zoomMode = mode === "tactical" ? "tactical" : "classic";
  }

  function resetEffects() {
    camInit = false;
    shakeTicks = 0;
    goalBanner = null;
    callout = null;
    netShakeTop = 0;
    netShakeBot = 0;
    woodworkFlash = 0;
    ballTrail = [];
  }

  function onEvents(state, evMask) {
    if (!evMask) return;
    if (evMask & (EV.GOAL | EV.OWN_GOAL)) {
      const isT1 = state.lastGoalTeam === state.t1Num;
      const scorerKit = isT1 ? kit1 : kit2;
      const slot = state.lastGoalSlot;
      const pname = slot >= 0 ? `#${playerLabel(scorerKit, slot)}` : "";
      const og = (evMask & EV.OWN_GOAL) ? " (OG)" : "";
      goalBanner = {
        text: "GOAL!",
        sub: `${scorerKit.name}  ${pname}${og}  ${state.minute}'`,
        color: scorerKit.accent,
        ticks: 130,
      };
      shakeTicks = 18;
      if (state.ball.y < P_CY) netShakeTop = 45;
      else netShakeBot = 45;
    } else if (evMask & EV.WOODWORK) {
      callout = { text: "CROSSBAR / POST!", color: "#ffbf57", ticks: 65 };
      shakeTicks = 10;
      woodworkFlash = 18;
    } else if (evMask & EV.KEEPER_SAVED) {
      callout = { text: "GREAT SAVE!", color: "#23f5c0", ticks: 55 };
    } else if (evMask & EV.PENALTY) {
      callout = { text: "PENALTY!", color: "#ffbf57", ticks: 90 };
      shakeTicks = 8;
    } else if (evMask & EV.RED_CARD) {
      callout = { text: "RED CARD!", color: "#fb7185", ticks: 95 };
    } else if (evMask & EV.YELLOW_CARD) {
      callout = { text: "YELLOW CARD", color: "#fbbf24", ticks: 75 };
    } else if (evMask & EV.FOUL) {
      callout = { text: "FOUL · FREE KICK", color: "#fbbf24", ticks: 55 };
    } else if (evMask & EV.CORNER) {
      callout = { text: "CORNER KICK", color: "#e2e8f0", ticks: 55 };
    } else if (evMask & EV.THROW_IN) {
      callout = { text: "THROW IN", color: "#cbd5e1", ticks: 45 };
    } else if (evMask & EV.HALFTIME) {
      callout = { text: "HALF TIME · SWITCHING SIDES", color: "#ffbf57", ticks: 95 };
    }
  }

  function drawGoalBack(yGoal, isTop, netShake, frame) {
    const dir = isTop ? -1 : 1;
    const backY = yGoal + dir * GOAL_DEPTH;
    const wobble = netShake > 0 ? Math.sin(frame * 0.9) * (netShake / 12) : 0;

    // Ground net shadow
    ctx.fillStyle = "rgba(0,0,0,0.22)";
    ctx.fillRect(GOAL_X0, Math.min(yGoal, backY), GOAL_X1 - GOAL_X0, GOAL_DEPTH);

    // Back mesh lines
    ctx.strokeStyle = "rgba(235, 245, 255, 0.35)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = GOAL_X0; x <= GOAL_X1; x += 6) {
      ctx.moveTo(x, yGoal);
      ctx.lineTo(x + wobble * 0.6, backY + wobble * dir * 0.4);
    }
    for (let step = 4; step <= GOAL_DEPTH; step += 5) {
      const yy = yGoal + dir * step + (step / GOAL_DEPTH) * wobble * dir * 0.5;
      ctx.moveTo(GOAL_X0, yy);
      ctx.lineTo(GOAL_X1, yy);
    }
    ctx.stroke();
  }

  function drawGoalFront(yGoal, isTop, netShake, frame) {
    const dir = isTop ? -1 : 1;
    const roofY = yGoal - GOAL_HEIGHT;
    const backRoofY = yGoal + dir * GOAL_DEPTH - (GOAL_HEIGHT - 5);
    const wobble = netShake > 0 ? Math.sin(frame * 0.95) * (netShake / 14) : 0;

    // Semi-transparent roof net (rendered OVER ball/players for true 3D depth!)
    ctx.fillStyle = "rgba(240, 248, 255, 0.14)";
    ctx.beginPath();
    ctx.moveTo(GOAL_X0, roofY);
    ctx.lineTo(GOAL_X1, roofY);
    ctx.lineTo(GOAL_X1 + wobble * 0.5, backRoofY);
    ctx.lineTo(GOAL_X0 + wobble * 0.5, backRoofY);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = "rgba(240, 248, 255, 0.32)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = GOAL_X0 + 6; x < GOAL_X1; x += 8) {
      ctx.moveTo(x, roofY);
      ctx.lineTo(x + wobble * 0.5, backRoofY);
    }
    ctx.stroke();

    // Crisp white posts & crossbar (with subtle glow on woodwork clang!)
    const postCol = woodworkFlash > 0 ? "#ffbf57" : "#f8fafc";
    ctx.fillStyle = "#94a3b8";
    // Left & right vertical uprights
    ctx.fillRect(GOAL_X0 - 2, roofY, 3, GOAL_HEIGHT + 1);
    ctx.fillRect(GOAL_X1 - 1, roofY, 3, GOAL_HEIGHT + 1);
    // Crossbar
    ctx.fillStyle = postCol;
    ctx.fillRect(GOAL_X0 - 2, roofY - 1, GOAL_X1 - GOAL_X0 + 4, 3);
    ctx.fillRect(GOAL_X0 - 1, roofY, 2, GOAL_HEIGHT);
    ctx.fillRect(GOAL_X1 - 1, roofY, 2, GOAL_HEIGHT);
  }

  function drawCornerFlags(frame) {
    const corners = [
      [P_X0, P_Y0], [P_X1, P_Y0], [P_X0, P_Y1], [P_X1, P_Y1],
    ];
    const wave = Math.sin(frame * 0.15) * 1.5;
    for (const [cx, cy] of corners) {
      ctx.fillStyle = "#e2e8f0";
      ctx.fillRect(cx - 1, cy - 11, 2, 11);
      ctx.fillStyle = "#ffbf57";
      ctx.beginPath();
      ctx.moveTo(cx + 1, cy - 11);
      ctx.lineTo(cx + 7, cy - 9 + wave);
      ctx.lineTo(cx + 1, cy - 6);
      ctx.closePath();
      ctx.fill();
    }
  }

  function drawAnimatedFans(viewX, viewY, viewW, viewH, fansCounter, frame) {
    const jump = fansCounter > 0;
    const list = stadium.fans;
    for (let i = 0; i < list.length; i++) {
      const f = list[i];
      if (f.x < viewX - 6 || f.x > viewX + viewW + 6 || f.y < viewY - 6 || f.y > viewY + viewH + 6) continue;
      const bounce = jump ? (((frame >> 2) + f.phase) & 3) === 0 ? -2 : 0 : 0;
      // Torso
      ctx.fillStyle = f.col;
      ctx.fillRect(f.x - 2, f.y + bounce, 4, 3);
      // Head
      ctx.fillStyle = f.skin;
      ctx.fillRect(f.x - 1, f.y - 2 + bounce, 2, 2);
    }
  }

  function drawPlayer(p, kit, isControlled, isHuman, slotIdx, frame, chargeRatio) {
    if (p.sentOff) return;
    const x = p.x;
    const y = p.y;
    const z = p.z;
    const st = p.state;
    const dir = (p.dir >= 0 && p.dir <= 7) ? p.dir : 0;
    const [vx, vy] = DIR_XY[dir];
    const isGK = slotIdx === 0;
    const shirt = isGK ? kit.gkShirt : kit.shirt;
    const trim = isGK ? "#0f172a" : kit.trim;
    const skin = SKINS[slotIdx % SKINS.length];
    const hair = HAIRS[slotIdx % HAIRS.length];

    // Controlled player highlight ring on turf
    if (isControlled) {
      ctx.save();
      ctx.strokeStyle = isHuman ? "#23f5c0" : kit.accent;
      ctx.lineWidth = isHuman ? 1.8 : 1.3;
      ctx.beginPath();
      ctx.ellipse(x, y + 1, isHuman ? 9.5 : 8, isHuman ? 5.5 : 4.5, 0, 0, Math.PI * 2);
      ctx.stroke();

      // Facing chevron for human player
      if (isHuman) {
        const ax = x + vx * 12;
        const ay = y + vy * 8;
        ctx.fillStyle = "#23f5c0";
        ctx.beginPath();
        ctx.arc(ax, ay, 2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // Ground shadow
    ctx.fillStyle = "rgba(0, 0, 0, 0.34)";
    ctx.beginPath();
    ctx.ellipse(x + 1, y + 2, 5.5, 3, 0, 0, Math.PI * 2);
    ctx.fill();

    const py = y - z * 1.1;

    // Special Pose 1: Goalkeeper Dive (PL_GOALIE_DIVING_HIGH = 6, LOW = 7)
    if (st === 6 || st === 7) {
      const diveSign = vx >= 0 ? 1 : -1;
      const lift = st === 6 ? -4 : -1;
      ctx.save();
      ctx.translate(x, py + lift);
      // Outstretched body horizontally
      ctx.fillStyle = kit.shorts;
      ctx.fillRect(-diveSign * 7, -2, 6, 4);
      ctx.fillStyle = shirt;
      ctx.fillRect(-2, -3, 7 * diveSign, 5);
      // Stretched gloves
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(diveSign * 6, -3, 3, 4);
      // Head
      ctx.fillStyle = skin;
      ctx.fillRect(diveSign * 2, -4, 3, 3);
      ctx.restore();
      return;
    }

    // Special Pose 2: Sliding Tackle (PL_TACKLING = 1) or Down (3, 10, 13)
    if (st === 1 || st === 3 || st === 10 || st === 13) {
      ctx.save();
      ctx.translate(x, py);
      const angle = Math.atan2(vy, vx);
      ctx.rotate(angle);
      // Extended sliding leg
      ctx.fillStyle = kit.socks;
      ctx.fillRect(2, -1.5, 6, 3);
      ctx.fillStyle = "#111827";
      ctx.fillRect(7, -1.5, 2, 3);
      // Shorts & torso
      ctx.fillStyle = kit.shorts;
      ctx.fillRect(-2, -2.5, 5, 5);
      ctx.fillStyle = shirt;
      ctx.fillRect(-6, -3, 5, 6);
      // Head
      ctx.fillStyle = skin;
      ctx.fillRect(-8, -2, 3, 4);
      ctx.fillStyle = hair;
      ctx.fillRect(-9, -2, 2, 4);
      ctx.restore();
      return;
    }

    // Standard / Running / Diving Header / Celebrating Pose
    const moving = p.isMoving !== 0 || Math.abs(p.dx) > 0.15 || Math.abs(p.dy) > 0.15;
    const stride = moving ? Math.sin(frame * 0.42 + slotIdx * 1.7) * 2.4 : 0;
    const bob = moving ? Math.abs(Math.cos(frame * 0.42 + slotIdx * 1.7)) * -1.2 : 0;
    const celebrating = st === 15;
    const headerJump = st === 8 || st === 9;
    const jumpOff = headerJump ? -3 : (celebrating ? -Math.abs(Math.sin(frame * 0.35 + slotIdx)) * 2.5 : 0);

    const drawY = py + bob + jumpOff;

    // Legs / boots alternating with stride
    const lx1 = x - 2.5;
    const lx2 = x + 0.5;
    ctx.fillStyle = kit.socks;
    ctx.fillRect(Math.round(lx1), Math.round(drawY - 1 + stride * 0.6), 2, 3);
    ctx.fillRect(Math.round(lx2), Math.round(drawY - 1 - stride * 0.6), 2, 3);
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(Math.round(lx1), Math.round(drawY + 1 + stride * 0.6), 2, 2);
    ctx.fillRect(Math.round(lx2), Math.round(drawY + 1 - stride * 0.6), 2, 2);

    // Shorts
    ctx.fillStyle = kit.shorts;
    ctx.fillRect(Math.round(x - 3.5), Math.round(drawY - 4), 7, 3);

    // Jersey torso + crisp center stripe/trim
    ctx.fillStyle = shirt;
    ctx.fillRect(Math.round(x - 4), Math.round(drawY - 9), 8, 6);
    ctx.fillStyle = trim;
    ctx.fillRect(Math.round(x - 1), Math.round(drawY - 9), 2, 5);

    // Arms (raised when celebrating or throw-in, swinging when running)
    ctx.fillStyle = skin;
    if (celebrating || st === 5) {
      ctx.fillRect(Math.round(x - 6), Math.round(drawY - 12), 2, 4);
      ctx.fillRect(Math.round(x + 4), Math.round(drawY - 12), 2, 4);
    } else {
      ctx.fillRect(Math.round(x - 5.5), Math.round(drawY - 8 - stride * 0.4), 2, 3);
      ctx.fillRect(Math.round(x + 3.5), Math.round(drawY - 8 + stride * 0.4), 2, 3);
    }

    // Head + directional hair cap
    ctx.fillStyle = skin;
    ctx.fillRect(Math.round(x - 2.5), Math.round(drawY - 13), 5, 4);
    ctx.fillStyle = hair;
    if (vy < -0.3) {
      // Facing up: show back of head hair
      ctx.fillRect(Math.round(x - 2.5), Math.round(drawY - 13), 5, 3);
    } else if (vy > 0.3) {
      // Facing down: top hairline + subtle eyes
      ctx.fillRect(Math.round(x - 2.5), Math.round(drawY - 14), 5, 2);
    } else {
      ctx.fillRect(Math.round(x - 2.5), Math.round(drawY - 14), 5, 2);
      ctx.fillRect(Math.round(vx > 0 ? x - 2.5 : x + 0.5), Math.round(drawY - 12), 2, 2);
    }

    // Subtle dark pixel outline shadow around shoulders for pop against green grass
    ctx.fillStyle = "rgba(0,0,0,0.28)";
    ctx.fillRect(Math.round(x - 4), Math.round(drawY - 4), 8, 1);

    // Controlled player floating indicator + human shot-charge bar
    if (isControlled) {
      ctx.font = "bold 7px monospace";
      ctx.textAlign = "center";
      ctx.fillStyle = "rgba(10, 12, 20, 0.85)";
      const tag = isHuman ? "▼" : `${slotIdx + 1}`;
      ctx.fillText(tag, x + 0.5, drawY - 16.5);
      ctx.fillStyle = isHuman ? "#23f5c0" : kit.accent;
      ctx.fillText(tag, x, drawY - 17);

      // Human fire hold meter (helps players feel tap vs shot threshold!)
      if (isHuman && chargeRatio > 0) {
        const bw = 14;
        ctx.fillStyle = "rgba(10, 12, 20, 0.85)";
        ctx.fillRect(x - bw / 2 - 1, y + 6, bw + 2, 4);
        ctx.fillStyle = chargeRatio >= 0.85 ? "#ffbf57" : "#23f5c0";
        ctx.fillRect(x - bw / 2, y + 7, Math.round(bw * Math.min(1, chargeRatio)), 2);
      }
    }
  }

  function drawReferee(ref, frame) {
    if (!ref.visible) return;
    const x = ref.x, y = ref.y;
    ctx.fillStyle = "rgba(0,0,0,0.3)";
    ctx.beginPath();
    ctx.ellipse(x + 1, y + 2, 5, 2.5, 0, 0, Math.PI * 2);
    ctx.fill();
    const bob = Math.sin(frame * 0.3) * 0.7;
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(Math.round(x - 3.5), Math.round(y - 9 + bob), 7, 8);
    ctx.fillStyle = "#f8fafc";
    ctx.fillRect(Math.round(x - 1), Math.round(y - 9 + bob), 2, 2);
    ctx.fillStyle = "#f1c29b";
    ctx.fillRect(Math.round(x - 2), Math.round(y - 13 + bob), 4, 4);
    ctx.fillStyle = "#1e293b";
    ctx.fillRect(Math.round(x - 2), Math.round(y - 14 + bob), 4, 2);
  }

  function drawBall(b, frame) {
    if (b.x > 900 || b.x < 0) return; // hidden during walk-on (1672, 449)

    // Motion trail: golden arc on lofted/power shots, subtle crisp wisp on fast ground passes
    const spd = Math.hypot(b.dx, b.dy);
    const isShotLike = b.z > 1.5 || spd > 3.6;
    if (spd > 2.4 || b.z > 2) {
      ballTrail.push({ x: b.x, y: b.y - b.z * 1.15, z: b.z, shot: isShotLike });
      if (ballTrail.length > (isShotLike ? 10 : 5)) ballTrail.shift();
    } else if (ballTrail.length > 0) {
      ballTrail.shift();
    }

    if (ballTrail.length > 1) {
      for (let i = 0; i < ballTrail.length; i++) {
        const pt = ballTrail[i];
        const frac = (i + 1) / (ballTrail.length + 1);
        const a = frac * (pt.shot ? 0.38 : 0.16);
        ctx.fillStyle = pt.shot
          ? `rgba(255, 224, 130, ${a.toFixed(2)})`
          : `rgba(220, 250, 245, ${a.toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, (pt.shot ? 1.8 : 1.2) + (i / ballTrail.length) * (pt.shot ? 1.4 : 0.7), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Shadow on grass
    const shadowR = Math.max(2.2, 4.0 - b.z * 0.05);
    ctx.fillStyle = "rgba(0, 0, 0, 0.38)";
    ctx.beginPath();
    ctx.ellipse(b.x + 1 + b.z * 0.25, b.y + 1.5, shadowR, shadowR * 0.65, 0, 0, Math.PI * 2);
    ctx.fill();

    // Elevated ball body
    const by = b.y - b.z * 1.15;
    const r = Math.min(5.2, 3.2 + b.z * 0.045);

    ctx.fillStyle = "#111827";
    ctx.beginPath();
    ctx.arc(b.x, by, r + 0.6, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(b.x, by, r, 0, Math.PI * 2);
    ctx.fill();

    // Spinning retro football pentagon spot
    const spinA = (frame * 0.45 * Math.max(0.4, spd));
    ctx.fillStyle = "#1f2937";
    ctx.fillRect(Math.round(b.x + Math.cos(spinA) * 1.3 - 1), Math.round(by + Math.sin(spinA) * 1.3 - 1), 2, 2);
  }

  function drawXray(xray, accent) {
    if (!xray) return;
    ctx.save();

    // 1. Claude's 3 exact 8-way laser corridors
    if (xray.bot === "claude" && xray.corridors) {
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = "rgba(244, 114, 182, 0.32)";
      for (const [p0, p1] of xray.corridors) {
        ctx.beginPath();
        ctx.moveTo(p0[0], p0[1]);
        ctx.lineTo(p1[0], p1[1]);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      if (xray.lockedDir !== undefined && xray.mePt && xray.goalPt) {
        ctx.strokeStyle = "#f472b6";
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(xray.mePt[0], xray.mePt[1]);
        ctx.lineTo(xray.goalPt[0], xray.goalPt[1]);
        ctx.stroke();
      }
      if (xray.avoidPt && xray.mePt) {
        ctx.strokeStyle = "#fb7185";
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(xray.avoidPt[0], xray.avoidPt[1], 11, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // 2. Gemini's 33-curve shot fan + GK predicted dive marker + pass radar
    if (xray.fan && xray.fan.length) {
      ctx.lineWidth = 1;
      ctx.strokeStyle = "rgba(255, 191, 87, 0.22)";
      for (const arc of xray.fan) {
        if (arc.length < 2) continue;
        ctx.beginPath();
        ctx.moveTo(arc[0][0], arc[0][1]);
        for (let i = 1; i < arc.length; i++) ctx.lineTo(arc[i][0], arc[i][1]);
        ctx.stroke();
      }
    }

    // 3. Best curved shot arc (both GPT-6.3 & Gemini 4!)
    if (xray.bestArc && xray.bestArc.length >= 2) {
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = accent;
      ctx.beginPath();
      ctx.moveTo(xray.bestArc[0][0], xray.bestArc[0][1]);
      for (let i = 1; i < xray.bestArc.length; i++) {
        ctx.lineTo(xray.bestArc[i][0], xray.bestArc[i][1]);
      }
      ctx.stroke();
      const end = xray.bestArc[xray.bestArc.length - 1];
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.arc(end[0], end[1], 3.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // GK predicted position crosshair (Gemini)
    if (xray.gkPredPt) {
      const [gx, gy] = xray.gkPredPt;
      ctx.strokeStyle = "#fb7185";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(gx - 5, gy); ctx.lineTo(gx + 5, gy);
      ctx.moveTo(gx, gy - 5); ctx.lineTo(gx, gy + 5);
      ctx.stroke();
    }

    // Pass target lane (Gemini)
    if (xray.passPt && xray.mePt) {
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(xray.mePt[0], xray.mePt[1]);
      ctx.lineTo(xray.passPt[0], xray.passPt[1]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(xray.passPt[0], xray.passPt[1], 9, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Aerial diving header target (GPT-6.3)
    if (xray.headerPt && xray.mePt) {
      ctx.strokeStyle = "#23f5c0";
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(xray.mePt[0], xray.mePt[1]);
      ctx.lineTo(xray.headerPt[0], xray.headerPt[1]);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(xray.headerPt[0], xray.headerPt[1], 7, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Intercept / dribble target reticle
    if (xray.targetPt && xray.mePt) {
      ctx.setLineDash([2, 3]);
      ctx.strokeStyle = accent;
      ctx.globalAlpha = 0.7;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(xray.mePt[0], xray.mePt[1]);
      ctx.lineTo(xray.targetPt[0], xray.targetPt[1]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(xray.targetPt[0], xray.targetPt[1], 3.5, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.restore();
  }

  function drawHud(W, H, state, xrays, showXray, isHumanP1) {
    // Top-left retro broadcast scoreboard pill
    const pad = 10;
    const barW = 248;
    const barH = 28;
    ctx.save();
    ctx.fillStyle = "rgba(15, 13, 24, 0.90)";
    ctx.fillRect(pad, pad, barW, barH);
    ctx.strokeStyle = "#3a3556";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(pad, pad, barW, barH);

    // Team 1 swatch + name
    ctx.fillStyle = kit1.shirt;
    ctx.fillRect(pad + 6, pad + 7, 5, 14);
    ctx.font = "bold 11px monospace";
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    ctx.fillStyle = "#f4f6fb";
    ctx.fillText(kit1.short, pad + 15, pad + 14.5);

    // Score box
    ctx.fillStyle = "#221e36";
    ctx.fillRect(pad + 54, pad + 4, 54, 20);
    ctx.font = "bold 14px monospace";
    ctx.textAlign = "center";
    ctx.fillStyle = "#ffbf57";
    ctx.fillText(`${state.g1} - ${state.g2}`, pad + 81, pad + 14.5);

    // Team 2 name + swatch
    ctx.font = "bold 11px monospace";
    ctx.textAlign = "right";
    ctx.fillStyle = "#f4f6fb";
    ctx.fillText(kit2.short, pad + 152, pad + 14.5);
    ctx.fillStyle = kit2.shirt;
    ctx.fillRect(pad + 156, pad + 7, 5, 14);

    // Clock & half
    ctx.fillStyle = "#2b2644";
    ctx.fillRect(pad + 168, pad + 4, 74, 20);
    ctx.font = "bold 11px monospace";
    ctx.textAlign = "center";
    ctx.fillStyle = "#23f5c0";
    const halfTxt = state.half === 2 ? "2H" : "1H";
    ctx.fillText(`${halfTxt} ${String(state.minute).padStart(2, "0")}'`, pad + 205, pad + 14.5);

    // Mini pitch radar (top-right)
    const radW = 54;
    const radH = 70;
    const rx = W - radW - pad;
    const ry = pad;
    ctx.fillStyle = "rgba(18, 42, 26, 0.84)";
    ctx.fillRect(rx, ry, radW, radH);
    ctx.strokeStyle = "rgba(255,255,255,0.45)";
    ctx.lineWidth = 1;
    ctx.strokeRect(rx + 2, ry + 2, radW - 4, radH - 4);
    ctx.beginPath();
    ctx.moveTo(rx + 2, ry + radH / 2);
    ctx.lineTo(rx + radW - 2, ry + radH / 2);
    ctx.stroke();

    const toRx = (wx) => rx + 2 + ((wx - P_X0) / (P_X1 - P_X0)) * (radW - 4);
    const toRy = (wy) => ry + 2 + ((wy - P_Y0) / (P_Y1 - P_Y0)) * (radH - 4);
    for (let i = 0; i < 11; i++) {
      const p1 = state.p1[i];
      if (!p1.sentOff) {
        ctx.fillStyle = kit1.shirt;
        ctx.fillRect(toRx(p1.x) - 1, toRy(p1.y) - 1, 2.5, 2.5);
      }
      const p2 = state.p2[i];
      if (!p2.sentOff) {
        ctx.fillStyle = kit2.shirt;
        ctx.fillRect(toRx(p2.x) - 1, toRy(p2.y) - 1, 2.5, 2.5);
      }
    }
    if (state.ball.x < 900) {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(toRx(state.ball.x) - 1.5, toRy(state.ball.y) - 1.5, 3, 3);
    }

    // Attack direction indicator for human player
    if (isHumanP1) {
      ctx.font = "bold 9px monospace";
      ctx.textAlign = "left";
      ctx.fillStyle = "rgba(15, 13, 24, 0.82)";
      ctx.fillRect(pad, pad + barH + 5, 128, 16);
      ctx.fillStyle = "#23f5c0";
      ctx.fillText(state.p1Up ? "▲ ATTACKING UP" : "▼ ATTACKING DOWN", pad + 6, pad + barH + 13.5);
    }

    // Classic SWOS active controlled-player name plates (bottom-left P1, bottom-right P2)
    const drawPlayerPlate = (slot, kit, alignRight, hasXrayBelow) => {
      if (slot < 0) return;
      const txt = playerLabel(kit, slot);
      ctx.font = "bold 11px monospace";
      const tw = ctx.measureText(txt).width + 20;
      const bx = alignRight ? W - tw - pad : pad;
      const by = hasXrayBelow ? H - 51 : H - 28;
      ctx.fillStyle = "rgba(15, 13, 24, 0.90)";
      ctx.fillRect(bx, by, tw, 20);
      ctx.fillStyle = kit.shirt;
      ctx.fillRect(alignRight ? bx + tw - 5 : bx, by, 5, 20);
      ctx.strokeStyle = "#3a3556";
      ctx.lineWidth = 1;
      ctx.strokeRect(bx, by, tw, 20);
      ctx.fillStyle = "#f4f6fb";
      ctx.textAlign = "left";
      ctx.fillText(txt, bx + (alignRight ? 8 : 11), by + 10.5);
    };
    const p1HasXr = !!(showXray && xrays && xrays.p1 && xrays.p1.label);
    const p2HasXr = !!(showXray && xrays && xrays.p2 && xrays.p2.label);
    drawPlayerPlate(state.c1, kit1, false, p1HasXr);
    drawPlayerPlate(state.c2, kit2, true, p2HasXr);

    // Live AI X-Ray thought badges along bottom
    if (showXray && xrays) {
      const drawBadge = (xr, kit, alignRight) => {
        if (!xr || !xr.label) return;
        const txt = `X-RAY · ${kit.name}: ${xr.label}`;
        ctx.font = "bold 10px monospace";
        const tw = ctx.measureText(txt).width + 16;
        const bx = alignRight ? W - tw - pad : pad;
        const by = H - 28;
        ctx.fillStyle = "rgba(15, 13, 24, 0.88)";
        ctx.fillRect(bx, by, tw, 20);
        ctx.strokeStyle = kit.accent;
        ctx.lineWidth = 1.2;
        ctx.strokeRect(bx, by, tw, 20);
        ctx.fillStyle = kit.accent;
        ctx.textAlign = "left";
        ctx.fillText(txt, bx + 8, by + 10.5);
      };
      if (xrays.p1) drawBadge(xrays.p1, kit1, false);
      if (xrays.p2) drawBadge(xrays.p2, kit2, true);
    }

    // Kickoff / restart prompt for human when waiting on player (gspl === 102)
    if (isHumanP1 && state.gspl === 102 && state.c1 >= 0 && !goalBanner) {
      const msg = "PRESS SPACE / FIRE TO RESTART";
      ctx.font = "bold 11px monospace";
      const tw = ctx.measureText(msg).width + 20;
      const bx = (W - tw) / 2;
      const by = H - 56;
      const pulse = 0.72 + 0.28 * Math.sin(state.frame * 0.2);
      ctx.globalAlpha = pulse;
      ctx.fillStyle = "rgba(15, 13, 24, 0.92)";
      ctx.fillRect(bx, by, tw, 22);
      ctx.strokeStyle = "#23f5c0";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(bx, by, tw, 22);
      ctx.fillStyle = "#23f5c0";
      ctx.textAlign = "center";
      ctx.fillText(msg, W / 2, by + 11.5);
      ctx.globalAlpha = 1;
    }

    // Brief event callout banner
    if (callout && callout.ticks > 0 && !goalBanner) {
      ctx.font = "bold 12px monospace";
      const tw = ctx.measureText(callout.text).width + 24;
      const bx = (W - tw) / 2;
      const by = 52;
      ctx.fillStyle = "rgba(15, 13, 24, 0.92)";
      ctx.fillRect(bx, by, tw, 24);
      ctx.strokeStyle = callout.color;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(bx, by, tw, 24);
      ctx.fillStyle = callout.color;
      ctx.textAlign = "center";
      ctx.fillText(callout.text, W / 2, by + 12.5);
    }

    // Iconic GOAL! celebration overlay
    if (goalBanner && goalBanner.ticks > 0) {
      const scale = goalBanner.ticks > 118 ? 1 + (goalBanner.ticks - 118) * 0.04 : 1;
      ctx.save();
      ctx.translate(W / 2, H * 0.34);
      ctx.scale(scale, scale);
      ctx.fillStyle = "rgba(14, 12, 24, 0.92)";
      ctx.fillRect(-142, -32, 284, 62);
      ctx.strokeStyle = goalBanner.color;
      ctx.lineWidth = 2.5;
      ctx.strokeRect(-142, -32, 284, 62);
      ctx.font = "900 28px monospace";
      ctx.textAlign = "center";
      ctx.fillStyle = "#ffbf57";
      ctx.fillText(goalBanner.text, 0, -6);
      ctx.font = "bold 11px monospace";
      ctx.fillStyle = "#f4f6fb";
      ctx.fillText(goalBanner.sub, 0, 18);
      ctx.restore();
    }

    // Full-time match report card
    if (state.ended) {
      ctx.fillStyle = "rgba(12, 10, 22, 0.84)";
      ctx.fillRect(0, 0, W, H);
      const cw = 320, ch = 196;
      const cx = (W - cw) / 2, cy = (H - ch) / 2;
      ctx.fillStyle = "#191529";
      ctx.fillRect(cx, cy, cw, ch);
      ctx.strokeStyle = "#ffbf57";
      ctx.lineWidth = 2;
      ctx.strokeRect(cx, cy, cw, ch);

      ctx.textAlign = "center";
      ctx.font = "bold 11px monospace";
      ctx.fillStyle = "#23f5c0";
      ctx.fillText("FULL TIME · OPENSWOS 50 HZ", W / 2, cy + 22);

      ctx.font = "900 26px monospace";
      ctx.fillStyle = "#ffbf57";
      ctx.fillText(`${kit1.short}  ${state.g1} - ${state.g2}  ${kit2.short}`, W / 2, cy + 56);

      const totPoss = Math.max(1, state.poss1 + state.poss2);
      const p1Pct = Math.round((100 * state.poss1) / totPoss);
      const rows = [
        ["POSSESSION", `${p1Pct}%`, `${100 - p1Pct}%`],
        ["SHOTS", `${state.shots1}`, `${state.shots2}`],
        ["ON TARGET", `${state.sot1}`, `${state.sot2}`],
        ["CORNERS", `${state.corners1}`, `${state.corners2}`],
        ["FOULS", `${state.fouls1}`, `${state.fouls2}`],
      ];
      ctx.font = "bold 11px monospace";
      rows.forEach(([label, v1, v2], i) => {
        const ry2 = cy + 92 + i * 19;
        ctx.textAlign = "left";
        ctx.fillStyle = kit1.accent;
        ctx.fillText(v1, cx + 28, ry2);
        ctx.textAlign = "center";
        ctx.fillStyle = "#9ca3af";
        ctx.fillText(label, W / 2, ry2);
        ctx.textAlign = "right";
        ctx.fillStyle = kit2.accent;
        ctx.fillText(v2, cx + cw - 28, ry2);
      });
    }

    ctx.restore();
  }

  /**
   * Exact match for OpenSWOS GetClosestNonControlledPlayerInDirection(dir, team):
   * returns the closest PL_NORMAL teammate within ±16/256 (±22.5°) of aimDir.
   */
  function findHumanPassTarget(state, aimDir) {
    if (!state.hb1 || state.c1 < 0 || state.gspl !== 100) return null;
    const me = state.p1[state.c1];
    if (!me) return null;
    const dir = (aimDir >= 0 && aimDir <= 7) ? aimDir : ((me.dir >= 0 && me.dir <= 7) ? me.dir : 0);
    const targetAng = (dir << 5) & 255;
    let best = null;
    let bestDistSq = Infinity;
    for (let i = 0; i < 11; i++) {
      if (i === state.c1) continue;
      const pl = state.p1[i];
      if (!pl || pl.sentOff || pl.state !== 0) continue;
      const dx = pl.x - state.ball.x;
      const dy = pl.y - state.ball.y;
      const distSq = dx * dx + dy * dy;
      if (distSq < 9) continue;
      let a = Math.atan2(dx, -dy);
      if (a < 0) a += Math.PI * 2;
      const fullDir = Math.round((a / (Math.PI * 2)) * 256) & 255;
      const diff = (fullDir - targetAng) & 255;
      if (diff >= 17 && diff <= 239) continue;
      if (distSq < bestDistSq) {
        bestDistSq = distSq;
        best = pl;
      }
    }
    return best;
  }

  function drawHumanPassLock(state, aimDir) {
    const target = findHumanPassTarget(state, aimDir);
    if (!target) return;
    ctx.save();
    // Subtle dotted pass lane from ball to locked teammate
    ctx.setLineDash([3, 4]);
    ctx.strokeStyle = "rgba(35, 245, 192, 0.34)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(state.ball.x, state.ball.y);
    ctx.lineTo(target.x, target.y);
    ctx.stroke();
    ctx.setLineDash([]);

    // Soft pulsing cyan lock ring under receiver's feet
    const pulse = 0.65 + 0.25 * Math.sin(state.frame * 0.28);
    ctx.strokeStyle = `rgba(35, 245, 192, ${pulse.toFixed(2)})`;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.ellipse(target.x, target.y + 1, 9, 5, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  function render(state, opts = {}) {
    const {
      xrays = null,
      showXray = true,
      isHumanP1 = true,
      humanChargeRatio = 0,
      humanAimDir = -1,
    } = opts;

    if (goalBanner && goalBanner.ticks > 0) goalBanner.ticks--;
    if (callout && callout.ticks > 0) callout.ticks--;
    if (shakeTicks > 0) shakeTicks--;
    if (netShakeTop > 0) netShakeTop--;
    if (netShakeBot > 0) netShakeBot--;
    if (woodworkFlash > 0) woodworkFlash--;

    const W = canvas.width;
    const H = canvas.height;

    // Logical world viewport dimensions (centered smoothly on OpenSWOS camera)
    const viewW = zoomMode === "tactical" ? 560 : 440;
    const viewH = Math.round(viewW * (H / W));

    // OpenSWOS simulation camera center is (_cameraX + 168, _cameraY + 100)
    // Fall back to ball if in play for ultra-smooth framing
    let targetCX = state.camX + 168;
    let targetCY = state.camY + 100;
    if (state.ball.x < 900 && state.gspl === 100) {
      targetCX = targetCX * 0.55 + state.ball.x * 0.45;
      targetCY = targetCY * 0.55 + state.ball.y * 0.45;
    }

    const desiredX = Math.max(0, Math.min(WORLD_W - viewW, targetCX - viewW / 2));
    const desiredY = Math.max(0, Math.min(WORLD_H - viewH, targetCY - viewH / 2));

    if (!camInit) {
      camX = desiredX;
      camY = desiredY;
      camInit = true;
    } else {
      camX += (desiredX - camX) * 0.22;
      camY += (desiredY - camY) * 0.22;
    }

    const sx = shakeTicks > 0 ? (Math.random() - 0.5) * 4 : 0;
    const sy = shakeTicks > 0 ? (Math.random() - 0.5) * 4 : 0;

    ctx.save();
    ctx.fillStyle = "#171c28";
    ctx.fillRect(0, 0, W, H);

    // World-space transform
    const scaleX = W / viewW;
    const scaleY = H / viewH;
    ctx.scale(scaleX, scaleY);
    ctx.translate(-(camX + sx), -(camY + sy));

    // 1. Pre-rendered stadium & pitch
    ctx.drawImage(stadium.canvas, 0, 0);

    // 2. Animated spectators
    drawAnimatedFans(camX, camY, viewW, viewH, state.fansCounter, state.frame);

    // 3. Goal back nets
    drawGoalBack(P_Y0, true, netShakeTop, state.frame);
    drawGoalBack(P_Y1, false, netShakeBot, state.frame);

    // 4. Live AI X-Ray overlay & human pass-lock indicator (drawn right on the grass!)
    if (isHumanP1) {
      drawHumanPassLock(state, humanAimDir);
    }
    if (showXray && xrays) {
      if (xrays.p1) drawXray(xrays.p1, kit1.accent);
      if (xrays.p2) drawXray(xrays.p2, kit2.accent);
    }

    // 5. Y-sorted entities (players + referee + ball)
    const drawables = [];
    for (let i = 0; i < 11; i++) {
      drawables.push({ y: state.p1[i].y, kind: "p1", i, p: state.p1[i] });
      drawables.push({ y: state.p2[i].y, kind: "p2", i, p: state.p2[i] });
    }
    if (state.ref.visible) {
      drawables.push({ y: state.ref.y, kind: "ref" });
    }
    drawables.push({ y: state.ball.y + 0.5, kind: "ball" });
    drawables.sort((a, b) => a.y - b.y);

    for (const item of drawables) {
      if (item.kind === "p1") {
        drawPlayer(item.p, kit1, item.i === state.c1, isHumanP1, item.i, state.frame, humanChargeRatio);
      } else if (item.kind === "p2") {
        drawPlayer(item.p, kit2, item.i === state.c2, false, item.i, state.frame, 0);
      } else if (item.kind === "ref") {
        drawReferee(state.ref, state.frame);
      } else {
        drawBall(state.ball, state.frame);
      }
    }

    // 6. Goal crossbars & front roof nets (over players/ball for 3D depth)
    drawGoalFront(P_Y0, true, netShakeTop, state.frame);
    drawGoalFront(P_Y1, false, netShakeBot, state.frame);

    // 7. Fluttering corner flags
    drawCornerFlags(state.frame);

    ctx.restore();

    // 8. Crisp screen-space HUD
    drawHud(W, H, state, xrays, showXray, isHumanP1);
  }

  return {
    setKits,
    setZoom,
    resetEffects,
    onEvents,
    render,
  };
}
