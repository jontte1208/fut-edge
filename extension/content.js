// FUT EDGE-panel på fut.gg. Läser bara det som redan visas på sidan du har öppen
// (graf, Recent Sales, Live Auctions, kortinfo) och din egen FUT EDGE-data.
// Gör inga egna anrop mot FUT.GG.
(() => {
  // Efter en uppdatering av tillägget slutar gamla flikar prata med det: stäng av tyst.
  const alive = () => { try { return !!(chrome.runtime && chrome.runtime.id); } catch (e) { return false; } };
  const FE = self.FutEdge, fmt = FE.fmt;
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const V = { KOP: ["BRA KÖP", "#22c55e", "#052e16"], BEVAKA: ["BEVAKA", "#eab308", "#2a2205"],
    AVSTA: ["AVSTÅ", "#ef4444", "#2c0b0e"], OKAND: ["LÄSER…", "#94a3b8", "#1e293b"],
    KOLLA_GRAF: ["KOLLA GRAF", "#38bdf8", "#082f49"], VANTA: ["VÄNTA", "#94a3b8", "#1e293b"],
    UNDVIK: ["UNDVIK", "#ef4444", "#2c0b0e"] };
  const MARK = { pass: ["✓", "#22c55e"], warn: ["!", "#eab308"], fail: ["✗", "#ef4444"] };

  // ---------------------------------------------------------- panel (shadow DOM)
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;z-index:2147483646;right:16px;bottom:16px";
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<style>
    *{box-sizing:border-box;font-family:-apple-system,Segoe UI,Roboto,sans-serif}
    .fab{width:54px;height:54px;border-radius:50%;border:2px solid #1f2833;background:#0b0f14;color:#22c55e;font-weight:800;cursor:pointer;box-shadow:0 6px 20px rgba(0,0,0,.5);font-size:12px}
    .panel{display:none;position:fixed;right:16px;bottom:82px;width:390px;max-height:80vh;overflow:auto;background:#0b0f14;color:#e6edf3;border:1px solid #1f2833;border-radius:16px;box-shadow:0 12px 40px rgba(0,0,0,.6);font-size:13px}
    .panel.open{display:block}
    .hd{display:flex;justify-content:space-between;align-items:center;padding:10px 14px;border-bottom:1px solid #1f2833;position:sticky;top:0;background:#0b0f14;z-index:1}
    .hd b{font-size:15px}.hd b span{color:#22c55e}
    .x{background:none;border:0;color:#8b98a5;font-size:20px;cursor:pointer}
    section{padding:12px 14px;border-bottom:1px solid #1f2833}
    h3{margin:0 0 8px;font-size:12px;color:#8b98a5;font-weight:600}
    .verdict{border-radius:12px;padding:12px;margin-bottom:10px}
    .verdict .v{font-size:22px;font-weight:900;letter-spacing:.5px}
    .verdict .r{font-size:13px;margin-top:2px;color:#e6edf3}
    .nums{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:10px 0}
    .nums div{background:#121821;border-radius:10px;padding:8px 10px}
    .nums small{display:block;color:#8b98a5;font-size:11px}
    .nums b{font-size:20px;font-variant-numeric:tabular-nums}
    .list{margin:0;padding:0;list-style:none}
    .list li{display:flex;gap:8px;padding:4px 0;border-bottom:1px dashed #1f2833}
    .list .m{font-weight:900;width:14px;flex:none;text-align:center}
    .list .l{color:#8b98a5;width:78px;flex:none}
    .more{display:grid;grid-template-columns:1fr 1fr;gap:3px 12px;margin-top:8px}
    .more div{display:flex;justify-content:space-between}
    .more span:first-child{color:#8b98a5}
    .btn{margin-top:8px;background:#121821;border:1px solid #1f2833;color:#e6edf3;border-radius:8px;padding:6px 10px;cursor:pointer;font-size:12px}
    .muted{color:#8b98a5}.err{color:#fecaca}
    .row{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid #121821}
    .row a{color:#e6edf3;text-decoration:none;font-weight:600}
    .row .p{font-size:12px;color:#8b98a5;font-variant-numeric:tabular-nums}
    .badge{font-weight:800;font-size:11px;padding:3px 7px;border-radius:7px;white-space:nowrap}
  </style>
  <button class="fab" title="FC27 Trading Radar">RADAR</button>
  <div class="panel"><div class="hd"><b>FC27 <span>Radar</span></b><span><button class="btn" id="dashTop" style="margin:0 6px 0 0">Dashboard</button><button class="x" title="Stäng">×</button></span></div>
    <section id="card" hidden></section>
    <section id="cands"><h3>Kandidater</h3><div class="muted">Laddar…</div></section></div>`;
  document.documentElement.appendChild(host);
  const panel = root.querySelector(".panel");
  const isOpen = () => panel.classList.contains("open");
  const toggle = force => { panel.classList.toggle("open", force); if (isOpen()) refresh(); };
  root.querySelector(".fab").onclick = () => toggle();
  root.querySelector(".x").onclick = () => toggle(false);
  root.querySelector("#dashTop").onclick = () => chrome.runtime.sendMessage({ type: "openDashboard" });
  chrome.runtime.onMessage.addListener(m => { if (m.type === "toggle") toggle(); });
  const badge = a => { const [t, c, b] = V[a] || [a, "#94a3b8", "#1e293b"]; return `<span class="badge" style="color:${c};background:${b}">${t}</span>`; };

  // ---------------------------------------------------------- läs sidan
  const headings = () => [...document.querySelectorAll("h1,h2,h3,h4")];
  function section(title) {
    const h = headings().find(e => e.textContent.trim() === title);
    if (!h) return null;
    let box = h.parentElement;
    while (box && box.innerText.split("\n").filter(Boolean).length < 3 && box.parentElement) box = box.parentElement;
    return box;
  }
  function rowsOf(box) {
    const trs = [...box.querySelectorAll("tr")].map(tr => [...tr.children].map(td => td.innerText.trim()));
    if (trs.length) return trs;
    const out = []; let cur = null;
    for (const line of box.innerText.split("\n").map(s => s.trim()).filter(Boolean)) {
      if (/ago|now|\bin \d+/i.test(line)) { cur = [line]; out.push(cur); } else if (cur) cur.push(line);
    }
    return out;
  }
  function readSales() {
    const box = section("Recent Sales"); if (!box) return [];
    const out = [];
    for (const cells of rowsOf(box)) {
      const txt = cells.join(" | ");
      const ago = FE.parseAgo(cells.find(c => /ago|now/i.test(c)) || "");
      const type = /bid/i.test(txt) ? "Bid" : /buy/i.test(txt) ? "Buy Now" : null;
      const price = FE.parsePrice(cells[cells.length - 1]);
      if (ago != null && type && price) out.push({ minutesAgo: ago, type, price });
    }
    return out;
  }
  // Live Auctions som [{ endsMin, startBid, bin }]
  function readAuctions() {
    const box = section("Live Auctions"); if (!box) return [];
    return rowsOf(box).map(c => {
      const m = (c[0] || "").match(/in\s+(\d+)\s*(second|sec|minute|min|hour|hr)/i);
      if (!m) return null;
      const n = Number(m[1]), u = m[2].toLowerCase();
      const endsMin = u.startsWith("sec") ? 0 : u.startsWith("h") ? n * 60 : n;
      const nums = c.slice(1).map(FE.parsePrice).filter(Boolean);
      return nums.length >= 2 ? { endsMin, startBid: nums[0], bin: nums[nums.length - 1] } : null;
    }).filter(Boolean);
  }
  function bidTips(buyMax) {
    if (!buyMax) return "";
    const a = readAuctions();
    if (!a.length) return "";
    const binUnder = a.filter(x => x.bin <= buyMax).sort((x, y) => x.bin - y.bin);
    const bids = a.filter(x => x.startBid <= buyMax).sort((x, y) => x.endsMin - y.endsMin);
    let h = `<div style="background:#121821;border-radius:10px;padding:8px 10px;margin-top:8px"><b>Budtips</b>`;
    if (binUnder.length) h += `<div style="color:#22c55e">${binUnder.length} listad(e) med Köp nu ≤ ${fmt(buyMax)} – billigast ${fmt(binUnder[0].bin)}.</div>`;
    if (bids.length) h += `<div>${bids.length} auktion(er) har startbud under max köp. Bjud högst <b>${fmt(buyMax)}</b>. Närmast slutar om ${bids[0].endsMin} min (startbud ${fmt(bids[0].startBid)}).</div>
      <div class="muted">FUT.GG visar startbud, inte nuvarande bud – andra kan redan ha bjudit högre.</div>`;
    if (!binUnder.length && !bids.length) h += `<div class="muted">Inga auktioner under max köp just nu. Sök själv på marknaden med max Köp nu ${fmt(buyMax)}.</div>`;
    return h + `</div>`;
  }
  function readListings() {
    const box = section("Live Auctions"); if (!box) return [];
    return rowsOf(box).map(c => FE.parsePrice(c[c.length - 1])).filter(Boolean);
  }
  function readGraph() {
    // grafen under "Prices": linjen (path med stroke) + y-axelns etiketter (t.ex. "14.5K")
    const h = headings().find(e => /^Prices$/i.test(e.textContent.trim()));
    let scope = h ? h.closest("section,div") : document;
    for (let i = 0; i < 4 && scope && !scope.querySelector("svg path"); i++) scope = scope.parentElement;
    const svgs = scope ? [...scope.querySelectorAll("svg")] : [];
    const svg = svgs.sort((a, b) => b.getBoundingClientRect().width * b.getBoundingClientRect().height
                                  - a.getBoundingClientRect().width * a.getBoundingClientRect().height)[0];
    if (!svg || svg.getBoundingClientRect().width < 200) return null;
    const ticks = [...svg.querySelectorAll("text")].map(t => {
      const v = FE.parsePrice(t.textContent.trim()), r = t.getBoundingClientRect();
      return /\d/.test(t.textContent) && /k|m|\d{4,}/i.test(t.textContent) ? { y: r.top + r.height / 2, x: r.left, value: v } : null;
    }).filter(Boolean);
    if (ticks.length < 2) return null;
    const minX = Math.min(...ticks.map(t => t.x));
    const yTicks = ticks.filter(t => t.x <= minX + 20);   // bara axeln till vänster
    const paths = [...svg.querySelectorAll("path")].filter(p => {
      const st = getComputedStyle(p);
      return st.stroke && st.stroke !== "none" && (p.getAttribute("d") || "").length > 50;
    });
    let best = null;
    for (const p of paths) {
      const pts = FE.parsePathPoints(p.getAttribute("d"));
      if (!best || pts.length > best.pts.length) best = { p, pts };
    }
    if (!best || best.pts.length < 10) return null;
    const ctm = best.p.getScreenCTM(); if (!ctm) return null;
    const screen = best.pts.map(q => new DOMPoint(q.x, q.y).matrixTransform(ctm));
    const prices = FE.pointsToPrices(screen, yTicks);
    return prices ? FE.analyseSeries(prices) : null;
  }
  function readInfo(label) {
    const el = [...document.querySelectorAll("li,div")].find(e => e.children.length >= 2 && e.firstElementChild?.textContent.trim() === label);
    return el ? el.lastElementChild.textContent.trim() : null;
  }
  function readCurrent() {
    const box = section("Lowest BIN");
    if (!box) return null;
    const nums = box.innerText.split("\n").map(s => FE.parsePrice(s.trim())).filter(v => v && v >= 200);
    return nums.length ? nums[0] : null;
  }
  const itemId = () => (location.pathname.match(/\/players\/\d+-[^/]+\/27-(\d+)\//) || [])[1];
  function clickThreeDays() {
    const b = [...document.querySelectorAll("button")].find(x => x.textContent.trim() === "3 Days");
    if (b) { b.click(); setTimeout(renderCard, 1500); }
  }

  // ---------------------------------------------------------- egen data
  let data = null;
  async function loadData() {
    const r = await chrome.runtime.sendMessage({ type: "getData" });
    if (r && r.data) data = r.data;
    return r;
  }
  const own = id => data && (data.candidates || []).find(c => String(c.id) === String(id));

  // Radarns besked (tre strategier, score, pålitlighet) från cards.json
  let cards = null, rset = null, rpop = null, cardsErr = null;
  async function loadCards() {
    const r = await chrome.runtime.sendMessage({ type: "getFile", file: "cards.json" }).catch(e => ({ error: String(e) }));
    if (r && r.data) { cards = r.data; cardsErr = null; } else cardsErr = (r && r.error) || "ingen data";
    const st = await chrome.storage.local.get({ settings: {}, futbinPopular: null });
    rset = self.Radar.withDefaults(st.settings); rpop = st.futbinPopular;
  }
  const SC = { "STRONG BUY": "#22c55e", BUY: "#4ade80", WATCH: "#eab308", "HOLD/WAIT": "#94a3b8", AVOID: "#ef4444" };
  function radarHtml(id) {
    if (!cards) return "";
    const c = cards.cards.find(x => String(x.id) === String(id));
    if (!c) return `<div class="muted" style="margin-bottom:8px">Radar: kortet finns inte i din egen prishistorik.</div>`;
    const { best } = self.Radar.bestFor(c, cards.texts, rset, rpop, cards.regime.state, Date.now());
    const name = { safe: "SAFE FLIP", slow: "SLOW FLIP", rebound: "REBOUND" }[best.key];
    return `<div style="background:#121821;border-radius:10px;padding:8px 10px;margin-bottom:10px">
      <div><b style="color:${SC[best.signal]}">Radar: ${best.signal}</b> <span class="muted">${name} · score ${best.score} · data ${c.rel_label}</span></div>
      <div class="p" style="margin-top:3px">Max köp ${fmt(best.max_buy)} · sälj ${fmt(best.sell)} · netto ${fmt(best.net)}</div>
      <button class="btn" id="dash" data-id="${c.id}">Mer i dashboarden</button></div>`;
  }

  // ---------------------------------------------------------- kortet du tittar på
  function renderCard() {
    const el = root.querySelector("#card"), id = itemId();
    if (!id) { el.hidden = true; return; }
    el.hidden = false;
    const added = readInfo("Added On"), addedMs = added ? Date.parse(added.replace(/,(?=\s\d{4})/, "")) : NaN;
    const sales = readSales();
    const sa = FE.analyseSales(sales);
    const r = FE.verdict({
      current: readCurrent(),
      graph: readGraph(),
      sales: sa,
      listings: readListings(),
      rarity: readInfo("Rarity"),
      addedDaysAgo: Number.isFinite(addedMs) ? (Date.now() - addedMs) / 864e5 : null,
      own: own(id),
      market: data && data.market,
    });
    saveGraphVerdict(id, r, sa);
    const [vt, vc, vb] = V[r.verdict] || V.OKAND;
    const shortHist = cards && cards.history_hours < 24 && /graf/.test(r.basis || "");
    let html = radarHtml(id) + (shortHist ? `<div class="muted" style="margin-bottom:6px">Radarns egen historik är bara ${Math.round(cards.history_hours)} h – grafbeskedet nedan bygger på FUT.GG:s graf och väger tyngst just nu.</div>` : "") + `<div class="verdict" style="background:${vb};border:1px solid ${vc}55">
      <div class="v" style="color:${vc}">${vt}</div><div class="r">${esc(r.reason)}</div></div>`;
    if (r.sell) {
      html += `<div class="nums">
        <div><small>Max köp (snipe)</small><b style="color:#22c55e">${fmt(r.buyMax)}</b></div>
        <div><small>Lista på</small><b>${fmt(r.sell)}</b></div></div>
        <ul class="list">${r.checks.map(c => `<li><span class="m" style="color:${MARK[c.status][1]}">${MARK[c.status][0]}</span>
          <span class="l">${esc(c.label)}</span><span>${esc(c.text)}</span></li>`).join("")}</ul>
        <div class="more">
          <div><span>Snabbsälj</span><b>${fmt(r.quick)}</b></div><div><span>Lazy list</span><b>${fmt(r.lazy)}</b></div>
          <div><span>Netto</span><b style="color:#22c55e">+${fmt(r.net)}</b></div><div><span>ROI</span><b>${String(r.roi).replace(".", ",")} %</b></div>
          <div><span>Break-even</span><b>${fmt(r.breakEven)}</b></div><div><span>Billigast listad</span><b>${fmt(r.cheapest)}</b></div>
        </div>
        <div class="muted" style="margin-top:8px">Grund: ${esc(r.basis)}. Sök på marknaden med maxpris ${fmt(r.sell)} för att se vad som ligger under (videon 5:57).</div>`;
    }
    if (r.verdict === "KOP" || r.verdict === "BEVAKA") html += bidTips(r.buyMax);
    html += `<button class="btn" id="d3">Visa 3 Days-grafen</button>`;
    el.innerHTML = html;
    const b = root.querySelector("#d3"); if (b) b.onclick = clickThreeDays;
    const d = root.querySelector("#dash"); if (d) d.onclick = () => chrome.runtime.sendMessage({ type: "openDashboard", hash: "#card=" + d.dataset.id });
  }

  // Sparar beskedet från sidans graf så att dashboarden kan visa det.
  let lastSaved = "";
  function saveGraphVerdict(id, r, sa) {
    const hasVerdict = r && r.sell && /graf|försälj/.test(r.basis || "");
    if (!hasVerdict && !(sa && sa.count >= 5)) return;
    const key = [id, r && r.verdict, r && r.buyMax, r && r.sell, sa && sa.count, sa && sa.perHour].join(":");
    if (key === lastSaved || !alive()) return;
    lastSaved = key;
    chrome.storage.local.get({ pageVerdicts: {} }).then(({ pageVerdicts }) => {
      const prev = pageVerdicts[id] || {};
      pageVerdicts[id] = Object.assign(prev, { ts: Date.now() },
        hasVerdict ? { verdict: r.verdict, buyMax: r.buyMax, sell: r.sell, net: r.net, roi: r.roi, basis: r.basis, reason: r.reason } : {},
        sa && sa.count >= 5 ? { sph: sa.perHour, salesMedian: sa.median, salesCount: sa.count, sold: sa.prices, soldHours: sa.hours } : {});
      for (const k of Object.keys(pageVerdicts)) if (Date.now() - pageVerdicts[k].ts > 2 * 86400000) delete pageVerdicts[k];
      chrome.storage.local.set({ pageVerdicts });
    });
  }

  // ---------------------------------------------------------- radarns topplista
  function radarRows() {
    if (!cards) return [];
    const now = Date.now();
    return cards.cards.filter(c => c.name).map(c => ({ c, best: self.Radar.bestFor(c, cards.texts, rset, rpop, cards.regime.state, now).best }))
      .sort((x, y) => (self.Radar.SIG_RANK[y.best.signal] - self.Radar.SIG_RANK[x.best.signal]) || (y.best.score - x.best.score));
  }
  async function renderCands() {
    const el = root.querySelector("#cands");
    await loadCards();
    if (!cards) { el.innerHTML = `<h3>Radar</h3><div class="err">${esc(cardsErr)}</div>`; return; }
    const age = Math.round((Date.now() / 1000 - cards.last_snapshot) / 60);
    const list = radarRows().filter(r => self.Radar.SIG_RANK[r.best.signal] >= self.Radar.SIG_RANK.WATCH).slice(0, 10);
    el.innerHTML = `<h3>Radar · ${esc(cards.regime.state)} · data ${age} min · historik ${fmt(cards.history_hours)} h</h3>` +
      (list.length ? list.map(({ c, best }) => `<div class="row"><div><a href="${esc(c.url || "#")}#prices">${esc(c.name)} ${esc(c.rating)}</a>
        <div class="p">${fmt(c.price)} · max köp ${fmt(best.max_buy)} · sälj ${fmt(best.sell)} · score ${best.score}</div></div>
        <span class="badge" style="color:${SC[best.signal]};background:#1e293b">${best.signal}</span></div>`).join("")
        : `<div class="muted">Inga kort når WATCH eller bättre just nu. Att inte köpa är också ett svar.</div>`) +
      `<button class="btn" id="dash2">Öppna dashboard</button>`;
    root.querySelector("#dash2").onclick = () => chrome.runtime.sendMessage({ type: "openDashboard" });
  }

  // ---------------------------------------------------------- etiketter på Momentum-sidan
  let tagMap = null;
  function markTiles() {
    if (!cards) return;
    if (!tagMap) tagMap = new Map(radarRows().map(r => [String(r.c.id), r.best]));
    for (const a of document.querySelectorAll('a[href*="/players/"]')) {
      const m = a.getAttribute("href").match(/\/27-(\d+)\//); if (!m) continue;
      const b = tagMap.get(m[1]); if (!b || a.querySelector(".fe-tag")) continue;
      const tag = document.createElement("span");
      tag.className = "fe-tag";
      tag.textContent = b.signal + " " + b.score;
      tag.style.cssText = `position:absolute;top:4px;left:4px;z-index:5;font:800 10px/1 sans-serif;padding:3px 5px;border-radius:5px;color:${SC[b.signal]};background:#0b0f14;border:1px solid ${SC[b.signal]}66;pointer-events:none`;
      if (getComputedStyle(a).position === "static") a.style.position = "relative";
      a.appendChild(tag);
    }
  }

  async function refresh() { await Promise.all([renderCands(), loadData()]); tagMap = null; renderCard(); markTiles(); }

  // fut.gg byter sida utan omladdning: följ adressen, läs om när innehållet laddats
  let lastPath = location.pathname;
  chrome.storage.sync.get({ autoOpen: true }).then(({ autoOpen }) => {
    Promise.all([loadData(), loadCards()]).then(markTiles);
    if (autoOpen && itemId()) toggle(true);
  });
  const timer = setInterval(() => {
    if (!alive()) { clearInterval(timer); host.remove(); return; }
    if (location.pathname !== lastPath) {
      lastPath = location.pathname;
      if (isOpen()) refresh(); else markTiles();
      chrome.storage.sync.get({ autoOpen: true }).then(({ autoOpen }) => { if (autoOpen && itemId() && !isOpen()) toggle(true); });
    } else {
      if (isOpen() && itemId()) renderCard();
      markTiles();
    }
  }, 2000);
})();
