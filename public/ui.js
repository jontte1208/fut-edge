// Gränssnittets byggstenar: ikoner, logga, kortbilder, små grafer, prisstegen, vinstgrafen, notiser, dialoger och tooltips.
// Inget här räknar ut handelspriser. Allt som ritas kommer in som argument.
(function (root) {
  "use strict";
  const ICONS = root.RadarIcons || {};
  const doc = root.document;
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = n => (n == null || Number.isNaN(+n) ? "–" : Math.round(n).toLocaleString("en-US"));
  const nums = text => String(text ?? "").replace(/\d{4,}/g, n => fmt(+n));      // tusentalstecken i färdiga texter från lib.js
  const icon = (name, cls = "") => `<svg class="ic${cls ? " " + cls : ""}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ""}</svg>`;

  // ---------------------------------------------------------- kortbilder
  // Bilden kommer från FUT.GG, samma adress som insamlingen sparat, i mindre bredd. Saknas den, eller går den inte att ladda,
  // ritas ett litet kort med betyg och initialer i kortets färg.
  const IMG_HOST = "https://game-assets.fut.gg/";
  const initials = name => String(name || "?").split(/\s+/).filter(Boolean).map(w => w[0]).filter((_, i, a) => i === 0 || i === a.length - 1).join("").toUpperCase();
  const KIND = { Icons: "icon", Heroes: "hero", TOTW: "totw", "Promo cards": "promo" };
  function fallback(c, name) {
    return `<span class="thumb none k-${KIND[c && c.group] || "gold"}" aria-hidden="true"><b>${esc((c && c.rating) || "")}</b><i>${esc(initials(name))}</i></span>`;
  }
  function thumb(c, name) {
    const src = c && typeof c.img === "string" && c.img.startsWith(IMG_HOST) ? c.img.replace("width=300", "width=96") : null;
    if (!src) return fallback(c, name);
    return `<span class="thumb"><img src="${esc(src)}" width="34" height="46" alt="" loading="lazy" decoding="async" data-kind="${esc((c && c.group) || "")}" data-rating="${esc(c.rating || "")}" data-name="${esc(name || "")}"></span>`;
  }

  // ---------------------------------------------------------- små grafer
  function spark(points, w = 84, h = 26) {
    const p = (points || []).filter(v => v > 0);
    if (p.length < 4) return '<span class="mut">–</span>';
    const lo = Math.min(...p), hi = Math.max(...p), x = i => (i / (p.length - 1) * (w - 4) + 1).toFixed(1), y = v => (h - 3 - (v - lo) / (hi - lo || 1) * (h - 6)).toFixed(1);
    const dir = p[p.length - 1] >= p[0] ? "up" : "down";
    return `<svg class="spark ${dir}" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline points="${p.map((v, i) => `${x(i)},${y(v)}`).join(" ")}"/><circle cx="${x(p.length - 1)}" cy="${y(p[p.length - 1])}" r="1.8"/></svg>`;
  }

  // Prishistoriken mot kortets egna priser: köp för (grön) och lägg ut för (blå).
  function levels(points, buy, sell, w = 116, h = 40) {
    const p = (points || []).filter(v => v > 0);
    if (p.length < 4) return '<span class="mut">–</span>';
    const all = [...p, buy, sell], lo = Math.min(...all), hi = Math.max(...all), y = v => (h - 3 - (v - lo) / (hi - lo || 1) * (h - 6)).toFixed(1), x = i => (i / (p.length - 1) * w).toFixed(1);
    return `<svg class="levels" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="Price history against buy at ${fmt(buy)} and list at ${fmt(sell)}"><line class="s" x1="0" x2="${w}" y1="${y(sell)}" y2="${y(sell)}"/><line class="b" x1="0" x2="${w}" y1="${y(buy)}" y2="${y(buy)}"/><polyline points="${p.map((v, i) => `${x(i)},${y(v)}`).join(" ")}"/></svg>`;
  }

  // Prisstegen: köpgränsen (grön), priset nu (vit) och listpriset (blå) på dygnets spann (grått).
  function ladder({ lo, hi, buy, price, sell }) {
    const all = [lo, hi, buy, price, sell].filter(v => v > 0);
    if (!buy || !price || !sell) return '<span class="mut">–</span>';
    const a = Math.min(...all), b = Math.max(...all), at = v => ((v - a) / (b - a || 1) * 100).toFixed(1);
    const range = lo && hi ? `<i class="day" style="left:${at(lo)}%;width:${(at(hi) - at(lo)).toFixed(1)}%"></i>` : "";
    const text = `Buy at ${fmt(buy)}, price now ${fmt(price)}, list at ${fmt(sell)}${lo && hi ? `. 24h range ${fmt(lo)} to ${fmt(hi)}` : ""}`;
    return `<span class="ladder" role="img" aria-label="${text}" data-tip="${text}">${range}<i class="gain" style="left:${at(buy)}%;width:${Math.max(0, at(sell) - at(buy)).toFixed(1)}%"></i><i class="b" style="left:${at(buy)}%"></i><i class="s" style="left:${at(sell)}%"></i><i class="n" style="left:${at(price)}%"></i></span>`;
  }

  // ---------------------------------------------------------- vinstgrafen
  const DAY = 86400000, RANGES = { "24H": DAY, "7D": 7 * DAY, "30D": 30 * DAY, ALL: null };
  // Den löpande vinsten av sälj i perioden. Bara loggade sälj räknas, net = vinst efter skatt.
  function profitSeries(positions, net, range, now) {
    const sold = (positions || []).filter(p => p.sellPrice && p.sellTs).sort((a, b) => a.sellTs - b.sellTs);
    const span = RANGES[range], from = span ? now - span : sold.length ? Math.min(...sold.map(p => p.buyTs || p.sellTs)) : now - DAY;
    let sum = 0;
    const points = sold.filter(p => p.sellTs > from && p.sellTs <= now).map(p => { const n = net(p); sum += n; return { ts: p.sellTs, name: p.name, net: n, sum }; });
    return { from, to: now, points, total: sum, sales: points.length };
  }
  function niceTicks(lo, hi, count = 4) {
    const raw = (hi - lo || 1) / count, mag = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map(f => f * mag).find(s => s >= raw);
    const out = [];
    for (let v = Math.floor(lo / step) * step; v < hi + step; v += step) out.push(Math.round(v));
    return out;
  }
  const short = n => (Math.abs(n) >= 1e6 ? `${+(n / 1e6).toFixed(2)}M` : Math.abs(n) >= 1000 ? `${+(n / 1000).toFixed(1)}k` : String(n));
  const day = (ts, o) => new Intl.DateTimeFormat("en-GB", o).format(ts);
  function profitChart(series, unrealized, range, W = 640, H = 220) {
    const { from, to, points, total } = series, L = 46, Rr = 14, T = 12, B = 24, withOpen = total + (unrealized || 0);
    const vals = [0, total, withOpen, ...points.map(p => p.sum)], ticks = niceTicks(Math.min(...vals), Math.max(...vals));
    const lo = ticks[0], hi = ticks[ticks.length - 1], x = t => L + (t - from) / (to - from || 1) * (W - L - Rr), y = v => T + (hi - v) / (hi - lo || 1) * (H - T - B);
    const f = n => n.toFixed(1);
    const line = points.reduce((d, p) => `${d}H${f(x(p.ts))}V${f(y(p.sum))}`, `M${f(x(from))} ${f(y(0))}`) + `H${f(x(to))}`;
    const marks = Array.from({ length: 5 }, (_, i) => from + (to - from) * i / 4), opts = range === "24H" ? { hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "short" };
    return `<div class="chart" data-chart="${esc(JSON.stringify({ W, H, pts: points.map(p => ({ x: +f(x(p.ts)), y: +f(y(p.sum)), t: day(p.ts, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }), name: p.name, net: p.net, sum: p.sum })) }))}" tabindex="0" role="img" aria-label="Realized profit ${range}: ${fmt(total)} coins from ${points.length} sales. Use the arrow keys to read each sale.">
      <svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
      ${ticks.map(v => `<line class="grid${v === 0 ? " zero" : ""}" x1="${L}" x2="${W - Rr}" y1="${f(y(v))}" y2="${f(y(v))}"/><text x="${L - 8}" y="${f(y(v) + 3.5)}" text-anchor="end">${short(v)}</text>`).join("")}
      ${marks.map((t, i) => `<text x="${f(x(t))}" y="${H - 6}" text-anchor="${i === 0 ? "start" : i === 4 ? "end" : "middle"}">${i === 4 ? "now" : day(t, opts)}</text>`).join("")}
      <path class="area ${total >= 0 ? "up" : "down"}" d="${line}V${f(y(0))}H${f(x(from))}Z"/><path class="line ${total >= 0 ? "up" : "down"}" d="${line}"/>
      ${unrealized ? `<path class="open" d="M${f(x(to))} ${f(y(total))}V${f(y(withOpen))}"/><circle class="open" cx="${f(x(to))}" cy="${f(y(withOpen))}" r="3.5"/>` : ""}
      <circle class="end ${total >= 0 ? "up" : "down"}" cx="${f(x(to))}" cy="${f(y(total))}" r="3.5"/>
      <g class="cursor" hidden><line y1="${T}" y2="${H - B}"/><circle r="4.5"/></g></svg>
      <div class="ctip" hidden></div></div>`;
  }
  function bindChart(el) {
    const { W, H, pts } = JSON.parse(el.dataset.chart), cur = el.querySelector(".cursor"), tip = el.querySelector(".ctip");
    let at = -1;
    const signed = n => `<b class="${n > 0 ? "pos" : n < 0 ? "neg" : ""}">${n > 0 ? "+" : ""}${fmt(n)}</b>`;
    const show = i => {
      at = i;
      const p = pts[i];
      cur.toggleAttribute("hidden", !p); tip.hidden = !p;
      if (!p) return;
      cur.querySelector("line").setAttribute("x1", p.x); cur.querySelector("line").setAttribute("x2", p.x);
      cur.querySelector("circle").setAttribute("cx", p.x); cur.querySelector("circle").setAttribute("cy", p.y);
      tip.innerHTML = `<small>${esc(p.t)}</small><span>${esc(p.name || "Sale")} ${signed(p.net)}</span><span>Total ${signed(p.sum)}</span>`;
      tip.style.left = `${p.x / W * 100}%`; tip.style.top = `${p.y / H * 100}%`;
      tip.classList.toggle("flip", p.x > W * 0.6);
    };
    el.onpointermove = e => {
      const r = el.querySelector("svg").getBoundingClientRect(), px = (e.clientX - r.left) / r.width * W;
      show(pts.reduce((best, p, i) => (best < 0 || Math.abs(p.x - px) < Math.abs(pts[best].x - px) ? i : best), -1));
    };
    el.onpointerleave = el.onblur = () => show(-1);
    el.onkeydown = e => {
      const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (!step || !pts.length) return;
      e.preventDefault(); show(Math.max(0, Math.min(pts.length - 1, at < 0 ? pts.length - 1 : at + step)));
    };
  }

  // ---------------------------------------------------------- notiser i hörnet
  const TOAST_MS = 6000;
  function toast(text, { kind = "ok", label, onAction } = {}) {
    const box = doc.querySelector("#toasts");
    if (!box) return;
    const el = doc.createElement("div");
    el.className = `toast ${kind}`;
    el.innerHTML = `${icon(kind === "ok" ? "check" : kind === "err" ? "stop" : "info")}<span>${esc(text)}</span>${label ? `<button class="btn sm" type="button">${esc(label)}</button>` : ""}`;
    const close = () => el.remove();
    if (label) el.querySelector("button").onclick = () => { close(); onAction(); };
    while (box.children.length > 2) box.firstChild.remove();
    box.appendChild(el);
    root.setTimeout(close, label ? TOAST_MS * 1.5 : TOAST_MS);
  }

  // ---------------------------------------------------------- dialog: fråga efter ett pris eller bekräfta
  // Svarar med texten (eller true utan fält), null när den stängs. check ger ett felmeddelande som visas vid fältet.
  function ask({ title, text = "", label, value = "", ok = "Save", danger = false, check }) {
    return new Promise(resolve => {
      const el = doc.createElement("dialog");
      el.className = "ask";
      el.setAttribute("aria-labelledby", "ask-title");
      el.innerHTML = `<form method="dialog" novalidate><h2 id="ask-title">${esc(title)}</h2>${text ? `<p>${text}</p>` : ""}
        ${label ? `<label>${esc(label)}<input name="answer" inputmode="numeric" autocomplete="off" value="${esc(value)}" aria-describedby="ask-err"></label><div class="err" id="ask-err" role="alert"></div>` : ""}
        <div class="row"><button class="btn" type="button" data-no>Cancel</button><button class="btn ${danger ? "danger" : "pri"}" type="submit">${esc(ok)}</button></div></form>`;
      const back = doc.activeElement, input = el.querySelector("input");
      const done = answer => { el.remove(); if (back && back.isConnected) back.focus(); resolve(answer); };
      el.querySelector("form").onsubmit = e => {
        e.preventDefault();
        const wrong = input && check && check(input.value);
        if (wrong) { el.querySelector(".err").textContent = wrong; input.focus(); return; }
        done(input ? input.value : true);
      };
      el.querySelector("[data-no]").onclick = () => done(null);
      el.addEventListener("cancel", e => { e.preventDefault(); done(null); });
      // Bara ett tryck som både börjar och slutar utanför rutan stänger den, inte en textmarkering som drar utanför.
      let isOutside = false;
      el.addEventListener("pointerdown", e => { isOutside = e.target === el; });
      el.addEventListener("click", e => { if (e.target === el && isOutside) done(null); });
      doc.body.appendChild(el);
      if (el.showModal) el.showModal(); else el.setAttribute("open", "");
      if (input) { input.focus(); input.select(); }
    });
  }

  // ---------------------------------------------------------- tooltips: allt med data-tip
  function bindTips() {
    const tip = doc.createElement("div");
    tip.id = "tip"; tip.setAttribute("role", "tooltip"); tip.hidden = true;
    doc.body.appendChild(tip);
    let by = null;
    const hide = () => { tip.hidden = true; if (by) by.removeAttribute("aria-describedby"); by = null; };
    const show = e => {
      const el = e.target.closest && e.target.closest("[data-tip]");
      if (!el || (el.dataset.tipWhen && !doc.documentElement.classList.contains(el.dataset.tipWhen))) return hide();
      hide(); by = el; el.setAttribute("aria-describedby", "tip");
      tip.textContent = el.dataset.tip; tip.hidden = false;
      const r = el.getBoundingClientRect(), t = tip.getBoundingClientRect(), side = el.closest(".side");
      tip.style.left = `${Math.max(8, Math.min(root.innerWidth - t.width - 8, side ? r.right + 10 : r.left + r.width / 2 - t.width / 2))}px`;
      tip.style.top = `${side ? r.top + r.height / 2 - t.height / 2 : r.top - t.height - 8 < 8 ? r.bottom + 8 : r.top - t.height - 8}px`;
    };
    doc.addEventListener("pointerover", show); doc.addEventListener("focusin", show);
    doc.addEventListener("focusout", hide); doc.addEventListener("scroll", hide, true);
    doc.addEventListener("click", e => { if (!by || !by.contains(e.target) || e.target.closest("button,a")) hide(); });      // ett tryck på mobilen visar texten
  }

  // På små skärmar blir varje tabellrad ett litet kort. Rubriken ovanför varje värde kommer från tabellhuvudet.
  function labelTables(el) {
    el.querySelectorAll(".tw > table").forEach(t => {
      const heads = [...t.querySelectorAll("thead th")].map(th => th.querySelector(".sr") ? "" : th.textContent.replace(/[▲▼]/g, "").trim());
      t.querySelectorAll("tbody tr").forEach(tr => [...tr.children].forEach((td, i) => { if (heads[i] && td.colSpan === 1) td.dataset.l = heads[i]; }));
    });
  }

  const empty = (ic, title, text = "", action = "") => `<div class="empty">${icon(ic)}<b>${title}</b>${text ? `<span>${text}</span>` : ""}${action}</div>`;
  const skeleton = () => `<div class="skel" role="status" aria-label="Loading…"><div class="sk-row">${'<i class="sk k"></i>'.repeat(4)}</div><i class="sk t"></i>${'<i class="sk r"></i>'.repeat(7)}</div>`;

  // Bilder som inte går att ladda byts mot reservkortet.
  function bindImages() {
    doc.addEventListener("error", e => {
      const im = e.target;
      if (!im || im.tagName !== "IMG" || im.dataset.name === undefined) return;
      im.parentNode.outerHTML = fallback({ group: im.dataset.kind, rating: im.dataset.rating }, im.dataset.name);
    }, true);
  }

  const api = { nums, icon, thumb, spark, levels, ladder, profitSeries, profitChart, bindChart, niceTicks, short, toast, ask, bindTips, bindImages, labelTables, empty, skeleton, RANGES };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.RadarUI = api;
})(typeof self !== "undefined" ? self : this);
