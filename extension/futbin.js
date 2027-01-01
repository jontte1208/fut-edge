// FC27 Trading Radar på futbin.com.
// Läser BARA det som redan visas på sidan du själv har öppnat (Popular, Market,
// spelarsidor) och sparar det lokalt i din Chrome. Gör inga egna anrop mot
// FUTBIN, klickar inte åt dig och läser inget du inte ser.
(() => {
  // Efter en uppdatering av tillägget slutar gamla flikar prata med det: stäng av tyst.
  const alive = () => { try { return !!(chrome.runtime && chrome.runtime.id); } catch (e) { return false; } };
  const R = self.Radar, M = self.RadarMethods, Store = self.RadarStore, FE = self.FutEdge, F = self.RadarFlips, { esc } = F;
  const fmt = n => (n == null || Number.isNaN(n) ? "–" : Math.round(n).toLocaleString("en-US"));
  const VERDICT = { KOP: ["GOOD BUY", "#22c55e"], BEVAKA: ["WATCH", "#eab308"], AVSTA: ["AVOID", "#ef4444"] };   // samma ord som på FUT.GG

  const P = self.FutbinParse;
  const page = () => P.pageType(location.pathname);
  const readPopular = () => P.readPopular(document, location.origin);
  const readMarket = () => P.readMarket(document, location.origin);
  const readPlayer = () => P.readPlayer(document, location);
  const readSalesPage = () => P.readSalesPage(document, location);

  // ---------------------------------------------------------- panel
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;z-index:2147483646;right:16px;bottom:16px";
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<style>
    *{box-sizing:border-box;font-family:-apple-system,Segoe UI,Roboto,sans-serif}
    .fab{width:54px;height:54px;border-radius:50%;border:2px solid #1f2833;background:#0b0f14;color:#22c55e;font-weight:800;cursor:pointer;box-shadow:0 6px 20px rgba(0,0,0,.5);font-size:13px}
    .panel{display:none;position:fixed;right:16px;bottom:82px;width:380px;max-height:78vh;overflow:auto;color-scheme:dark;background:#0b0f14;color:#e6edf3;border:1px solid #1f2833;border-radius:16px;box-shadow:0 12px 40px rgba(0,0,0,.6);font-size:13px}
    .panel.open{display:block}
    .hd{display:flex;justify-content:space-between;align-items:center;padding:10px 14px;border-bottom:1px solid #1f2833;position:sticky;top:0;background:#0b0f14}
    .hd b span{color:#22c55e}.x{background:none;border:0;color:#8b98a5;font-size:20px;cursor:pointer}
    section{padding:12px 14px;border-bottom:1px solid #1f2833}
    .sig{font-size:22px;font-weight:900}
    .nums{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:10px 0}
    .nums div{background:#121821;border-radius:10px;padding:8px 10px;cursor:pointer}
    .nums small{display:block;color:#8b98a5;font-size:11px}.nums b{font-size:19px;font-variant-numeric:tabular-nums}
    .kv{display:flex;justify-content:space-between;padding:3px 0;border-bottom:1px dashed #1f2833}.kv span:first-child{color:#8b98a5}
    ul{margin:6px 0 0;padding-left:16px;color:#cbd5e1}
    .muted{color:#8b98a5}.warn{color:#fbbf24}.err{color:#fecaca}
    .btn{background:#121821;border:1px solid #1f2833;color:#e6edf3;border-radius:8px;padding:6px 10px;cursor:pointer;font-size:12px;margin:6px 6px 0 0}
    .row{display:flex;justify-content:space-between;gap:8px;padding:5px 0;border-bottom:1px solid #121821}
    .row a{color:#e6edf3;text-decoration:none;font-weight:600}
    .row>div{min-width:0}.row>span{flex:none}
    .b{font-weight:800;font-size:11px;padding:2px 6px;border-radius:6px;background:#1e293b}${F.CSS}
  </style>
  <button class="fab" title="FC27 Trading Radar">RADAR</button>
  <div class="panel"><div class="hd"><b>FC27 <span>Radar</span></b><span><button class="btn" id="dashTop" style="margin:0 6px 0 0">Dashboard</button><button class="x">×</button></span></div><div id="body"></div><section id="flips"></section></div>`;
  document.documentElement.appendChild(host);
  const panel = root.querySelector(".panel"), body = root.getElementById("body"), flipsBox = root.getElementById("flips");
  const toggle = f => { panel.classList.toggle("open", f); if (panel.classList.contains("open")) run(true); };
  root.querySelector(".fab").onclick = () => toggle();
  root.querySelector(".x").onclick = () => toggle(false);
  root.querySelector("#dashTop").onclick = () => chrome.runtime.sendMessage({ type: "openDashboard" });
  chrome.runtime.onMessage.addListener(m => { if (m.type === "toggle") toggle(); });
  const copy = v => navigator.clipboard.writeText(String(v)).catch(() => {});

  async function cards() {
    try {
      const d = await self.RadarFetch("cards.json");
      const live = await R.liveOrNull(chrome.runtime.sendMessage({ type: "getLive", ids: d.cards.map(c => c.id) }));
      return R.withLivePrices(d, live);
    } catch (e) { return { error: e.message }; }
  }

  // Samma underlag och livepriser som listan på FUT.GG.
  async function savedInput(d) {
    const saved = Object.fromEntries(await Promise.all(Object.entries(R.SAVED).map(async ([key, empty]) => [key, await Store.get(key, empty)])));
    return R.adviceInput(d, saved, Date.now());
  }
  // Ger beskedet för ett kort.
  async function adviser(d) {
    const { s, positions, opts } = await savedInput(d);
    return c => M.adviceWithMethods(R.cardAdvice(c, s, positions, opts), c, s, positions, opts);
  }
  const soldText = a => `${String(+a.listSold.toFixed(1))}/h${a.listShare == null ? "" : ` · ${Math.round(a.listShare * 100)}% sold`}`;
  function adviceHtml(a, tooFew) {
    const [label, color] = VERDICT[a.verdict];
    return `<div class="sig" style="color:${color}">${label}</div><div>${esc(a.reason)}</div>
      ${a.buyMax ? `<div class="nums"><div data-c="${a.buyMax}"><small>BUY ≤ (click = copy)</small><b>${fmt(a.buyMax)}</b></div><div data-c="${a.sell}"><small>LIST AT</small><b>${fmt(a.sell)}</b></div></div>
      <div class="kv"><span>Net after tax</span><span>${fmt(a.net)}</span></div>` : ""}
      <div class="kv"><span>Price now</span><span>${fmt(a.price)}</span></div>
      ${a.hits == null || a.verdict === "KOP" ? "" : `<div class="kv"><span>Buy Now sales at the buy limit</span><span>${String(+a.hits.toFixed(1))}/h</span></div>`}
      ${!a.buyMax ? "" : a.listSold == null ? `<div class="muted" style="margin-top:6px">${tooFew ? "Too few auctions in the last 3 hours, so the list price can’t be checked." : "Open the Market tab before you buy to check the list price against real sales."}</div>`
      : `<div class="kv"><span>Sold at the list price</span><span>${soldText(a)}</span></div>`}`;
  }

  // ---------------------------------------------------------- sidor
  // Kopplar kort-id till kortets sida på FUTBIN. Holo-versioner saknar kort-id här och sparas aldrig på originalet.
  const saveIds = items => oneAtATime(async () => {
    const found = items.filter(it => it.eaId && it.futbinId).map(it => [it.eaId, { url: it.url, futbinId: it.futbinId }]);
    if (found.length) await Store.set("futbinIds", { ...await Store.get("futbinIds", {}), ...Object.fromEntries(found) });
  });
  // Flikar som läser samtidigt ska inte skriva över varandras kort.
  const oneAtATime = save => navigator.locks.request("fc27-radar", save);
  // När just den här tabellen lästes första gången. En gammal flik ska inte göra gamla försäljningar färska.
  let table = { key: null, ts: 0 };
  function tableReadAt() {
    const key = location.pathname + [...document.querySelectorAll("table.auctions-table")].map(t => t.textContent).join("");
    if (key !== table.key) table = { key, ts: Date.now() };
    return table.ts;
  }
  // Samma sak för priset på kortets sida.
  let priced = { key: null, ts: 0 };
  function priceReadAt(p) {
    const key = [location.pathname, p.price, p.updatedMin].join();
    if (key !== priced.key) priced = { key, ts: Date.now() };
    return priced.ts;
  }
  // Försäljningarna på sidan, sparade för Lazy och Pass. null = sidan visar inga eller för få.
  const SALES_KEEP_MS = 12 * 3600000;
  async function saveSales(eaId) {
    const readAt = tableReadAt(), record = eaId ? R.futbinSales(P.readSales(document, readAt), FE.analyseSales, readAt) : null;
    if (!record) return null;
    await oneAtATime(async () => {
      const saved = await Store.get("futbinSales", {});
      if (saved[eaId] && saved[eaId].salesTs > readAt) return;
      const kept = Object.entries(saved).filter(([, r]) => Date.now() - r.salesTs < SALES_KEEP_MS);
      await Store.set("futbinSales", { ...Object.fromEntries(kept), [eaId]: record });
    });
    return record;
  }
  const HOLO_NOTE = "This is the holo version. It has its own price and is not in Lazy or Session. Open the original card.";

  // Ett kort per rad med beskedet, köpbara först.
  const byVerdict = (x, y) => Object.keys(VERDICT).indexOf(x.a.verdict) - Object.keys(VERDICT).indexOf(y.a.verdict);
  const tagHtml = a => `<span>${a.buyMax ? `≤ ${fmt(a.buyMax)} ` : ""}<span class="b" style="color:${VERDICT[a.verdict][1]}">${VERDICT[a.verdict][0]}</span></span>`;

  // loading: korten på väg in (cards), null när panelen är stängd.
  async function onPopular(loading) {
    const items = readPopular();
    if (items.length) await Store.set("futbinPopular", { ts: Date.now(), items });
    await saveIds(items);
    if (!loading) return;
    const d = await loading;
    let html = `<section><b>${items.length} popular cards read</b><div class="muted">${items.filter(i => i.eaId).length} matched exactly by card ID. Popularity now counts in the Trading Score for 24 h.</div></section>`;
    if (d.error) html += `<section class="err">${esc(d.error)}</section>`;
    else {
      const advise = await adviser(d);
      const rows = items.map(it => {
        const c = d.cards.find(x => String(x.id) === String(it.eaId));
        return c ? { it, a: advise({ ...c, name: c.name || it.name }) } : null;
      }).filter(Boolean).sort((x, y) => byVerdict(x, y) || x.it.rank - y.it.rank);
      html += `<section><div class="muted" style="margin-bottom:6px">Popular cards according to the radar</div>${rows.slice(0, 12).map(({ it, a }) =>
        `<div class="row"><a href="${esc(it.url)}">#${it.rank} ${esc(it.name)} ${it.rating || ""}</a>${tagHtml(a)}</div>`).join("") || '<div class="muted">None of these cards are in your history yet.</div>'}</section>`;
    }
    body.innerHTML = html + `<section><button class="btn" id="dash">Open dashboard</button></section>`;
    root.getElementById("dash").onclick = () => chrome.runtime.sendMessage({ type: "openDashboard", hash: "#popular" });
  }

  // Korten i Top Losers, 24 och 4 timmar i samma lista. Kort som finns i båda får en rad med båda fallen.
  function fallen(m) {
    const last4h = new Map(m.losers4h.map(it => [it.futbinId, it.pct])), day = new Set(m.losers.map(it => it.futbinId));
    return [...m.losers.map(it => ({ ...it, pct4h: last4h.get(it.futbinId) ?? null })),
      ...m.losers4h.filter(it => !day.has(it.futbinId)).map(it => ({ ...it, pct: null, pct4h: it.pct }))];
  }
  const fallText = it => [[it.pct, 24], [it.pct4h, 4]].filter(([p]) => p != null).map(([p, h]) => `${String(p).replace("-", "−")}% in ${h} h`).join(", ");
  async function losersHtml(m, loading) {
    const d = await loading, items = fallen(m);
    if (d.error || !items.length) return items.length ? "" : '<section class="muted">Found no cards in Top Losers on the page.</section>';
    const advise = await adviser(d), byId = new Map(d.cards.map(c => [String(c.id), c]));
    const known = items.map(it => ({ it, c: byId.get(String(it.eaId)) }));
    const rows = known.filter(r => r.c).map(({ it, c }) => ({ it, a: advise({ ...c, name: c.name || it.name }) })).sort(byVerdict);
    const row = (it, text, tag) => `<div class="row"><div><a href="${esc(it.url)}">${esc(it.name)} ${it.rating || ""}</a><div class="muted">${esc([fallText(it), text].filter(Boolean).join(". "))}</div></div>${tag}</div>`;
    return `<section><h3>Top Losers · ${R.cardCount(items.length)}, console</h3>
      ${rows.map(({ it, a }) => row(it, `Now ${fmt(a.price)}. ${a.reason}`, tagHtml(a))).join("")}
      ${known.filter(r => !r.c).map(({ it }) => row(it, it.holo ? "The holo version has its own price." : "Not in your price history.", '<span class="b muted">NO DATA</span>')).join("")}</section>`;
  }

  async function onMarket(loading) {
    const m = readMarket();
    if (m.indices.length) await Store.set("futbinMarket", Object.assign({ ts: Date.now() }, m));
    await saveIds([...m.gainers, ...m.losers, ...m.losers4h]);
    if (!loading) return;
    const i100 = m.indices.find(x => x.name === "Index 100");
    body.innerHTML = `<section><b>Market index saved</b><div class="muted">Used in the market status for ${R.DEFAULT_SETTINGS.indexMaxAgeH} h.</div>
      ${m.indices.map(x => `<div class="kv"><span>${esc(x.name)}</span><span style="color:${x.change < 0 ? "#f87171" : "#4ade80"}">${x.last} (${x.change > 0 ? "+" : ""}${x.change}%)</span></div>`).join("") || '<div class="err">Found no index on the page.</div>'}
      ${i100 && i100.change <= -5 ? '<div class="warn" style="margin-top:6px">Index 100 is falling hard – the radar pauses buy signals.</div>' : ""}</section>
      ${await losersHtml(m, loading)}
      <section><button class="btn" id="dash">Open dashboard</button></section>`;
    root.getElementById("dash").onclick = () => chrome.runtime.sendMessage({ type: "openDashboard", hash: "#popular" });
  }

  async function onPlayer(loading) {
    const p = readPlayer();
    let tooFew = false;
    if (p.eaId) {
      await saveIds([p]);
      tooFew = !await saveSales(p.eaId) && !!document.querySelector("table.auctions-table");
      const seen = await Store.get("futbinPrices", {});
      seen[p.eaId] = { price: p.price, lowest: p.lowest, ts: priceReadAt(p), updatedMin: p.updatedMin, platform: p.platform };
      await Store.set("futbinPrices", seen);
    }
    if (!loading) return;
    let html = `<section><b>${esc(p.name || "Player")} ${p.rating || ""}</b> <span class="muted">${esc(p.version || "")}</span>`;
    if (p.platform === "pc") html += `<div class="warn">The page shows PC prices. Switch to PlayStation/Xbox on FUTBIN – the radar uses console prices.</div>`;
    if (p.holo) html += `<div class="warn">${HOLO_NOTE}</div>`;
    else if (!p.eaId) html += `<div class="err">Could not read the card ID on the page – can’t match the card safely.</div>`;
    html += `</section>`;
    const d = p.eaId ? await loading : null;
    const c = d && !d.error ? d.cards.find(x => String(x.id) === String(p.eaId)) : null;
    if (d && d.error) html += `<section class="err">${esc(d.error)}</section>`;
    else if (p.eaId && !c) html += `<section class="muted">The card is not in your own price history (tracked from 2,000 coins). The radar gives no verdict without its own data.</section>`;
    if (c) {
      const advice = (await adviser(d))({ ...c, name: c.name || p.name });
      html += `<section>${adviceHtml(advice, tooFew)}
        <button class="btn" id="watch">Watch</button><button class="btn" id="dash">Dashboard</button></section>`;
      body.innerHTML = html;
      root.querySelectorAll("[data-c]").forEach(el => el.onclick = () => copy(el.dataset.c));
      root.getElementById("watch").onclick = async () => {
        const w = await Store.get("watchlist", []);
        if (!w.some(x => String(x.eaId) === String(c.id))) w.push({ eaId: c.id, name: c.name || p.name, target: advice.buyMax || null, added: Date.now() });
        await Store.set("watchlist", w);
        root.getElementById("watch").textContent = "Watching ✓";
      };
      root.getElementById("dash").onclick = () => chrome.runtime.sendMessage({ type: "openDashboard", hash: "#card=" + c.id });
      return;
    }
    body.innerHTML = html;
  }

  // Sidan Sales: försäljningarna på sidan, och samma besked som på kortets sida.
  async function onSales(loading) {
    const p = readSalesPage(), record = p.platform === "pc" ? null : await saveSales(p.eaId);
    if (p.eaId) await saveIds([{ ...p, url: `${location.origin}/27/player/${p.futbinId}` }]);
    if (!loading) return;
    const why = p.platform === "pc" ? "The page shows PC sales. Switch to Shared Market (console)." : p.holo ? HOLO_NOTE
      : !p.eaId ? "Could not read the card ID on the page." : !record ? "Too few auctions in the last 3 hours to say anything." : null;
    const head = `<section><b>${esc(p.name)}</b>`;
    if (why) { body.innerHTML = `${head}<div class="warn">${esc(why)}</div></section>`; return; }
    const d = await loading, c = d.error ? null : d.cards.find(x => String(x.id) === String(p.eaId));
    body.innerHTML = `${head} <span class="muted">last ${fmt(Math.round(record.soldHours * 60))} min</span>
      <div class="kv"><span>Sold</span><span>${record.salesCount} (${String(record.sph)}/h)</span></div>
      <div class="kv"><span>Unsold</span><span>${record.unsold.length}</span></div>
      <div class="kv"><span>Sells up to</span><span>${record.ceiling ? fmt(R.roundDown(record.ceiling)) : "sells too rarely"}</span></div></section>
      <section>${d.error ? `<div class="err">${esc(d.error)}</div>` : c ? adviceHtml((await adviser(d))({ ...c, name: c.name || p.name }))
      : '<div class="muted">The card is not in your own price history.</div>'}</section>`;
    root.querySelectorAll("[data-c]").forEach(el => el.onclick = () => copy(el.dataset.c));
  }

  // Samma kort och priser som i listan på FUT.GG. Länken går till kortets försäljningar på FUTBIN, eller till en sökning när sidan är okänd.
  async function renderFlips(d) {
    const saved = d.error ? null : await savedInput(d), ids = await Store.get("futbinIds", {});
    const href = c => (ids[c.id] ? R.futbinSalesUrl(ids[c.id].futbinId) : `https://www.futbin.com/players?search=${encodeURIComponent(c.name)}`);
    flipsBox.innerHTML = F.listHtml(d, saved && R.topFlips(d.cards, saved.s, saved.positions, saved.opts), href, "Open the card before you buy to check the latest sales");
  }

  const DATA_MAX_MS = 60000;
  let lastPath = null, drawnAt = 0, runs = 0;
  // quiet: panelen är redan ritad och läses om på plats.
  async function run(render, quiet) {
    const t = page(), loading = render ? cards() : null;
    const mine = render ? ++runs : null;
    if (render) {
      drawnAt = Date.now();
      // Kortet du tittar på först, annars listan först.
      if (t === "player" || t === "sales") body.after(flipsBox); else body.before(flipsBox);
      if (!quiet) { body.innerHTML = t ? '<section class="muted">Reading the page…</section>' : ""; flipsBox.innerHTML = '<h3>Best flip now</h3><div class="muted">Loading…</div>'; }
    }
    try {
      if (t === "popular") await onPopular(loading);
      if (t === "market") await onMarket(loading);
      if (t === "player") await onPlayer(loading);
      if (t === "sales") await onSales(loading);
    } catch (e) {
      if (render) body.innerHTML = `<section class="err">Could not read the page: ${esc(e.message)}</section>`;
    }
    if (mine === runs) await renderFlips(await loading);      // sist, så att det sidan just sparade räknas med
  }
  // FUTBIN laddar innehåll efter hand: läs efter en stund och vid sidbyte. En öppen panel läses om varje minut, för beskeden beror på hur gamla säljen är.
  const isOpen = () => panel.classList.contains("open");
  const timer = setInterval(() => {
    if (!alive()) { clearInterval(timer); host.remove(); return; }
    if (location.pathname !== lastPath) {
      lastPath = location.pathname;
      setTimeout(() => run(isOpen()), 2500);
    } else if (isOpen() && !document.hidden && Date.now() - drawnAt > DATA_MAX_MS) run(true, true);
  }, 1000);
})();
