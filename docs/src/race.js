// Interactive animated 1,800-Match Race & Cumulative Wins chart (HTML5 Canvas).
// Markers sit directly on the curve tips & vertical cursor line (no horizontal offset).

const SERIES = [
  { idx: 1, id: "gpt6_pro", name: "GPT-6.3 Astra", color: "#4ef0a8", shape: "circle" },
  { idx: 2, id: "gemini", name: "Gemini 4 Neon", color: "#ffd15c", shape: "triangle" },
  { idx: 3, id: "claude_opus_5_5", name: "Claude Opus 5.5", color: "#ff73b9", shape: "square" },
];

export function createRaceWidget({ canvas, scrub, clockEl, playBtn, speedBtn, onStateChange, data }) {
  const ctx = canvas.getContext("2d");
  let mode = "race"; // "race" | "cum"
  let spoilerFree = false;
  let playing = true;
  let speed = 1;
  let cursor = 0; // float index into active series
  let hoverIdx = null;
  let rafId = 0;
  let lastTs = 0;

  const getRows = () => (mode === "race" ? data.race : data.cumulative);

  function setMode(next) {
    mode = next;
    const rows = getRows();
    scrub.max = String(rows.length - 1);
    cursor = playing ? 0 : rows.length - 1;
    scrub.value = String(Math.round(cursor));
    hoverIdx = null;
    draw();
  }

  function setSpoilerFree(v) {
    spoilerFree = !!v;
    draw();
  }

  function setPlaying(v) {
    playing = !!v;
    if (playing && cursor >= getRows().length - 1) cursor = 0;
    onStateChange?.({ playing, speed, mode, cursor });
    draw();
  }

  function toggleSpeed() {
    speed = speed === 1 ? 2 : 1;
    speedBtn.textContent = `${speed}×`;
    onStateChange?.({ playing, speed, mode, cursor });
  }

  function reset() {
    cursor = 0;
    playing = true;
    scrub.value = "0";
    onStateChange?.({ playing, speed, mode, cursor });
    draw();
  }

  function drawShape(x, y, shape, r, color) {
    ctx.save();
    ctx.fillStyle = color;
    ctx.strokeStyle = "#151423";
    ctx.lineWidth = 2;
    ctx.beginPath();
    if (shape === "circle") {
      ctx.arc(x, y, r, 0, Math.PI * 2);
    } else if (shape === "triangle") {
      ctx.moveTo(x, y - r - 1);
      ctx.lineTo(x + r + 1, y + r);
      ctx.lineTo(x - r - 1, y + r);
      ctx.closePath();
    } else {
      ctx.rect(x - r, y - r, r * 2, r * 2);
    }
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(300, Math.round(rect.width * dpr));
    const h = Math.max(200, Math.round(rect.height * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    return { w, h, dpr };
  }

  function draw() {
    const rows = getRows();
    if (!rows.length) return;
    const { w, h, dpr } = resize();
    ctx.save();
    ctx.scale(dpr, dpr);
    const W = w / dpr;
    const H = h / dpr;

    ctx.fillStyle = "#0e0d18";
    ctx.fillRect(0, 0, W, H);

    const narrow = W < 420;
    const pad = { l: narrow ? 38 : 48, r: spoilerFree ? 68 : (narrow ? 96 : 138), t: 22, b: 34 };
    const pw = Math.max(80, W - pad.l - pad.r);
    const ph = Math.max(80, H - pad.t - pad.b);
    const maxY = 850;
    const maxIdx = rows.length - 1;

    const xOf = (i) => pad.l + (i / maxIdx) * pw;
    const yOf = (v) => pad.t + ph - (v / maxY) * ph;

    // Grid
    ctx.strokeStyle = "#25213a";
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.font = '700 11px "Courier New",monospace';
    ctx.fillStyle = "#9186a8";
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (const gy of [0, 200, 400, 600, 800]) {
      const y = Math.round(yOf(gy)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(pad.l, y);
      ctx.lineTo(pad.l + pw, y);
      ctx.stroke();
      ctx.fillText(String(gy), pad.l - 8, y);
    }

    const xTicks = mode === "race"
      ? [0, 15, 30, 45, 60, 75, 90].map((m) => ({ i: m, lbl: `${m}'` }))
      : [0, 300, 600, 900, 1200, 1500, 1800].map((m) => ({ i: Math.round((m / 1800) * maxIdx), lbl: String(m) }));

    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    for (const tk of xTicks) {
      const x = Math.round(xOf(tk.i)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, pad.t);
      ctx.lineTo(x, pad.t + ph);
      ctx.stroke();
      ctx.fillText(tk.lbl, x, pad.t + ph + 9);
    }
    ctx.setLineDash([]);

    // Axes
    ctx.strokeStyle = "#4b4469";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(pad.l, pad.t);
    ctx.lineTo(pad.l, pad.t + ph);
    ctx.lineTo(pad.l + pw, pad.t + ph);
    ctx.stroke();

    const cur = hoverIdx != null ? hoverIdx : cursor;
    const i0 = Math.min(maxIdx, Math.floor(cur));
    const i1 = Math.min(maxIdx, i0 + 1);
    const frac = cur - i0;

    // Vertical cursor hairline
    const cx = xOf(cur);
    ctx.strokeStyle = "rgba(255,225,162,0.38)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cx, pad.t);
    ctx.lineTo(cx, pad.t + ph);
    ctx.stroke();

    // Update clock readout
    const curRow = rows[Math.min(maxIdx, Math.round(cur))];
    if (mode === "race") {
      const m = curRow[0];
      clockEl.textContent = m === 45 ? "HALF TIME" : m === 90 ? "FULL TIME" : `${m}'`;
    } else {
      clockEl.textContent = `${curRow[0]} / 1800`;
    }

    // Curves + tip markers directly ON cx
    const labels = [];
    for (const s of SERIES) {
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 3;
      ctx.lineJoin = "round";
      ctx.beginPath();
      for (let i = 0; i <= i0; i++) {
        const px = xOf(i);
        const py = yOf(rows[i][s.idx]);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      const val = rows[i0][s.idx] + (rows[i1][s.idx] - rows[i0][s.idx]) * frac;
      const tipY = yOf(val);
      if (frac > 0) ctx.lineTo(cx, tipY);
      ctx.stroke();

      drawShape(cx, tipY, s.shape, 6, s.color);
      labels.push({ s, val: Math.round(val), y: tipY });
    }

    // Avoid overlapping labels on right of cursor
    labels.sort((a, b) => a.y - b.y);
    for (let k = 1; k < labels.length; k++) {
      if (labels[k].y - labels[k - 1].y < 18) labels[k].y = labels[k - 1].y + 18;
    }

    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    for (const lb of labels) {
      const lx = Math.min(cx + 10, W - (spoilerFree ? 58 : (narrow ? 92 : 132)));
      ctx.font = narrow ? '700 11px "Courier New",monospace' : '700 13px "Courier New",monospace';
      ctx.fillStyle = lb.s.color;
      const shortName = lb.s.id === "gpt6_pro" ? "GPT" : lb.s.name.split(" ")[0];
      const txt = spoilerFree ? String(lb.val) : `${lb.val} ${narrow ? shortName : lb.s.name.split(" ")[0]}`;
      ctx.fillText(txt, lx, lb.y);
    }

    // Draws readout in bottom-right of plot (always clear of curves)
    const draws = Math.round(rows[i0][4] + (rows[i1][4] - rows[i0][4]) * frac);
    const dw = 108, dh = 20;
    const dxBox = pad.l + pw - dw - 6;
    const dyBox = pad.t + ph - dh - 6;
    ctx.fillStyle = "rgba(21,20,35,0.86)";
    ctx.fillRect(dxBox, dyBox, dw, dh);
    ctx.strokeStyle = "#3a3454";
    ctx.lineWidth = 1;
    ctx.strokeRect(dxBox, dyBox, dw, dh);
    ctx.fillStyle = "#b3a39a";
    ctx.font = '700 10.5px "Courier New",monospace';
    ctx.fillText(`DRAWS: ${draws}`, dxBox + 8, dyBox + 10);

    ctx.restore();
  }

  function tick(ts) {
    if (!lastTs) lastTs = ts;
    const dt = Math.min(0.05, (ts - lastTs) / 1000);
    lastTs = ts;
    if (playing && hoverIdx == null) {
      const rows = getRows();
      const rate = (mode === "race" ? 11 : 22) * speed;
      cursor = Math.min(rows.length - 1, cursor + dt * rate);
      scrub.value = String(Math.round(cursor));
      if (cursor >= rows.length - 1) {
        playing = false;
        onStateChange?.({ playing, speed, mode, cursor, finished: true });
      }
      draw();
    }
    rafId = requestAnimationFrame(tick);
  }

  scrub.addEventListener("input", () => {
    playing = false;
    cursor = Number(scrub.value);
    onStateChange?.({ playing, speed, mode, cursor });
    draw();
  });

  canvas.addEventListener("pointermove", (ev) => {
    const r = canvas.getBoundingClientRect();
    const padL = 48;
    const padR = spoilerFree ? 78 : 138;
    const pw = Math.max(80, r.width - padL - padR);
    const t = Math.max(0, Math.min(1, (ev.clientX - r.left - padL) / pw));
    hoverIdx = t * (getRows().length - 1);
    draw();
  });
  canvas.addEventListener("pointerleave", () => {
    hoverIdx = null;
    draw();
  });

  const ro = new ResizeObserver(() => draw());
  ro.observe(canvas);

  setMode("race");
  rafId = requestAnimationFrame(tick);

  return {
    setMode,
    setSpoilerFree,
    setPlaying,
    toggleSpeed,
    reset,
    isPlaying: () => playing,
    destroy: () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    },
  };
}
