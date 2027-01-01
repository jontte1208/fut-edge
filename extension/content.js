// FUT EDGE-panel på fut.gg. Läser bara det som redan visas på sidan du har öppen
// (graf, Recent Sales, Live Auctions, kortinfo) och din egen FUT EDGE-data.
// Öppnar inga kortsidor själv: bakgrundsskriptet läser bara den publika prisfilen.
(() => {
  // Efter en uppdatering av tillägget slutar gamla flikar prata med det: stäng av tyst.
  const alive = () => { try { return !!(chrome.runtime && chrome.runtime.id); } catch (e) { return false; } };
  const FE = self.FutEdge, R = self.Radar, M = self.RadarMethods, F = self.RadarFlips, { esc } = F, fmt = FE.fmt;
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
    .panel{display:none;position:fixed;right:16px;bottom:82px;width:390px;max-height:80vh;overflow:auto;color-scheme:dark;background:#0b0f14;color:#e6edf3;border:1px solid #1f2833;border-radius:16px;box-shadow:0 12px 40px rgba(0,0,0,.6);font-size:13px}
    .panel.open{display:block}
    .hd{display:flex;justify-content:space-between;align-items:center;padding:10px 14px;border-bottom:1px solid #1f2833;position:sticky;top:0;background:#0b0f14;z-index:1}
    .hd b{font-size:15px}.hd b span{color:#22c55e}
    .x{background:none;border:0;color:#8b98a5;font-size:20px;cursor:pointer}
    section{padding:12px 14px;border-bottom:1px solid #1f2833}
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
    .info{background:#121821;border-radius:10px;padding:8px 10px;margin-bottom:8px}${F.CSS}
  </style>
  <button class="fab" title="FC27 Trading Radar">RADAR</button>
  <div class="panel"><div class="hd"><b>FC27 <span>Radar</span></b><span><button class="btn" id="dashTop" style="margin:0 6px 0 0">Dashboard</button><button class="x" title="Stäng">×</button></span></div>
    <section id="card" hidden></section>
    <section id="flips"><h3>Bästa flippen nu</h3><div class="muted">Laddar…</div></section></div>`;
  document.documentElement.appendChild(host);
  const panel = root.querySelector(".panel");
  const isOpen = () => panel.classList.contains("open");
  const toggle = force => { panel.classList.toggle("open", force); if (isOpen()) refresh(); };
  root.querySelector(".fab").onclick = () => toggle();
  root.querySelector(".x").onclick = () => toggle(false);
  root.querySelector("#dashTop").onclick = () => chrome.runtime.sendMessage({ type: "openDashboard" });
  chrome.runtime.onMessage.addListener(m => { if (m.type === "toggle") toggle(); });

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
  // När just de här försäljningarna lästes första gången. En gammal flik ska inte göra gamla försäljningar färska.
  const readAt = new Map();
  function firstRead(key) {
    if (!readAt.has(key)) readAt.set(key, Date.now());
    return readAt.get(key);
  }
  const salesReadAt = (id, sales) => firstRead([id, ...sales.map(x => x.type + x.price)].join());
  // Live Auctions som [{ endsMin, startBid, bin }]. Tiden räknas ned från när tabellen lästes, så att en öppen sida inte visar slutade auktioner.
  function auctionRows() {
    const box = section("Live Auctions"); if (!box) return [];
    const rows = rowsOf(box), waited = Math.floor((Date.now() - firstRead(["auktioner", itemId(), ...rows].join())) / 60000);
    return rows.map(c => {
      const m = (c[0] || "").match(/in\s+(\d+)\s*(second|sec|minute|min|hour|hr)/i);
      if (!m) return null;
      const n = Number(m[1]), u = m[2].toLowerCase();
      const endsMin = u.startsWith("sec") ? 0 : u.startsWith("h") ? n * 60 : n;
      const nums = c.slice(1).map(FE.parsePrice).filter(Boolean);
      return nums.length >= 2 ? { endsMin: endsMin - waited, inHours: u.startsWith("h"), startBid: nums[0], bin: nums[nums.length - 1] } : null;
    }).filter(Boolean);
  }
  const readAuctions = () => auctionRows().filter(x => x.endsMin >= 0);
  // Auktionerna med sluttid, för dashboarden. Tomt när sidan inte visar några. "in 1 hour" (rough) är för grovt för att bjuda på, men kortet
  // går att köpa. Slutade auktioner sparas med sin gamla tid, så att det syns att sidan behöver läsas om.
  const auctionTimes = now => auctionRows().map(a => ({ ends: now + (a.endsMin === 0 ? 0.5 : a.endsMin) * 60000, start: a.startBid, bin: a.bin, ...(a.inHours && { rough: true }) }));
  const BID_MAX_MIN = M.BID.endsMin;      // bud på auktioner med längre tid kvar visas inte
  function bidTips(buyMax) {
    if (!buyMax) return "";
    const a = readAuctions();
    if (!a.length) return "";
    const binUnder = a.filter(x => x.bin <= buyMax).sort((x, y) => x.bin - y.bin);
    const bids = a.filter(x => x.startBid <= buyMax && x.endsMin <= BID_MAX_MIN).sort((x, y) => x.endsMin - y.endsMin);
    let h = `<div style="background:#121821;border-radius:10px;padding:8px 10px;margin-top:8px"><b>Budtips</b>`;
    if (binUnder.length) h += `<div style="color:#22c55e">${binUnder.length} listad(e) med Köp nu ≤ ${fmt(buyMax)} – billigast ${fmt(binUnder[0].bin)}.</div>`;
    if (bids.length) h += `<div>${bids.length} auktion(er) slutar inom ${BID_MAX_MIN} min med startbud under max köp. Bjud högst <b>${fmt(buyMax)}</b>. Närmast slutar om ${bids[0].endsMin || "under 1"} min (startbud ${fmt(bids[0].startBid)}).</div>
      <div class="muted">FUT.GG visar startbud, inte nuvarande bud – andra kan redan ha bjudit högre.</div>`;
    else h += `<div class="muted">Ingen auktion under max köp slutar inom ${BID_MAX_MIN} minuter.</div>`;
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

  // Beskedet per kort ur cards.json och livepriserna: samma som i dashboarden och på FUTBIN.
  const DATA_MAX_MS = 5 * 60000, JUDGE_MS = 60000;     // beskeden beror på hur gamla säljen är, så de räknas om varje minut
  let cards = null, cardsErr = null, cardsAt = 0, judgedAt = 0, saved = R.SAVED, input = null, byId = new Map(), advice = new Map(), flips = null;
  async function loadCards() {
    cardsAt = Date.now();
    const r = await chrome.runtime.sendMessage({ type: "getFile", file: "cards.json" }).catch(e => ({ error: String(e) }));
    if (r && r.data) {
      const live = await R.liveOrNull(chrome.runtime.sendMessage({ type: "getLive", ids: r.data.cards.map(c => c.id) }));
      cards = R.withLivePrices(r.data, live); cardsErr = null;
      byId = new Map(cards.cards.map(c => [String(c.id), c]));
    } else cardsErr = (r && r.error) || "ingen data";
    saved = await chrome.storage.local.get(R.SAVED);
    judge();
  }
  function judge() {
    if (!cards) return;
    judgedAt = Date.now();
    input = R.adviceInput(cards, saved, Date.now());
    const { s, positions, opts } = input;
    advice = new Map(cards.cards.map(c => [String(c.id), M.adviceWithMethods(R.cardAdvice(c, s, positions, opts), c, s, positions, opts)]));
    flips = R.topFlips(cards.cards, s, positions, opts);
  }

  // Radarns syn på kortet du tittar på.
  function radarFor(id, sa, current, page) {
    const c = byId.get(String(id)); if (!c) return null;
    const { s, opts } = input, fb = saved.futbinSales[id], own = { ...opts, now: Date.now(), stale: false };
    const sellCap = page ? page.ceiling ?? Infinity : R.pageCap(sa, fb, own.now), price = current ?? c.price;
    const sph = page ? page.sph : null;
    const plan = R.pagePlan(c, price, s, { ...own, sellCap, page }), snipe = !!plan && plan.tier === "snipe";
    const { idea, risk } = snipe ? R.snipeRisk(c, plan.market, s, own, sph) : R.radarRisk(c, s, own, sph);
    // Betyget för dygnslägsta och 6 % under gäller inte priserna i en snipa.
    return { risk: flips.paused || risk, conf: idea && !(snipe && idea.tier) ? idea.conf : null, points: idea ? idea.points : null, tier: idea ? idea.tier : null, touches: c.touches, plan,
      futbinCap: R.pageCap(null, fb, own.now) };
  }
  // "Normalpris 50 000: köp 4 500 under, lista på normalpriset."
  function planHtml(p, buyMax, sell) {
    const over = sell - p.market, near = Math.abs(over) < R.priceStep(p.market);
    const list = near ? "lista på normalpriset" : `lista <b>${fmt(Math.abs(over))}</b> ${over > 0 ? "över" : "under"}`;
    const label = p.sales ? "Riktiga sälj, vanligt pris" : { low: "Dygnslägsta, normalpris", under: "Minst 6 % under, normalpris", lazy: "Lazy, normalpris", snipe: "Snipa, marknadspris" }[p.tier];
    return `<div class="info"><span class="muted">${label} ${fmt(p.market)}:</span>
      köp <b>${fmt(p.market - buyMax)}</b> under, ${list}${p.capped ? " (sänkt efter de senaste försäljningarna)" : ""}.</div>`;
  }
  const dipText = d => d == null ? "" : d >= 0.2 ? "över 20 %" : Math.round(d * 100) + " %";
  function hitsHtml(id, buyMax, page) {
    const c = byId.get(String(id)), dip = c ? R.dipShare(c, buyMax, 1) : null;
    const sold = R.hitsPerHour(page, buyMax);
    const parts = [sold == null ? "" : `<b>${String(+sold.toFixed(1)).replace(".", ",")} Köp nu-sälj/h</b> för ${fmt(buyMax)} eller mindre`,
      dip == null ? "" : `lägsta pris nådde dit i <b>${dipText(dip)}</b> av mätningarna senaste 6 h`].filter(Boolean);
    return parts.length ? `<div class="info"><span class="muted">Träffar:</span> ${parts.join(", ")}.</div>` : "";
  }

  // Passar kortet i någon av metoderna i methods.js gäller den, räknad på samma underlag som listorna: det sparade för kortet (seen).
  const failsOf = r => (r.checks || []).filter(x => x.status === "fail").map(x => x.label);
  function withMethod(r, c, seen) {
    if (!c) return r;
    const { s, positions, opts } = input, at = Date.now(), own = { ...opts, now: at, pageVerdicts: R.withFutbinSales({ [c.id]: seen }, saved.futbinSales, at) };
    const a = M.adviceWithMethods(R.cardAdvice(c, s, positions, own), c, s, positions, own);
    return !a.method ? r : { ...r, ...a, plan: null, roi: Math.round(a.net / a.buyMax * 1000) / 10, breakEven: R.breakEven(a.buyMax), checks: (r.checks || []).filter(x => !M.ignores(x.label, a.price)) };
  }

  // ---------------------------------------------------------- kortet du tittar på
  let showAll = false, lastHtml = "";
  function renderCard() {
    const el = root.querySelector("#card"), id = itemId();
    if (!id) { el.hidden = true; return; }
    el.hidden = false;
    const added = readInfo("Added On"), addedMs = added ? Date.parse(added.replace(/,(?=\s\d{4})/, "")) : NaN;
    const c = byId.get(String(id)), cap = c ? R.salesCap(c, cards.cards) : Infinity;
    const sales = readSales(), salesAt = salesReadAt(id, sales), current = readCurrent(), at = Date.now();
    const tooOld = !R.freshSales({ salesTs: salesAt }, at), sa = tooOld ? null : FE.analyseSales(sales.filter(x => x.price < cap));
    // Samma sammanslagning av försäljningarna från FUT.GG och FUTBIN som i listan
    const page = R.freshSales(R.withFutbinSales({ [id]: R.pageRecord(null, sa, at, salesAt) }, saved.futbinSales, at)[id], at), radar = radarFor(id, sa, current, page);
    const read = FE.verdict({
      current,
      graph: readGraph(),
      sales: sa,
      listings: readListings(),
      rarity: readInfo("Rarity"),
      addedDaysAgo: Number.isFinite(addedMs) ? (Date.now() - addedMs) / 864e5 : null,
      own: own(id),
      market: data && data.market,
      radar,
      minNet: input && input.s.bidMinNet,
    });
    const pricedAt = read.plan && page ? page.salesTs ?? page.ts : salesAt;
    // Vunna bud räknas först när korten laddats, för innan dess går holokortets sälj inte att skilja ut.
    const bids = cards && sales.length && !tooOld ? (sa ? sa.bids : []) : null;
    const seen = saveGraphVerdict(id, read, sa, salesAt, pricedAt, bids, sales.length ? auctionTimes(at) : null);     // utan listans krav, för de prövas igen när priset ändras
    const checked = R.pageVerdict(read, c, page, radar && radar.risk, at, salesAt);
    const usual = tooOld && checked.verdict === "OKAND" ? { ...checked, reason: "Försäljningarna är för gamla. Ladda om sidan." } : checked;
    const r = withMethod(usual, c, seen);
    const [vt, vc, vb] = V[r.verdict] || V.OKAND;
    let html = `<div class="verdict" style="background:${vb};border:1px solid ${vc}55">
      <div class="v" style="color:${vc}">${vt}</div><div class="r">${esc(r.reason)}</div></div>`;
    if (r.sell) {
      const lowest = Math.min(...[r.cheapest, r.current].filter(Boolean));
      const shown = showAll ? r.checks : r.checks.filter(c => c.status !== "pass"), okCount = r.checks.filter(c => c.status === "pass").length;
      html += `<div class="nums">
        <div><small>Köp för högst</small><b style="color:${r.verdict === "AVSTA" ? "#8b98a5" : "#22c55e"}">${fmt(r.buyMax)}</b></div>
        <div><small>Lista på</small><b>${fmt(r.sell)}</b></div>
        <div><small>Vinst efter skatt</small><b style="font-size:16px">+${fmt(r.net)}</b> <span class="muted">${String(r.roi).replace(".", ",")} %</span></div>
        <div><small>Lägsta pris nu</small><b style="font-size:16px">${fmt(Number.isFinite(lowest) ? lowest : null)}</b></div></div>
        ${r.plan ? planHtml(r.plan, r.buyMax, r.sell) : ""}
        ${hitsHtml(id, r.buyMax, page)}
        <ul class="list">${shown.map(c => `<li><span class="m" style="color:${MARK[c.status][1]}">${MARK[c.status][0]}</span>
          <span class="l">${esc(c.label)}</span><span>${esc(c.text)}</span></li>`).join("")}</ul>`;
      if (showAll) html += `<div class="more">
          <div><span>Snabbsälj</span><b>${fmt(r.quick)}</b></div><div><span>Lazy list</span><b>${fmt(r.lazy)}</b></div>
          <div><span>Break-even</span><b>${fmt(r.breakEven)}</b></div>
        </div>
        <div class="muted" style="margin-top:8px">Grund: ${esc(r.basis)}. Sök på marknaden med maxpris ${fmt(r.sell)} för att se vad som ligger under (videon 5:57).</div>`;
      html += `<button class="btn" id="all">${showAll ? "Visa mindre" : `Visa allt (${okCount} av ${r.checks.length} kontroller ok)`}</button> `;
    }
    html += `<button class="btn" id="d3">Visa 3 Days-grafen</button> <button class="btn" id="dash">Mer i dashboarden</button>`;
    if (r.verdict === "KOP" || r.verdict === "BEVAKA") html += bidTips(r.buyMax);
    if (html === lastHtml) return;      // rita inte om i onödan: då tappas klick på knapparna
    lastHtml = html;
    el.innerHTML = html;
    root.querySelector("#d3").onclick = clickThreeDays;
    root.querySelector("#dash").onclick = () => chrome.runtime.sendMessage({ type: "openDashboard", hash: "#card=" + id });
    const all = root.querySelector("#all"); if (all) all.onclick = () => { showAll = !showAll; renderCard(); };
  }

  // Sparar beskedet från sidans graf så att dashboarden kan visa det.
  let lastSaved = "", lastFails = "", lastBids = "", lastAuctions = "";
  const FAILS_SAVE_MS = 30 * 60000;     // skälen att avstå sparas om så ofta medan sidan är öppen, så att listorna inte glömmer dem
  // Returnerar det som är sparat för kortet. Oförändrat innehåll behåller tiden då det lästes, så att radarns nyare pris gäller.
  const setSeen = v => { saved = { ...saved, pageVerdicts: v }; judge(); renderFlips(); };
  function saveGraphVerdict(id, r, sa, salesAt, pricedAt, bids, auctions) {
    const now = Date.now(), fails = failsOf(r), page = R.pageRecord(r, sa, now, salesAt, pricedAt) || {};
    const old = saved.pageVerdicts[id] || {};
    const empty = !r.sell && !page.ts;      // sidan gav inget underlag: skälen från förra gången gäller, men buden sparas
    const key = [id, page.verdict, page.buyMax, page.sell, page.price, page.salesCount, page.sph, page.salesTs, page.pricedTs, page.tier, page.sales].join(":");
    const failsKey = [id, fails, Math.floor(now / FAILS_SAVE_MS)].join(":");
    const bidsKey = [id, salesAt, bids].join(":"), newBids = !!bids && bidsKey !== lastBids, newPage = !empty && !(key === lastSaved && failsKey === lastFails);
    // Tiderna räknas ned hela tiden, så de sparas bara om när en auktion har tillkommit eller slutat.
    const auctionsKey = auctions && [id, ...auctions.map(a => a.start + "-" + a.bin)].join(":"), newAuctions = !!auctions && auctionsKey !== lastAuctions;
    if ((!newPage && !newBids && !newAuctions) || !alive()) return old;
    const record = { ...(newPage ? { ...(key === lastSaved ? {} : page), fails, failsTs: now } : {}), ...(newBids ? { bids, bidsTs: salesAt } : {}), ...(newAuctions ? { auctions, auctionsTs: salesAt } : {}) };
    if (newPage) { lastSaved = key; lastFails = failsKey; }
    if (newBids) lastBids = bidsKey;
    if (newAuctions) lastAuctions = auctionsKey;
    chrome.storage.local.get({ pageVerdicts: {} }).then(({ pageVerdicts }) => {
      // En gammal öppen flik får inte ersätta auktioner som lästs senare i en annan.
      const was = pageVerdicts[id] || {}, isOlder = newAuctions && (was.auctionsTs ?? 0) > salesAt;
      pageVerdicts[id] = { ...was, ...record, ...(isOlder ? { auctions: was.auctions, auctionsTs: was.auctionsTs } : {}) };
      setSeen(pageVerdicts);
      for (const [k, v] of Object.entries(pageVerdicts)) if (Date.now() - Math.max(v.ts ?? 0, v.failsTs ?? 0, v.bidsTs ?? 0, v.auctionsTs ?? 0) > 2 * 86400000) delete pageVerdicts[k];
      chrome.storage.local.set({ pageVerdicts });
    });
    return { ...old, ...record };
  }

  // ---------------------------------------------------------- bästa korten just nu
  let flipsHtml = "";
  function renderFlips() {
    if (!cards && !cardsErr) return;      // laddar
    const html = F.listHtml(cards || { error: cardsErr }, flips, c => c.url || "#", "Öppna kortet före köp, så kollas graf och senaste sälj");
    if (html !== flipsHtml) { flipsHtml = html; root.querySelector("#flips").innerHTML = html; }
  }

  // ---------------------------------------------------------- etiketter på korten i FUT.GG:s listor
  // Fylld grön = köp nu, gul ram = sök på priset, ★ = säljs ofta. Kort utan etikett är inget köp.
  const tiles = () => [...document.querySelectorAll('a[href*="/players/"]')]
    .map(a => ({ a, id: (a.getAttribute("href").match(/\/27-(\d+)\//) || [])[1] })).filter(t => t.id && t.a.querySelector("img"));
  function markTiles() {
    if (!cards) return;
    for (const { a, id } of tiles()) {
      const v = advice.get(id), buy = v && !v.risk && F.BUY[v.verdict], old = a.querySelector(".fe-tag");
      if (!buy) { if (old) old.remove(); continue; }
      const [verb, color, back] = buy, label = v.method === "bid" || v.method === "icon" ? "BUD" : verb, text = `${R.isPopular(byId.get(id)) ? "★ " : ""}${label} ≤ ${fmt(v.buyMax)}`;
      if (old && old.textContent === text) continue;
      const tag = old || document.createElement("span");
      if (!old) {
        tag.className = "fe-tag";
        if (getComputedStyle(a).position === "static") a.style.position = "relative";
        a.appendChild(tag);
      }
      tag.textContent = text;
      tag.style.cssText = `position:absolute;top:4px;left:4px;z-index:5;font:800 11px/1 sans-serif;padding:3px 6px;border-radius:5px;border:1px solid ${v.verdict === "KOP" ? back : color};pointer-events:none;white-space:nowrap;color:${color};background:${back}`;
    }
  }

  function draw() { renderCard(); renderFlips(); markTiles(); }
  async function refresh() { await Promise.all([loadCards(), loadData()]); draw(); }

  // fut.gg byter sida utan omladdning: följ adressen, läs om när innehållet laddats
  let lastPath = location.pathname;
  chrome.storage.sync.get({ autoOpen: true }).then(({ autoOpen }) => {
    if (autoOpen || location.hash === "#kolla") toggle(true); else refresh();      // #kolla: öppnad av Kolla alla i dashboarden
  });
  const timer = setInterval(() => {
    if (!alive()) { clearInterval(timer); host.remove(); return; }
    if (location.pathname !== lastPath) {
      lastPath = location.pathname;
      lastHtml = "";
      if (isOpen()) refresh(); else markTiles();
      chrome.storage.sync.get({ autoOpen: true }).then(({ autoOpen }) => { if (autoOpen && itemId() && !isOpen()) toggle(true); });
    } else {
      if (Date.now() - cardsAt > DATA_MAX_MS && !document.hidden) { judge(); if (isOpen()) refresh(); else loadCards().then(markTiles); }
      else if (Date.now() - judgedAt > JUDGE_MS && !document.hidden) judge();
      if (isOpen()) draw(); else markTiles();
    }
  }, 2000);
})();
