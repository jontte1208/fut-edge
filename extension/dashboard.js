// FC27 Trading Radar – dashboard (tillägget och mobilsidan).
(() => {
  "use strict";
  const R = self.Radar, M = self.RadarMethods, Store = self.RadarStore, fetchData = self.RadarFetch;
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = n => (n == null || Number.isNaN(+n) ? "–" : Math.round(n).toLocaleString("en-US"));
  const pct = (n, d = 1) => (n == null ? '<span class="mut">–</span>' : `<span class="${n > 0 ? "pos" : n < 0 ? "neg" : ""}">${n > 0 ? "+" : ""}${(+n).toFixed(d)}%</span>`);
  const sigCls = s => "s-" + String(s).split(/[ /]/)[0];
  const sigTag = s => `<span class="sig ${sigCls(s)}">${esc(s)}</span>`;
  const STRAT = { safe: "SAFE FLIP", slow: "SLOW FLIP", rebound: "REBOUND", idea: "BUY IDEA", pass: "SESSION", egen: "CUSTOM" };
  // Statusarna som insamlaren sparar i paper.json.
  const PAPER_STATUS = { VINST: "WIN", "FÖRLUST": "LOSS", "UTGÅNGEN": "EXPIRED", "INGEN DATA": "NO DATA" };
  // Korttyper som sparats i Chrome före den engelska versionen.
  const OLD_GROUPS = { Ikoner: "Icons", Promokort: "Promo cards" }, newGroup = x => (OLD_GROUPS[x.group] ? { ...x, group: OLD_GROUPS[x.group] } : x);
  const REGC = { BULLISH: "#4ade80", STABLE: "#93c5fd", VOLATILE: "#eab308", "MARKET CRASH": "#ef4444", "UNKNOWN": "#94a3b8" };

  const S = {
    data: null, paper: null, err: null, settings: R.withDefaults({}), positions: [], watchlist: [],
    pop: null, market: null, futbinIds: {}, futbinPrices: {}, futbinSales: {}, pageVerdicts: {},
    view: "top", sort: { key: "rank", dir: 1 }, sel: null, logFor: null,
    f: { q: "", strat: "best", minSig: "HOLD/WAIT", min: "", max: "", buyNow: false, popular: false, named: true, group: "", afford: true },
  };

  // ---------------------------------------------------------- data
  async function loadLocal() {
    S.settings = R.withDefaults(await Store.get("settings", {}));
    S.positions = (await Store.get("positions", [])).map(newGroup);
    S.watchlist = await Store.get("watchlist", []);
    S.pop = await Store.get("futbinPopular", null);
    S.market = await Store.get("futbinMarket", null);
    S.futbinIds = await Store.get("futbinIds", {});
    S.futbinSales = await Store.get("futbinSales", {});
    S.futbinPrices = await Store.get("futbinPrices", {});
    S.pageVerdicts = await Store.get("pageVerdicts", {});
    S.notifLog = await Store.get("notifLog", []);
    S.f = Object.assign(S.f, newGroup(await Store.get("filters", {})));
  }
  async function load(force) {
    await loadLocal();
    try { S.data = await fetchData("cards.json", force); S.err = null; } catch (e) { S.err = e.message; }
    applyLive();
    S.fopts = null;
    render();
  }

  // Livepriser: FUT.GG:s prisfil hämtas av tillägget varje minut medan dashboarden är öppen. Priserna i filen före sparas
  // (before), så att ett pris räknas som stabilt när det stått kvar i två filer.
  const LIVE_MS = 60000;
  function applyLive() { S.data = R.withLivePrices(S.data, S.live); }
  async function pullLive(rerender) {
    if (!Store.inExtension || !S.data) return;
    try {
      const r = await chrome.runtime.sendMessage({ type: "getLive", ids: S.data.cards.map(c => c.id) });
      if (!r || r.error) { S.liveErr = r && r.error; return; }
      const old = S.live, isNew = !old || r.ts > old.ts;
      S.liveErr = null;
      if (!isNew) return header();
      S.live = { ...r, before: old ? old.prices : null };
      applyLive();
      const a = document.activeElement;
      if (rerender && !(a && /INPUT|SELECT|TEXTAREA/.test(a.tagName))) render();
      else if (S.data) header();
    } catch (e) { S.liveErr = e.message; }
  }
  // Ritar om medan Kolla alla läser kort, men inte när du skriver i ett fält.
  const isTyping = () => /INPUT|SELECT|TEXTAREA/.test(document.activeElement ? document.activeElement.tagName : "");
  const renderCalm = () => { if (!isTyping()) render(); };
  const save = (k, v) => Store.set(k, v);

  const now = () => Date.now();
  const ageMin = () => (S.data ? Math.round((now() / 1000 - S.data.last_snapshot) / 60) : null);
  const stale = () => ageMin() != null && ageMin() > S.settings.staleMinutes;

  const regime = () => R.marketState(S.data ? S.data.regime : { state: "UNKNOWN", reason: "no data" }, S.market, S.settings, now());

  const popName = id => {
    const it = S.pop && S.pop.items.find(x => String(x.eaId) === String(id));
    if (!it) return null;
    if (it.name) return it.name;
    const m = String(it.url || "").match(/\/player\/\d+\/([^/?#]+)/);
    return m ? m[1].split("-").map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(" ") : null;
  };
  const nameOf = c => c.name || popName(c.id) || `Card #${c.id}`;
  const rar = c => (c.rarity || "") + (c.holo ? (c.holo === "pristine" ? " · PRISTINE HOLO" : c.holo === "trolig" ? " · likely HOLO" : " · HOLO") : "");
  const fbUrl = c => (S.futbinIds[c.id] && S.futbinIds[c.id].url) || `https://www.futbin.com/players?search=${encodeURIComponent(c.name || popName(c.id) || "")}`;
  // Kortets försäljningar på FUTBIN, eller sökningen när radarn inte vet vilken sida kortet har.
  const fbSalesUrl = c => (S.futbinIds[c.id] ? R.futbinSalesUrl(S.futbinIds[c.id].futbinId) : fbUrl(c));
  const pages = () => R.withFutbinSales(S.pageVerdicts, S.futbinSales, now());
  const realized = () => R.stats(S.positions, () => null, now()).realized;

  function rowFor(c, reg, strat) {
    const r = R.bestFor(c, S.data.texts, S.settings, S.pop, reg.state, now());
    const k = strat || S.f.strat;
    let st = k !== "best" ? r.strategies.find(x => x.key === k) : r.best;
    st = Object.assign({}, st, { capsText: st.capsText.slice() });
    if (stale() && R.isBuy(st.signal)) { st.signal = "WATCH"; st.capsText.push("the data is too old – no buy signals"); }
    const buy = st.buy_now ? st.rec_buy : st.max_buy;
    const q = R.maxQty(buy, st.signal, c.group, c.id, S.settings, S.positions, reg.state, realized());
    return { c, st, all: r.strategies, popRank: r.popRank, qty: q, risk: R.riskOf(c, reg.state), name: nameOf(c) };
  }

  function rows(strat) {
    if (!S.data) return [];
    const reg = regime(), f = S.f, minR = R.SIG_RANK[f.minSig] ?? 0;
    let out = S.data.cards.filter(c => !f.named || c.name || popName(c.id)).map(c => rowFor(c, reg, strat));
    out = out.filter(r => R.SIG_RANK[r.st.signal] >= minR
      && (!f.q || [r.name, r.c.club, r.c.league, r.c.rarity].join(" ").toLowerCase().includes(f.q.toLowerCase()))
      && (!f.min || r.c.price >= +f.min) && (!f.max || r.c.price <= +f.max)
      && (!f.buyNow || r.st.buy_now) && (!f.popular || r.popRank != null)
      && (!f.group || r.c.group === f.group)
      && (!f.afford || r.c.price <= S.settings.budget * S.settings.maxPlayerPctStrong / 100));
    out.sort((a, b) => (R.SIG_RANK[b.st.signal] - R.SIG_RANK[a.st.signal]) || ((b.c.reliability >= 45) - (a.c.reliability >= 45)) || (b.st.score - a.st.score));
    out.forEach((r, i) => (r.rank = i + 1));
    const k = S.sort.key, d = S.sort.dir;
    const val = {
      rank: r => r.rank, name: r => r.name, price: r => r.c.price, max_buy: r => r.st.max_buy || 0, rec: r => r.st.rec_buy || 0,
      sell: r => r.st.sell || 0, net: r => r.st.net || 0, roi: r => r.st.roi || 0, ch30: r => r.c.ch?.["30m"] ?? -999,
      ch1: r => r.c.ch?.["1h"] ?? -999, ch24: r => r.c.ch?.["24h"] ?? -999, pop: r => r.popRank ?? 999,
      risk: r => ({ LOW: 0, MEDIUM: 1, HIGH: 2 })[r.risk.level], score: r => r.st.score, qty: r => r.qty.qty, sig: r => R.SIG_RANK[r.st.signal],
    }[k] || (r => r.rank);
    out.sort((a, b) => { const x = val(a), y = val(b); return (x > y ? 1 : x < y ? -1 : 0) * d; });
    return out;
  }

  // ---------------------------------------------------------- huvud
  function header() {
    const reg = regime();
    const el = $("#regime");
    el.textContent = reg.state + (reg.note ? " · " + reg.note : "");
    el.style.color = REGC[reg.state]; el.title = reg.reason || "";
    const a = ageMin();
    const lv = S.live && S.live.ts > S.data.generated_at * 1000 ? Math.round((now() - S.live.ts) / 60000) : null;
    $("#updated").innerHTML = a == null ? "" : `Last scan ${a} min ago${lv != null ? ` · <span class="pos">live prices ${lv} min ago</span>` : S.liveErr ? ` · <span class="mut" title="${esc(S.liveErr)}">no live prices</span>` : ""} · ${fmt(S.data.cards.length)} cards · ${S.data.history_hours} h of history`;
    document.querySelectorAll("#nav a").forEach(x => x.classList.toggle("on", x.getAttribute("href") === "#" + tab()));
  }

  function banners() {
    let h = "";
    if (S.err) h += `<div class="banner err">${esc(S.err)}${Store.inExtension ? ' – see <a href="#settings">Settings</a>.' : ""}</div>`;
    if (stale()) h += `<div class="banner err">The data is ${ageMin()} min old. No buy signals are shown until the data collection has run again.</div>`;
    const reg = regime();
    if (reg.state === "MARKET CRASH") h += `<div class="banner err">Market crash: buy signals paused, max quantity set to 0. ${esc(reg.reason || "")}</div>`;
    else if (reg.state === "VOLATILE") h += `<div class="banner warn">Volatile market: higher min profit (+2%) and half the quantity per player.</div>`;
    if (S.data && S.data.history_hours < 24) h += `<div class="banner info">Own history: ${S.data.history_hours} h. REBOUND needs 24 h and full reliability needs 72 h – until then there will be few buy signals, on purpose.</div>`;
    const release = S.data && R.releaseWarning(S.data, now());
    if (release) h += `<div class="banner warn">${esc(release)}</div>`;
    return h;
  }

  function kpis() {
    const st = R.stats(S.positions, id => currentPrice(id), now());
    const cap = R.capital(S.settings, S.positions, st.realized);
    const k = (l, v, i = "") => `<div class="kpi"><small>${l}</small><b>${v}</b>${i ? `<i>${i}</i>` : ""}</div>`;
    return `<div class="kpis">${k("Budget", fmt(cap.bank), `reserve ${fmt(cap.reserve)} (${S.settings.reservePct}%)`)}
      ${k("Available", fmt(cap.available), `invested ${fmt(cap.invested)}`)}
      ${k("Open positions", st.open, `unrealized ${fmt(st.unrealized)}`)}
      ${k("Profit today", `<span class="${st.today >= 0 ? "pos" : "neg"}">${fmt(st.today)}</span>`, `7 days ${fmt(st.week)}`)}
      ${k("Buy signals", S.data ? rowsCount() : "–", "BUY + STRONG BUY")}
      ${k("Paper trading", S.data && S.data.paper && S.data.paper.closed ? `${S.data.paper.win_rate}%` : "–", S.data && S.data.paper ? `${S.data.paper.closed || 0} closed` : "")}</div>`;
  }
  let _cnt = null;
  const rowsCount = () => _cnt ?? "–";
  const currentPrice = id => { const c = S.data && S.data.cards.find(x => String(x.id) === String(id)); return c ? c.price : null; };

  // ---------------------------------------------------------- radar
  function filtersHtml(showView, hideStrat) {
    const f = S.f;
    const groups = S.data ? [...new Set(S.data.cards.map(c => c.group).filter(Boolean))].sort() : [];
    return `<details class="fbox"${window.innerWidth > 640 ? " open" : ""}><summary class="mut">Filters</summary><div class="filters">
      ${showView ? `<select id="f-view"><option value="top"${S.view === "top" ? " selected" : ""}>Top 10</option><option value="all"${S.view === "all" ? " selected" : ""}>All</option></select>` : ""}
      <input id="f-q" placeholder="Search player, club or league" value="${esc(f.q)}">
      ${hideStrat ? "" : `<select id="f-strat">`}${hideStrat ? "" : ["best", "safe", "slow", "rebound"].map(k => `<option value="${k}"${f.strat === k ? " selected" : ""}>${k === "best" ? "Best strategy" : STRAT[k]}</option>`).join("") + "</select>"}
      <select id="f-minSig">${["STRONG BUY", "BUY", "WATCH", "HOLD/WAIT", "AVOID"].map(k => `<option${f.minSig === k ? " selected" : ""}>${k}</option>`).join("")}</select>
      <input id="f-min" type="number" placeholder="Price from" value="${esc(f.min)}"><input id="f-max" type="number" placeholder="Price to" value="${esc(f.max)}">
      <select id="f-group"><option value="">All card types</option>${groups.map(g => `<option${f.group === g ? " selected" : ""}>${esc(g)}</option>`).join("")}</select>
      <label><input type="checkbox" id="f-buyNow"${f.buyNow ? " checked" : ""}>Buy now</label>
      <label><input type="checkbox" id="f-popular"${f.popular ? " checked" : ""}>Popular only</label>
      <label><input type="checkbox" id="f-named"${f.named ? " checked" : ""}>Known names only</label>
      <label title="Hides cards that cost more than your max per player (the STRONG BUY limit)"><input type="checkbox" id="f-afford"${f.afford ? " checked" : ""}>Within budget only (≤ ${fmt(S.settings.budget * S.settings.maxPlayerPctStrong / 100)})</label></div></details>`;
  }
  function bindFilters() {
    const on = (id, ev, fn) => { const el = $(id); if (el) el.addEventListener(ev, fn); };
    for (const k of ["q", "min", "max"]) on("#f-" + k, "change", e => { S.f[k] = e.target.value; save("filters", S.f); render(); });
    for (const k of ["strat", "minSig", "group"]) on("#f-" + k, "change", e => { S.f[k] = e.target.value; save("filters", S.f); render(); });
    for (const k of ["buyNow", "popular", "named", "afford"]) on("#f-" + k, "change", e => { S.f[k] = e.target.checked; save("filters", S.f); render(); });
    on("#f-view", "change", e => { S.view = e.target.value; render(); });
  }

  const COLS = [["rank", "#", ""], ["name", "Player", "l"], ["price", "Price"], ["max_buy", "Max buy"], ["rec", "Rec. buy", "hide-m"],
    ["sell", "Sell"], ["net", "Net"], ["roi", "ROI"], ["ch30", "30m*", "hide-m"], ["ch1", "1h", "hide-m"], ["ch24", "24h", "hide-m"],
    ["pop", "Pop", "hide-m"], ["risk", "Risk", "hide-m"], ["score", "Score"], ["qty", "Qty", "hide-m"], ["sig", "Signal"]];

  function table(list) {
    if (!list.length) return `<div class="card mut">No cards match. Lower the minimum signal or change the filters.</div>`;
    const watched = new Set(S.watchlist.map(w => String(w.eaId)));
    return `<div class="tw radar"><table><thead><tr><th></th>${COLS.map(([k, l, c]) => `<th data-k="${k}" class="${c || ""}">${l}${S.sort.key === k ? (S.sort.dir > 0 ? " ▲" : " ▼") : ""}</th>`).join("")}</tr></thead><tbody>
      ${list.map(r => { const c = r.c, st = r.st; return `<tr data-id="${c.id}" class="${S.sel === c.id ? "sel" : ""}">
        <td><span class="star${watched.has(String(c.id)) ? " on" : ""}" data-star="${c.id}">★</span></td>
        <td>${r.rank}</td>
        <td class="l"><b>${esc(r.name)}</b> ${c.rating || ""}<br><span class="mut">${esc(rar(c))}${c.club ? " · " + esc(c.club) : ""} · ${STRAT[st.key]}</span>${c.in_packs ? ' <span style="color:#eab308">· in packs</span>' : ""}${pvTag(c.id)}</td>
        <td>${fmt(c.price)}</td><td>${!st.max_buy ? '<span class="mut">–</span>' : st.valid ? `<b>${fmt(st.max_buy)}</b>` : `<span class="mut" title="The strategy’s conditions are not met – this is only an example calculation">${fmt(st.max_buy)}</span>`}</td>
        <td class="hide-m">${!st.valid ? '<span class="mut">not valid</span>' : st.buy_now ? fmt(st.rec_buy) : `<span class="mut">snipe</span>`}</td>
        <td>${!st.max_buy ? '<span class="mut">–</span>' : st.valid ? fmt(st.sell) : `<span class="mut">${fmt(st.sell)}</span>`}</td><td class="${st.net > 0 ? "pos" : "neg"}">${fmt(st.net)}</td><td>${st.roi != null ? st.roi.toFixed(1) + "%" : "–"}</td>
        <td class="hide-m">${pct(c.ch?.["30m"])}</td><td class="hide-m">${pct(c.ch?.["1h"])}</td><td class="hide-m">${pct(c.ch?.["24h"])}</td>
        <td class="hide-m">${r.popRank ? "#" + r.popRank : c.meta ? `<span class="mut" title="FUT.GG meta rating">${c.meta.toFixed(1)}</span>` : '<span class="mut">–</span>'}</td>
        <td class="hide-m r-${r.risk.level}">${r.risk.level}</td><td><b>${st.score}</b><br><span class="mut">${c.rel_label}</span></td>
        <td class="hide-m">${r.qty.qty}</td><td>${sigTag(st.signal)}</td></tr>`; }).join("")}
      </tbody></table></div>
      <div class="mlist">${list.map(r => { const c = r.c, st = r.st; return `<div class="mrow${S.sel === c.id ? " sel" : ""}" data-id="${c.id}">
        <div class="mtop"><span><b>${esc(r.name)}</b> ${c.rating || ""} <span class="mut">${esc(rar(c))}</span></span>${sigTag(st.signal)}</div>
        <div class="mgrid"><div><small>Price</small>${fmt(c.price)}</div><div><small>Max buy</small><b>${fmt(st.max_buy)}</b></div>
        <div><small>Sell</small>${fmt(st.sell)}</div><div><small>Net</small><span class="${st.net > 0 ? "pos" : "neg"}">${fmt(st.net)}</span></div></div>
        <div class="mut">${STRAT[st.key]} · score ${st.score} · ${c.rel_label} · ${st.buy_now ? "buy now" : "snipe"} · 1h ${c.ch?.["1h"] ?? "–"}%</div></div>`; }).join("")}</div>
      <div class="note" style="margin-top:6px">*Scans run about every 5 minutes; the shortest change shown is 30 min. Score is a weighted rating from 0–100, not a probability. Reliability (HIGH/MEDIUM/LOW) is shown below the score.</div>`;
  }

  // Besked från 3-dagarsgrafen på FUT.GG (läst när du öppnade kortets sida)
  const PV = { KOP: ["GOOD BUY", "pos"], BEVAKA: ["WATCH", ""], AVSTA: ["AVOID", "neg"], OKAND: ["UNKNOWN", "mut"] };
  function pv(id) {
    const v = S.pageVerdicts[id];
    return v && v.verdict && now() - v.ts < 6 * 3600000 ? v : null;   // utan verdict finns bara försäljningar sparade
  }
  function pvTag(id) {
    const v = pv(id);
    if (!v) return "";
    const page = pages()[id];
    if (v.sales && page && page.salesTs > v.ts) return "";      // nyare sälj från FUTBIN: priserna gäller inte längre
    const c = S.data.cards.find(x => String(x.id) === String(id)), opts = { ...ideaOpts(), stale: stale() };
    if (c && M.adviceWithMethods(R.cardAdvice(c, S.settings, S.positions, opts), c, S.settings, S.positions, opts).method) return "";      // priserna står i Lazy eller Dyra kort
    const wait = v.verdict === "KOP" ? R.seenWait(v, c, now()) : null;
    const [t, cls] = PV[wait ? "BEVAKA" : v.verdict] || [v.verdict, "mut"];
    return `<br><span class="${cls}" title="${esc(wait || v.reason || "")}">FUT.GG: ${t} ≤ ${fmt(v.buyMax)} → ${fmt(v.sell)} (${Math.round((now() - v.ts) / 60000)} min)</span>`;
  }

  function bindTable() {
    document.querySelectorAll("th[data-k]").forEach(th => th.onclick = () => {
      const k = th.dataset.k; S.sort = { key: k, dir: S.sort.key === k ? -S.sort.dir : (k === "rank" || k === "name" || k === "pop" || k === "risk" ? 1 : -1) }; render();
    });
    document.querySelectorAll("tbody tr[data-id], .mrow[data-id]").forEach(tr => tr.onclick = e => {
      if (e.target.dataset.star) return toggleWatch(+e.target.dataset.star);
      S.sel = S.sel === +tr.dataset.id ? null : +tr.dataset.id; S.logFor = null; render();
      if (S.sel) window.scrollTo({ top: 0, behavior: "smooth" });
    });
  }

  async function toggleWatch(id) {
    const i = S.watchlist.findIndex(w => String(w.eaId) === String(id));
    if (i >= 0) S.watchlist.splice(i, 1);
    else {
      const c = S.data.cards.find(x => x.id === id);
      const r = rowFor(c, regime());
      S.watchlist.push({ eaId: id, name: nameOf(c), target: r.st.max_buy || null, added: now() });
    }
    await save("watchlist", S.watchlist); render();
  }

  // ---------------------------------------------------------- graf
  function chart(c, st) {
    const p = c.spark || [];
    if (p.length < 3) return `<div class="mut">No graph yet.</div>`;
    const W = 520, H = 170, pad = 34;
    const lines = [["floor P10", c.p10, "#64748b"], ["ceiling P80", c.p80, "#94a3b8"], ["max buy", st.max_buy, "#38bdf8"], ["sell", st.sell, "#22c55e"]].filter(x => x[1]);
    const vals = p.concat(lines.map(x => x[1]));
    const lo = Math.min(...vals) * 0.99, hi = Math.max(...vals) * 1.01;
    const y = v => H - pad / 2 - (v - lo) / (hi - lo || 1) * (H - pad);
    // Etiketter som ligger för nära varandra flyttas isär
    const ly = {};
    lines.map(l => [l[0], y(l[1])]).sort((a, b) => a[1] - b[1]).reduce((prev, [k, v]) => { const yy = Math.max(v, prev + 11); ly[k] = yy; return yy; }, -99);
    const x = i => pad + i / (p.length - 1) * (W - pad - 8);
    return `<svg viewBox="0 0 ${W} ${H}" width="100%" style="max-width:${W}px">
      ${lines.map(([l, v, col]) => `<line x1="${pad}" x2="${W - 8}" y1="${y(v)}" y2="${y(v)}" stroke="${col}" stroke-dasharray="4 4"/><text x="${W - 10}" y="${ly[l] - 3}" text-anchor="end" style="fill:${col}">${l} ${fmt(v)}</text>`).join("")}
      <polyline fill="none" stroke="#e6edf3" stroke-width="1.6" points="${p.map((v, i) => `${x(i)},${y(v)}`).join(" ")}"/>
      <circle cx="${x(p.length - 1)}" cy="${y(p[p.length - 1])}" r="3" fill="#e6edf3"/>
      <text x="2" y="12">${fmt(hi)}</text><text x="2" y="${H - 4}">${fmt(lo)}</text></svg>
      <div class="note">Own history (${c.hours} h, thinned to ${p.length} points). High/low in this window: ${fmt(c.high)} / ${fmt(c.low)}.</div>`;
  }

  function detail() {
    if (!S.sel || !S.data) return "";
    const c = S.data.cards.find(x => x.id === S.sel);
    if (!c) return "";
    const r = rowFor(c, regime()), st = r.st;
    const fb = S.futbinPrices[c.id];
    const why = st.capsText.concat(st.reasonsText);
    const strRow = x => `<tr><td class="l">${STRAT[x.key]}</td><td>${x.valid ? '<span class="pos">yes</span>' : '<span class="neg">no</span>'}</td><td>${fmt(x.max_buy)}</td><td>${fmt(x.sell)}</td><td>${fmt(x.net)}</td><td>${x.score}</td><td>${sigTag(x.signal)}</td><td class="l mut" style="white-space:normal">${esc(x.capsText.concat(x.reasonsText).join(" · ") || "conditions met")}</td></tr>`;
    const log = S.logFor === c.id ? `<div class="form" style="margin-top:10px">
        <label>Quantity<input id="lg-q" type="number" value="1" min="1"></label>
        <label>Buy price<input id="lg-p" type="number" value="${st.buy_now ? st.rec_buy : st.max_buy || c.price}"></label>
        <label>Target price<input id="lg-t" type="number" value="${st.sell || ""}"></label>
        <button class="btn pri" id="lg-ok">Save buy</button></div>` : "";
    return `<div class="card"><div style="display:flex;justify-content:space-between;gap:10px;align-items:start">
      <div><h2 style="margin:0">${esc(r.name)} ${c.rating || ""} <span class="mut">${esc(rar(c))}</span></h2>
      <div class="mut">${STRAT[st.key]} · score ${st.score} · reliability ${c.rel_label} (${c.reliability}) · risk <span class="r-${r.risk.level}">${r.risk.level}</span>${r.risk.why.length ? " (" + esc(r.risk.why.join(", ")) + ")" : ""}</div></div>
      <div>${sigTag(st.signal)} <button class="btn sm" id="d-close">Close</button></div></div>
      <div class="detail"><div>
        <div class="big"><div data-copy="${st.max_buy}"><small>MAX BUY · copy</small><b>${fmt(st.max_buy)}</b></div>
          <div data-copy="${st.sell}"><small>SELL · copy</small><b>${fmt(st.sell)}</b></div>
          <div><small>NET AFTER TAX</small><b class="${st.net > 0 ? "pos" : "neg"}">${fmt(st.net)}</b></div></div>
        <div class="kv"><span>Market price (FUT.GG${c.price_ts ? " live" : ""})</span><span>${fmt(c.price)} <span class="mut">${c.price_ts ? Math.round((now() - c.price_ts) / 60000) : c.age_min} min${c.radar_price != null && c.radar_price !== c.price ? ` · at the scan ${fmt(c.radar_price)}` : ""}</span></span></div>
        ${c.live_odd ? `<div class="warn">FUT.GG now shows ${fmt(c.live_odd)}, far from the card’s normal level (median ${fmt(c.med24)}). Probably a mispriced listing or a data error – not used. Check the price in the game.</div>` : ""}
        ${(() => { const lv = R.liveFor(c, S.futbinPrices, now(), S.settings.liveMaxMin, S.data.generated_at); const mk = lv ? lv.price : c.price; const k = R.snipeCalc(mk, c, Object.assign({}, S.settings, { bidSellMode: "markup" }));
          return k ? `<div class="kv"><span>Snipe at ${fmt(mk)} (${lv ? "FUTBIN" : "FUT.GG"})</span><span>snipe ≤ <b>${fmt(k.maxSnipe)}</b> · bid ≤ ${fmt(k.maxBid)} · list at ${fmt(k.sell)} · net ${fmt(k.net)}</span></div>` : ""; })()}
        ${fb ? `<div class="kv"><span>FUTBIN (last time you opened the page)</span><span>${fmt(fb.price)} <span class="mut">${Math.round((now() - fb.ts) / 60000)} min ago</span></span></div>` : ""}
        ${pv(c.id) ? `<div class="kv"><span>3-day graph FUT.GG (${esc(pv(c.id).basis)})</span><span>${pvTag(c.id).replace("<br>", "")}</span></div>` : `<div class="kv"><span>3-day graph</span><span class="mut">open the card on FUT.GG to read the graph</span></div>`}
        <div class="kv"><span>Buy now?</span><span>${st.buy_now ? `<span class="pos">Yes, ≤ ${fmt(st.max_buy)}</span>` : `No – snipe ≤ ${fmt(st.max_buy)} (snipe target ${fmt(st.snipe)})`}</span></div>
        <div class="kv"><span>Quick sell / normal / slow</span><span>${fmt(st.quick_sell)} / ${fmt(st.sell)} / ${fmt(st.slow_sell)}</span></div>
        <div class="kv"><span>Break-even</span><span>${fmt(st.break_even)}</span></div>
        <div class="kv"><span>Expected / potential profit</span><span>${fmt(st.net_expected)} / ${fmt(st.net_potential)}</span></div>
        <div class="kv"><span>If the market falls 1/3/5/10%</span><span>${st.stress ? ["1", "3", "5", "10"].map(k => `<span class="${st.stress[k] >= 0 ? "pos" : "neg"}">${fmt(st.stress[k])}</span>`).join(" / ") : "–"}</span></div>
        <div class="kv"><span>Exit (sell if the price hits)</span><span>${fmt(st.exit)} <span class="neg">${fmt(st.exit_loss)}</span></span></div>
        <div class="kv"><span>Max quantity</span><span>${r.qty.qty} <span class="mut">(limited by ${esc(r.qty.limit)})</span></span></div>
        <div class="kv"><span>Change 30m/1h/3h/6h/12h/24h/7d</span><span>${["30m", "1h", "3h", "6h", "12h", "24h", "7d"].map(k => pct(c.ch?.[k])).join(" ")}</span></div>
        <div class="kv"><span>Volatility / swing / liquidity*</span><span>${c.vol ?? "–"}% / ${c.range_pct ?? "–"}% / ${c.liq != null ? Math.round(c.liq * 100) + "%" : "–"}</span></div>
        <div class="kv"><span>Peaks at the ceiling (72 h)</span><span>${c.touches ?? "–"}</span></div>
        <div class="kv"><span>Popularity / meta</span><span>${r.popRank ? `FUTBIN Popular #${r.popRank}` : "not on FUTBIN Popular"} · FUT.GG meta ${c.meta != null ? c.meta.toFixed(1) : "–"}${st.meta_ok ? " (meta card)" : ""}</span></div>
        ${why.length ? `<ul class="why">${why.map(w => `<li>${esc(w)}</li>`).join("")}</ul>` : `<div class="pos" style="margin-top:6px">All conditions for the strategy are met.</div>`}
        ${st.note ? `<div class="note">${esc(st.note)}</div>` : ""}
        <div class="note">*Liquidity is an estimate: how often the lowest price changes between scans. Sales volume, supply and whether the card is in packs cannot be read from the data sources, so they are not shown.</div>
        <div style="margin-top:8px"><button class="btn pri" id="d-log">Log buy</button>
          <button class="btn" data-star="${c.id}" id="d-watch">${S.watchlist.some(w => String(w.eaId) === String(c.id)) ? "Stop watching" : "Watch"}</button>
          ${c.url ? `<a class="btn" href="${esc(c.url)}#prices" target="_blank">FUT.GG ↗</a>` : ""}<a class="btn" href="${esc(fbUrl(c))}" target="_blank">FUTBIN ↗</a></div>${log}
      </div><div>${chart(c, st)}
        <div class="tw" style="margin-top:10px"><table><thead><tr><th class="l">Strategy</th><th>Valid</th><th>Max buy</th><th>Sell</th><th>Net</th><th>Score</th><th>Signal</th><th class="l">Why</th></tr></thead>
        <tbody>${r.all.map(strRow).join("")}</tbody></table></div>
        <div class="note" style="margin-top:6px">${esc(st.rule || "")}</div></div></div></div>`;
  }
  function bindDetail() {
    const on = (s, fn) => { const el = $(s); if (el) el.onclick = fn; };
    on("#d-close", () => { S.sel = null; render(); });
    on("#d-watch", () => toggleWatch(S.sel));
    on("#d-log", () => { S.logFor = S.sel; render(); });
    on("#lg-ok", async () => {
      const c = S.data.cards.find(x => x.id === S.sel), r = rowFor(c, regime());
      S.positions.push({ id: "p" + now(), eaId: c.id, name: nameOf(c), rating: c.rating, group: c.group, strategy: r.st.key, exitPrice: r.st.exit || null,
        qty: Math.max(1, +$("#lg-q").value || 1), buyPrice: +$("#lg-p").value, targetSell: +$("#lg-t").value || null, buyTs: now() });
      await save("positions", S.positions); S.logFor = null; location.hash = "#portfolio";
    });
    document.querySelectorAll("[data-copy]").forEach(el => el.onclick = () => {
      navigator.clipboard.writeText(el.dataset.copy).then(() => { const s = el.querySelector("small"); const t = s.textContent; s.textContent = "COPIED"; setTimeout(() => (s.textContent = t), 900); }).catch(() => {});
    });
  }

  function planCard() {
    if (!S.data) return "";
    const p = R.dayPlan(now(), S.data.events);
    const col = { BUY: "#22c55e", SELL: "#f87171", CALM: "#93c5fd", NEUTRAL: "#94a3b8" }[p.mode];
    const open = S.positions.filter(x => !x.sellPrice);
    const act = open.map(x => ({ x, ps: R.positionStatus(x, S.data.cards.find(c => String(c.id) === String(x.eaId)), S.data.events, regime().state, now()) }))
      .filter(a => a.ps && a.ps.level !== "HOLD");
    return `<div class="card" style="border-color:${col}55"><div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap">
      <div><span class="sig" style="background:${col}22;color:${col}">${p.mode}</span> <b>${esc(p.title)}</b></div>
      ${p.nextEvent ? `<span class="mut">Next content: ${esc(p.nextEvent.label)} ${new Date(p.nextEvent.ts).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit" })}</span>` : ""}</div>
      ${p.warn ? `<div class="neg" style="margin-top:6px">${esc(p.warn)}</div>` : ""}
      <ul class="why">${p.tasks.map(t => `<li>${esc(t)}</li>`).join("")}</ul>
      ${act.length ? `<div style="margin-top:6px"><b>Your positions:</b> ${act.map(a => `<span class="${a.ps.level === "SELL" ? "neg" : ""}">${esc(a.x.name)} – ${esc(a.ps.reasons[0])}</span>`).join(" · ")} <a href="#portfolio">Show</a></div>` : ""}</div>`;
  }

  function viewRadar(onlyRebound) {
    let list = rows(onlyRebound ? "rebound" : null);
    _cnt = list.filter(r => R.isBuy(r.st.signal)).length;
    const top = !onlyRebound && S.view === "top";
    if (top) list = list.filter(r => R.SIG_RANK[r.st.signal] >= R.SIG_RANK.WATCH || r.rank <= 10).slice(0, 10);
    const head = onlyRebound
      ? `<div class="card"><h2>Rebound – cards that have fallen and are slowing down</h2><div class="note">A fall is never enough: it needs a confirmed ceiling (at least 2 peaks), a higher low, no ongoing fall in the last hour, no crash that points to a new version/SBC, and the card type as a whole must not be falling.</div></div>` : "";
    return banners() + (onlyRebound ? "" : notifCard() + planCard()) + kpis() + detail() + head + filtersHtml(!onlyRebound, onlyRebound) + (top ? `<div class="note" style="margin-bottom:6px">Top 10 by signal, reliability and score. Switch to "All" for the full list.</div>` : "") + table(list);
  }


  // Kalkylator: priset du ser i spelet → snipe, bud, sälj, netto. Båda lägena sida vid sida.
  function calcHtml() {
    const v = S.calcPrice || "";
    let out = '<span class="mut">Enter the lowest BIN you see in the game.</span>';
    if (+v >= 1000) {
      const card = S.calcId ? S.data.cards.find(x => x.id === S.calcId) : null;
      const m = R.snipeCalc(+v, card, Object.assign({}, S.settings, { bidSellMode: "markup" }));
      const d = card ? R.snipeCalc(+v, card, Object.assign({}, S.settings, { bidSellMode: "median" })) : null;
      const line = (t, k, hint) => k ? `<tr><td class="l">${t}<br><span class="mut">${hint}</span></td><td><b data-copy="${k.maxSnipe}" style="cursor:pointer">${fmt(k.maxSnipe)}</b></td><td data-copy="${k.maxBid}" style="cursor:pointer">${fmt(k.maxBid)}</td><td data-copy="${k.sell}" style="cursor:pointer">${fmt(k.sell)}</td><td class="pos">${fmt(k.net)}</td><td class="pos">${fmt(k.netBid)}</td></tr>` : `<tr><td class="l">${t}</td><td colspan="5" class="mut">not possible with at least ${fmt(S.settings.bidMinNet)} net</td></tr>`;
      out = `<div class="tw"><table><thead><tr><th class="l">Mode</th><th>Snipe ≤</th><th>Max bid</th><th>List at</th><th>Net snipe</th><th>Net bid</th></tr></thead><tbody>
        ${line("Fast (Marko)", m, "more hits, about 2k below")}${card ? line("Big profit", d, `needs ${S.settings.bidMinRoi}% ROI, rare`) : ""}</tbody></table></div>
        <div class="note">${card ? `Based on ${esc(nameOf(card))}: the history is scaled to your price, and the sell price never goes above where the card has been (p90).` : "No card selected: market + markup. Select the card in the list to use its history too."} Click a number to copy it.</div>`;
    }
    return `<div class="card"><h2>Calculate with the price you see</h2><div class="form">
      <label>Lowest BIN in the game<input id="calc-p" type="number" step="250" value="${v}" placeholder="e.g. 59500"></label>
      <label>Card (optional)<select id="calc-c"><option value="">– none –</option>${(S.calcOpts || []).map(r => `<option value="${r.c.id}"${S.calcId === r.c.id ? " selected" : ""}>${esc(r.name)} ${r.c.rating || ""}</option>`).join("")}</select></label></div>
      <div id="calc-out" style="margin-top:8px">${out}</div></div>`;
  }

  // Topp 10 trending (FUTBIN Popular) med snipe-siffror och status.
  function topHtml() {
    if (!S.pop) return `<div class="card"><h2>Top 10 trending</h2><div class="mut">Open <a href="https://www.futbin.com/27/popular" target="_blank">futbin.com/27/popular</a> to load the top list.</div></div>`;
    const inB = S.f.topBudget !== false;
    const { rows, old, limit, total } = R.topTrending(S.pop, S.data.cards, S.settings, now(), S.futbinPrices, S.data.generated_at, 10, inB);
    return `<div class="card"><h2>Top 10 trending <span class="mut">FUTBIN Popular, read ${Math.round((now() - S.pop.ts) / 60000)} min ago</span></h2>
      ${old ? `<div class="banner warn">The list is more than ${S.settings.popularMaxAgeH} h old – open FUTBIN Popular again.</div>` : ""}
      <div style="margin:6px 0"><label class="mut"><input type="checkbox" id="top-budget"${inB ? " checked" : ""}> Only cards within my limit per card (${fmt(5000)}–${fmt(limit)})</label> <span class="note">${inB ? `the 10 most popular of ${total} you can afford` : "the full top 10"}</span></div>
      <div class="note">Marko’s advice: follow the most popular cards. The numbers are market + markup with at least ${fmt(S.settings.bidMinNet)} net (at least ${S.settings.markupMinRoi}% on expensive cards), never above where the card has been. Yellow = the radar advises against it right now, with the reason.</div>
      <div class="tw"><table><thead><tr><th>#</th><th class="l">Player</th><th>Price now</th><th>Snipe ≤</th><th>Max bid</th><th>List at</th><th>Net snipe / bid</th><th class="l">Status</th></tr></thead><tbody>
      ${rows.map(r => `<tr ${r.c ? `data-id="${r.c.id}"` : ""}><td>${r.it.rank}</td><td class="l"><a href="${esc(r.it.url)}" target="_blank">${esc(r.it.name)}</a> ${r.it.rating || ""}<br><span class="mut">${esc(r.it.version || (r.c && r.c.rarity) || "")}</span></td>
        <td>${fmt(r.mkt)}<br><span class="mut">${r.src}</span></td>
        <td>${r.k ? `<b data-copy="${r.k.maxSnipe}" style="cursor:pointer">${fmt(r.k.maxSnipe)}</b>` : "–"}</td><td>${r.k ? `<span data-copy="${r.k.maxBid}" style="cursor:pointer">${fmt(r.k.maxBid)}</span>` : "–"}</td><td>${r.k ? fmt(r.k.sell) : "–"}</td>
        <td class="pos">${r.k ? `${fmt(r.k.net)} / ${fmt(r.k.netBid)}` : "–"}</td>
        <td class="l" style="white-space:normal">${r.ok ? `<span class="pos">OK</span>${r.why.length ? ` <span class="mut">${esc(r.why.join(" · "))}</span>` : ""}` : `<span style="color:#eab308">${esc(r.why.join(" · ") || "–")}</span>`}</td></tr>`).join("")}</tbody></table></div></div>`;
  }

  // ---------------------------------------------------------- snipe- och budlista
  function viewBids() {
    const reg = regime();
    let { rows: list, paused } = R.bidList(S.data.cards, S.settings, reg.state, pages(), nameOf, now(), 40, S.futbinPrices, S.data.generated_at);
    const popRank = id => R.popularityFor(id, S.pop, S.settings, now());
    if (S.f.bidPop) list = list.filter(r => popRank(r.c.id) != null);
    S.calcOpts = list;
    let h = banners() + `<div class="card"><h2>Snipe and bid list</h2>
      <div class="note">Cards that trade often, are not falling right now, and where a buy just below the market gives at least ${fmt(S.settings.bidMinNet)} net and ${S.settings.bidMinRoi}% ROI after tax.
      The price comes from FUTBIN if you opened the card there in the last ${S.settings.liveMaxMin} min (green), otherwise from the radar’s scan. The sell price never goes above where the card has been in the last 24h. <b>Max Buy Now</b> = highest price for a snipe. <b>Max bid</b> = highest bid on auctions. Search and bid yourself in the app.</div>
      <div class="note" style="margin-top:6px"><b>Best times:</b> Thursday 09:00–11:00 Swedish time (after Rivals rewards), one hour after pack releases on Friday/Saturday evening, and bids that end late at night. Avoid bidding wars – never go above the max bid.</div>
      <div class="note" style="margin-top:6px">Activity: "sold/h" comes from Recent Sales when you have opened the card on FUT.GG. Otherwise an estimate is shown (how often the lowest price changes).</div></div>`;
    h += calcHtml() + topHtml();
    if (paused) return h + `<div class="banner err">${paused}</div>`;
    if (!list.length) return h + `<div style="margin-bottom:8px"><label class="mut"><input type="checkbox" id="bid-pop"${S.f.bidPop ? " checked" : ""}> FUTBIN popular only (Marko’s method)</label></div><div class="card mut">No cards meet the requirements right now.${S.f.bidPop ? " No popular cards meet the requirements – turn off \"FUTBIN popular only\" or open FUTBIN Popular again." : " Try raising \"Bid list: max price\" or lowering the min profit in Settings."}</div>`;
    h += `<div style="margin-bottom:8px"><label class="mut" style="margin-right:12px"><input type="checkbox" id="bid-marko"${S.settings.bidSellMode === "markup" ? " checked" : ""}> Marko’s pricing (market + markup, at least ${fmt(S.settings.bidMinNet)} net)</label><label class="mut" style="margin-right:12px"><input type="checkbox" id="bid-pop"${S.f.bidPop ? " checked" : ""}> FUTBIN popular only (Marko’s method)</label><button class="btn" id="bid-copy">Copy the list as text</button> <button class="btn" id="bid-marko-preset" title="40–120k cards, market + markup, popular only">Marko’s setup (40–120k)</button> <span class="note">${R.cardCount(list.length)} · ${fmt(S.settings.bidMinPrice)}–${fmt(Math.min(S.settings.bidMaxPrice, S.settings.budget * S.settings.maxPlayerPct / 100))}</span>
      ${S.settings.bidMaxPrice > S.settings.budget * S.settings.maxPlayerPct / 100 ? `<div class="note">The ceiling is your limit per card: ${S.settings.maxPlayerPct}% of the budget = ${fmt(S.settings.budget * S.settings.maxPlayerPct / 100)}. Raise "Max per player" in Settings if you want to include more expensive cards (Marko goes up to 120k with a budget of 6M+).</div>` : ""}</div>
      <div class="tw"><table><thead><tr><th class="l">Player</th><th>Price now</th><th>Max Buy Now</th><th>Max bid</th><th>Sell</th><th>Net snipe</th><th>Net bid</th><th class="hide-m">Below price</th><th>Activity</th><th class="hide-m">1h / 6h</th></tr></thead><tbody>
      ${list.map(r => `<tr data-id="${r.c.id}"><td class="l"><b>${esc(r.name)}</b> ${r.c.rating || ""}<br><span class="mut">${esc(rar(r.c))}${r.c.club ? " · " + esc(r.c.club) : ""}${r.totw ? ' · <span style="color:#eab308">in packs right now</span>' : ""}</span></td>
        <td>${fmt(r.mkt)}<br><span class="${r.src === "FUTBIN" ? "pos" : "mut"}">${r.src} ${r.srcAge != null ? r.srcAge + " min" : ""}</span>${r.diff != null && Math.abs(r.diff) >= 2 ? `<br><span class="mut">FUT.GG ${fmt(r.c.price)}</span>` : ""}</td><td><b data-copy="${r.maxSnipe}" style="cursor:pointer">${fmt(r.maxSnipe)}</b>${r.buyNow ? '<br><span class="pos">buy now</span>' : r.check ? '<br><span style="color:#eab308">unusually low – check in the game</span>' : ""}</td>
        <td data-copy="${r.maxBid}" style="cursor:pointer">${fmt(r.maxBid)}</td><td>${fmt(r.sell)}</td><td class="pos">${fmt(r.net)}<br><span class="mut">${r.roi}%</span></td><td class="pos">${fmt(r.netBid)}</td>
        <td class="hide-m">${r.under > 0 ? "−" + r.under + "%" : "below max"}</td>
        <td>${popRank(r.c.id) ? `<span class="pos">#${popRank(r.c.id)}</span> ` : ""}${r.sph != null ? `<b>${r.sph}</b> sold/h` : `<span class="mut" title="estimate">${Math.round((r.liq || 0) * 100)}%*</span>`}</td>
        <td class="hide-m">${pct(r.c.ch?.["1h"])} ${pct(r.c.ch?.["6h"])}</td></tr>`).join("")}</tbody></table></div>`;
    return h;
  }
  function bindBids() {
    const tb = $("#top-budget");
    if (tb) tb.onchange = () => { S.f.topBudget = tb.checked; save("filters", S.f); render(); };
    const cp = $("#calc-p"), cc = $("#calc-c");
    const redraw = () => { const o = document.createElement("div"); o.innerHTML = calcHtml(); $("#calc-out").innerHTML = o.querySelector("#calc-out").innerHTML;
      document.querySelectorAll("#calc-out [data-copy]").forEach(el => el.onclick = () => { navigator.clipboard.writeText(el.dataset.copy); el.style.color = "#22c55e"; }); };
    if (cp) cp.oninput = () => { S.calcPrice = cp.value; redraw(); };
    if (cc) cc.onchange = () => { S.calcId = cc.value ? +cc.value : null; const r = (S.calcOpts || []).find(x => x.c.id === S.calcId); if (r && !S.calcPrice) { S.calcPrice = r.mkt; cp.value = r.mkt; } redraw(); };
    const mp = $("#bid-marko-preset");
    if (mp) mp.onclick = async () => {
      S.settings = Object.assign({}, S.settings, { bidMinPrice: 40000, bidMaxPrice: 120000, bidSellMode: "markup" });
      S.f.bidPop = true; await save("filters", S.f); await save("settings", S.settings); render();
    };
    const bm = $("#bid-marko");
    if (bm) bm.onchange = async () => { S.settings = Object.assign({}, S.settings, { bidSellMode: bm.checked ? "markup" : "median" }); await save("settings", S.settings); render(); };
    const bp = $("#bid-pop");
    if (bp) bp.onchange = () => { S.f.bidPop = bp.checked; save("filters", S.f); render(); };
    const b = $("#bid-copy");
    if (b) b.onclick = () => {
      const { rows: list } = R.bidList(S.data.cards, S.settings, regime().state, pages(), nameOf, now(), 40, S.futbinPrices, S.data.generated_at);
      const txt = list.map(r => `${r.name} ${r.c.rating || ""} (${r.c.rarity || ""}) – max bid ${r.maxBid} · max Buy Now ${r.maxSnipe} · sell ${r.sell}`).join("\n");
      navigator.clipboard.writeText(txt).then(() => (b.textContent = "Copied ✓"));
    };
    document.querySelectorAll("[data-copy]").forEach(el => el.onclick = e => { e.stopPropagation(); navigator.clipboard.writeText(el.dataset.copy); el.style.color = "#22c55e"; });
    document.querySelectorAll("tbody tr[data-id]").forEach(tr => tr.onclick = () => { S.sel = +tr.dataset.id; location.hash = "#radar"; });
  }

  // Senaste notiserna från tillägget (sparas när de skickas). Klick öppnar kortet.
  function notifCard() {
    const log = (S.notifLog || []).filter(n => now() - n.ts < 24 * 3600000);
    if (!log.length) return "";
    const ago = ts => { const m = Math.round((now() - ts) / 60000); return m < 60 ? `${m} min` : `${Math.round(m / 60)} h`; };
    return `<div class="card"><h2>Latest notifications <span class="mut">${log.length} in the last 24h</span></h2>
      ${log.slice(0, 8).map(n => {
        const c = n.eaId && S.data ? S.data.cards.find(x => String(x.id) === String(n.eaId)) : null;
        const now_ = c ? ` · <span class="mut">now ${fmt(c.price)}</span>` : "";
        return `<div class="kv" ${n.eaId ? `data-notif="${n.eaId}" style="cursor:pointer"` : ""}><span><b>${esc(n.title)}</b><br><span class="mut">${esc(n.message)}</span></span><span class="mut" style="white-space:nowrap">${ago(n.ts)} ago${now_}</span></div>`;
      }).join("")}
      <div class="note">The signal was valid when the notification was sent – always check the price in the game before you buy.</div></div>`;
  }

  // ---------------------------------------------------------- pass
  const ideaOpts = () => ({ now: now(), nameOf, fbPrices: S.futbinPrices, genTs: S.data.generated_at, pageVerdicts: pages(), pop: S.pop, regime: regime().state, m24: regime().m24, events: S.data.events, window: S.data.window });
  const hoursText = h => { const m = Math.round(h * 60); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`; };
  const PASS_PAUSED = { "unsettled market": "The market is unsettled. Buy nothing now, sell what you have listed.", "data is too old": "The prices are too old. Wait for a new scan before you buy." };
  const METHOD_PAUSED = { ...PASS_PAUSED, "market is falling": "The market has fallen in the last 24h. Buy nothing now: more cards sell at a loss when it falls.", "unknown market": "The market’s move in the last 24h is unknown. Buy nothing now." };
  const cardLink = c => (c.url ? ` · <a href="${esc(c.url)}" target="_blank">FUT.GG</a>` : "");
  const tbl = (head, rows) => `<div class="tw"><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
  // Hur ofta kortet faktiskt säljs för listpriset eller mer. Bara när du öppnat kortet på FUTBIN eller FUT.GG.
  // Ett billigt kort visar antal och tid: sidan täcker ofta bara någon minut, så ett tal per timme lovar för mycket.
  const soldNote = r => (r.soldCount ? `<br><span class="pos">${r.soldCount} sold in ${M.soldTime(r.soldMin)}</span>` : r.listSold === null ? (Store.inExtension ? '<br><span class="mut">open FUTBIN</span>' : "")
    : `<br><span class="${r.listSold >= 3 ? "pos" : r.listSold >= 1 ? "mut" : "neg"}">${Math.round(r.listSold)} sold/h</span>${r.listShare === null ? "" : `<br><span class="mut">${Math.round(r.listShare * 100)}% sold</span>`}`);
  // Köplistan i Pass och Lazy. attr = knappens data-attribut. Netto räknas på Köp ≤, och på snipepriset på raden under.
  // När priserna på ett billigt kort lästes: de billigaste byts hela tiden.
  const readNote = r => (r.readTs ? ` · <span class="mut">read ${Math.max(0, Math.round((now() - r.readTs) / 60000))} min ago</span>` : "");
  const buyTable = (rows, attr) => tbl('<th class="l">Player</th><th>Buy ≤</th><th>List at</th><th class="hide-m">Net</th><th></th>',
    rows.map((r, i) => `<tr><td class="l" style="white-space:normal"><b>${esc(r.name)}</b> ${r.c.rating || ""} <span class="mut">${esc(r.c.rarity || "")}</span><br>${r.risk ? `<span style="color:#eab308">now ${fmt(r.m)}, uncertain: ${esc(r.risk)}</span>` : r.buyNow ? `<span class="pos">buy now ${fmt(r.m)}</span>` : `<span class="mut">now ${fmt(r.m)}${r.wait ? ". " + esc(r.wait) : ""}</span>`}${readNote(r)}${r.have ? ` <span class="mut">· you have ${r.have}</span>` : ""}${cardLink(r.c)} · <a href="${esc(fbSalesUrl(r.c))}" target="_blank">FUTBIN</a></td>
      <td><b class="pos">${fmt(r.buyMax)}</b>${r.snipe ? `<br><span class="mut">snipe ${fmt(r.snipe)}</span>` : ""}</td><td><b style="color:#60a5fa">${fmt(r.sell)}</b>${soldNote(r)}</td><td class="hide-m">${fmt(R.netProfit(r.buyMax, r.sell))}${r.snipe ? `<br><span class="mut">${fmt(R.netProfit(r.snipe, r.sell))}</span>` : ""}</td>
      <td><button class="btn pri" data-${attr}="${i}">Bought</button></td></tr>`).join(""));
  function viewPass() {
    const v = R.passView(S.data.cards, S.settings, S.positions, { ...ideaOpts(), stale: stale() });
    const lower = v.open.filter(o => o.lowerTo), out = v.open.filter(o => !o.lowerTo), tied = v.open.reduce((sum, o) => sum + o.p.buyPrice * o.p.qty, 0);
    S.passBuys = v.buys; S.passOpen = v.open;
    const sold = o => `<button class="btn" data-psold="${esc(o.p.id)}">Sold for ${fmt(o.p.targetSell)}</button>`;
    let h = banners() + `<div class="card"><h2>Session <span class="mut">${v.open.length} listed, bought for ${fmt(tied)} · last 12 h: ${v.sold} sold, <span class="${v.net >= 0 ? "pos" : "neg"}">${v.net > 0 ? "+" : ""}${fmt(v.net)}</span></span></h2>
      <div class="note">Search with <b class="pos">Buy ≤</b> as max Buy Now, list right away at <b style="color:#60a5fa">List at</b> and leave it listed. Only lower the price when the card shows up under Lower the price.${Store.inExtension ? " Open the FUT.GG link once per card before you search: the prices are then set from the real sales." : ""}</div>
      ${S.passSold ? `<div style="margin-top:8px">${esc(S.passSold.name)} logged as sold for ${fmt(S.passSold.sellPrice)}. <button class="btn sm" id="pass-undo">Undo</button></div>` : ""}</div>`;
    if (lower.length) h += `<div class="card" style="border-color:#eab30888"><h2>Lower the price (${lower.length})</h2>${tbl('<th class="l">Player</th><th class="hide-m">Bought for</th><th>Lower to</th><th class="hide-m">Net</th><th></th>',
      lower.map(o => { const net = R.netProfit(o.p.buyPrice, o.lowerTo); return `<tr><td class="l" style="white-space:normal"><b>${esc(o.p.name)}</b> ${o.p.rating || ""}<br><span class="mut">${esc(o.reasons[0].split(" – lower")[0])}</span></td><td class="hide-m">${fmt(o.p.buyPrice)}</td>
        <td><b style="color:#60a5fa">${fmt(o.lowerTo)}</b><br><span class="mut">listed at ${fmt(o.p.targetSell)}</span></td><td class="hide-m ${net >= 0 ? "pos" : "neg"}">${fmt(net)}</td>
        <td style="white-space:normal"><button class="btn pri" data-plower="${esc(o.p.id)}">Lowered</button> ${sold(o)}</td></tr>`; }).join(""))}</div>`;
    h += `<div class="card"><h2>Buy${v.buys.length ? ` <span class="mut">${v.buys.filter(r => r.buyNow).length} below the limit now</span>` : ""}</h2>${v.paused ? `<div class="neg">${esc(PASS_PAUSED[v.paused])}</div>`
      : !v.buys.length ? '<div class="mut">No card is close to its max buy right now. The list updates automatically.</div>'
      : buyTable(v.buys, "pbuy")}
      <div class="note" style="margin-top:8px">Cards at 10–200k that sell often, at least ${fmt(S.settings.bidMinNet)} net. Cards you can buy now are at the top. Then cards to snipe: buy 2,000–3,000 below the price now and list 2,000–5,000 above it, at a price the card has often reached in the last 24h. Where that does not work, the 24h low or 6% below the normal price is used. ${Store.inExtension ? "Open the FUTBIN link before you buy: the list price is then checked against real sales, and cards that sell too rarely are removed. " : ""}After you buy 3 of the same card, it leaves the list until you have sold.</div></div>`;
    if (out.length) h += `<div class="card"><h2>Listed for sale (${out.length})</h2>${tbl('<th class="l">Player</th><th class="hide-m">Bought for</th><th>Listed at</th><th>Lower in</th><th></th>',
      out.map(o => `<tr><td class="l" style="white-space:normal"><b>${esc(o.p.name)}</b> ${o.p.rating || ""}</td><td class="hide-m">${fmt(o.p.buyPrice)}</td><td><b style="color:#60a5fa">${fmt(o.p.targetSell)}</b></td>
        <td>${o.hoursLeft > 0 ? hoursText(o.hoursLeft) : '<span class="mut">price is right</span>'}</td><td>${sold(o)}</td></tr>`).join(""))}</div>`;
    return h;
  }
  function bindPass() {
    const change = async (id, fields) => { S.positions = S.positions.map(p => (p.id === id ? { ...p, ...fields } : p)); await save("positions", S.positions); render(); };
    const openRow = id => S.passOpen.find(o => o.p.id === id);
    document.querySelectorAll("[data-pbuy]").forEach(el => el.onclick = async () => { if (await logBuy(S.passBuys[+el.dataset.pbuy])) render(); });
    document.querySelectorAll("[data-plower]").forEach(el => el.onclick = () => change(el.dataset.plower, { targetSell: openRow(el.dataset.plower).lowerTo }));
    document.querySelectorAll("[data-psold]").forEach(el => el.onclick = () => {
      const { p } = openRow(el.dataset.psold);
      S.passSold = { id: p.id, name: p.name, sellPrice: p.targetSell };
      change(p.id, { sellPrice: p.targetSell, sellTs: now() });
    });
    const undo = $("#pass-undo");
    if (undo) undo.onclick = () => { const { id } = S.passSold; S.passSold = null; change(id, { sellPrice: null, sellTs: null }); };
  }
  // Loggar ett köp från Pass eller Köpförslag. Kort i de två stegen följs i fliken Pass.
  async function logBuy(r) {
    const answer = prompt(`What did you pay for ${r.name}?`, String(r.buyNow ? Math.min(r.m, r.buyMax) : r.buyMax));
    if (answer == null) return false;
    const price = R.parseCoins(answer);
    if (!price || price < r.buyMax / 2) { alert("Enter the full price, for example 54500."); return false; }
    const base = { id: "p" + now(), eaId: r.c.id, name: r.name, rating: r.c.rating, group: r.c.group, qty: 1, buyPrice: price, targetSell: r.sell, buyTs: now() };
    S.positions = [...S.positions, r.tier ? { ...base, strategy: "pass", ...(r.holdH ? { holdH: r.holdH } : {}) } : { ...base, strategy: "idea", exitPrice: roundDownSafe(price * 0.95) }];
    await save("positions", S.positions);
    return true;
  }

  // ---------------------------------------------------------- köpförslag
  function ideaSpark(r) {
    const p = (r.c.spark || []).slice();
    if (p.length < 4) return "";
    const W = 150, H = 42, all = p.concat([r.buyMax, r.sell]);
    const lo = Math.min(...all), hi = Math.max(...all), y = v => H - 3 - (v - lo) / Math.max(1, hi - lo) * (H - 6), x = i => i / (p.length - 1) * W;
    return `<svg width="${W}" height="${H}" style="display:block"><line x1="0" x2="${W}" y1="${y(r.sell)}" y2="${y(r.sell)}" stroke="#60a5fa" stroke-dasharray="3 3"/>
      <line x1="0" x2="${W}" y1="${y(r.buyMax)}" y2="${y(r.buyMax)}" stroke="#22c55e" stroke-dasharray="3 3"/>
      <polyline fill="none" stroke="#e6edf3" stroke-width="1.5" points="${p.map((v, i) => x(i).toFixed(1) + "," + y(v).toFixed(1)).join(" ")}"/></svg>`;
  }
  function ideaHits(r) {
    const dip = r.dip == null ? '<span class="mut">–</span>' : `<span class="${r.dip >= 0.05 ? "pos" : r.dip ? "" : "mut"}">${r.dip >= 0.2 ? "over 20" : Math.round(r.dip * 100)}%</span>`;
    const sold = r.hits == null ? "" : `<br><span class="${r.hits >= 10 ? "pos" : r.hits < 3 ? "neg" : "mut"}">${r.hits} sold/h</span>`;
    return dip + sold;
  }
  function viewIdeas() {
    const sort = S.f.ideaSort === "hits" ? "hits" : "safe";
    const rows = R.buyIdeas(S.data.cards, S.settings, { ...ideaOpts(), limit: 40, sort, planOnly: !!S.f.ideaPlan });
    const nowN = rows.filter(r => r.buyNow).length;
    let h = banners() + `<div class="card"><h2>Buy ideas ${rows.length ? `<span class="mut">${rows.length} found · ${nowN} can be bought right away</span>` : ""}</h2>
      <div class="note"><b>Cards at their 24h low first</b>, then cards at least 6% below the normal price as a backup (★ = sells often), with the biggest discount at the top and at least ${fmt(S.settings.bidMinNet)} profit after tax per card. After that, other safe cards. The radar reads each card’s own price graph and removes cards that are crashing, spiking, choppy or in packs. Green line = buy ≤, blue = list at. Updates every 5 minutes (prices every 3).</div>
      <div class="note" style="margin-top:6px;border-left:3px solid #22c55e;padding-left:8px"><b>How to actually get the cards:</b> Cards listed below the lowest price are usually bought by bots within seconds, so Buy Now snipes at 4–8% below are rare by hand. <b>Bids work better:</b> search for the player, set <i>Max Bid Price</i> = Max bid, and bid on auctions that end within ~10 min. Bid on 5–10 cards at the same time – you will win a few.</div>
      <div class="note" style="margin-top:6px;border-left:3px solid #60a5fa;padding-left:8px"><b>More hits when you search:</b> choose the sorting <i>Most hits first</i>. <b>Hits</b> shows how often the lowest price reached your max buy in the last 6 hours. Skip cards at 0%. Open the FUT.GG link before you search for a card for long: it then also shows how many sold per hour at your max buy or less, and 10/h or more is good.</div>
      <div class="form" style="margin-top:8px">
        <label>Sort by<select id="id-sort"><option value="safe"${sort === "safe" ? " selected" : ""}>24h low first</option><option value="hits"${sort === "hits" ? " selected" : ""}>Most hits first</option></select></label>
        <label>Price<select id="id-plan"><option value="">All</option><option value="1"${S.f.ideaPlan ? " selected" : ""}>30–200k: 24h low and 6% below</option></select></label>
        <label>Min profit<select id="id-roi">${[2, 3, 4, 5, 6].map(v => `<option value="${v}"${(S.settings.ideaMinRoi ?? 4) === v ? " selected" : ""}>${v}% (max buy ${v < 4 ? "closer to" : v > 4 ? "further from" : "–"} the price)</option>`).join("")}</select></label></div>
      <div class="note" style="margin-top:6px"><b>Cards at 30–200k that sell often:</b> <b>24h low</b> = the price is at its lowest level of the last 24h. List at the normal price (median of the last 3 h). <b>6% below</b> is the backup when nothing is at its 24h low. List at a level the card reached in at least 7 of 10 three-hour periods in the last 24h. Both are paused when the market is volatile or crashing, and from 24 hours before a known release until 6 hours after. Buy fast: waiting 10 minutes took almost half the profit in the test. Session, FUT.GG and FUTBIN instead show 2,000–3,000 below the price now when possible. Other cards follow the min profit.</div>
      <div class="note" style="margin-top:6px"><b>Buy now</b> = the price is already below your max buy – check in the game and buy. Lower min profit = easier to get, but less profit per card. List at "List at". <b>Not sold in 3 hours?</b> Lower to the lowest price, but not below your break-even price. In the test, about 6 of 10 cards had sold by then (7 of 10 at the 24h low). Selling at a loss after exactly 3 hours ate up all the profit. If you log the buy with "Bought", you get a reminder.</div>
      <div class="note" style="margin-top:6px">Confidence: 0–6 points for a moderate swing, smooth graph, regular sales, stable trend, many earlier peaks and a price of 10–20k. HIGH = 5–6, MEDIUM = 4, LOW = 0–3 or less than 24 h of graph. 24h low counts as HIGH and 6% below as MEDIUM. <b>Click the FUT.GG link</b> on a card – the extension then reads FUT.GG’s 3-day graph and raises the confidence one step if it confirms (or lowers it if it advises against). The radar’s own graph: ${S.data.history_hours} h.</div></div>`;
    if (!rows.length) return h + `<div class="card mut">No cards are at a good buy price right now. Check again in a while – the list updates automatically.</div>`;
    h += `<div class="tw"><table><thead><tr><th class="l">Player</th><th class="hide-m">Graph</th><th>Price now</th><th>Buy ≤</th><th>Distance</th><th>Hits</th><th>Max bid</th><th>List at</th><th>Net</th><th>Confidence</th><th class="l hide-m">Why</th><th></th></tr></thead><tbody>
      ${rows.map((r, i) => `<tr data-id="${r.c.id}"><td class="l"><b>${esc(r.name)}</b> ${r.c.rating || ""}${r.popular ? ' <span style="color:#facc15" title="Popular, sells often">★</span>' : ""}<br><span class="mut">${esc(rar(r.c))}</span>${r.c.url ? ` · <a href="${esc(r.c.url)}" target="_blank" data-ext="1">FUT.GG</a>` : ""}</td>
        <td class="hide-m">${ideaSpark(r)}</td>
        <td>${fmt(r.m)}<br><span class="mut">${r.src}</span></td>
        <td><b data-copy="${r.buyMax}" style="cursor:pointer">${fmt(r.buyMax)}</b>${r.buyNow ? '<br><span class="pos">buy now</span>' : ""}</td>
        <td class="${r.gap <= 2 ? "pos" : r.gap <= 5 ? "" : "mut"}">${r.gap ? "−" + r.gap + "%" : "now"}</td>
        <td>${ideaHits(r)}</td>
        <td data-copy="${r.maxBid}" style="cursor:pointer">${fmt(r.maxBid)}</td>
        <td data-copy="${r.sell}" style="cursor:pointer"><b>${fmt(r.sell)}</b></td>
        <td class="pos">${fmt(r.net)}<br><span class="mut">${r.roi}% · bid ${fmt(r.netBid)}</span></td>
        <td><span class="r-${r.conf === "HIGH" ? "LOW" : r.conf === "MEDIUM" ? "MEDIUM" : "HIGH"}">${r.conf}</span><br><span class="mut">${{ low: "24h low", under: "6% below" }[r.tier] || r.points + "/6"}</span></td>
        <td class="l hide-m" style="white-space:normal;min-width:240px;max-width:320px"><span class="mut">${esc(r.why.join(" · "))}</span></td>
        <td><button class="btn sm" data-ilog="${i}">Bought</button></td></tr>`).join("")}</tbody></table></div>
      <div class="note">Click a number to copy it. "Bought" logs the card with its target price, so you get a notification when it is time to lower the price or sell. Cards at the 24h low or 6% below go to the Session tab, the rest to Portfolio.</div>`;
    S.ideaRows = rows;
    return h;
  }
  function bindIdeas() {
    const so = $("#id-sort"), ro = $("#id-roi");
    if (so) so.onchange = () => { S.f.ideaSort = so.value; save("filters", S.f); render(); };
    const pl = $("#id-plan"); if (pl) pl.onchange = () => { S.f.ideaPlan = !!pl.value; save("filters", S.f); render(); };
    if (ro) ro.onchange = async () => { S.settings = Object.assign({}, S.settings, { ideaMinRoi: +ro.value }); await save("settings", S.settings); render(); };
    document.querySelectorAll("[data-copy]").forEach(el => el.onclick = e => { e.stopPropagation(); navigator.clipboard.writeText(el.dataset.copy); el.style.color = "#22c55e"; });
    document.querySelectorAll("[data-ilog]").forEach(el => el.onclick = async e => {
      e.stopPropagation();
      if (!await logBuy(S.ideaRows[+el.dataset.ilog])) return;
      el.textContent = "Logged ✓"; el.disabled = true;
    });
    document.querySelectorAll("a[data-ext]").forEach(a => a.onclick = e => e.stopPropagation());
    document.querySelectorAll("tbody tr[data-id]").forEach(tr => tr.onclick = () => { S.sel = +tr.dataset.id; location.hash = "#radar"; });
  }
  const roundDownSafe = v => R.roundDown ? R.roundDown(v) : Math.floor(v / 100) * 100;

  // ---------------------------------------------------------- fodder
  function viewFodder() {
    const rows = R.fodderBoard(S.data.cards, S.settings);
    const SC = { BUY: "#22c55e", SELL: "#60a5fa", WAIT: "#9ca3af", FLAT: "#6b7280" };
    let h = banners() + `<div class="card"><h2>Fodder – quick flips by rating</h2>
      <div class="note">The floor price for each rating (the cheapest gold cards) swings during the day: <b>pack releases at 19:00 Swedish time</b> and Thursday’s Rivals rewards push it down, <b>new SBCs</b> and weekend demand push it up. Buy several of the cheapest cards when the rating says <b>BUY</b>, sell when it says <b>SELL</b> – usually within a day.</div>
      <div class="note" style="margin-top:6px">Try to buy with bids (many at the same time) and sell with 1 h listings in the evening. Net is after 5% tax per card. The radar now tracks gold cards rated 83+ from 500 coins – cards below 2,000 get their graph over the next few hours.</div></div>`;
    h += `<div class="tw"><table><thead><tr><th>Rating</th><th>Signal</th><th>Floor now</th><th>Buy ≤</th><th>Sell at</th><th>Net/card</th><th>× 10 cards</th><th class="hide-m">6h</th><th class="l">Cheapest right now</th></tr></thead><tbody>
      ${rows.map(r => r.none ? `<tr><td><b>${r.rating}</b></td><td colspan="8" class="l mut">not enough data yet (cards with a graph: ${r.cards.length})</td></tr>` :
        `<tr><td><b>${r.rating}</b></td><td><b style="color:${SC[r.signal]}">${r.signal}</b><br><span class="mut" style="white-space:normal">${esc(r.why)}</span></td>
        <td>${fmt(r.now)}</td><td><b data-copy="${r.buy}" style="cursor:pointer">${fmt(r.buy)}</b></td><td data-copy="${r.sell}" style="cursor:pointer"><b>${fmt(r.sell)}</b></td>
        <td class="${r.net > 0 ? "pos" : "neg"}">${fmt(r.net)}</td><td class="${r.net > 0 ? "pos" : "neg"}">${fmt(r.net * 10)}</td><td class="hide-m">${pct(r.ch6)}</td>
        <td class="l" style="white-space:normal">${r.cards.map(c => `<span data-id="${c.id}" style="cursor:pointer">${esc(nameOf(c))} <span class="mut">${fmt(c.price)}</span></span>`).join(" · ")}</td></tr>`).join("")}
      </tbody></table></div>`;
    return h;
  }

  function bindFodder() {
    document.querySelectorAll("[data-copy]").forEach(el => el.onclick = e => { e.stopPropagation(); navigator.clipboard.writeText(el.dataset.copy); el.style.color = "#22c55e"; });
  }

  // ---------------------------------------------------------- snipe-filter
  function viewFilters() {
    const s = Object.assign({}, S.settings, { bidSellMode: "markup" });
    const list = R.snipeFilters(S.data.cards, s, { now: now(), fbPrices: S.futbinPrices, genTs: S.data.generated_at, limit: 20 });
    const known = S.data.cards.filter(c => c.rarity).length;
    let h = banners() + `<div class="card"><h2>Snipe filters</h2>
      <div class="note">Ready-made searches for the transfer market. Instead of searching for one player, you search with a filter – then <b>all</b> underpriced cards in the filter can show up, and almost everything shown is profitable.</div>
      <ol class="why" style="margin:8px 0 0 18px">
        <li>Set the fields exactly as the card shows (Quality, Rarity, League …) and <b>Min/Max Buy Now</b>.</li>
        <li>Search. Change <b>Min Bid Price</b> one step (e.g. 150 → 200 → 250 → 150) between searches to get fresh results.</li>
        <li>Buy <b>only</b> players listed under "Buy if you see". Other cards in the results are cheaper cards that someone listed too high – leave them. List at the <b>List at</b> price (1 h, in the evening).</li>
      </ol>
      <div class="note" style="margin-top:6px">Min Buy Now is just above the cards in the filter that normally cost less – they would otherwise fill the results. Net assumes you pay Max Buy Now; cheaper finds give more. Avg ${S.settings.bidMinNet ? `at least ${fmt(S.settings.bidMinNet)}` : ""} net per buy, Marko’s pricing.</div>
      <div class="note" style="margin-top:6px">Metadata is available for ${fmt(known)} of ${fmt(S.data.cards.length)} cards (nation/position for ${fmt(S.data.cards.filter(c => c.nation).length)}) and more is added with every scan. "Unknown" = cards without metadata in the price range that can also show up – more unknown cards mean a bit more noise.</div></div>`;
    h += customHtml(s);
    h += `<h2 style="margin:14px 0 8px">The radar’s best filters right now</h2>`;
    const cov = Math.round(S.data.cards.filter(c => c.nation || c.pos).length / Math.max(1, S.data.cards.length) * 100);
    if (!list.length) return h + `<div class="card"><b>No clean filters yet – the radar is waiting for card data (${cov}% done).</b>
      <div class="note" style="margin-top:6px">A filter is only shown when the radar knows the type (rarity, league, nation, position) of almost all cards in the price range – otherwise unknown cards would fill your search results. The data collection looks up about 60 cards every 5 minutes, so more is added over the next few hours.</div></div>`;
    if (cov < 90) h += `<div class="banner info">Card data ${cov}% done – more and cleaner filters will show up over the next few hours.</div>`;
    list.forEach((f, i) => { h += filterCard(f, `#${i + 1}`); });
    return h;
  }
  function filterCard(f, label) {
    const txt = f.fields.map(([k, v]) => `${k}: ${v}`).join(" · ");
    return `<div class="card"><div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:start">
      <h2 style="margin:0">${label} ${esc(f.fields.filter(x => !/Buy Now/.test(x[0])).map(x => x[1]).join(" · "))}</h2>
      <button class="btn sm" data-ftxt="${esc(txt)}">Copy filter</button></div>
      <div class="kpis" style="margin-top:8px">${f.fields.map(([k, v]) => `<div class="kpi"><small>${esc(k)}</small><b${/Buy Now/.test(k) ? ` data-copy="${v}" style="cursor:pointer"` : ""}>${typeof v === "number" ? fmt(v) : esc(v)}</b></div>`).join("")}
        <div class="kpi"><small>Targets in the filter</small><b>${f.hits.length}</b><i>avg ${fmt(f.avgNet)} net</i></div>
        <div class="kpi"><small>Unknown in the range</small><b>${f.unknown}</b></div></div>
      <div class="tw"><table><thead><tr><th class="l">Buy if you see</th><th>Normal price</th><th>Below normal</th><th>List at</th><th>Net (bought at max)</th><th>Activity</th></tr></thead><tbody>
      ${f.hits.map(hh => `<tr data-id="${hh.x.c.id}"><td class="l"><b>${esc(nameOf(hh.x.c))}</b> ${hh.x.c.rating || ""}<br><span class="mut">${esc([hh.x.c.rarity, hh.x.c.pos, hh.x.c.nation, hh.x.c.club || hh.x.c.league].filter(Boolean).join(" · "))}</span></td>
        <td>${fmt(hh.x.m)}</td><td>−${hh.disc}%</td><td data-copy="${hh.x.sell}" style="cursor:pointer"><b>${fmt(hh.x.sell)}</b></td><td class="pos">${fmt(hh.net)}</td><td>${Math.round(hh.x.act * 100)}%*</td></tr>`).join("")}
      </tbody></table></div>
      ${f.ignore && f.ignore.length ? `<div class="note" style="margin-top:6px"><b>Can show up but are not bargains</b> (cheaper cards listed above their price – do not buy): ${f.ignore.map(x => `${esc(nameOf(x.c))} ${x.c.rating || ""} <span class="mut">(normally ${fmt(x.m)})</span>`).join(", ")}</div>` : ""}</div>`;
  }
  // Bygg eget filter: välj fält som i spelet, radarn räknar resten.
  function customHtml(s) {
    const o = S.fopts || (S.fopts = R.filterOptions(S.data.cards));
    const cf = S.f.cf || {};
    const sel = (d, label, map) => `<label>${label}<select data-cf="${d}"><option value="">All</option>${o[d].map(v => `<option value="${esc(v)}"${cf[d] === v ? " selected" : ""}>${esc((map && map[v]) || v)}</option>`).join("")}</select></label>`;
    let h = `<div class="card"><h2>Build your own filter</h2><div class="note">Choose the fields as in the game’s search. The radar works out Min/Max Buy Now and which cards are bargains in that filter.</div>
      <div class="form" style="margin-top:8px">${sel("q", "Quality", R.QUAL_SV)}${sel("r", "Rarity", R.RAR_SV)}${sel("p", "Position")}${sel("na", "Nation")}${sel("l", "League")}${sel("c", "Club")}
      <button class="btn sm" id="cf-clear" style="align-self:end">Clear</button></div></div>`;
    if (Object.values(cf).some(Boolean)) {
      const r = R.customFilter(S.data.cards, s, cf, { now: now(), fbPrices: S.futbinPrices, genTs: S.data.generated_at });
      if (r.none) h += `<div class="card mut">${R.cardCount(r.members)} match the filter, ${r.targets} of them work as targets right now – no Min/Max range gives at least ${fmt(S.settings.bidMinNet)} net without cheaper cards filling the results. Remove a field or try another one.</div>`;
      else h += filterCard(r, "Your filter:");
    }
    return h;
  }
  function bindFilterTab() {
    document.querySelectorAll("[data-cf]").forEach(el => el.onchange = () => { S.f.cf = Object.assign({}, S.f.cf, { [el.dataset.cf]: el.value }); save("filters", S.f); render(); });
    const cl = $("#cf-clear");
    if (cl) cl.onclick = () => { S.f.cf = {}; save("filters", S.f); render(); };
    document.querySelectorAll("[data-ftxt]").forEach(el => el.onclick = () => { navigator.clipboard.writeText(el.dataset.ftxt); el.textContent = "Copied ✓"; });
    document.querySelectorAll("[data-copy]").forEach(el => el.onclick = e => { e.stopPropagation(); navigator.clipboard.writeText(el.dataset.copy); el.style.color = "#22c55e"; });
    document.querySelectorAll("tbody tr[data-id]").forEach(tr => tr.onclick = () => { S.sel = +tr.dataset.id; location.hash = "#radar"; });
  }

  // ---------------------------------------------------------- lazy selling
  // Kolla alla: läser korten i listan som inte är kollade, se checkcards.js. key = listan i methods.js.
  // bidNow är Uppdatera vid auktionerna: läser om budkorten där bud har vunnit för gränsen, även om de nyss lästes.
  // Auktionerna byts hela tiden, så korten läses om efter AUCTIONS_MS.
  const AUCTIONS_MS = 10 * 60000;
  const isOld = (r, key) => now() - ((S.pageVerdicts[r.c.id] || {})[key] ?? 0) > AUCTIONS_MS;
  const UNCHECKED = { volume: r => r.sold == null || isOld(r, "auctionsTs"), bids: r => !r.won || isOld(r, "auctionsTs"), icons: r => !r.won || isOld(r, "auctionsTs"), bidNow: r => !!r.won && r.won.under > 0 };
  const checkRows = (key, lists) => (key === "bidNow" ? [...lists.icons, ...lists.bids] : lists[key]).filter(UNCHECKED[key]);
  const methodLists = () => M.lists(S.data.cards, S.settings, S.positions, { ...ideaOpts(), stale: stale() });
  function checkHtml(key, lists) {
    if (!Store.inExtension) return "";
    const run = S.check, left = checkRows(key, lists).length, mine = run && run.key === key;
    if (run && run.on) return mine ? `<div style="margin-bottom:8px"><button class="btn" id="check-stop">Stop</button> <span class="note">Reading ${esc(run.name)} (card ${run.n}). Keep the tab open.</span></div>` : "";
    const done = mine && run.text ? ` <span class="note">${esc(run.text)}</span>` : "";
    return left || done ? `<div style="margin-bottom:8px">${left ? `<button class="btn pri" data-check="${key}">${key === "bidNow" ? "Refresh" : "Check all"} (${left})</button>` : ""}${done}</div>` : "";
  }
  async function checkCards(key) {
    if (S.check && S.check.on) return;
    // Kort som lästes förra gången men ändå inte är kollade (inga eller för få sälj) tas sist, så att de inte stoppar de andra.
    const before = S.checkedBefore || new Set();
    S.check = { key, on: true, name: "", n: 0 };
    const next = async tried => {
      S.pageVerdicts = await Store.get("pageVerdicts", {});
      const left = checkRows(key, methodLists()).filter(r => !tried.has(r.c.id)), row = left.find(r => !before.has(r.c.id)) || left[0];
      return row && row.c;
    };
    const onStep = (c, n) => { S.check = { ...S.check, name: nameOf(c), n }; S.checkedBefore = new Set([...(S.checkedBefore || []), c.id]); renderCalm(); };
    let text;
    try {
      const { read, failed, blocked } = await self.RadarCheck.checkAll({ next, onStep, stopped: () => !!S.check.stop });
      text = `${R.cardCount(read)} read${failed ? `, ${failed} could not be read` : ""}.${blocked ? " FUT.GG is not responding as expected. Open a card yourself and see if the site works." : ""}`;
    } catch (e) { text = `Could not read the cards: ${e.message}`; }
    S.check = { key, on: false, text };
    renderCalm();
  }
  function bindCheck() {
    document.querySelectorAll("[data-check]").forEach(el => el.onclick = () => checkCards(el.dataset.check));
    const stop = $("#check-stop");
    if (stop) stop.onclick = () => { S.check = { ...S.check, stop: true }; };
  }
  function viewLazy() {
    const { paused, buys } = R.lazyList(S.data.cards, S.settings, S.positions, { ...ideaOpts(), stale: stale() });
    const many = M.lists(S.data.cards, S.settings, S.positions, { ...ideaOpts(), stale: stale() });
    S.lazyBuys = buys; S.volumeBuys = many.volume.filter(r => r.sold != null);      // okollade kort är inga köpförslag, se volumeIdea
    const noneText = !Store.inExtension ? "Only checked by the extension on the computer." : S.check && S.check.on ? "Wait while the cards are being read." : many.volume.some(UNCHECKED.volume) ? "Press Check all to read what is listed and selling right now. It takes up to three minutes." : "No cheap card sells often enough above the lowest price right now.";
    return banners() + `<div class="card"><h2>Lazy: buy right away, then snipe more <span class="mut">${R.cardCount(buys.length)}</span></h2>
      <div class="note">Search for the card with <b class="pos">Buy ≤</b> as max Buy Now, buy the cheapest one and list it at the <b style="color:#60a5fa">List at</b> price. Start from the top. If you want more copies of the same card: change max Buy Now to the <b>snipe</b> price and search for a few minutes. Press Bought, and the Session tab tells you when to lower the price.</div></div>
      <div class="card">${paused ? `<div class="neg">${esc(PASS_PAUSED[paused])}</div>` : !buys.length ? '<div class="mut">No card is cheap enough right now. The list updates automatically.</div>' : buyTable(buys, "lbuy")}
      <div class="note" style="margin-top:8px">Cards from 10,000 that sell often, are below their normal price and give at least ${fmt(S.settings.bidMinNet)} net. Biggest discount first. Buy ≤ follows the market price. ${Store.inExtension ? "<b>Open the FUTBIN link before you buy</b> (the Market or Sales tab): the list price is then checked against real sales from the last 3 hours, and the card disappears if it does not sell that high. <b>Sold/h</b> is how many sell for the list price or more, <b>% sold</b> is the share of auctions at that level that sell. FUT.GG also works, but does not show unsold cards." : ""}</div></div>
      <div class="card"><h2>Many cheap cards <span class="mut">${R.cardCount(S.volumeBuys.length)}</span></h2>
      ${many.paused ? `<div class="neg">${esc(METHOD_PAUSED[many.paused])}</div>` : checkHtml("volume", many) + (S.volumeBuys.length ? buyTable(S.volumeBuys, "vbuy") : `<div class="mut">${noneText}</div>`)}
      <div class="note" style="margin-top:8px">Buy the cheapest one listed, at most Buy ≤, and list it at the List at price, about ${Math.round((M.VOLUME.over - 1) * 100)}% above. Some buyers do not look for the cheapest one, and they are the ones who pay. Most sales first: <b>sold</b> is Buy Now sales around the list price during the time FUT.GG shows. FUT.GG does not show how many go unsold, and some of the sales may have had a chemistry style. So start with a couple of each, at most ${M.VOLUME.copies} of the same card. Relist unsold cards for up to ${M.HOLD_H} hours.${Store.inExtension ? " If the price has risen above Buy ≤, take the next card or press Check all again." : ""}</div></div>`;
  }
  function bindLazy() {
    bindCheck();
    document.querySelectorAll("[data-vbuy]").forEach(el => el.onclick = async () => { if (await logBuy(S.volumeBuys[+el.dataset.vbuy])) render(); });
    document.querySelectorAll("[data-lbuy]").forEach(el => el.onclick = async () => { if (await logBuy(S.lazyBuys[+el.dataset.lbuy])) render(); });
  }

  // ---------------------------------------------------------- dyra kort: dippar och bud
  // Hur ofta bud har vunnit för gränsen eller mindre, enligt kortets sida på FUT.GG.
  const wonNote = w => !w ? (Store.inExtension ? '<br><span style="color:#eab308">Not checked: open the card on FUT.GG before you bid</span>' : "") : w.under ? `<br><span class="pos">${w.under} of ${w.count} won bids were below the limit</span>` : `<br><span class="mut">${w.count ? `${w.count} won bids, none below the limit` : "No won bids on the page"}</span>`;
  const endsText = ms => (ms < 90000 ? "under 2 min" : `about ${Math.round(ms / 60000)} min`);
  function auctionsHtml({ auctions, nextAuction: next, bidIds, bids, icons }) {
    const isRead = bidIds.some(id => now() - ((S.pageVerdicts[id] || {}).auctionsTs ?? 0) < AUCTIONS_MS);
    const ask = S.check && S.check.on ? "Wait while the cards are being read." : [...icons, ...bids].some(UNCHECKED.bidNow) ? "Press Refresh to read the auctions running right now." : [...icons, ...bids].some(UNCHECKED.bids) ? "Press Check all in the bid lists below to find the cards where bids can win." : "No card to bid on right now.";
    const later = next ? `<div class="note" style="margin-top:8px">Next: <b>${esc(next.name)}</b> in ${endsText(next.auction.ends - now())}. It shows here when ${M.BID.endsMin} minutes are left.</div>` : "";
    if (!auctions.length) return `<div class="mut">${isRead || next ? `No auction you can win ends within ${M.BID.endsMin} minutes.` : ask}</div>${later}`;
    return tbl('<th class="l">Player</th><th>Ends in</th><th>Start bid</th><th>Max bid</th><th class="hide-m">Buy Now</th><th class="hide-m">List at</th><th></th>',
      auctions.map((r, i) => `<tr><td class="l" style="white-space:normal"><b>${esc(r.name)}</b> ${r.c.rating || ""} <span class="mut">${esc(r.c.rarity || "")}</span>${wonNote(r.won)}${cardLink(r.c)}</td>
        <td><b>${endsText(r.auction.ends - now())}</b></td><td>${fmt(r.auction.start)}</td><td><b class="pos" data-copy="${r.buyMax}" style="cursor:pointer">${fmt(r.buyMax)}</b></td><td class="hide-m">${fmt(r.auction.bin)}</td><td class="hide-m">${fmt(r.sell)}</td>
        <td><button class="btn pri" data-abuy="${i}">Bought</button></td></tr>`).join("")) + later;
  }
  function viewBig() {
    const lists = methodLists(), { paused, dips, bids, icons, auctions, nextAuction } = lists;
    S.dipBuys = dips; S.bidBuys = bids; S.iconBuys = icons; S.auctionBuys = auctions; S.nextAuction = nextAuction;
    const stop = `<div class="neg">${esc(METHOD_PAUSED[paused])}</div>`, none = '<div class="mut">No card fits right now. The list updates automatically.</div>';
    const bidTable = (rows, attr) => tbl('<th class="l">Player</th><th>Max bid</th><th>List at</th><th class="hide-m">Net</th><th></th>',
      rows.map((r, i) => `<tr><td class="l" style="white-space:normal"><b>${esc(r.name)}</b> ${r.c.rating || ""} <span class="mut">${esc(r.c.rarity || "")}</span><br><span class="mut">Buy Now from ${fmt(r.m)}, the bid is ${Math.round(r.under * 100)}% below</span>${wonNote(r.won)}${cardLink(r.c)} · <a href="${esc(fbSalesUrl(r.c))}" target="_blank">FUTBIN</a></td>
        <td><b class="pos" data-copy="${r.buyMax}" style="cursor:pointer">${fmt(r.buyMax)}</b></td><td><b style="color:#60a5fa">${fmt(r.sell)}</b>${soldNote(r)}</td><td class="hide-m">${fmt(r.net)}</td>
        <td><button class="btn pri" data-${attr}="${i}">Bought</button></td></tr>`).join(""));
    return banners() + `<div class="card"><h2>Expensive dips <span class="mut">${R.cardCount(dips.length)}</span></h2>${paused ? stop : dips.length ? buyTable(dips, "dbuy") : none}
      <div class="note" style="margin-top:8px">Cards from ${fmt(M.DIP.min)} that are at least ${M.DIP.under * 100}% below the 24h normal price without falling in the longer term. Buy one, list it at the normal price and leave it listed for up to ${M.HOLD_H} hours. The ceiling is ${fmt(M.dipMaxPrice(S.settings))}: one card may take at most ${M.DIP.budgetShare * 100}% of the budget in Settings.</div></div>
      ${Store.inExtension && !paused ? `<div class="card"><h2>Auctions to bid on now <span class="mut">${auctions.length}</span></h2>${checkHtml("bidNow", lists)}${auctionsHtml(lists)}
      <div class="note" style="margin-top:8px">Auctions that end within ${M.BID.endsMin} minutes, start at <b class="pos">Max bid</b> or less and are for cards where bids have won at that price. FUT.GG only shows the start bid, so someone may already have bid more or bought the card. Bid in the last minute and stop at the limit. <b>Refresh</b> only re-reads the cards where bids have won at the limit.</div></div>` : ""}
      <div class="card"><h2>Icons at the 24h low <span class="mut">${R.cardCount(icons.length)}</span></h2>${paused ? stop : checkHtml("icons", lists) + (icons.length ? bidTable(icons, "ibuy") : none)}
      <div class="note" style="margin-top:8px">Icons priced ${fmt(M.ICON.min)}–${fmt(M.ICON.max)} that are at their 24h low and swing at least ${Math.round((M.ICON.swing - 1) * 100)}%. Do not buy right away. <b class="pos">Max bid</b> is about ${M.ICON.under * 100}% below the current price. <b style="color:#60a5fa">List at</b> is just below the 24h high. Leave the card listed for up to ${M.HOLD_H} hours. This is not for quick sessions: the price rarely has time to turn within a few hours. Tested on one single week (Christmas 2026), so start with one or two cards.</div></div>
      <div class="card"><h2>Bids on expensive cards <span class="mut">${R.cardCount(bids.length)}</span></h2>${paused ? stop : checkHtml("bids", lists) + (bids.length ? bidTable(bids, "bbuy") : none)}
      <div class="note" style="margin-top:8px">Cards from ${fmt(M.BID.min)}. Find the card’s auctions in the game, bid near the end and never go above <b class="pos">Max bid</b>. The card then gives about ${M.BID.roi * 100}% profit after tax at the current price. Most bids lose, that is normal. ${Store.inExtension ? `Press <b>Check all</b> or open the card on FUT.GG first: won bids are then counted, and the card disappears if at least ${M.BID.minWon} have won and all went for more than the limit.` : "Whether bids usually win at the limit is only checked by the extension on the computer."} The ceiling is ${fmt(M.bidMaxPrice(S.settings))}: the budget minus the reserve in Settings.</div></div>`;
  }
  function bindBig() {
    bindCheck();
    document.querySelectorAll("[data-dbuy]").forEach(el => el.onclick = async () => { if (await logBuy(S.dipBuys[+el.dataset.dbuy])) render(); });
    document.querySelectorAll("[data-abuy]").forEach(el => el.onclick = async () => { if (await logBuy(S.auctionBuys[+el.dataset.abuy])) render(); });
    document.querySelectorAll("[data-ibuy]").forEach(el => el.onclick = async () => { if (await logBuy(S.iconBuys[+el.dataset.ibuy])) render(); });
    document.querySelectorAll("[data-bbuy]").forEach(el => el.onclick = async () => { if (await logBuy(S.bidBuys[+el.dataset.bbuy])) render(); });
    document.querySelectorAll("[data-copy]").forEach(el => el.onclick = () => { navigator.clipboard.writeText(el.dataset.copy); el.style.color = "#22c55e"; });
  }

  // ---------------------------------------------------------- populärt & marknad
  function viewPopular() {
    const reg = regime();
    let h = banners();
    if (!Store.inExtension) h += `<div class="banner info">FUTBIN data is read by the Chrome extension when you open FUTBIN on the computer. The mobile page does not show that part.</div>`;
    const p = S.pop;
    h += `<div class="card"><h2>FUTBIN Popular ${p ? `<span class="mut">read ${Math.round((now() - p.ts) / 60000)} min ago</span>` : ""}</h2>`;
    if (!p) h += `<div class="mut">Open <a href="https://www.futbin.com/27/popular" target="_blank">futbin.com/27/popular</a> with the extension installed. The page is read automatically and popularity counts in the Trading Score (20%).</div>`;
    else {
      const old = (now() - p.ts) / 3600000 > S.settings.popularMaxAgeH;
      if (old) h += `<div class="banner warn">The list is more than ${S.settings.popularMaxAgeH} h old and is not used in the score. Open FUTBIN Popular again.</div>`;
      h += `<div class="tw"><table><thead><tr><th>#</th><th class="l">Player</th><th>FUTBIN price</th><th>Radar price</th><th>Max buy</th><th>Sell</th><th>Net</th><th>Score</th><th>Signal</th></tr></thead><tbody>
      ${p.items.map(it => {
        const c = S.data && S.data.cards.find(x => String(x.id) === String(it.eaId));
        const r = c ? rowFor(c, reg) : null;
        return `<tr ${c ? `data-id="${c.id}"` : ""}><td>${it.rank}</td><td class="l"><a href="${esc(it.url)}" target="_blank">${esc(it.name)}</a> ${it.rating || ""} <span class="mut">${esc(it.version || "")}</span></td>
          <td>${fmt(it.price)}</td><td>${c ? fmt(c.price) : '<span class="mut">not tracked</span>'}</td><td>${r ? fmt(r.st.max_buy) : "–"}</td><td>${r ? fmt(r.st.sell) : "–"}</td>
          <td>${r ? fmt(r.st.net) : "–"}</td><td>${r ? r.st.score : "–"}</td><td>${r ? sigTag(r.st.signal) : `<span class="mut">${it.eaId ? "no history" : "id missing"}</span>`}</td></tr>`;
      }).join("")}</tbody></table></div>`;
    }
    h += `</div>`;
    const m = S.market;
    h += `<div class="card"><h2>FUTBIN Market ${m ? `<span class="mut">read ${Math.round((now() - m.ts) / 60000)} min ago</span>` : ""}</h2>`;
    if (!m) h += `<div class="mut">Open <a href="https://www.futbin.com/market" target="_blank">futbin.com/market</a> to include FUTBIN’s index in the market status.</div>`;
    else {
      h += `<div class="kpis">${m.indices.map(i => `<div class="kpi"><small>${esc(i.name)}</small><b>${i.last}</b><i>${pct(i.change, 2)}</i></div>`).join("")}</div><div class="grid2">`;
      for (const [t, list] of [["Top Gainers", m.gainers], ["Top Losers", m.losers]]) {
        h += `<div><h2>${t}</h2>${(list || []).slice(0, 15).map(it => {
          const c = S.data && S.data.cards.find(x => String(x.id) === String(it.eaId)), r = c ? rowFor(c, reg) : null;
          return `<div class="kv"><span><a href="${esc(it.url)}" target="_blank">${esc(it.name)}</a> ${it.rating || ""}</span><span>${fmt(it.price)} ${pct(it.pct)} ${r ? sigTag(r.st.signal) : ""}</span></div>`;
        }).join("") || '<div class="mut">–</div>'}</div>`;
      }
      h += `</div>`;
    }
    const own = S.data ? S.data.regime : null;
    if (own) h += `<div class="note">Own market status (all ${fmt(own.n)} tracked cards ≥ 5,000): median 6 h ${own.m6 ?? "–"}%, 24 h ${own.m24 ?? "–"}%, share down >5% in 6 h: ${own.down_share != null ? Math.round(own.down_share * 100) + "%" : "–"}.</div>`;
    return h + `</div>`;
  }

  // ---------------------------------------------------------- bevakning
  // ---------- import från skärmdump: läses lokalt med Tesseract (OCR), inget skickas iväg
  function shotHtml() {
    if (!Store.inExtension) return `<div class="card"><h2>Import from screenshot</h2><div class="mut">Available in the Chrome extension on the computer.</div></div>`;
    const st = S.shot || {};
    let body = "";
    if (st.busy) body = `<div class="mut">${esc(st.busy)}</div>`;
    else if (st.err) body = `<div class="banner err">${esc(st.err)}</div>`;
    else if (st.rows) {
      if (!st.rows.length) body = `<div class="mut">Found no players in the image that the radar tracks. A clearer image or larger text helps.</div>`;
      else body = `<div class="tw"><table><thead><tr><th></th><th class="l">Found in image</th><th class="l">Version</th><th>Price now</th><th>Snipe ≤</th><th>Max bid</th><th>List at</th><th>Net</th><th class="l">Status</th></tr></thead><tbody>
        ${st.rows.map((r, i) => {
          const c = r.pick, k = R.snipeCalc(c.price, c, Object.assign({}, S.settings, { bidSellMode: "markup" }));
          const ch = c.ch || {}, warn = [];
          if (r.rating && c.rating !== r.rating) warn.push(`no ${r.rating}-rated version found – check the version`);
          if (c.in_packs) warn.push("in packs right now");
          if ((ch["6h"] ?? 0) <= -5 || (ch["1h"] ?? 0) < -2) warn.push("falling");
          if ((ch["1h"] ?? 0) >= 10) warn.push("spiking");
          const inW = S.watchlist.some(w => String(w.eaId) === String(c.id));
          return `<tr><td><input type="checkbox" data-shot="${i}"${r.on !== false && !inW ? " checked" : ""}${inW ? " disabled" : ""}></td>
            <td class="l">${esc(r.text)}${r.rating ? ` (${r.rating})` : ""}</td>
            <td class="l"><select data-ver="${i}">${r.versions.map(v => `<option value="${v.id}"${v.id === c.id ? " selected" : ""}>${esc(v.name)} ${v.rating || ""} · ${esc(v.rarity || "")} · ${fmt(v.price)}</option>`).join("")}</select></td>
            <td>${fmt(c.price)}</td><td><b>${k ? fmt(k.maxSnipe) : "–"}</b></td><td>${k ? fmt(k.maxBid) : "–"}</td><td>${k ? fmt(k.sell) : "–"}</td><td class="pos">${k ? fmt(k.net) : "–"}</td>
            <td class="l">${inW ? '<span class="mut">already watched</span>' : warn.length ? `<span style="color:#eab308">${esc(warn.join(" · "))}</span>` : '<span class="pos">OK</span>'}</td></tr>`;
        }).join("")}</tbody></table></div>
        <div style="margin-top:8px"><button class="btn pri" id="shot-add">Watch selected</button> <span class="note">Target price = Snipe ≤. You get a notification when the price gets there.</span></div>`;
    }
    return `<div class="card"><h2>Import from screenshot</h2>
      <div class="note">Choose an image or paste one with <b>Ctrl+V</b> here on the page. The names are read locally on your computer and matched with the cards the radar tracks.</div>
      <div style="margin:8px 0"><input type="file" id="shot-file" accept="image/*"></div>${body}</div>`;
  }
  let ocrLib = null;
  function loadOcr() {
    if (ocrLib) return ocrLib;
    ocrLib = new Promise((res, rej) => {
      const sc = document.createElement("script");
      sc.src = "vendor/tesseract.min.js";
      sc.onload = () => res(window.Tesseract);
      sc.onerror = () => { ocrLib = null; rej(new Error("Could not load the image reader (vendor/tesseract.min.js missing?).")); };
      document.head.appendChild(sc);
    });
    return ocrLib;
  }
  async function readShot(blob) {
    S.shot = { busy: "Reading the image … (the first time takes a few seconds)" }; render();
    try {
      const T = await loadOcr();
      const base = new URL("vendor/", location.href).href;
      let fail;
      const failed = new Promise((_, rej) => { fail = rej; setTimeout(() => rej(new Error("took too long")), 90000); });
      const w = await Promise.race([T.createWorker("eng", 1, { workerPath: base + "worker.min.js", corePath: base + "core", langPath: base + "lang",
        gzip: true, workerBlobURL: false, cacheMethod: "none", errorHandler: e => fail(new Error(String(e))) }), failed]);
      const r = await Promise.race([w.recognize(blob), failed]).finally(() => w.terminate());
      const rows = R.findNamesInText(r.data.text, S.data ? S.data.cards : [], c => nameOf(c));
      S.shot = { rows, text: r.data.text };
    } catch (e) { S.shot = { err: "Could not read the image: " + (e.message || e) }; }
    render();
  }
  function bindShot() {
    const f = $("#shot-file");
    if (f) f.onchange = () => f.files[0] && readShot(f.files[0]);
    document.querySelectorAll("[data-ver]").forEach(el => el.onchange = () => {
      const r = S.shot.rows[+el.dataset.ver]; r.pick = r.versions.find(v => String(v.id) === el.value) || r.pick; render();
    });
    document.querySelectorAll("[data-shot]").forEach(el => el.onchange = () => { S.shot.rows[+el.dataset.shot].on = el.checked; });
    const add = $("#shot-add");
    if (add) add.onclick = async () => {
      let n = 0;
      S.shot.rows.forEach(r => {
        if (r.on === false || S.watchlist.some(w => String(w.eaId) === String(r.pick.id))) return;
        const k = R.snipeCalc(r.pick.price, r.pick, Object.assign({}, S.settings, { bidSellMode: "markup" }));
        S.watchlist.push({ eaId: r.pick.id, name: `${nameOf(r.pick)} ${r.pick.rating || ""}`.trim(), target: k ? k.maxSnipe : null, added: now() });
        n++;
      });
      await save("watchlist", S.watchlist);
      S.shot = null; render(); flash(`${R.cardCount(n)} added to the watchlist.`);
    };
  }
  document.addEventListener("paste", e => {
    if (tab() !== "watch") return;
    const it = [...(e.clipboardData ? e.clipboardData.items : [])].find(x => x.type.startsWith("image/"));
    if (it) { e.preventDefault(); readShot(it.getAsFile()); }
  });

  function viewWatch() {
    let h = `<div class="card"><h2>Watchlist</h2><div class="note">Click ★ in the table or "Watch" on a card, or import a screenshot below. You get a notification when the lowest price reaches your target (the extension checks every minute).</div></div>` + shotHtml();
    if (!S.watchlist.length) return h + `<div class="card mut">No watched cards yet.</div>`;
    const reg = regime();
    h += `<div class="tw"><table><thead><tr><th class="l">Player</th><th>Price now</th><th>Your target</th><th>Max buy</th><th>Sell</th><th>Signal</th><th></th></tr></thead><tbody>
      ${S.watchlist.map((w, i) => {
        const c = S.data && S.data.cards.find(x => String(x.id) === String(w.eaId)), r = c ? rowFor(c, reg) : null;
        const hit = c && w.target && c.price <= w.target;
        return `<tr><td class="l">${esc(w.name)}</td><td class="${hit ? "pos" : ""}">${c ? fmt(c.price) : "–"}</td>
          <td><input data-target="${i}" type="number" value="${w.target || ""}" style="width:110px;background:#151b24;border:1px solid #1f2833;border-radius:6px;padding:4px"></td>
          <td>${r ? fmt(r.st.max_buy) : "–"}</td><td>${r ? fmt(r.st.sell) : "–"}</td><td>${r ? sigTag(r.st.signal) : "–"}</td>
          <td><button class="btn sm" data-open="${w.eaId}">Show</button> <button class="btn sm" data-rm="${i}">Remove</button></td></tr>`;
      }).join("")}</tbody></table></div>`;
    return h;
  }
  function bindWatch() {
    bindShot();
    document.querySelectorAll("[data-target]").forEach(el => el.onchange = async () => { S.watchlist[+el.dataset.target].target = +el.value || null; await save("watchlist", S.watchlist); });
    document.querySelectorAll("[data-rm]").forEach(el => el.onclick = async () => { S.watchlist.splice(+el.dataset.rm, 1); await save("watchlist", S.watchlist); render(); });
    document.querySelectorAll("[data-open]").forEach(el => el.onclick = () => { S.sel = +el.dataset.open; location.hash = "#radar"; });
  }

  // ---------------------------------------------------------- portfölj
  function viewPortfolio() {
    const st = R.stats(S.positions, id => currentPrice(id), now());
    const open = S.positions.filter(p => !p.sellPrice), closed = S.positions.filter(p => p.sellPrice).sort((a, b) => b.sellTs - a.sellTs);
    const k = (l, v, i = "") => `<div class="kpi"><small>${l}</small><b>${v}</b>${i ? `<i>${i}</i>` : ""}</div>`;
    let h = `<div class="kpis">${k("Realized", `<span class="${st.realized >= 0 ? "pos" : "neg"}">${fmt(st.realized)}</span>`, `today ${fmt(st.today)} · 7 d ${fmt(st.week)}`)}
      ${k("Unrealized", fmt(st.unrealized), "if you sold at the lowest price now")}${k("Win rate", st.winRate != null ? st.winRate + "%" : "–", `${st.closed} closed`)}
      ${k("Avg ROI", st.avgRoi != null ? st.avgRoi + "%" : "–")}${k("Avg hold time", st.avgHoldH != null ? st.avgHoldH + " h" : "–")}
      ${k("Profit/hour", fmt(st.profitPerHour))}${k("Per million invested", fmt(st.perMillion))}${k("Max drawdown", fmt(st.maxDrawdown))}</div>`;
    if (st.suggestions && st.suggestions.length) h += `<div class="card"><h2>Suggestions</h2><ul class="why">${st.suggestions.map(s => `<li>${esc(s)}</li>`).join("")}</ul></div>`;
    h += `<div class="card"><h2>Open positions (${open.length})</h2>${open.length ? `<div class="tw"><table><thead><tr><th class="l">Player</th><th>Qty</th><th>Buy</th><th>Now</th><th>Target</th><th>Unrealized</th><th>Hold time</th><th>Strategy</th><th class="l">Status</th><th></th></tr></thead><tbody>
      ${open.map(p => { const c = currentPrice(p.eaId); const u = c ? (c - R.tax(c) - p.buyPrice) * p.qty : null;
        const ps = R.positionStatus(p, S.data && S.data.cards.find(x => String(x.id) === String(p.eaId)), S.data ? S.data.events : [], regime().state, now()) || { level: "HOLD", reasons: [] };
        return `<tr><td class="l">${esc(p.name)} ${p.rating || ""}</td><td>${p.qty}</td><td>${fmt(p.buyPrice)}</td><td>${fmt(c)}</td><td>${fmt(p.targetSell)}</td>
        <td class="${u >= 0 ? "pos" : "neg"}">${fmt(u)}</td><td>${((now() - p.buyTs) / 3600000).toFixed(1)} h</td><td>${esc(STRAT[p.strategy] || p.strategy || "")}</td>
        <td class="l" style="white-space:normal;max-width:280px"><b class="${ps.level === "SELL" ? "neg" : ps.level === "WARNING" ? "" : "pos"}">${ps.level}</b> <span class="mut">${esc(ps.reasons.join(" · "))}</span></td>
        <td><input data-sell="${p.id}" type="number" placeholder="Sold for" style="width:100px;background:#151b24;border:1px solid #1f2833;border-radius:6px;padding:4px"> <button class="btn sm" data-sold="${p.id}">Sold</button> <button class="btn sm" data-del="${p.id}">×</button></td></tr>`; }).join("")}
      </tbody></table></div>` : '<div class="mut">No open positions. Log a buy from a card in Radar, or add one below.</div>'}</div>`;
    h += `<div class="card"><h2>Add a buy manually</h2><div class="form">
      <label>Player<input id="m-name"></label><label>Card id (optional)<input id="m-id" type="number"></label><label>Qty<input id="m-q" type="number" value="1"></label>
      <label>Buy price<input id="m-p" type="number"></label><label>Strategy<select id="m-s"><option value="safe">SAFE FLIP</option><option value="slow">SLOW FLIP</option><option value="rebound">REBOUND</option><option value="egen">Custom</option></select></label>
      <button class="btn pri" id="m-ok">Add</button></div></div>`;
    const grp = (t, list) => `<div><h2>${t}</h2>${(list || []).slice(0, 8).map(g => `<div class="kv"><span>${esc(STRAT[g.key] || g.key)}</span><span>${g.n} closed · ${Math.round(g.wins / g.n * 100)}% · <span class="${g.net >= 0 ? "pos" : "neg"}">${fmt(g.net)}</span></span></div>`).join("") || '<div class="mut">–</div>'}</div>`;
    if (st.closed) h += `<div class="card grid2">${grp("By strategy", st.byStrategy)}${grp("By price range", st.byRange)}${grp("Best/worst players", st.byPlayer)}</div>`;
    h += `<div class="card"><h2>Closed trades (${closed.length})</h2>${closed.length ? `<div class="tw"><table><thead><tr><th class="l">Player</th><th>Qty</th><th>Buy</th><th>Sell</th><th>Net</th><th>ROI</th><th>Hold time</th><th>Strategy</th></tr></thead><tbody>
      ${closed.slice(0, 100).map(p => { const n = R.tradeNet(p); return `<tr><td class="l">${esc(p.name)}</td><td>${p.qty}</td><td>${fmt(p.buyPrice)}</td><td>${fmt(p.sellPrice)}</td><td class="${n >= 0 ? "pos" : "neg"}">${fmt(n)}</td><td>${(n / (p.buyPrice * p.qty) * 100).toFixed(1)}%</td><td>${((p.sellTs - p.buyTs) / 3600000).toFixed(1)} h</td><td>${esc(STRAT[p.strategy] || p.strategy || "")}</td></tr>`; }).join("")}
      </tbody></table></div>` : '<div class="mut">–</div>'}
      <div style="margin-top:10px"><button class="btn" id="exp">Export (JSON)</button> <label class="btn">Import<input id="imp" type="file" accept="application/json" hidden></label>
      <span class="note">Everything is saved only in this browser. Export to move between computer and mobile.</span></div></div>`;
    return h;
  }
  function bindPortfolio() {
    document.querySelectorAll("[data-sold]").forEach(el => el.onclick = async () => {
      const p = S.positions.find(x => x.id === el.dataset.sold), v = +document.querySelector(`[data-sell="${p.id}"]`).value;
      if (!v) return;
      p.sellPrice = v; p.sellTs = now(); await save("positions", S.positions); render();
    });
    document.querySelectorAll("[data-del]").forEach(el => el.onclick = async () => {
      if (!confirm("Remove the position?")) return;
      S.positions = S.positions.filter(x => x.id !== el.dataset.del); await save("positions", S.positions); render();
    });
    const ok = $("#m-ok");
    if (ok) ok.onclick = async () => {
      const id = +$("#m-id").value || null, c = id && S.data ? S.data.cards.find(x => x.id === id) : null;
      if (!$("#m-p").value) return;
      S.positions.push({ id: "p" + now(), eaId: id, name: $("#m-name").value || (c ? nameOf(c) : "Unknown card"), group: c ? c.group : null,
        strategy: $("#m-s").value, qty: +$("#m-q").value || 1, buyPrice: +$("#m-p").value, buyTs: now() });
      await save("positions", S.positions); render();
    };
    const exp = $("#exp");
    if (exp) exp.onclick = () => {
      const blob = new Blob([JSON.stringify({ positions: S.positions, watchlist: S.watchlist, settings: S.settings }, null, 1)], { type: "application/json" });
      const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "fc27-radar-backup.json"; a.click();
    };
    const imp = $("#imp");
    if (imp) imp.onchange = async () => {
      try {
        const j = JSON.parse(await imp.files[0].text());
        if (j.positions) { S.positions = j.positions; await save("positions", j.positions); }
        if (j.watchlist) { S.watchlist = j.watchlist; await save("watchlist", j.watchlist); }
        if (j.settings) { S.settings = R.withDefaults(j.settings); await save("settings", j.settings); }
        render();
      } catch (e) { alert("Could not read the file: " + e.message); }
    };
  }

  // ---------------------------------------------------------- paper trading
  async function viewPaper() {
    if (!S.paper) { try { S.paper = await fetchData("paper.json"); } catch (e) { return `<div class="banner err">${esc(e.message)}</div>`; } }
    if (S.bt === undefined) { try { S.bt = await fetchData("backtest.json"); } catch (e) { S.bt = null; } }
    const s = S.paper.summary || {}, t = (S.paper.trades || []).slice().reverse();
    const k = (l, v, i = "") => `<div class="kpi"><small>${l}</small><b>${v}</b>${i ? `<i>${i}</i>` : ""}</div>`;
    let h = `<div class="card"><h2>Paper trading – the radar’s own signals, tracked forward</h2><div class="note">Every buy signal where the market price was already at or below max buy is logged automatically and then tracked in the price data. WIN = the lowest price reached the sell price (your listing is not guaranteed to sell). LOSS = the exit level was reached first. EXPIRED = 72 h without a hit, valued at the latest price. Snipe signals are not included. No made-up results: empty means there are none yet.</div></div>`;
    h += `<div class="kpis">${k("Signals", s.total || 0, `${s.open || 0} open`)}${k("Closed", s.closed || 0)}${k("Win rate", s.win_rate != null ? s.win_rate + "%" : "–")}
      ${k("Avg net", fmt(s.avg_net))}${k("Avg ROI", s.avg_roi != null ? s.avg_roi + "%" : "–")}${k("Median time", s.median_hours != null ? s.median_hours + " h" : "–")}${k("Total net", fmt(s.sum_net))}</div>`;
    const bt = S.bt;
    h += `<div class="card"><h2>Backtest on own history</h2>${!bt ? '<div class="mut">Runs every 6 hours. No run yet.</div>'
      : bt.status === "not enough history" ? `<div class="mut">Too little history: ${bt.hours} h of at least ${bt.needed_hours} h. No results are shown until there is data – no made-up numbers.</div>`
      : `<div class="note">${new Date(bt.from * 1000).toLocaleString("en-GB")} – ${new Date(bt.to * 1000).toLocaleString("en-GB")} · ${esc(bt.status)}</div>
        <div class="kpis">${k("Trades", bt.summary.total)}${k("Win rate", bt.summary.win_rate != null ? bt.summary.win_rate + "%" : "–")}${k("Avg net", fmt(bt.summary.avg_net))}${k("Total net", fmt(bt.summary.sum_net))}${k("Open at the end", bt.summary.open)}</div>
        <ul class="why">${(bt.caveats || []).map(c => `<li>${esc(c)}</li>`).join("")}</ul>`}</div>`;
    if (s.by_strategy) h += `<div class="card">${Object.entries(s.by_strategy).map(([key, v]) => `<div class="kv"><span>${STRAT[key] || key}</span><span>${v.n} closed · ${Math.round(v.wins / v.n * 100)}% wins · net ${fmt(v.net)}</span></div>`).join("")}</div>`;
    h += `<div class="tw"><table><thead><tr><th class="l">Time</th><th class="l">Card</th><th>Strategy</th><th>Buy</th><th>Sell</th><th>Exit</th><th>Status</th><th>Net</th></tr></thead><tbody>
      ${t.slice(0, 100).map(x => `<tr><td class="l">${new Date(x.ts * 1000).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" })}</td><td class="l">${esc(x.name || "#" + x.id)}</td><td>${STRAT[x.strategy]}</td>
        <td>${fmt(x.buy)}</td><td>${fmt(x.sell)}</td><td>${fmt(x.exit)}</td><td>${esc(PAPER_STATUS[x.status] || x.status)}</td><td class="${(x.net || 0) >= 0 ? "pos" : "neg"}">${x.net != null ? fmt(x.net) : "–"}</td></tr>`).join("") || '<tr><td colspan="8" class="mut l">No signals logged yet.</td></tr>'}
      </tbody></table></div>`;
    return h;
  }

  // ---------------------------------------------------------- inställningar
  const SETTINGS_FORM = [
    ["Bankroll", [["budget", "Budget (coins)"], ["reservePct", "Reserve that is never invested (%)"], ["maxPlayerPct", "Max per player, BUY (%)"],
      ["maxPlayerPctStrong", "Max per player, STRONG BUY (%)"], ["maxTypePct", "Max per card type (%)"]]],
    ["Min profit (recalculated in the dashboard)", [["safeMinNet", "SAFE: min net"], ["safeMinRoi", "SAFE: min ROI (%)"], ["slowMinNet", "SLOW: min net"], ["slowMinRoi", "SLOW: min ROI (%)"],
      ["reboundMinNet", "REBOUND: min net"], ["reboundMinRoi", "REBOUND: min ROI (%)"]]],
    ["Bid list", [["bidMinPrice", "Bid list: min price"], ["bidMaxPrice", "Bid list: max price"], ["bidMinNet", "Min net per card (Buy ideas, FUT.GG, Bid list, filters)"],
      ["bidMinRoi", "Bid list: min ROI (%)"], ["bidMinLiq", "Bid list: min activity (0–1)"], ["bidMaxUnder", "Bid list: max % below today’s price"]]],
    ["Data", [["staleMinutes", "Data counts as old after (min)"], ["popularMaxAgeH", "FUTBIN Popular valid for (h)"], ["indexMaxAgeH", "FUTBIN index valid for (h)"]]],
  ];
  async function viewSettings() {
    const s = S.settings;
    let h = `<div class="card"><h2>Settings</h2><div class="note">Sell prices and strategy rules are calculated in the collector (GitHub). Here you change bankroll and min profit – max buy, net and signal are recalculated right away.</div></div>`;
    for (const [t, fields] of SETTINGS_FORM) h += `<div class="card"><h2>${t}</h2><div class="set">${fields.map(([k, l]) => `<label>${l}<input data-s="${k}" type="number" step="any" value="${s[k]}"></label>`).join("")}</div></div>`;
    h += `<div class="card"><h2>Bid list – other</h2><div class="set"><label>Sell price in the Bid list<select data-s="bidSellMode"><option value="median"${s.bidSellMode !== "markup" ? " selected" : ""}>Where the card sells (24h median) – needs a bigger discount, sells fast</option><option value="markup"${s.bidSellMode === "markup" ? " selected" : ""}>Marko’s method: market + markup, min net – smaller discount, sells slower</option></select></label>
      <label>Skip cards that are in packs (this week’s TOTW, new promos)<select data-s="bidSkipTotw"><option value="true"${s.bidSkipTotw ? " selected" : ""}>Yes (recommended)</option><option value="false"${!s.bidSkipTotw ? " selected" : ""}>No</option></select></label></div>
      <button class="btn" id="s-bidpreset" style="margin-top:8px">Use recommended bid settings</button>
      <div class="note">Recommended: 5,000–65,000 coins, at least 1,000 net and 5% ROI, activity at least 0.5 (or 6 sold/h), at most 10% below today’s price, no TOTW cards.</div></div>`;
    h += `<div class="card"><h2>Notifications</h2><div class="set"><label>Notifications on<select data-s="notify"><option value="true"${s.notify ? " selected" : ""}>Yes</option><option value="false"${!s.notify ? " selected" : ""}>No</option></select></label>
      <label>Exit warnings for positions<select data-s="positionAlerts"><option value="true"${s.positionAlerts ? " selected" : ""}>Yes</option><option value="false"${!s.positionAlerts ? " selected" : ""}>No</option></select></label>
      <label>Notify when there is a card to buy (Buy ideas)<select data-s="ideaNotify"><option value="true"${s.ideaNotify !== false ? " selected" : ""}>Yes</option><option value="false"${s.ideaNotify === false ? " selected" : ""}>No</option></select></label>
      <label>Reminders from the daily plan<select data-s="planAlerts"><option value="true"${s.planAlerts ? " selected" : ""}>Yes</option><option value="false"${!s.planAlerts ? " selected" : ""}>No</option></select></label>
      <label>Lowest signal for notifications<select data-s="notifyMin"><option${s.notifyMin === "STRONG BUY" ? " selected" : ""}>STRONG BUY</option><option${s.notifyMin === "BUY" ? " selected" : ""}>BUY</option></select></label></div>
      <div class="note">The extension checks prices every minute. Max 3 notifications of each kind per 5 minutes, and the same card at most every 6 hours.${Store.inExtension ? "" : " Does not work on the mobile page."}</div></div>`;
    if (Store.inExtension) {
      const g = await chrome.storage.sync.get({ ghToken: "", repo: "jontte1208/fut-edge" });
      h += `<div class="card"><h2>Connection to your data</h2><div class="set"><label>GitHub repo<input id="g-repo" value="${esc(g.repo)}"></label>
        <label>GitHub token (optional)<input id="g-token" type="password" placeholder="empty = built-in token, otherwise none" value="${esc(g.ghToken)}"></label></div>
        <div class="note">The repo is public, so the radar works without a token. A token is only needed for the "Scan now" button (fine-grained, Actions: Read and write on the repo). Saved only in your Chrome.</div></div>`;
    }
    h += `<button class="btn pri" id="s-save">Save</button> <button class="btn" id="s-reset">Restore defaults</button> <span id="s-ok" class="pos"></span>`;
    return h;
  }
  function bindSettings() {
    const b = $("#s-save");
    if (!b) return;
    b.onclick = async () => {
      const s = Object.assign({}, S.settings);
      document.querySelectorAll("[data-s]").forEach(el => { const k = el.dataset.s; s[k] = (k === "notify" || k === "bidSkipTotw" || k === "positionAlerts" || k === "planAlerts" || k === "ideaNotify") ? el.value === "true" : (k === "notifyMin" || k === "bidSellMode") ? el.value : +el.value; });
      S.settings = R.withDefaults(s); await save("settings", S.settings);
      if (Store.inExtension) await chrome.storage.sync.set({ repo: $("#g-repo").value.trim() || "jontte1208/fut-edge", ghToken: $("#g-token").value.trim() });
      $("#s-ok").textContent = "Saved"; load(true);
    };
    $("#s-reset").onclick = async () => { S.settings = R.withDefaults({}); await save("settings", {}); render(); };
    $("#s-bidpreset").onclick = async () => { S.settings = Object.assign({}, S.settings, R.BID_PRESET); await save("settings", S.settings); render(); };
  }

  // ---------------------------------------------------------- routing
  const tab = () => {
    const h = location.hash.slice(1);
    if (h.startsWith("card=")) return "radar";
    return ["pass", "radar", "rebound", "ideas", "bids", "filters", "fodder", "lazy", "big", "popular", "watch", "portfolio", "paper", "settings", "market"].includes(h) ? (h === "market" ? "popular" : h) : "pass";
  };
  let lastTab = null;
  async function render() {
    const h = location.hash.slice(1);
    if (h.startsWith("card=")) { S.sel = +h.slice(5); history.replaceState(null, "", "#radar"); }
    const t = tab();
    lastTab = t;
    if (S.data) header();
    const main = $("#main");
    if (!S.data && t !== "settings" && t !== "portfolio") { main.innerHTML = banners() || '<div class="mut">Loading…</div>'; return; }
    if (t === "radar") { main.innerHTML = viewRadar(false); bindFilters(); bindTable(); bindDetail();
      document.querySelectorAll("[data-notif]").forEach(el => el.onclick = () => { S.sel = +el.dataset.notif; render(); window.scrollTo(0, 0); }); }
    if (t === "pass") { main.innerHTML = viewPass(); bindPass(); }
    if (t === "rebound") { main.innerHTML = viewRadar(true); bindFilters(); bindTable(); bindDetail(); }
    if (t === "bids") { main.innerHTML = viewBids(); bindBids(); }
    if (t === "lazy") { main.innerHTML = viewLazy(); bindLazy(); }
    if (t === "big") { main.innerHTML = viewBig(); bindBig(); }
    if (t === "filters") { main.innerHTML = viewFilters(); bindFilterTab(); }
    if (t === "ideas") { main.innerHTML = viewIdeas(); bindIdeas(); }
    if (t === "fodder") { main.innerHTML = viewFodder(); bindFodder(); }
    if (t === "popular") { main.innerHTML = viewPopular(); bindTable(); }
    if (t === "watch") { main.innerHTML = viewWatch(); bindWatch(); }
    if (t === "portfolio") { main.innerHTML = viewPortfolio(); bindPortfolio(); }
    if (t === "paper") { main.innerHTML = await viewPaper(); }
    if (t === "settings") { main.innerHTML = await viewSettings(); bindSettings(); }
    if (S.data) header();
  }
  window.addEventListener("hashchange", render);
  if (Store.inExtension) window.addEventListener("pagehide", () => self.RadarCheck.closeTab());
  setInterval(() => pullLive(true), LIVE_MS);
  setInterval(() => { if (tab() === "big" && S.data && ((S.auctionBuys || []).length || S.nextAuction)) renderCalm(); }, 20000);      // räknar ned auktionerna
  const flash = t => { const m = $("#refmsg"); m.textContent = t; clearTimeout(flash.t); flash.t = setTimeout(() => (m.textContent = ""), 8000); };
  $("#refresh").onclick = async () => {
    const before = S.data && S.data.last_snapshot;
    S.paper = null; S.bt = undefined;
    await load(true);
    const a = ageMin();
    if (S.err) return;
    flash(S.data.last_snapshot !== before ? "New scan loaded." :
      `No new scan yet (latest was ${a} min ago). Data collection runs about every 5 min – or press "Scan now".`);
  };
  if (!Store.inExtension) $("#measure").remove();
  else $("#measure").onclick = async () => {
    const b = $("#measure"), before = S.data && S.data.last_snapshot;
    b.disabled = true; b.textContent = "Scanning…";
    const r = await chrome.runtime.sendMessage({ type: "measureNow" });
    if (!r || r.error) { flash((r && r.error) || "Could not start the scan."); b.disabled = false; b.textContent = "Scan now"; return; }
    flash("Scan started on GitHub – new prices in 1–3 minutes.");
    for (let i = 0; i < 12; i++) {
      await new Promise(res => setTimeout(res, 20000));
      await load(true);
      if (S.data && S.data.last_snapshot !== before) { flash("New scan done."); break; }
    }
    b.disabled = false; b.textContent = "Scan now";
  };
  if (Store.inExtension && chrome.storage.onChanged) chrome.storage.onChanged.addListener((_c, area) => { if (area === "local") loadLocal().then(() => (S.check && S.check.on ? renderCalm() : render())); });
  setInterval(() => load(false), 5 * 60 * 1000);
  load(false).then(() => pullLive(true));
})();
