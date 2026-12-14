// Fast client-side 1,800-Match Explorer (search, filters, sort, pagination, goal timelines).
import { BOT_META, jerseySvg, T } from "./catalog.js";

const PAGE_SIZE = 30;

export function createMatchExplorer({
  searchEl, botEl, outcomeEl, sortEl, tbodyEl, countEl, prevBtn, nextBtn, pageEl,
  matchesData, getLang,
}) {
  const { bots, clubs, ends, rows } = matchesData;
  let page = 0;
  let filtered = rows;

  function applyFilters() {
    const q = (searchEl.value || "").trim().toLowerCase();
    const botFilter = botEl.value;
    const outFilter = outcomeEl.value;
    const sortBy = sortEl.value;

    filtered = rows.filter((r) => {
      // [id, set, seed, p1, p2, g1, g2, ht1, ht2, c1, c2, frames, endIdx, goals, sha]
      const [id, , seed, p1, p2, g1, g2, , , c1, c2, , endIdx] = r;
      if (botFilter !== "all") {
        if (botFilter.includes(":")) {
          const [a, b] = botFilter.split(":");
          const b1 = bots[p1], b2 = bots[p2];
          if (!((b1 === a && b2 === b) || (b1 === b && b2 === a))) return false;
        } else {
          if (bots[p1] !== botFilter && bots[p2] !== botFilter) return false;
        }
      }
      if (outFilter === "blowout" && Math.abs(g1 - g2) < 6) return false;
      if (outFilter === "draw" && g1 !== g2) return false;
      if (outFilter === "capped" && endIdx === 0) return false;
      if (outFilter === "underdog") {
        const gwWon = (c1 === 1 && g1 > g2) || (c2 === 1 && g2 > g1);
        if (!gwWon) return false;
      }
      if (q) {
        const hay = `${id} ${seed} ${BOT_META[bots[p1]].name} ${BOT_META[bots[p2]].name} ${clubs[c1]} ${clubs[c2]}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (sortBy === "gd") {
      filtered = [...filtered].sort((a, b) => (Math.abs(b[5] - b[6]) - Math.abs(a[5] - a[6])) || ((b[5] + b[6]) - (a[5] + a[6])));
    } else if (sortBy === "goals") {
      filtered = [...filtered].sort((a, b) => ((b[5] + b[6]) - (a[5] + a[6])) || (Math.abs(b[5] - b[6]) - Math.abs(a[5] - a[6])));
    }
    page = 0;
    render();
  }

  function render() {
    const lang = getLang();
    const tr = T[lang];
    const total = filtered.length;
    const maxPage = Math.max(0, Math.ceil(total / PAGE_SIZE) - 1);
    page = Math.max(0, Math.min(page, maxPage));
    const start = page * PAGE_SIZE;
    const slice = filtered.slice(start, start + PAGE_SIZE);

    countEl.textContent = `${tr.showing} ${total ? start + 1 : 0}–${Math.min(total, start + PAGE_SIZE)} ${tr.of} ${total}`;
    pageEl.textContent = `${page + 1} / ${maxPage + 1}`;
    prevBtn.disabled = page <= 0;
    nextBtn.disabled = page >= maxPage;

    const endEn = { "Gwizdek": "Whistle", "Limit po 90. minucie": "90'+ cap", "Limit klatek": "Frame cap" };

    tbodyEl.innerHTML = slice.map((r) => {
      const [id, setNo, seed, p1, p2, g1, g2, ht1, ht2, c1, c2, frames, endIdx, goals, sha] = r;
      const m1 = BOT_META[bots[p1]];
      const m2 = BOT_META[bots[p2]];
      const htTxt = ht1 >= 0 ? `(${ht1}:${ht2})` : "(—)";
      const endLbl = lang === "pl" ? ends[endIdx] : (endEn[ends[endIdx]] || ends[endIdx]);
      const goalHtml = goals.length
        ? `<div class="match-goals-line">${goals.map(([mn, sd]) => `<span class="goal-pill p${sd}">${mn}'</span>`).join("")}</div>`
        : "";
      return `<tr>
        <td><code>#${id}</code><br><small style="color:var(--muted);font-family:var(--pix)">${seed}</small></td>
        <td>
          <span class="bot-chip">${jerseySvg(m1.jersey, m1.trim, "P1")} ${m1.name}</span>
          <small style="display:block;color:var(--muted);font-family:var(--pix);font-size:10.5px">${clubs[c1]}</small>
        </td>
        <td style="text-align:center">
          <b style="font:700 17px var(--pix);color:var(--paper)">${g1} : ${g2}</b>
          <small style="display:block;color:var(--muted);font-family:var(--pix)">${htTxt}</small>
          ${goalHtml}
        </td>
        <td>
          <span class="bot-chip">${jerseySvg(m2.jersey, m2.trim, "P2")} ${m2.name}</span>
          <small style="display:block;color:var(--muted);font-family:var(--pix);font-size:10.5px">${clubs[c2]}</small>
        </td>
        <td style="font-family:var(--pix);font-size:12px">${frames.toLocaleString("en-US")}<br><small style="color:${endIdx ? "var(--amber)" : "var(--muted)"}">${endLbl}</small></td>
        <td style="font-family:var(--pix);font-size:11.5px;color:var(--muted)"><code>${sha}</code><br><small>set ${setNo}</small></td>
      </tr>`;
    }).join("");
  }

  searchEl.addEventListener("input", applyFilters);
  botEl.addEventListener("change", applyFilters);
  outcomeEl.addEventListener("change", applyFilters);
  sortEl.addEventListener("change", applyFilters);
  prevBtn.addEventListener("click", () => { page--; render(); });
  nextBtn.addEventListener("click", () => { page++; render(); });

  render();
  return { render, applyFilters };
}
