// FC27 Trading Radar på futbin.com.
// Läser BARA det som redan visas på sidan du själv har öppnat (Popular, Market,
// spelarsidor) och sparar det lokalt i din Chrome. Gör inga egna anrop mot
// FUTBIN, klickar inte åt dig och läser inget du inte ser.
(() => {
  // Efter en uppdatering av tillägget slutar gamla flikar prata med det: stäng av tyst.
  const alive = () => { try { return !!(chrome.runtime && chrome.runtime.id); } catch (e) { return false; } };
  const R = self.Radar, Store = self.RadarStore, FE = self.FutEdge;
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = n => (n == null || Number.isNaN(n) ? "–" : Math.round(n).toLocaleString("sv-SE"));
  const SIGC = { "STRONG BUY": "#22c55e", BUY: "#4ade80", WATCH: "#eab308", "HOLD/WAIT": "#94a3b8", AVOID: "#ef4444" };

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
    .panel{display:none;position:fixed;right:16px;bottom:82px;width:380px;max-height:78vh;overflow:auto;background:#0b0f14;color:#e6edf3;border:1px solid #1f2833;border-radius:16px;box-shadow:0 12px 40px rgba(0,0,0,.6);font-size:13px}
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
    .b{font-weight:800;font-size:11px;padding:2px 6px;border-radius:6px;background:#1e293b}
  </style>
  <button class="fab" title="FC27 Trading Radar">RADAR</button>
  <div class="panel"><div class="hd"><b>FC27 <span>Radar</span></b><span><button class="btn" id="dashTop" style="margin:0 6px 0 0">Dashboard</button><button class="x">×</button></span></div><div id="body"></div></div>`;
  document.documentElement.appendChild(host);
  const panel = root.querySelector(".panel"), body = root.getElementById("body");
  const toggle = f => { panel.classList.toggle("open", f); if (panel.classList.contains("open")) run(true); };
  root.querySelector(".fab").onclick = () => toggle();
  root.querySelector(".x").onclick = () => toggle(false);
  root.querySelector("#dashTop").onclick = () => chrome.runtime.sendMessage({ type: "openDashboard" });
  chrome.runtime.onMessage.addListener(m => { if (m.type === "toggle") toggle(); });
  const copy = v => navigator.clipboard.writeText(String(v)).catch(() => {});

  async function cards() {
    try { return await self.RadarFetch("cards.json"); } catch (e) { return { error: e.message }; }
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
  const HOLO_NOTE = "Det här är holo-versionen. Den har eget pris och finns inte i Lazy eller Pass. Öppna originalkortet.";

  async function onPopular(render) {
    const items = readPopular();
    if (items.length) await Store.set("futbinPopular", { ts: Date.now(), items });
    await saveIds(items);
    if (!render) return;
    const d = await cards();
    const s = R.withDefaults(await Store.get("settings", {}));
    let html = `<section><b>${items.length} populära kort lästa</b><div class="muted">${items.filter(i => i.eaId).length} matchade exakt via kort-id. Popularitet används nu i Trading Score i 24 h.</div></section>`;
    if (d.error) html += `<section class="err">${esc(d.error)}</section>`;
    else {
      const pop = { ts: Date.now(), items };
      const rows = items.map(it => {
        const c = d.cards.find(x => String(x.id) === String(it.eaId));
        if (!c) return null;
        const { best } = R.bestFor(c, d.texts, s, pop, d.regime.state, Date.now());
        return { it, c, best };
      }).filter(Boolean).sort((a, b) => (R.SIG_RANK[b.best.signal] - R.SIG_RANK[a.best.signal]) || b.best.score - a.best.score);
      html += `<section><div class="muted" style="margin-bottom:6px">Populära kort enligt radarn</div>${rows.slice(0, 12).map(({ it, best }) =>
        `<div class="row"><a href="${esc(it.url)}">#${it.rank} ${esc(it.name)} ${it.rating || ""}</a><span><span class="b" style="color:${SIGC[best.signal]}">${best.signal}</span> ${best.score}</span></div>`).join("") || '<div class="muted">Inga av korten finns i din historik ännu.</div>'}</section>`;
    }
    body.innerHTML = html + `<section><button class="btn" id="dash">Öppna dashboard</button></section>`;
    root.getElementById("dash").onclick = () => chrome.runtime.sendMessage({ type: "openDashboard", hash: "#popular" });
  }

  async function onMarket(render) {
    const m = readMarket();
    if (m.indices.length) await Store.set("futbinMarket", Object.assign({ ts: Date.now() }, m));
    if (!render) return;
    const i100 = m.indices.find(x => x.name === "Index 100");
    body.innerHTML = `<section><b>Marknadsindex sparat</b><div class="muted">Används i marknadsläget i ${R.DEFAULT_SETTINGS.indexMaxAgeH} h.</div>
      ${m.indices.map(x => `<div class="kv"><span>${esc(x.name)}</span><span style="color:${x.change < 0 ? "#f87171" : "#4ade80"}">${x.last} (${x.change > 0 ? "+" : ""}${x.change} %)</span></div>`).join("") || '<div class="err">Hittade inga index på sidan.</div>'}
      ${i100 && i100.change <= -5 ? '<div class="warn" style="margin-top:6px">Index 100 faller kraftigt – radarn pausar köpsignaler.</div>' : ""}
      <div class="muted" style="margin-top:6px">${m.gainers.length} vinnare och ${m.losers.length} förlorare lästa.</div></section>
      <section><button class="btn" id="dash">Öppna dashboard</button></section>`;
    root.getElementById("dash").onclick = () => chrome.runtime.sendMessage({ type: "openDashboard", hash: "#market" });
  }

  async function onPlayer(render) {
    const p = readPlayer();
    if (p.eaId) {
      await saveIds([p]);
      await saveSales(p.eaId);
      const seen = await Store.get("futbinPrices", {});
      seen[p.eaId] = { price: p.price, lowest: p.lowest, ts: Date.now(), updatedMin: p.updatedMin, platform: p.platform };
      await Store.set("futbinPrices", seen);
    }
    if (!render) return;
    let html = `<section><b>${esc(p.name || "Spelare")} ${p.rating || ""}</b> <span class="muted">${esc(p.version || "")}</span>`;
    if (p.platform === "pc") html += `<div class="warn">Sidan visar PC-priser. Byt till PlayStation/Xbox på FUTBIN – radarn räknar på konsol.</div>`;
    if (p.holo) html += `<div class="warn">${HOLO_NOTE}</div>`;
    else if (!p.eaId) html += `<div class="err">Kunde inte läsa kortets id på sidan – kan inte matcha kortet säkert.</div>`;
    html += `</section>`;
    const d = p.eaId ? await cards() : null;
    const c = d && !d.error ? d.cards.find(x => String(x.id) === String(p.eaId)) : null;
    if (d && d.error) html += `<section class="err">${esc(d.error)}</section>`;
    else if (p.eaId && !c) html += `<section class="muted">Kortet finns inte i din egen prishistorik (spåras från 2 000 coins). Radarn ger inget besked utan egen data.</section>`;
    if (c) {
      const s = R.withDefaults(await Store.get("settings", {}));
      const pop = await Store.get("futbinPopular", null);
      const { best, popRank } = R.bestFor(c, d.texts, s, pop, d.regime.state, Date.now());
      const fb = p.price;
      const diff = fb && c.price ? (fb / c.price - 1) * 100 : null;
      html += `<section><div class="sig" style="color:${SIGC[best.signal]}">${best.signal}</div>
        <div class="muted">${{ safe: "SAFE FLIP", slow: "SLOW FLIP", rebound: "REBOUND FLIP" }[best.key]} · score ${best.score} · data ${c.rel_label}${popRank ? ` · populär #${popRank}` : ""}</div>
        <div class="nums"><div data-c="${best.max_buy}"><small>MAX KÖP (klicka = kopiera)</small><b>${fmt(best.max_buy)}</b></div>
        <div data-c="${best.sell}"><small>SÄLJ FÖR</small><b>${fmt(best.sell)}</b></div></div>
        <div class="kv"><span>Netto / ROI</span><span>${fmt(best.net)} · ${best.roi ?? "–"} %</span></div>
        <div class="kv"><span>Pris FUT.GG (radarns mätning)</span><span>${fmt(c.price)} <span class="muted">mätt ${c.age_min} min sedan</span></span></div>
        <div class="kv"><span>Pris FUTBIN (sidan)</span><span>${fmt(fb)} ${p.updatedMin != null ? `<span class="muted">${p.updatedMin} min sedan</span>` : ""}</span></div>
        ${diff != null && Math.abs(diff) >= 3 ? `<div class="warn">FUTBIN och FUT.GG skiljer ${diff > 0 ? "+" : ""}${diff.toFixed(1)} %. FUTBIN:s pris är oftast färskast – ${diff > 0 ? "kortet har troligen stigit sedan mätningen" : "kortet har troligen fallit sedan mätningen"}. Kontrollera på konsolen.</div>` : ""}
        ${fb && best.max_buy && fb <= best.max_buy ? `<div style="color:#4ade80">FUTBIN:s lägsta BIN ligger på eller under max köp.</div>` : ""}
        ${snipeBox(fb, c, s)}
        ${(best.capsText.concat(best.reasonsText)).length ? `<ul>${best.capsText.concat(best.reasonsText).map(r => `<li>${esc(r)}</li>`).join("")}</ul>` : ""}
        <button class="btn" id="watch">Bevaka</button><button class="btn" id="dash">Dashboard</button></section>`;
      body.innerHTML = html;
      root.querySelectorAll("[data-c]").forEach(el => el.onclick = () => copy(el.dataset.c));
      root.getElementById("watch").onclick = async () => {
        const w = await Store.get("watchlist", []);
        if (!w.some(x => String(x.eaId) === String(c.id))) w.push({ eaId: c.id, name: c.name || p.name, target: best.max_buy || null, added: Date.now() });
        await Store.set("watchlist", w);
        root.getElementById("watch").textContent = "Bevakas ✓";
      };
      root.getElementById("dash").onclick = () => chrome.runtime.sendMessage({ type: "openDashboard", hash: "#card=" + c.id });
      return;
    }
    if (p.price && p.platform !== "pc") html += snipeBox(p.price, null, R.withDefaults(await Store.get("settings", {})));
    body.innerHTML = html;
    root.querySelectorAll("[data-c]").forEach(el => el.onclick = () => copy(el.dataset.c));
  }

  // Sidan Sales: samma köp- och listpris som i Lazy, kollat mot försäljningarna på sidan.
  async function onSales(render) {
    const p = readSalesPage(), record = p.platform === "pc" ? null : await saveSales(p.eaId);
    if (p.eaId) await saveIds([{ ...p, url: `${location.origin}/27/player/${p.futbinId}` }]);
    if (!render) return;
    const why = p.platform === "pc" ? "Sidan visar PC-försäljningar. Byt till Shared Market (konsol)." : p.holo ? HOLO_NOTE
      : !p.eaId ? "Kunde inte läsa kortets id på sidan." : !record ? "För få auktioner senaste 3 timmarna för att säga något." : null;
    const head = `<section><b>${esc(p.name)}</b>`;
    if (why) { body.innerHTML = `${head}<div class="warn">${esc(why)}</div></section>`; return; }
    const d = await cards(), c = d.error ? null : d.cards.find(x => String(x.id) === String(p.eaId));
    const s = R.withDefaults(await Store.get("settings", {}));
    const stale = !!c && (Date.now() / 1000 - d.last_snapshot) / 60 > s.staleMinutes;
    const plan = c && R.lazyPlan(c, c.price, s, { regime: d.regime.state, events: d.events, stale, sellCap: record.ceiling });
    const share = plan && R.soldShare(record.bin, record.unsold, plan.sell);
    body.innerHTML = `${head} <span class="muted">senaste ${fmt(Math.round(record.soldHours * 60))} min</span>
      <div class="kv"><span>Sålda</span><span>${record.salesCount} (${String(record.sph).replace(".", ",")}/h)</span></div>
      <div class="kv"><span>Osålda</span><span>${record.unsold.length}</span></div>
      <div class="kv"><span>Säljs upp till</span><span>${record.ceiling ? fmt(R.roundDown(record.ceiling)) : "säljs för sällan"}</span></div></section>
      <section>${d.error ? `<div class="err">${esc(d.error)}</div>` : plan ? `<b>Lazy</b><div class="nums"><div data-c="${plan.buyMax}"><small>KÖP ≤ (kopiera)</small><b>${fmt(plan.buyMax)}</b></div><div data-c="${plan.sell}"><small>LISTA PÅ</small><b>${fmt(plan.sell)}</b></div></div>
        <div class="kv"><span>Netto</span><span>${fmt(plan.net)}</span></div>${share == null ? "" : `<div class="kv"><span>Andel som säljs för listpriset</span><span>${Math.round(share * 100)} %</span></div>`}`
      : `<div class="muted">${stale ? "Priserna är för gamla. Vänta på en ny mätning innan du köper." : "Kortet är inget köp i Lazy just nu."}</div>`}</section>`;
    root.querySelectorAll("[data-c]").forEach(el => el.onclick = () => copy(el.dataset.c));
  }

  // Snipe på FUTBIN-priset du ser just nu (marknad + påslag, aldrig över kortets p90).
  function snipeBox(price, c, s) {
    if (!price) return "";
    const k = R.snipeCalc(price, c, Object.assign({}, s, { bidSellMode: "markup" }));
    if (!k) return `<div class="muted" style="margin-top:6px">Snipe på ${fmt(price)}: ger inte minst ${fmt(s.bidMinNet)} netto.</div>`;
    return `<div style="margin-top:8px;padding-top:8px;border-top:1px solid #2a3340"><b>Snipe på FUTBIN-priset ${fmt(price)}</b>
      <div class="nums"><div data-c="${k.maxSnipe}"><small>SNIPA ≤ (kopiera)</small><b>${fmt(k.maxSnipe)}</b></div><div data-c="${k.sell}"><small>LISTA PÅ</small><b>${fmt(k.sell)}</b></div></div>
      <div class="kv"><span>Maxbud</span><span>${fmt(k.maxBid)}</span></div>
      <div class="kv"><span>Netto snipe / bud</span><span>${fmt(k.net)} / ${fmt(k.netBid)}</span></div></div>`;
  }

  let lastPath = null;
  async function run(render) {
    const t = page();
    host.style.display = t ? "" : "none";
    if (!t) return;
    if (render) body.innerHTML = '<section class="muted">Läser sidan…</section>';
    try {
      if (t === "popular") await onPopular(render);
      if (t === "market") await onMarket(render);
      if (t === "player") await onPlayer(render);
      if (t === "sales") await onSales(render);
    } catch (e) {
      if (render) body.innerHTML = `<section class="err">Kunde inte läsa sidan: ${esc(e.message)}</section>`;
    }
  }
  // FUTBIN laddar innehåll efter hand: läs efter en stund och vid sidbyte.
  const timer = setInterval(() => {
    if (!alive()) { clearInterval(timer); host.remove(); return; }
    if (location.pathname !== lastPath) {
      lastPath = location.pathname;
      setTimeout(() => run(panel.classList.contains("open")), 2500);
    }
  }, 1000);
})();
