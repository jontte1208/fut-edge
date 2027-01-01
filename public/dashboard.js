// FC27 Trading Radar – dashboard (tillägget och mobilsidan).
(() => {
  "use strict";
  const R = self.Radar, M = self.RadarMethods, Store = self.RadarStore, fetchData = self.RadarFetch;
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = n => (n == null || Number.isNaN(+n) ? "–" : Math.round(n).toLocaleString("sv-SE"));
  const pct = (n, d = 1) => (n == null ? '<span class="mut">–</span>' : `<span class="${n > 0 ? "pos" : n < 0 ? "neg" : ""}">${n > 0 ? "+" : ""}${(+n).toFixed(d)} %</span>`);
  const sigCls = s => "s-" + String(s).split(/[ /]/)[0];
  const sigTag = s => `<span class="sig ${sigCls(s)}">${esc(s)}</span>`;
  const STRAT = { safe: "SAFE FLIP", slow: "SLOW FLIP", rebound: "REBOUND", idea: "KÖPFÖRSLAG", pass: "PASS" };
  const REGC = { BULLISH: "#4ade80", STABLE: "#93c5fd", VOLATILE: "#eab308", "MARKET CRASH": "#ef4444", "OKÄNT": "#94a3b8" };

  const S = {
    data: null, paper: null, err: null, settings: R.withDefaults({}), positions: [], watchlist: [],
    pop: null, market: null, futbinIds: {}, futbinPrices: {}, futbinSales: {}, pageVerdicts: {},
    view: "top", sort: { key: "rank", dir: 1 }, sel: null, logFor: null,
    f: { q: "", strat: "best", minSig: "HOLD/WAIT", min: "", max: "", buyNow: false, popular: false, named: true, group: "", afford: true },
  };

  // ---------------------------------------------------------- data
  async function loadLocal() {
    S.settings = R.withDefaults(await Store.get("settings", {}));
    S.positions = await Store.get("positions", []);
    S.watchlist = await Store.get("watchlist", []);
    S.pop = await Store.get("futbinPopular", null);
    S.market = await Store.get("futbinMarket", null);
    S.futbinIds = await Store.get("futbinIds", {});
    S.futbinSales = await Store.get("futbinSales", {});
    S.futbinPrices = await Store.get("futbinPrices", {});
    S.pageVerdicts = await Store.get("pageVerdicts", {});
    S.notifLog = await Store.get("notifLog", []);
    S.f = Object.assign(S.f, await Store.get("filters", {}));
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

  const regime = () => R.marketState(S.data ? S.data.regime : { state: "OKÄNT", reason: "ingen data" }, S.market, S.settings, now());

  const popName = id => {
    const it = S.pop && S.pop.items.find(x => String(x.eaId) === String(id));
    if (!it) return null;
    if (it.name) return it.name;
    const m = String(it.url || "").match(/\/player\/\d+\/([^/?#]+)/);
    return m ? m[1].split("-").map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(" ") : null;
  };
  const nameOf = c => c.name || popName(c.id) || `Kort #${c.id}`;
  const rar = c => (c.rarity || "") + (c.holo ? (c.holo === "pristine" ? " · PRISTINE HOLO" : c.holo === "trolig" ? " · trolig HOLO" : " · HOLO") : "");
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
    if (stale() && R.isBuy(st.signal)) { st.signal = "WATCH"; st.capsText.push("datan är för gammal – inga köpsignaler"); }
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
      risk: r => ({ "LÅG": 0, MEDEL: 1, "HÖG": 2 })[r.risk.level], score: r => r.st.score, qty: r => r.qty.qty, sig: r => R.SIG_RANK[r.st.signal],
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
    $("#updated").innerHTML = a == null ? "" : `Senaste mätning ${a} min sedan${lv != null ? ` · <span class="pos">livepriser ${lv} min</span>` : S.liveErr ? ` · <span class="mut" title="${esc(S.liveErr)}">livepriser saknas</span>` : ""} · ${fmt(S.data.cards.length)} kort · ${S.data.history_hours} h historik`;
    document.querySelectorAll("#nav a").forEach(x => x.classList.toggle("on", x.getAttribute("href") === "#" + tab()));
  }

  function banners() {
    let h = "";
    if (S.err) h += `<div class="banner err">${esc(S.err)}${Store.inExtension ? ' – se <a href="#settings">Inställningar</a>.' : ""}</div>`;
    if (stale()) h += `<div class="banner err">Datan är ${ageMin()} min gammal. Inga köpsignaler visas förrän insamlingen har gått igen.</div>`;
    const reg = regime();
    if (reg.state === "MARKET CRASH") h += `<div class="banner err">Marknadskrasch: köpsignaler pausade, max antal satt till 0. ${esc(reg.reason || "")}</div>`;
    else if (reg.state === "VOLATILE") h += `<div class="banner warn">Volatil marknad: högre vinstkrav (+2 %) och halverat antal per spelare.</div>`;
    if (S.data && S.data.history_hours < 24) h += `<div class="banner info">Egen historik: ${S.data.history_hours} h. REBOUND kräver 24 h och full pålitlighet kräver 72 h – fram till dess blir det få köpsignaler, med flit.</div>`;
    const release = S.data && R.releaseWarning(S.data, now());
    if (release) h += `<div class="banner warn">${esc(release)}</div>`;
    return h;
  }

  function kpis() {
    const st = R.stats(S.positions, id => currentPrice(id), now());
    const cap = R.capital(S.settings, S.positions, st.realized);
    const k = (l, v, i = "") => `<div class="kpi"><small>${l}</small><b>${v}</b>${i ? `<i>${i}</i>` : ""}</div>`;
    return `<div class="kpis">${k("Budget", fmt(cap.bank), `reserv ${fmt(cap.reserve)} (${S.settings.reservePct} %)`)}
      ${k("Tillgängligt", fmt(cap.available), `investerat ${fmt(cap.invested)}`)}
      ${k("Öppna positioner", st.open, `orealiserat ${fmt(st.unrealized)}`)}
      ${k("Vinst idag", `<span class="${st.today >= 0 ? "pos" : "neg"}">${fmt(st.today)}</span>`, `7 dagar ${fmt(st.week)}`)}
      ${k("Köpsignaler", S.data ? rowsCount() : "–", "BUY + STRONG BUY")}
      ${k("Paper trading", S.data && S.data.paper && S.data.paper.closed ? `${S.data.paper.win_rate} %` : "–", S.data && S.data.paper ? `${S.data.paper.closed || 0} avslutade` : "")}</div>`;
  }
  let _cnt = null;
  const rowsCount = () => _cnt ?? "–";
  const currentPrice = id => { const c = S.data && S.data.cards.find(x => String(x.id) === String(id)); return c ? c.price : null; };

  // ---------------------------------------------------------- radar
  function filtersHtml(showView, hideStrat) {
    const f = S.f;
    const groups = S.data ? [...new Set(S.data.cards.map(c => c.group).filter(Boolean))].sort() : [];
    return `<details class="fbox"${window.innerWidth > 640 ? " open" : ""}><summary class="mut">Filter</summary><div class="filters">
      ${showView ? `<select id="f-view"><option value="top"${S.view === "top" ? " selected" : ""}>Topp 10</option><option value="all"${S.view === "all" ? " selected" : ""}>Alla</option></select>` : ""}
      <input id="f-q" placeholder="Sök spelare, klubb eller liga" value="${esc(f.q)}">
      ${hideStrat ? "" : `<select id="f-strat">`}${hideStrat ? "" : ["best", "safe", "slow", "rebound"].map(k => `<option value="${k}"${f.strat === k ? " selected" : ""}>${k === "best" ? "Bästa strategi" : STRAT[k]}</option>`).join("") + "</select>"}
      <select id="f-minSig">${["STRONG BUY", "BUY", "WATCH", "HOLD/WAIT", "AVOID"].map(k => `<option${f.minSig === k ? " selected" : ""}>${k}</option>`).join("")}</select>
      <input id="f-min" type="number" placeholder="Pris från" value="${esc(f.min)}"><input id="f-max" type="number" placeholder="Pris till" value="${esc(f.max)}">
      <select id="f-group"><option value="">Alla korttyper</option>${groups.map(g => `<option${f.group === g ? " selected" : ""}>${esc(g)}</option>`).join("")}</select>
      <label><input type="checkbox" id="f-buyNow"${f.buyNow ? " checked" : ""}>Köp nu</label>
      <label><input type="checkbox" id="f-popular"${f.popular ? " checked" : ""}>Bara populära</label>
      <label><input type="checkbox" id="f-named"${f.named ? " checked" : ""}>Bara kända namn</label>
      <label title="Döljer kort dyrare än max per spelare (STRONG BUY-gränsen)"><input type="checkbox" id="f-afford"${f.afford ? " checked" : ""}>Bara inom budget (≤ ${fmt(S.settings.budget * S.settings.maxPlayerPctStrong / 100)})</label></div></details>`;
  }
  function bindFilters() {
    const on = (id, ev, fn) => { const el = $(id); if (el) el.addEventListener(ev, fn); };
    for (const k of ["q", "min", "max"]) on("#f-" + k, "change", e => { S.f[k] = e.target.value; save("filters", S.f); render(); });
    for (const k of ["strat", "minSig", "group"]) on("#f-" + k, "change", e => { S.f[k] = e.target.value; save("filters", S.f); render(); });
    for (const k of ["buyNow", "popular", "named", "afford"]) on("#f-" + k, "change", e => { S.f[k] = e.target.checked; save("filters", S.f); render(); });
    on("#f-view", "change", e => { S.view = e.target.value; render(); });
  }

  const COLS = [["rank", "#", ""], ["name", "Spelare", "l"], ["price", "Pris"], ["max_buy", "Max köp"], ["rec", "Rek. köp", "hide-m"],
    ["sell", "Sälj"], ["net", "Netto"], ["roi", "ROI"], ["ch30", "30m*", "hide-m"], ["ch1", "1h", "hide-m"], ["ch24", "24h", "hide-m"],
    ["pop", "Pop", "hide-m"], ["risk", "Risk", "hide-m"], ["score", "Score"], ["qty", "Antal", "hide-m"], ["sig", "Signal"]];

  function table(list) {
    if (!list.length) return `<div class="card mut">Inga kort matchar. Sänk minsta signal eller ändra filtren.</div>`;
    const watched = new Set(S.watchlist.map(w => String(w.eaId)));
    return `<div class="tw radar"><table><thead><tr><th></th>${COLS.map(([k, l, c]) => `<th data-k="${k}" class="${c || ""}">${l}${S.sort.key === k ? (S.sort.dir > 0 ? " ▲" : " ▼") : ""}</th>`).join("")}</tr></thead><tbody>
      ${list.map(r => { const c = r.c, st = r.st; return `<tr data-id="${c.id}" class="${S.sel === c.id ? "sel" : ""}">
        <td><span class="star${watched.has(String(c.id)) ? " on" : ""}" data-star="${c.id}">★</span></td>
        <td>${r.rank}</td>
        <td class="l"><b>${esc(r.name)}</b> ${c.rating || ""}<br><span class="mut">${esc(rar(c))}${c.club ? " · " + esc(c.club) : ""} · ${STRAT[st.key]}</span>${c.in_packs ? ' <span style="color:#eab308">· i packs</span>' : ""}${pvTag(c.id)}</td>
        <td>${fmt(c.price)}</td><td>${!st.max_buy ? '<span class="mut">–</span>' : st.valid ? `<b>${fmt(st.max_buy)}</b>` : `<span class="mut" title="Strategins villkor uppfylls inte – bara ett räkneexempel">${fmt(st.max_buy)}</span>`}</td>
        <td class="hide-m">${!st.valid ? '<span class="mut">ej giltig</span>' : st.buy_now ? fmt(st.rec_buy) : `<span class="mut">snipa</span>`}</td>
        <td>${!st.max_buy ? '<span class="mut">–</span>' : st.valid ? fmt(st.sell) : `<span class="mut">${fmt(st.sell)}</span>`}</td><td class="${st.net > 0 ? "pos" : "neg"}">${fmt(st.net)}</td><td>${st.roi != null ? st.roi.toFixed(1) + " %" : "–"}</td>
        <td class="hide-m">${pct(c.ch?.["30m"])}</td><td class="hide-m">${pct(c.ch?.["1h"])}</td><td class="hide-m">${pct(c.ch?.["24h"])}</td>
        <td class="hide-m">${r.popRank ? "#" + r.popRank : c.meta ? `<span class="mut" title="FUT.GG meta-betyg">${c.meta.toFixed(1)}</span>` : '<span class="mut">–</span>'}</td>
        <td class="hide-m r-${r.risk.level}">${r.risk.level}</td><td><b>${st.score}</b><br><span class="mut">${c.rel_label}</span></td>
        <td class="hide-m">${r.qty.qty}</td><td>${sigTag(st.signal)}</td></tr>`; }).join("")}
      </tbody></table></div>
      <div class="mlist">${list.map(r => { const c = r.c, st = r.st; return `<div class="mrow${S.sel === c.id ? " sel" : ""}" data-id="${c.id}">
        <div class="mtop"><span><b>${esc(r.name)}</b> ${c.rating || ""} <span class="mut">${esc(rar(c))}</span></span>${sigTag(st.signal)}</div>
        <div class="mgrid"><div><small>Pris</small>${fmt(c.price)}</div><div><small>Max köp</small><b>${fmt(st.max_buy)}</b></div>
        <div><small>Sälj</small>${fmt(st.sell)}</div><div><small>Netto</small><span class="${st.net > 0 ? "pos" : "neg"}">${fmt(st.net)}</span></div></div>
        <div class="mut">${STRAT[st.key]} · score ${st.score} · ${c.rel_label} · ${st.buy_now ? "köp nu" : "snipa"} · 1h ${c.ch?.["1h"] ?? "–"} %</div></div>`; }).join("")}</div>
      <div class="note" style="margin-top:6px">*Mätningar sker ungefär var 5:e minut; kortaste förändringen som visas är 30 min. Score är ett viktat betyg 0–100, ingen sannolikhet. Pålitlighet (HÖG/MEDEL/LÅG) visas under score.</div>`;
  }

  // Besked från 3-dagarsgrafen på FUT.GG (läst när du öppnade kortets sida)
  const PV = { KOP: ["BRA KÖP", "pos"], BEVAKA: ["BEVAKA", ""], AVSTA: ["AVSTÅ", "neg"], OKAND: ["OKÄNT", "mut"] };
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
    if (p.length < 3) return `<div class="mut">Ingen graf ännu.</div>`;
    const W = 520, H = 170, pad = 34;
    const lines = [["golv P10", c.p10, "#64748b"], ["tak P80", c.p80, "#94a3b8"], ["max köp", st.max_buy, "#38bdf8"], ["sälj", st.sell, "#22c55e"]].filter(x => x[1]);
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
      <div class="note">Egen historik (${c.hours} h, glesad till ${p.length} punkter). Högsta/lägsta i fönstret: ${fmt(c.high)} / ${fmt(c.low)}.</div>`;
  }

  function detail() {
    if (!S.sel || !S.data) return "";
    const c = S.data.cards.find(x => x.id === S.sel);
    if (!c) return "";
    const r = rowFor(c, regime()), st = r.st;
    const fb = S.futbinPrices[c.id];
    const why = st.capsText.concat(st.reasonsText);
    const strRow = x => `<tr><td class="l">${STRAT[x.key]}</td><td>${x.valid ? '<span class="pos">ja</span>' : '<span class="neg">nej</span>'}</td><td>${fmt(x.max_buy)}</td><td>${fmt(x.sell)}</td><td>${fmt(x.net)}</td><td>${x.score}</td><td>${sigTag(x.signal)}</td><td class="l mut" style="white-space:normal">${esc(x.capsText.concat(x.reasonsText).join(" · ") || "villkoren uppfyllda")}</td></tr>`;
    const log = S.logFor === c.id ? `<div class="form" style="margin-top:10px">
        <label>Antal<input id="lg-q" type="number" value="1" min="1"></label>
        <label>Köppris<input id="lg-p" type="number" value="${st.buy_now ? st.rec_buy : st.max_buy || c.price}"></label>
        <label>Målpris<input id="lg-t" type="number" value="${st.sell || ""}"></label>
        <button class="btn pri" id="lg-ok">Spara köp</button></div>` : "";
    return `<div class="card"><div style="display:flex;justify-content:space-between;gap:10px;align-items:start">
      <div><h2 style="margin:0">${esc(r.name)} ${c.rating || ""} <span class="mut">${esc(rar(c))}</span></h2>
      <div class="mut">${STRAT[st.key]} · score ${st.score} · pålitlighet ${c.rel_label} (${c.reliability}) · risk <span class="r-${r.risk.level}">${r.risk.level}</span>${r.risk.why.length ? " (" + esc(r.risk.why.join(", ")) + ")" : ""}</div></div>
      <div>${sigTag(st.signal)} <button class="btn sm" id="d-close">Stäng</button></div></div>
      <div class="detail"><div>
        <div class="big"><div data-copy="${st.max_buy}"><small>MAX KÖP · kopiera</small><b>${fmt(st.max_buy)}</b></div>
          <div data-copy="${st.sell}"><small>SÄLJ · kopiera</small><b>${fmt(st.sell)}</b></div>
          <div><small>NETTO EFTER SKATT</small><b class="${st.net > 0 ? "pos" : "neg"}">${fmt(st.net)}</b></div></div>
        <div class="kv"><span>Marknadspris (FUT.GG${c.price_ts ? " live" : ""})</span><span>${fmt(c.price)} <span class="mut">${c.price_ts ? Math.round((now() - c.price_ts) / 60000) : c.age_min} min${c.radar_price != null && c.radar_price !== c.price ? ` · vid mätningen ${fmt(c.radar_price)}` : ""}</span></span></div>
        ${c.live_odd ? `<div class="warn">FUT.GG visar just nu ${fmt(c.live_odd)}, långt från kortets normala nivå (median ${fmt(c.med24)}). Troligen en felprisad listning eller datafel – används inte. Kolla priset i spelet.</div>` : ""}
        ${(() => { const lv = R.liveFor(c, S.futbinPrices, now(), S.settings.liveMaxMin, S.data.generated_at); const mk = lv ? lv.price : c.price; const k = R.snipeCalc(mk, c, Object.assign({}, S.settings, { bidSellMode: "markup" }));
          return k ? `<div class="kv"><span>Snipe på ${fmt(mk)} (${lv ? "FUTBIN" : "FUT.GG"})</span><span>snipa ≤ <b>${fmt(k.maxSnipe)}</b> · bud ≤ ${fmt(k.maxBid)} · lista ${fmt(k.sell)} · netto ${fmt(k.net)}</span></div>` : ""; })()}
        ${fb ? `<div class="kv"><span>FUTBIN (senast du öppnade sidan)</span><span>${fmt(fb.price)} <span class="mut">${Math.round((now() - fb.ts) / 60000)} min sedan</span></span></div>` : ""}
        ${pv(c.id) ? `<div class="kv"><span>3-dagarsgraf FUT.GG (${esc(pv(c.id).basis)})</span><span>${pvTag(c.id).replace("<br>", "")}</span></div>` : `<div class="kv"><span>3-dagarsgraf</span><span class="mut">öppna kortet på FUT.GG så läses grafen</span></div>`}
        <div class="kv"><span>Köp nu?</span><span>${st.buy_now ? `<span class="pos">Ja, ≤ ${fmt(st.max_buy)}</span>` : `Nej – snipa ≤ ${fmt(st.max_buy)} (snipemål ${fmt(st.snipe)})`}</span></div>
        <div class="kv"><span>Snabbsälj / normal / slow</span><span>${fmt(st.quick_sell)} / ${fmt(st.sell)} / ${fmt(st.slow_sell)}</span></div>
        <div class="kv"><span>Break-even</span><span>${fmt(st.break_even)}</span></div>
        <div class="kv"><span>Förväntad / potentiell vinst</span><span>${fmt(st.net_expected)} / ${fmt(st.net_potential)}</span></div>
        <div class="kv"><span>Om marknaden faller 1/3/5/10 %</span><span>${st.stress ? ["1", "3", "5", "10"].map(k => `<span class="${st.stress[k] >= 0 ? "pos" : "neg"}">${fmt(st.stress[k])}</span>`).join(" / ") : "–"}</span></div>
        <div class="kv"><span>Exit (sälj om priset når)</span><span>${fmt(st.exit)} <span class="neg">${fmt(st.exit_loss)}</span></span></div>
        <div class="kv"><span>Max antal</span><span>${r.qty.qty} <span class="mut">(begränsas av ${esc(r.qty.limit)})</span></span></div>
        <div class="kv"><span>Förändring 30m/1h/3h/6h/12h/24h/7d</span><span>${["30m", "1h", "3h", "6h", "12h", "24h", "7d"].map(k => pct(c.ch?.[k])).join(" ")}</span></div>
        <div class="kv"><span>Volatilitet / svängning / likviditet*</span><span>${c.vol ?? "–"} % / ${c.range_pct ?? "–"} % / ${c.liq != null ? Math.round(c.liq * 100) + " %" : "–"}</span></div>
        <div class="kv"><span>Toppar på taket (72 h)</span><span>${c.touches ?? "–"}</span></div>
        <div class="kv"><span>Popularitet / meta</span><span>${r.popRank ? `FUTBIN Popular #${r.popRank}` : "ej på FUTBIN Popular"} · FUT.GG meta ${c.meta != null ? c.meta.toFixed(1) : "–"}${st.meta_ok ? " (meta-kort)" : ""}</span></div>
        ${why.length ? `<ul class="why">${why.map(w => `<li>${esc(w)}</li>`).join("")}</ul>` : `<div class="pos" style="margin-top:6px">Alla villkor för strategin är uppfyllda.</div>`}
        ${st.note ? `<div class="note">${esc(st.note)}</div>` : ""}
        <div class="note">*Likviditet är en uppskattning: hur ofta lägsta pris ändras mellan mätningar. Försäljningsvolym, utbud och om kortet finns i packs går inte att läsa från datakällorna och visas därför inte.</div>
        <div style="margin-top:8px"><button class="btn pri" id="d-log">Logga köp</button>
          <button class="btn" data-star="${c.id}" id="d-watch">${S.watchlist.some(w => String(w.eaId) === String(c.id)) ? "Sluta bevaka" : "Bevaka"}</button>
          ${c.url ? `<a class="btn" href="${esc(c.url)}#prices" target="_blank">FUT.GG ↗</a>` : ""}<a class="btn" href="${esc(fbUrl(c))}" target="_blank">FUTBIN ↗</a></div>${log}
      </div><div>${chart(c, st)}
        <div class="tw" style="margin-top:10px"><table><thead><tr><th class="l">Strategi</th><th>Giltig</th><th>Max köp</th><th>Sälj</th><th>Netto</th><th>Score</th><th>Signal</th><th class="l">Varför</th></tr></thead>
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
      navigator.clipboard.writeText(el.dataset.copy).then(() => { const s = el.querySelector("small"); const t = s.textContent; s.textContent = "KOPIERAT"; setTimeout(() => (s.textContent = t), 900); }).catch(() => {});
    });
  }

  function planCard() {
    if (!S.data) return "";
    const p = R.dayPlan(now(), S.data.events);
    const col = { KÖP: "#22c55e", SÄLJ: "#f87171", LUGN: "#93c5fd", NEUTRAL: "#94a3b8" }[p.mode];
    const open = S.positions.filter(x => !x.sellPrice);
    const act = open.map(x => ({ x, ps: R.positionStatus(x, S.data.cards.find(c => String(c.id) === String(x.eaId)), S.data.events, regime().state, now()) }))
      .filter(a => a.ps && a.ps.level !== "HÅLL");
    return `<div class="card" style="border-color:${col}55"><div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap">
      <div><span class="sig" style="background:${col}22;color:${col}">${p.mode}</span> <b>${esc(p.title)}</b></div>
      ${p.nextEvent ? `<span class="mut">Nästa innehåll: ${esc(p.nextEvent.label)} ${new Date(p.nextEvent.ts).toLocaleString("sv-SE", { weekday: "short", hour: "2-digit", minute: "2-digit" })}</span>` : ""}</div>
      ${p.warn ? `<div class="neg" style="margin-top:6px">${esc(p.warn)}</div>` : ""}
      <ul class="why">${p.tasks.map(t => `<li>${esc(t)}</li>`).join("")}</ul>
      ${act.length ? `<div style="margin-top:6px"><b>Dina positioner:</b> ${act.map(a => `<span class="${a.ps.level === "SÄLJ" ? "neg" : ""}">${esc(a.x.name)} – ${esc(a.ps.reasons[0])}</span>`).join(" · ")} <a href="#portfolio">Visa</a></div>` : ""}</div>`;
  }

  function viewRadar(onlyRebound) {
    let list = rows(onlyRebound ? "rebound" : null);
    _cnt = list.filter(r => R.isBuy(r.st.signal)).length;
    const top = !onlyRebound && S.view === "top";
    if (top) list = list.filter(r => R.SIG_RANK[r.st.signal] >= R.SIG_RANK.WATCH || r.rank <= 10).slice(0, 10);
    const head = onlyRebound
      ? `<div class="card"><h2>Rebound – kort som fallit och bromsar in</h2><div class="note">Ett fall räcker aldrig: kräver bekräftat tak (minst 2 toppar), högre botten, inget pågående fall senaste timmen, inget ras som tyder på ny version/SBC och att hela korttypen inte faller.</div></div>` : "";
    return banners() + (onlyRebound ? "" : notifCard() + planCard()) + kpis() + detail() + head + filtersHtml(!onlyRebound, onlyRebound) + (top ? `<div class="note" style="margin-bottom:6px">Topp 10 efter signal, pålitlighet och score. Byt till "Alla" för hela listan.</div>` : "") + table(list);
  }


  // Kalkylator: priset du ser i spelet → snipe, bud, sälj, netto. Båda lägena sida vid sida.
  function calcHtml() {
    const v = S.calcPrice || "";
    let out = '<span class="mut">Skriv lägsta BIN du ser i spelet.</span>';
    if (+v >= 1000) {
      const card = S.calcId ? S.data.cards.find(x => x.id === S.calcId) : null;
      const m = R.snipeCalc(+v, card, Object.assign({}, S.settings, { bidSellMode: "markup" }));
      const d = card ? R.snipeCalc(+v, card, Object.assign({}, S.settings, { bidSellMode: "median" })) : null;
      const line = (t, k, hint) => k ? `<tr><td class="l">${t}<br><span class="mut">${hint}</span></td><td><b data-copy="${k.maxSnipe}" style="cursor:pointer">${fmt(k.maxSnipe)}</b></td><td data-copy="${k.maxBid}" style="cursor:pointer">${fmt(k.maxBid)}</td><td data-copy="${k.sell}" style="cursor:pointer">${fmt(k.sell)}</td><td class="pos">${fmt(k.net)}</td><td class="pos">${fmt(k.netBid)}</td></tr>` : `<tr><td class="l">${t}</td><td colspan="5" class="mut">går inte med minst ${fmt(S.settings.bidMinNet)} netto</td></tr>`;
      out = `<div class="tw"><table><thead><tr><th class="l">Läge</th><th>Snipa ≤</th><th>Maxbud</th><th>Lista på</th><th>Netto snipe</th><th>Netto bud</th></tr></thead><tbody>
        ${line("Snabb (Marko)", m, "fler träffar, ca 2k under")}${card ? line("Stor vinst", d, `kräver ${S.settings.bidMinRoi} % ROI, sällsynt`) : ""}</tbody></table></div>
        <div class="note">${card ? `Räknat på ${esc(nameOf(card))}: historiken skalas till ditt pris och säljpriset går aldrig över där kortet legat (p90).` : "Utan valt kort: marknad + påslag. Välj kortet i listan för att även använda dess historik."} Klicka på en siffra för att kopiera.</div>`;
    }
    return `<div class="card"><h2>Räkna med priset du ser</h2><div class="form">
      <label>Lägsta BIN i spelet<input id="calc-p" type="number" step="250" value="${v}" placeholder="t.ex. 59500"></label>
      <label>Kort (valfritt)<select id="calc-c"><option value="">– inget –</option>${(S.calcOpts || []).map(r => `<option value="${r.c.id}"${S.calcId === r.c.id ? " selected" : ""}>${esc(r.name)} ${r.c.rating || ""}</option>`).join("")}</select></label></div>
      <div id="calc-out" style="margin-top:8px">${out}</div></div>`;
  }

  // Topp 10 trending (FUTBIN Popular) med snipe-siffror och status.
  function topHtml() {
    if (!S.pop) return `<div class="card"><h2>Topp 10 trending</h2><div class="mut">Öppna <a href="https://www.futbin.com/27/popular" target="_blank">futbin.com/27/popular</a> så läses topplistan in.</div></div>`;
    const inB = S.f.topBudget !== false;
    const { rows, old, limit, total } = R.topTrending(S.pop, S.data.cards, S.settings, now(), S.futbinPrices, S.data.generated_at, 10, inB);
    return `<div class="card"><h2>Topp 10 trending <span class="mut">FUTBIN Popular, läst ${Math.round((now() - S.pop.ts) / 60000)} min sedan</span></h2>
      ${old ? `<div class="banner warn">Listan är äldre än ${S.settings.popularMaxAgeH} h – öppna FUTBIN Popular igen.</div>` : ""}
      <div style="margin:6px 0"><label class="mut"><input type="checkbox" id="top-budget"${inB ? " checked" : ""}> Bara kort inom min gräns per kort (${fmt(5000)}–${fmt(limit)})</label> <span class="note">${inB ? `de 10 populäraste av ${total} som du har råd med` : "hela topp 10"}</span></div>
      <div class="note">Markos råd: följ de mest populära korten. Siffrorna är marknad + påslag med minst ${fmt(S.settings.bidMinNet)} netto (minst ${S.settings.markupMinRoi} % på dyra kort), aldrig över där kortet legat. Gult = radarn avråder just nu, med skälet.</div>
      <div class="tw"><table><thead><tr><th>#</th><th class="l">Spelare</th><th>Pris nu</th><th>Snipa ≤</th><th>Maxbud</th><th>Lista på</th><th>Netto snipe / bud</th><th class="l">Status</th></tr></thead><tbody>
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
    let h = banners() + `<div class="card"><h2>Snipe- och budlista</h2>
      <div class="note">Kort som handlas ofta, inte faller just nu och där ett köp strax under marknaden ger minst ${fmt(S.settings.bidMinNet)} netto och ${S.settings.bidMinRoi} % ROI efter skatt.
      Priset tas från FUTBIN om du öppnat kortet där senaste ${S.settings.liveMaxMin} min (grönt), annars från radarns mätning. Säljpriset går aldrig över där kortet legat senaste dygnet. <b>Max Köp nu</b> = högsta pris för snipe. <b>Maxbud</b> = högsta bud på auktioner. Sök och bjud själv i appen.</div>
      <div class="note" style="margin-top:6px"><b>Bästa tider:</b> torsdag 09–11 (efter Rivals-belöningar), en timme efter packsläpp fredag/lördag kväll, och bud som slutar sent på natten. Undvik budkrig – gå aldrig över maxbudet.</div>
      <div class="note" style="margin-top:6px">Aktivitet: "sälj/h" kommer från Recent Sales när du öppnat kortet på FUT.GG. Annars visas en uppskattning (hur ofta lägsta pris ändras).</div></div>`;
    h += calcHtml() + topHtml();
    if (paused) return h + `<div class="banner err">${paused}</div>`;
    if (!list.length) return h + `<div style="margin-bottom:8px"><label class="mut"><input type="checkbox" id="bid-pop"${S.f.bidPop ? " checked" : ""}> Bara FUTBIN-populära (Markos metod)</label></div><div class="card mut">Inga kort uppfyller kraven just nu.${S.f.bidPop ? " Inga populära kort klarar kraven – stäng av \"Bara FUTBIN-populära\" eller öppna FUTBIN Popular igen." : " Prova att höja \"Budlista: max pris\" eller sänka vinstkravet under Inställningar."}</div>`;
    h += `<div style="margin-bottom:8px"><label class="mut" style="margin-right:12px"><input type="checkbox" id="bid-marko"${S.settings.bidSellMode === "markup" ? " checked" : ""}> Markos prissättning (marknad + påslag, minst ${fmt(S.settings.bidMinNet)} netto)</label><label class="mut" style="margin-right:12px"><input type="checkbox" id="bid-pop"${S.f.bidPop ? " checked" : ""}> Bara FUTBIN-populära (Markos metod)</label><button class="btn" id="bid-copy">Kopiera listan som text</button> <button class="btn" id="bid-marko-preset" title="40–120k-kort, marknad + påslag, bara populära">Markos upplägg (40–120k)</button> <span class="note">${list.length} kort · ${fmt(S.settings.bidMinPrice)}–${fmt(Math.min(S.settings.bidMaxPrice, S.settings.budget * S.settings.maxPlayerPct / 100))}</span>
      ${S.settings.bidMaxPrice > S.settings.budget * S.settings.maxPlayerPct / 100 ? `<div class="note">Taket är din gräns per kort: ${S.settings.maxPlayerPct} % av budgeten = ${fmt(S.settings.budget * S.settings.maxPlayerPct / 100)}. Höj "Max per spelare" under Inställningar om du vill ta med dyrare kort (Marko kör upp till 120k med 6M+ i budget).</div>` : ""}</div>
      <div class="tw"><table><thead><tr><th class="l">Spelare</th><th>Pris nu</th><th>Max Köp nu</th><th>Maxbud</th><th>Sälj</th><th>Netto snipe</th><th>Netto bud</th><th class="hide-m">Under pris</th><th>Aktivitet</th><th class="hide-m">1h / 6h</th></tr></thead><tbody>
      ${list.map(r => `<tr data-id="${r.c.id}"><td class="l"><b>${esc(r.name)}</b> ${r.c.rating || ""}<br><span class="mut">${esc(rar(r.c))}${r.c.club ? " · " + esc(r.c.club) : ""}${r.totw ? ' · <span style="color:#eab308">i packs just nu</span>' : ""}</span></td>
        <td>${fmt(r.mkt)}<br><span class="${r.src === "FUTBIN" ? "pos" : "mut"}">${r.src} ${r.srcAge != null ? r.srcAge + " min" : ""}</span>${r.diff != null && Math.abs(r.diff) >= 2 ? `<br><span class="mut">FUT.GG ${fmt(r.c.price)}</span>` : ""}</td><td><b data-copy="${r.maxSnipe}" style="cursor:pointer">${fmt(r.maxSnipe)}</b>${r.buyNow ? '<br><span class="pos">köp nu</span>' : r.check ? '<br><span style="color:#eab308">ovanligt lågt – kolla i spelet</span>' : ""}</td>
        <td data-copy="${r.maxBid}" style="cursor:pointer">${fmt(r.maxBid)}</td><td>${fmt(r.sell)}</td><td class="pos">${fmt(r.net)}<br><span class="mut">${r.roi} %</span></td><td class="pos">${fmt(r.netBid)}</td>
        <td class="hide-m">${r.under > 0 ? "−" + r.under + " %" : "under max"}</td>
        <td>${popRank(r.c.id) ? `<span class="pos">#${popRank(r.c.id)}</span> ` : ""}${r.sph != null ? `<b>${r.sph}</b> sälj/h` : `<span class="mut" title="uppskattning">${Math.round((r.liq || 0) * 100)} %*</span>`}</td>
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
      const txt = list.map(r => `${r.name} ${r.c.rating || ""} (${r.c.rarity || ""}) – maxbud ${r.maxBid} · max köp nu ${r.maxSnipe} · sälj ${r.sell}`).join("\n");
      navigator.clipboard.writeText(txt).then(() => (b.textContent = "Kopierat ✓"));
    };
    document.querySelectorAll("[data-copy]").forEach(el => el.onclick = e => { e.stopPropagation(); navigator.clipboard.writeText(el.dataset.copy); el.style.color = "#22c55e"; });
    document.querySelectorAll("tbody tr[data-id]").forEach(tr => tr.onclick = () => { S.sel = +tr.dataset.id; location.hash = "#radar"; });
  }

  // Senaste notiserna från tillägget (sparas när de skickas). Klick öppnar kortet.
  function notifCard() {
    const log = (S.notifLog || []).filter(n => now() - n.ts < 24 * 3600000);
    if (!log.length) return "";
    const ago = ts => { const m = Math.round((now() - ts) / 60000); return m < 60 ? `${m} min` : `${Math.round(m / 60)} h`; };
    return `<div class="card"><h2>Senaste notiser <span class="mut">${log.length} senaste dygnet</span></h2>
      ${log.slice(0, 8).map(n => {
        const c = n.eaId && S.data ? S.data.cards.find(x => String(x.id) === String(n.eaId)) : null;
        const now_ = c ? ` · <span class="mut">nu ${fmt(c.price)}</span>` : "";
        return `<div class="kv" ${n.eaId ? `data-notif="${n.eaId}" style="cursor:pointer"` : ""}><span><b>${esc(n.title)}</b><br><span class="mut">${esc(n.message)}</span></span><span class="mut" style="white-space:nowrap">${ago(n.ts)} sedan${now_}</span></div>`;
      }).join("")}
      <div class="note">Signalen gällde när notisen skickades – kontrollera alltid priset i spelet innan du köper.</div></div>`;
  }

  // ---------------------------------------------------------- pass
  const ideaOpts = () => ({ now: now(), nameOf, fbPrices: S.futbinPrices, genTs: S.data.generated_at, pageVerdicts: pages(), pop: S.pop, regime: regime().state, m24: regime().m24, events: S.data.events, window: S.data.window });
  const hoursText = h => { const m = Math.round(h * 60); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`; };
  const PASS_PAUSED = { "orolig marknad": "Marknaden är orolig. Köp inget nu, sälj det du har ute.", "datan är för gammal": "Priserna är för gamla. Vänta på en ny mätning innan du köper." };
  const METHOD_PAUSED = { ...PASS_PAUSED, "marknaden faller": "Marknaden har fallit senaste dygnet. Köp inget nu: då säljs fler kort med förlust.", "okänd marknad": "Marknadens rörelse senaste dygnet är okänd. Köp inget nu." };
  const cardLink = c => (c.url ? ` · <a href="${esc(c.url)}" target="_blank">FUT.GG</a>` : "");
  const tbl = (head, rows) => `<div class="tw"><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
  // Hur ofta kortet faktiskt säljs för listpriset eller mer. Bara när du öppnat kortet på FUTBIN eller FUT.GG.
  // Ett billigt kort visar antal och tid: sidan täcker ofta bara någon minut, så ett tal per timme lovar för mycket.
  const soldNote = r => (r.soldCount ? `<br><span class="pos">${r.soldCount} sålda på ${M.soldTime(r.soldMin)}</span>` : r.listSold === null ? (Store.inExtension ? '<br><span class="mut">öppna FUTBIN</span>' : "")
    : `<br><span class="${r.listSold >= 3 ? "pos" : r.listSold >= 1 ? "mut" : "neg"}">${Math.round(r.listSold)} sålda/h</span>${r.listShare === null ? "" : `<br><span class="mut">${Math.round(r.listShare * 100)} % säljs</span>`}`);
  // Köplistan i Pass och Lazy. attr = knappens data-attribut. Netto räknas på Köp ≤, och på snipepriset på raden under.
  // När priserna på ett billigt kort lästes: de billigaste byts hela tiden.
  const readNote = r => (r.readTs ? ` · <span class="mut">läst ${Math.max(0, Math.round((now() - r.readTs) / 60000))} min sedan</span>` : "");
  const buyTable = (rows, attr) => tbl('<th class="l">Spelare</th><th>Köp ≤</th><th>Lista på</th><th class="hide-m">Netto</th><th></th>',
    rows.map((r, i) => `<tr><td class="l" style="white-space:normal"><b>${esc(r.name)}</b> ${r.c.rating || ""} <span class="mut">${esc(r.c.rarity || "")}</span><br>${r.risk ? `<span style="color:#eab308">nu ${fmt(r.m)}, osäkert: ${esc(r.risk)}</span>` : r.buyNow ? `<span class="pos">köp nu ${fmt(r.m)}</span>` : `<span class="mut">nu ${fmt(r.m)}${r.wait ? ". " + esc(r.wait) : ""}</span>`}${readNote(r)}${r.have ? ` <span class="mut">· du har ${r.have}</span>` : ""}${cardLink(r.c)} · <a href="${esc(fbSalesUrl(r.c))}" target="_blank">FUTBIN</a></td>
      <td><b class="pos">${fmt(r.buyMax)}</b>${r.snipe ? `<br><span class="mut">snipa ${fmt(r.snipe)}</span>` : ""}</td><td><b style="color:#60a5fa">${fmt(r.sell)}</b>${soldNote(r)}</td><td class="hide-m">${fmt(R.netProfit(r.buyMax, r.sell))}${r.snipe ? `<br><span class="mut">${fmt(R.netProfit(r.snipe, r.sell))}</span>` : ""}</td>
      <td><button class="btn pri" data-${attr}="${i}">Köpt</button></td></tr>`).join(""));
  function viewPass() {
    const v = R.passView(S.data.cards, S.settings, S.positions, { ...ideaOpts(), stale: stale() });
    const lower = v.open.filter(o => o.lowerTo), out = v.open.filter(o => !o.lowerTo), tied = v.open.reduce((sum, o) => sum + o.p.buyPrice * o.p.qty, 0);
    S.passBuys = v.buys; S.passOpen = v.open;
    const sold = o => `<button class="btn" data-psold="${esc(o.p.id)}">Sålt ${fmt(o.p.targetSell)}</button>`;
    let h = banners() + `<div class="card"><h2>Pass <span class="mut">${v.open.length} kort ute för ${fmt(tied)} · senaste 12 h: ${v.sold} sålda, <span class="${v.net >= 0 ? "pos" : "neg"}">${v.net > 0 ? "+" : ""}${fmt(v.net)}</span></span></h2>
      <div class="note">Sök med <b class="pos">Köp ≤</b> som max Köp nu, lista direkt på <b style="color:#60a5fa">Lista på</b> och låt ligga. Sänk bara när kortet dyker upp under Sänk priset.${Store.inExtension ? " Öppna FUT.GG-länken en gång per kort innan du söker: då ställs priserna efter de riktiga försäljningarna." : ""}</div>
      ${S.passSold ? `<div style="margin-top:8px">${esc(S.passSold.name)} loggat som sålt för ${fmt(S.passSold.sellPrice)}. <button class="btn sm" id="pass-undo">Ångra</button></div>` : ""}</div>`;
    if (lower.length) h += `<div class="card" style="border-color:#eab30888"><h2>Sänk priset (${lower.length})</h2>${tbl('<th class="l">Spelare</th><th class="hide-m">Köpt för</th><th>Sänk till</th><th class="hide-m">Netto</th><th></th>',
      lower.map(o => { const net = R.netProfit(o.p.buyPrice, o.lowerTo); return `<tr><td class="l" style="white-space:normal"><b>${esc(o.p.name)}</b> ${o.p.rating || ""}<br><span class="mut">${esc(o.reasons[0].split(" – sänk")[0])}</span></td><td class="hide-m">${fmt(o.p.buyPrice)}</td>
        <td><b style="color:#60a5fa">${fmt(o.lowerTo)}</b><br><span class="mut">ligger på ${fmt(o.p.targetSell)}</span></td><td class="hide-m ${net >= 0 ? "pos" : "neg"}">${fmt(net)}</td>
        <td style="white-space:normal"><button class="btn pri" data-plower="${esc(o.p.id)}">Sänkt</button> ${sold(o)}</td></tr>`; }).join(""))}</div>`;
    h += `<div class="card"><h2>Köp${v.buys.length ? ` <span class="mut">${v.buys.filter(r => r.buyNow).length} ligger under gränsen nu</span>` : ""}</h2>${v.paused ? `<div class="neg">${esc(PASS_PAUSED[v.paused])}</div>`
      : !v.buys.length ? '<div class="mut">Inget kort ligger nära köpgränsen just nu. Listan uppdateras automatiskt.</div>'
      : buyTable(v.buys, "pbuy")}
      <div class="note" style="margin-top:8px">Kort på 10–200k som säljs ofta, minst ${fmt(S.settings.bidMinNet)} netto. Överst det som går att köpa nu. Sedan kort att snipa: köp 2 000–3 000 under priset nu och lista 2 000–5 000 över, på ett pris som kortet ofta nått senaste dygnet. Där det inte går gäller dygnslägsta eller 6 % under normalpriset. ${Store.inExtension ? "Öppna FUTBIN-länken innan du köper: då kollas listpriset mot riktiga försäljningar, och kort som säljs för sällan försvinner. " : ""}Efter 3 köpta av samma kort försvinner det ur listan tills du sålt.</div></div>`;
    if (out.length) h += `<div class="card"><h2>Ute till salu (${out.length})</h2>${tbl('<th class="l">Spelare</th><th class="hide-m">Köpt för</th><th>Ligger på</th><th>Sänks om</th><th></th>',
      out.map(o => `<tr><td class="l" style="white-space:normal"><b>${esc(o.p.name)}</b> ${o.p.rating || ""}</td><td class="hide-m">${fmt(o.p.buyPrice)}</td><td><b style="color:#60a5fa">${fmt(o.p.targetSell)}</b></td>
        <td>${o.hoursLeft > 0 ? hoursText(o.hoursLeft) : '<span class="mut">ligger rätt</span>'}</td><td>${sold(o)}</td></tr>`).join(""))}</div>`;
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
    const answer = prompt(`Vad betalade du för ${r.name}?`, String(r.buyNow ? Math.min(r.m, r.buyMax) : r.buyMax));
    if (answer == null) return false;
    const price = R.parseCoins(answer);
    if (!price || price < r.buyMax / 2) { alert("Skriv hela priset, till exempel 54500."); return false; }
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
    const dip = r.dip == null ? '<span class="mut">–</span>' : `<span class="${r.dip >= 0.05 ? "pos" : r.dip ? "" : "mut"}">${r.dip >= 0.2 ? "över 20" : Math.round(r.dip * 100)} %</span>`;
    const sold = r.hits == null ? "" : `<br><span class="${r.hits >= 10 ? "pos" : r.hits < 3 ? "neg" : "mut"}">${r.hits} sålda/h</span>`;
    return dip + sold;
  }
  function viewIdeas() {
    const sort = S.f.ideaSort === "hits" ? "hits" : "safe";
    const rows = R.buyIdeas(S.data.cards, S.settings, { ...ideaOpts(), limit: 40, sort, planOnly: !!S.f.ideaPlan });
    const nowN = rows.filter(r => r.buyNow).length;
    let h = banners() + `<div class="card"><h2>Köpförslag ${rows.length ? `<span class="mut">${rows.length} kort · ${nowN} går att köpa direkt</span>` : ""}</h2>
      <div class="note"><b>Kort på dygnslägsta först</b>, sedan kort minst 6 % under normalpriset som reserv (★ = säljs ofta), med störst rabatt överst och minst ${fmt(S.settings.bidMinNet)} i vinst efter skatt per kort. Därefter övriga säkra kort. Radarn läser varje korts egen prisgraf och tar bort kort som rasar, rusar, är hackiga eller finns i packs. Grön linje = köp ≤, blå = lista på. Uppdateras var 5:e minut (priser var 3:e).</div>
      <div class="note" style="margin-top:6px;border-left:3px solid #22c55e;padding-left:8px"><b>Så får du faktiskt tag i korten:</b> Kort som listas under lägsta priset köps oftast av bottar inom sekunder, så Köp nu-snipes på 4–8 % under är sällsynta för hand. <b>Bud fungerar bättre:</b> sök spelaren, sätt <i>Max budpris</i> = Maxbud, och bjud på auktioner som slutar inom ~10 min. Lägg bud på 5–10 kort samtidigt – några går hem.</div>
      <div class="note" style="margin-top:6px;border-left:3px solid #60a5fa;padding-left:8px"><b>Fler träffar när du söker:</b> välj sorteringen <i>Flest träffar först</i>. <b>Träffar</b> visar hur ofta lägsta priset nådde din köpgräns senaste 6 timmarna. Hoppa över kort på 0 %. Öppna FUT.GG-länken innan du söker länge på ett kort: då visas också hur många som sålts per timme för köpgränsen eller mindre, och 10/h eller mer är bra.</div>
      <div class="form" style="margin-top:8px">
        <label>Sortering<select id="id-sort"><option value="safe"${sort === "safe" ? " selected" : ""}>Dygnslägsta först</option><option value="hits"${sort === "hits" ? " selected" : ""}>Flest träffar först</option></select></label>
        <label>Pris<select id="id-plan"><option value="">Alla</option><option value="1"${S.f.ideaPlan ? " selected" : ""}>30–200k: dygnslägsta och 6 % under</option></select></label>
        <label>Vinstkrav<select id="id-roi">${[2, 3, 4, 5, 6].map(v => `<option value="${v}"${(S.settings.ideaMinRoi ?? 4) === v ? " selected" : ""}>${v} % (köpgräns ${v < 4 ? "närmare" : v > 4 ? "längre från" : "–"} priset)</option>`).join("")}</select></label></div>
      <div class="note" style="margin-top:6px"><b>Kort på 30–200k som säljs ofta:</b> <b>Dygnslägsta</b> = priset ligger på dygnets lägsta nivå. Lista på normalpriset (median senaste 3 h). <b>6 % under</b> är reserven när inget ligger på dygnslägsta. Lista på en nivå som kortet nått i minst 7 av 10 tretimmarsperioder senaste dygnet. Båda pausas när marknaden är volatil eller rasar, och från 24 timmar före ett känt släpp till 6 timmar efter. Köp snabbt: 10 minuters väntan tog nästan halva vinsten i testet. Pass, FUT.GG och FUTBIN visar i stället 2 000–3 000 under priset nu när det går. Övriga kort följer vinstkravet.</div>
      <div class="note" style="margin-top:6px"><b>Köp nu</b> = priset ligger redan under köpgränsen – kolla i spelet och köp. Lägre vinstkrav = lättare att få tag i, men mindre vinst per kort. Lista på "Lista på". <b>Inte sålt på 3 timmar?</b> Sänk till lägsta priset, men inte under det du går jämnt ut på. I testet var ca 6 av 10 kort sålda då (7 av 10 på dygnslägsta). Att sälja med förlust efter exakt 3 timmar åt upp hela vinsten. Loggar du köpet med "Köpt" får du en påminnelse.</div>
      <div class="note" style="margin-top:6px">Säkerhet: 0–6 poäng för lagom sving, jämn graf, regelbunden försäljning, stabil trend, många tidigare toppar och pris 10–20k. HÖG = 5–6, MEDEL = 4, LÅG = 0–3 eller under 24 h graf. Dygnslägsta räknas som HÖG och 6 % under som MEDEL. <b>Klicka på FUT.GG-länken</b> vid ett kort – då läser tillägget FUT.GG:s 3-dagarsgraf och höjer säkerheten ett steg om den bekräftar (eller sänker om den avråder). Radarns egen graf: ${S.data.history_hours} h.</div></div>`;
    if (!rows.length) return h + `<div class="card mut">Inga kort ligger i ett bra köpläge just nu. Titta igen om en stund – listan uppdateras automatiskt.</div>`;
    h += `<div class="tw"><table><thead><tr><th class="l">Spelare</th><th class="hide-m">Graf</th><th>Pris nu</th><th>Köp ≤</th><th>Avstånd</th><th>Träffar</th><th>Maxbud</th><th>Lista på</th><th>Netto</th><th>Säkerhet</th><th class="l hide-m">Varför</th><th></th></tr></thead><tbody>
      ${rows.map((r, i) => `<tr data-id="${r.c.id}"><td class="l"><b>${esc(r.name)}</b> ${r.c.rating || ""}${r.popular ? ' <span style="color:#facc15" title="Populärt, säljs ofta">★</span>' : ""}<br><span class="mut">${esc(rar(r.c))}</span>${r.c.url ? ` · <a href="${esc(r.c.url)}" target="_blank" data-ext="1">FUT.GG</a>` : ""}</td>
        <td class="hide-m">${ideaSpark(r)}</td>
        <td>${fmt(r.m)}<br><span class="mut">${r.src}</span></td>
        <td><b data-copy="${r.buyMax}" style="cursor:pointer">${fmt(r.buyMax)}</b>${r.buyNow ? '<br><span class="pos">köp nu</span>' : ""}</td>
        <td class="${r.gap <= 2 ? "pos" : r.gap <= 5 ? "" : "mut"}">${r.gap ? "−" + r.gap + " %" : "nu"}</td>
        <td>${ideaHits(r)}</td>
        <td data-copy="${r.maxBid}" style="cursor:pointer">${fmt(r.maxBid)}</td>
        <td data-copy="${r.sell}" style="cursor:pointer"><b>${fmt(r.sell)}</b></td>
        <td class="pos">${fmt(r.net)}<br><span class="mut">${r.roi} % · bud ${fmt(r.netBid)}</span></td>
        <td><span class="r-${r.conf === "HÖG" ? "LÅG" : r.conf === "MEDEL" ? "MEDEL" : "HÖG"}">${r.conf}</span><br><span class="mut">${{ low: "dygnslägsta", under: "6 % under" }[r.tier] || r.points + "/6"}</span></td>
        <td class="l hide-m" style="white-space:normal;min-width:240px;max-width:320px"><span class="mut">${esc(r.why.join(" · "))}</span></td>
        <td><button class="btn sm" data-ilog="${i}">Köpt</button></td></tr>`).join("")}</tbody></table></div>
      <div class="note">Klicka på en siffra för att kopiera. "Köpt" loggar kortet med målpriset, så du får en notis när det är dags att sänka eller sälja. Kort på dygnslägsta eller 6 % under hamnar i fliken Pass, övriga i Portföljen.</div>`;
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
      el.textContent = "Loggat ✓"; el.disabled = true;
    });
    document.querySelectorAll("a[data-ext]").forEach(a => a.onclick = e => e.stopPropagation());
    document.querySelectorAll("tbody tr[data-id]").forEach(tr => tr.onclick = () => { S.sel = +tr.dataset.id; location.hash = "#radar"; });
  }
  const roundDownSafe = v => R.roundDown ? R.roundDown(v) : Math.floor(v / 100) * 100;

  // ---------------------------------------------------------- fodder
  function viewFodder() {
    const rows = R.fodderBoard(S.data.cards, S.settings);
    const SC = { "KÖP": "#22c55e", "SÄLJ": "#60a5fa", "VÄNTA": "#9ca3af", "PLATT": "#6b7280" };
    let h = banners() + `<div class="card"><h2>Fodder – snabba flippar per rating</h2>
      <div class="note">Golvpriset för varje rating (de billigaste guldkorten) svänger under dygnet: <b>packsläpp kl 19</b> och torsdagens Rivals-belöningar trycker ner det, <b>nya SBC:er</b> och helgens efterfrågan trycker upp det. Köp flera av de billigaste korten när ratingen står på <b>KÖP</b>, sälj när den står på <b>SÄLJ</b> – oftast inom ett dygn.</div>
      <div class="note" style="margin-top:6px">Köp gärna på bud (många samtidigt) och sälj 1 h-listningar på kvällen. Netto är efter 5 % skatt per kort. Radarn följer nu guldkort med rating 83+ från 500 coins – kort under 2 000 får sin graf under de närmaste timmarna.</div></div>`;
    h += `<div class="tw"><table><thead><tr><th>Rating</th><th>Signal</th><th>Golv nu</th><th>Köp ≤</th><th>Sälj på</th><th>Netto/kort</th><th>× 10 kort</th><th class="hide-m">6h</th><th class="l">Billigast just nu</th></tr></thead><tbody>
      ${rows.map(r => r.none ? `<tr><td><b>${r.rating}</b></td><td colspan="8" class="l mut">för lite data ännu (${r.cards.length} kort med graf)</td></tr>` :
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
    let h = banners() + `<div class="card"><h2>Snipe-filter</h2>
      <div class="note">Färdiga sökningar för transfermarknaden. I stället för att söka på en spelare söker du på ett filter – då kan <b>alla</b> underprisade kort i filtret dyka upp, och nästan allt som visas är lönsamt.</div>
      <ol class="why" style="margin:8px 0 0 18px">
        <li>Ställ in fälten exakt som kortet visar (Kvalitet, Sällsynthet, Liga …) och <b>Min/Max Köp nu</b>.</li>
        <li>Sök. Byt <b>Min budpris</b> ett steg (t.ex. 150 → 200 → 250 → 150) mellan varje sökning, så får du färska resultat.</li>
        <li>Köp <b>bara</b> spelare som står i "Köp om du ser". Andra kort i resultaten är billigare kort som någon listat för dyrt – låt dem vara. Lista på <b>Lista på</b>-priset (1 h, kvällstid).</li>
      </ol>
      <div class="note" style="margin-top:6px">Min Köp nu ligger strax över de kort i filtret som normalt kostar mindre – de skulle annars fylla resultaten. Netto räknas på att du betalar Max Köp nu; billigare fynd ger mer. Snitt ${S.settings.bidMinNet ? `minst ${fmt(S.settings.bidMinNet)}` : ""} netto per köp, Markos prissättning.</div>
      <div class="note" style="margin-top:6px">Metadata finns för ${fmt(known)} av ${fmt(S.data.cards.length)} kort (nation/position för ${fmt(S.data.cards.filter(c => c.nation).length)}) och fylls på varje mätning. "Okända" = kort utan metadata i prisspannet som också kan dyka upp – fler okända betyder lite mer brus.</div></div>`;
    h += customHtml(s);
    h += `<h2 style="margin:14px 0 8px">Radarns bästa filter just nu</h2>`;
    const cov = Math.round(S.data.cards.filter(c => c.nation || c.pos).length / Math.max(1, S.data.cards.length) * 100);
    if (!list.length) return h + `<div class="card"><b>Inga rena filter ännu – radarn väntar på kortdata (${cov} % klart).</b>
      <div class="note" style="margin-top:6px">Ett filter visas bara när radarn vet typen (sällsynthet, liga, nation, position) på nästan alla kort i prisspannet – annars skulle okända kort fylla dina sökresultat. Insamlingen slår upp cirka 60 kort var 5:e minut, så det fylls på under de närmaste timmarna.</div></div>`;
    if (cov < 90) h += `<div class="banner info">Kortdata ${cov} % klart – fler och renare filter dyker upp under de närmaste timmarna.</div>`;
    list.forEach((f, i) => { h += filterCard(f, `#${i + 1}`); });
    return h;
  }
  function filterCard(f, label) {
    const txt = f.fields.map(([k, v]) => `${k}: ${v}`).join(" · ");
    return `<div class="card"><div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:start">
      <h2 style="margin:0">${label} ${esc(f.fields.filter(x => !/Köp nu/.test(x[0])).map(x => x[1]).join(" · "))}</h2>
      <button class="btn sm" data-ftxt="${esc(txt)}">Kopiera filtret</button></div>
      <div class="kpis" style="margin-top:8px">${f.fields.map(([k, v]) => `<div class="kpi"><small>${esc(k)}</small><b${/Köp nu/.test(k) ? ` data-copy="${v}" style="cursor:pointer"` : ""}>${typeof v === "number" ? fmt(v) : esc(v)}</b></div>`).join("")}
        <div class="kpi"><small>Mål i filtret</small><b>${f.hits.length}</b><i>snitt ${fmt(f.avgNet)} netto</i></div>
        <div class="kpi"><small>Okända i spannet</small><b>${f.unknown}</b></div></div>
      <div class="tw"><table><thead><tr><th class="l">Köp om du ser</th><th>Normalt pris</th><th>Under normalt</th><th>Lista på</th><th>Netto (köpt på max)</th><th>Aktivitet</th></tr></thead><tbody>
      ${f.hits.map(hh => `<tr data-id="${hh.x.c.id}"><td class="l"><b>${esc(nameOf(hh.x.c))}</b> ${hh.x.c.rating || ""}<br><span class="mut">${esc([hh.x.c.rarity, hh.x.c.pos, hh.x.c.nation, hh.x.c.club || hh.x.c.league].filter(Boolean).join(" · "))}</span></td>
        <td>${fmt(hh.x.m)}</td><td>−${hh.disc} %</td><td data-copy="${hh.x.sell}" style="cursor:pointer"><b>${fmt(hh.x.sell)}</b></td><td class="pos">${fmt(hh.net)}</td><td>${Math.round(hh.x.act * 100)} %*</td></tr>`).join("")}
      </tbody></table></div>
      ${f.ignore && f.ignore.length ? `<div class="note" style="margin-top:6px"><b>Kan dyka upp men är inte fynd</b> (billigare kort som listats över sitt pris – köp inte): ${f.ignore.map(x => `${esc(nameOf(x.c))} ${x.c.rating || ""} <span class="mut">(normalt ${fmt(x.m)})</span>`).join(", ")}</div>` : ""}</div>`;
  }
  // Bygg eget filter: välj fält som i spelet, radarn räknar resten.
  function customHtml(s) {
    const o = S.fopts || (S.fopts = R.filterOptions(S.data.cards));
    const cf = S.f.cf || {};
    const sel = (d, label, map) => `<label>${label}<select data-cf="${d}"><option value="">Alla</option>${o[d].map(v => `<option value="${esc(v)}"${cf[d] === v ? " selected" : ""}>${esc((map && map[v]) || v)}</option>`).join("")}</select></label>`;
    let h = `<div class="card"><h2>Bygg eget filter</h2><div class="note">Välj fälten som i spelets sökning. Radarn räknar fram Min/Max Köp nu och vilka kort som är fynd i just det filtret.</div>
      <div class="form" style="margin-top:8px">${sel("q", "Kvalitet", R.QUAL_SV)}${sel("r", "Sällsynthet", R.RAR_SV)}${sel("p", "Position")}${sel("na", "Nation")}${sel("l", "Liga")}${sel("c", "Klubb")}
      <button class="btn sm" id="cf-clear" style="align-self:end">Rensa</button></div></div>`;
    if (Object.values(cf).some(Boolean)) {
      const r = R.customFilter(S.data.cards, s, cf, { now: now(), fbPrices: S.futbinPrices, genTs: S.data.generated_at });
      if (r.none) h += `<div class="card mut">${r.members} kort matchar filtret, ${r.targets} av dem duger som mål just nu – inget Min/Max-spann ger minst ${fmt(S.settings.bidMinNet)} netto utan att billigare kort fyller resultaten. Ta bort ett fält eller prova ett annat.</div>`;
      else h += filterCard(r, "Ditt filter:");
    }
    return h;
  }
  function bindFilterTab() {
    document.querySelectorAll("[data-cf]").forEach(el => el.onchange = () => { S.f.cf = Object.assign({}, S.f.cf, { [el.dataset.cf]: el.value }); save("filters", S.f); render(); });
    const cl = $("#cf-clear");
    if (cl) cl.onclick = () => { S.f.cf = {}; save("filters", S.f); render(); };
    document.querySelectorAll("[data-ftxt]").forEach(el => el.onclick = () => { navigator.clipboard.writeText(el.dataset.ftxt); el.textContent = "Kopierat ✓"; });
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
    if (run && run.on) return mine ? `<div style="margin-bottom:8px"><button class="btn" id="check-stop">Stoppa</button> <span class="note">Läser ${esc(run.name)} (kort ${run.n}). Låt fliken vara öppen.</span></div>` : "";
    const done = mine && run.text ? ` <span class="note">${esc(run.text)}</span>` : "";
    return left || done ? `<div style="margin-bottom:8px">${left ? `<button class="btn pri" data-check="${key}">${key === "bidNow" ? "Uppdatera" : "Kolla alla"} (${left})</button>` : ""}${done}</div>` : "";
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
      text = `${read} kort lästa${failed ? `, ${failed} gick inte att läsa` : ""}.${blocked ? " FUT.GG svarar inte som väntat. Öppna ett kort själv och se om sidan fungerar." : ""}`;
    } catch (e) { text = `Det gick inte att läsa korten: ${e.message}`; }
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
    const noneText = !Store.inExtension ? "Kollas bara av tillägget på datorn." : S.check && S.check.on ? "Vänta medan korten läses." : many.volume.some(UNCHECKED.volume) ? "Tryck Kolla alla, så läses vad som ligger ute och säljs just nu. Det tar upp till tre minuter." : "Inget billigt kort säljs ofta nog över lägsta priset just nu.";
    return banners() + `<div class="card"><h2>Lazy: köp direkt, snipa sedan fler <span class="mut">${buys.length} kort</span></h2>
      <div class="note">Sök kortet med <b class="pos">Köp ≤</b> som max Köp nu, köp det billigaste och lista på <b style="color:#60a5fa">Lista på</b>. Börja överst. Vill du ha fler av samma kort: byt max Köp nu till <b>snipa</b>-priset och sök några minuter. Tryck Köpt, så säger fliken Pass till när priset ska sänkas.</div></div>
      <div class="card">${paused ? `<div class="neg">${esc(PASS_PAUSED[paused])}</div>` : !buys.length ? '<div class="mut">Inget kort är tillräckligt billigt just nu. Listan uppdateras automatiskt.</div>' : buyTable(buys, "lbuy")}
      <div class="note" style="margin-top:8px">Kort från 10 000 som säljs ofta, ligger under normalpriset och ger minst ${fmt(S.settings.bidMinNet)} netto. Störst rabatt överst. Köp ≤ följer marknadspriset. ${Store.inExtension ? "<b>Öppna FUTBIN-länken innan du köper</b> (fliken Market eller Sales): då kollas listpriset mot riktiga försäljningar senaste 3 timmarna, och kortet försvinner om det inte säljs så högt. <b>Sålda/h</b> är hur många som säljs för listpriset eller mer, <b>% säljs</b> hur stor andel av auktionerna på den nivån som går. FUT.GG fungerar också, men visar inte osålda kort." : ""}</div></div>
      <div class="card"><h2>Många billiga kort <span class="mut">${S.volumeBuys.length} kort</span></h2>
      ${many.paused ? `<div class="neg">${esc(METHOD_PAUSED[many.paused])}</div>` : checkHtml("volume", many) + (S.volumeBuys.length ? buyTable(S.volumeBuys, "vbuy") : `<div class="mut">${noneText}</div>`)}
      <div class="note" style="margin-top:8px">Köp det billigaste som ligger ute, högst Köp ≤, och lista på Lista på, ca ${Math.round((M.VOLUME.over - 1) * 100)} % över. En del köpare letar inte efter det billigaste, och det är de som betalar. Flest sälj överst: <b>sålda</b> är Köp nu-sälj kring listpriset under den tid FUT.GG visar. FUT.GG visar inte hur många som blir osålda, och en del av säljen kan ha haft en kemistil. Börja därför med ett par av varje, högst ${M.VOLUME.copies} av samma. Lista om osålda i upp till ${M.HOLD_H} timmar.${Store.inExtension ? " Har priset stigit över Köp ≤, ta nästa kort eller tryck Kolla alla igen." : ""}</div></div>`;
  }
  function bindLazy() {
    bindCheck();
    document.querySelectorAll("[data-vbuy]").forEach(el => el.onclick = async () => { if (await logBuy(S.volumeBuys[+el.dataset.vbuy])) render(); });
    document.querySelectorAll("[data-lbuy]").forEach(el => el.onclick = async () => { if (await logBuy(S.lazyBuys[+el.dataset.lbuy])) render(); });
  }

  // ---------------------------------------------------------- dyra kort: dippar och bud
  // Hur ofta bud har vunnit för gränsen eller mindre, enligt kortets sida på FUT.GG.
  const wonNote = w => !w ? (Store.inExtension ? '<br><span style="color:#eab308">Ej kollat: öppna kortet på FUT.GG innan du bjuder</span>' : "") : w.under ? `<br><span class="pos">${w.under} av ${w.count} vunna bud låg under gränsen</span>` : `<br><span class="mut">${w.count ? `${w.count} vunna bud, inget under gränsen` : "Inga vunna bud på sidan"}</span>`;
  const endsText = ms => (ms < 90000 ? "under 2 min" : `ca ${Math.round(ms / 60000)} min`);
  function auctionsHtml({ auctions, nextAuction: next, bidIds, bids, icons }) {
    const isRead = bidIds.some(id => now() - ((S.pageVerdicts[id] || {}).auctionsTs ?? 0) < AUCTIONS_MS);
    const ask = S.check && S.check.on ? "Vänta medan korten läses." : [...icons, ...bids].some(UNCHECKED.bidNow) ? "Tryck Uppdatera, så läses auktionerna som pågår just nu." : [...icons, ...bids].some(UNCHECKED.bids) ? "Tryck Kolla alla i budlistorna nedan, så hittas korten där bud kan vinna." : "Inget kort att bjuda på just nu.";
    const later = next ? `<div class="note" style="margin-top:8px">Nästa: <b>${esc(next.name)}</b> om ${endsText(next.auction.ends - now())}. Den visas här när ${M.BID.endsMin} minuter är kvar.</div>` : "";
    if (!auctions.length) return `<div class="mut">${isRead || next ? `Ingen auktion du kan vinna slutar inom ${M.BID.endsMin} minuter.` : ask}</div>${later}`;
    return tbl('<th class="l">Spelare</th><th>Slutar om</th><th>Startbud</th><th>Bjud högst</th><th class="hide-m">Köp nu</th><th class="hide-m">Lista på</th><th></th>',
      auctions.map((r, i) => `<tr><td class="l" style="white-space:normal"><b>${esc(r.name)}</b> ${r.c.rating || ""} <span class="mut">${esc(r.c.rarity || "")}</span>${wonNote(r.won)}${cardLink(r.c)}</td>
        <td><b>${endsText(r.auction.ends - now())}</b></td><td>${fmt(r.auction.start)}</td><td><b class="pos" data-copy="${r.buyMax}" style="cursor:pointer">${fmt(r.buyMax)}</b></td><td class="hide-m">${fmt(r.auction.bin)}</td><td class="hide-m">${fmt(r.sell)}</td>
        <td><button class="btn pri" data-abuy="${i}">Köpt</button></td></tr>`).join("")) + later;
  }
  function viewBig() {
    const lists = methodLists(), { paused, dips, bids, icons, auctions, nextAuction } = lists;
    S.dipBuys = dips; S.bidBuys = bids; S.iconBuys = icons; S.auctionBuys = auctions; S.nextAuction = nextAuction;
    const stop = `<div class="neg">${esc(METHOD_PAUSED[paused])}</div>`, none = '<div class="mut">Inget kort passar just nu. Listan uppdateras automatiskt.</div>';
    const bidTable = (rows, attr) => tbl('<th class="l">Spelare</th><th>Bjud högst</th><th>Lista på</th><th class="hide-m">Netto</th><th></th>',
      rows.map((r, i) => `<tr><td class="l" style="white-space:normal"><b>${esc(r.name)}</b> ${r.c.rating || ""} <span class="mut">${esc(r.c.rarity || "")}</span><br><span class="mut">Köp nu från ${fmt(r.m)}, budet är ${Math.round(r.under * 100)} % under</span>${wonNote(r.won)}${cardLink(r.c)} · <a href="${esc(fbSalesUrl(r.c))}" target="_blank">FUTBIN</a></td>
        <td><b class="pos" data-copy="${r.buyMax}" style="cursor:pointer">${fmt(r.buyMax)}</b></td><td><b style="color:#60a5fa">${fmt(r.sell)}</b>${soldNote(r)}</td><td class="hide-m">${fmt(r.net)}</td>
        <td><button class="btn pri" data-${attr}="${i}">Köpt</button></td></tr>`).join(""));
    return banners() + `<div class="card"><h2>Dyra dippar <span class="mut">${dips.length} kort</span></h2>${paused ? stop : dips.length ? buyTable(dips, "dbuy") : none}
      <div class="note" style="margin-top:8px">Kort från ${fmt(M.DIP.min)} som ligger minst ${M.DIP.under * 100} % under dygnets normalpris utan att falla på sikt. Köp ett, lista på normalpriset och låt ligga upp till ${M.HOLD_H} timmar. Taket är ${fmt(M.dipMaxPrice(S.settings))}: ett kort får ta högst ${M.DIP.budgetShare * 100} % av budgeten i Inställningar.</div></div>
      ${Store.inExtension && !paused ? `<div class="card"><h2>Auktioner att bjuda på nu <span class="mut">${auctions.length} st</span></h2>${checkHtml("bidNow", lists)}${auctionsHtml(lists)}
      <div class="note" style="margin-top:8px">Auktioner som slutar inom ${M.BID.endsMin} minuter, startar på <b class="pos">Bjud högst</b> eller mindre och gäller kort där bud har vunnit för det priset. FUT.GG visar bara startbudet, så någon kan redan ha bjudit mer eller köpt kortet. Bjud under sista minuten och sluta vid gränsen. <b>Uppdatera</b> läser bara om korten där bud har vunnit för gränsen.</div></div>` : ""}
      <div class="card"><h2>Ikoner vid dygnets botten <span class="mut">${icons.length} kort</span></h2>${paused ? stop : checkHtml("icons", lists) + (icons.length ? bidTable(icons, "ibuy") : none)}
      <div class="note" style="margin-top:8px">Ikoner för ${fmt(M.ICON.min)}–${fmt(M.ICON.max)} som ligger vid dygnets lägsta nivå och svänger minst ${Math.round((M.ICON.swing - 1) * 100)} %. Köp inte direkt. <b class="pos">Bjud högst</b> är ca ${M.ICON.under * 100} % under priset nu. <b style="color:#60a5fa">Lista på</b> är strax under dygnets topp. Låt kortet ligga upp till ${M.HOLD_H} timmar. Det här är inte för snabba pass: priset hinner sällan vända på några timmar. Testat på en enda vecka (jul 2026), så börja med ett eller två kort.</div></div>
      <div class="card"><h2>Bud på dyra kort <span class="mut">${bids.length} kort</span></h2>${paused ? stop : checkHtml("bids", lists) + (bids.length ? bidTable(bids, "bbuy") : none)}
      <div class="note" style="margin-top:8px">Kort från ${fmt(M.BID.min)}. Sök upp kortets auktioner i spelet, bjud nära slutet och gå aldrig över <b class="pos">Bjud högst</b>. Då ger kortet ca ${M.BID.roi * 100} % vinst efter skatt på priset nu. De flesta bud förlorar, det är normalt. ${Store.inExtension ? `Tryck <b>Kolla alla</b> eller öppna kortet på FUT.GG först: då räknas buden som vunnit, och kortet försvinner om minst ${M.BID.minWon} vunnit och alla gick för mer än gränsen.` : "Om bud brukar vinna för gränsen kollas bara av tillägget på datorn."} Taket är ${fmt(M.bidMaxPrice(S.settings))}: budgeten minus reserven i Inställningar.</div></div>`;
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
    if (!Store.inExtension) h += `<div class="banner info">FUTBIN-data läses av Chrome-tillägget när du öppnar FUTBIN på datorn. Mobilsidan visar inte den delen.</div>`;
    const p = S.pop;
    h += `<div class="card"><h2>FUTBIN Popular ${p ? `<span class="mut">läst ${Math.round((now() - p.ts) / 60000)} min sedan</span>` : ""}</h2>`;
    if (!p) h += `<div class="mut">Öppna <a href="https://www.futbin.com/27/popular" target="_blank">futbin.com/27/popular</a> med tillägget installerat. Sidan läses automatiskt och popularitet vägs in i Trading Score (20 %).</div>`;
    else {
      const old = (now() - p.ts) / 3600000 > S.settings.popularMaxAgeH;
      if (old) h += `<div class="banner warn">Listan är äldre än ${S.settings.popularMaxAgeH} h och används inte i score. Öppna FUTBIN Popular igen.</div>`;
      h += `<div class="tw"><table><thead><tr><th>#</th><th class="l">Spelare</th><th>FUTBIN-pris</th><th>Radar-pris</th><th>Max köp</th><th>Sälj</th><th>Netto</th><th>Score</th><th>Signal</th></tr></thead><tbody>
      ${p.items.map(it => {
        const c = S.data && S.data.cards.find(x => String(x.id) === String(it.eaId));
        const r = c ? rowFor(c, reg) : null;
        return `<tr ${c ? `data-id="${c.id}"` : ""}><td>${it.rank}</td><td class="l"><a href="${esc(it.url)}" target="_blank">${esc(it.name)}</a> ${it.rating || ""} <span class="mut">${esc(it.version || "")}</span></td>
          <td>${fmt(it.price)}</td><td>${c ? fmt(c.price) : '<span class="mut">ej spårad</span>'}</td><td>${r ? fmt(r.st.max_buy) : "–"}</td><td>${r ? fmt(r.st.sell) : "–"}</td>
          <td>${r ? fmt(r.st.net) : "–"}</td><td>${r ? r.st.score : "–"}</td><td>${r ? sigTag(r.st.signal) : `<span class="mut">${it.eaId ? "ingen historik" : "id saknas"}</span>`}</td></tr>`;
      }).join("")}</tbody></table></div>`;
    }
    h += `</div>`;
    const m = S.market;
    h += `<div class="card"><h2>FUTBIN Market ${m ? `<span class="mut">läst ${Math.round((now() - m.ts) / 60000)} min sedan</span>` : ""}</h2>`;
    if (!m) h += `<div class="mut">Öppna <a href="https://www.futbin.com/market" target="_blank">futbin.com/market</a> för att få med FUTBIN:s index i marknadsläget.</div>`;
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
    if (own) h += `<div class="note">Eget marknadsläge (alla ${fmt(own.n)} spårade kort ≥ 5 000): median 6 h ${own.m6 ?? "–"} %, 24 h ${own.m24 ?? "–"} %, andel som fallit >5 % på 6 h: ${own.down_share != null ? Math.round(own.down_share * 100) + " %" : "–"}.</div>`;
    return h + `</div>`;
  }

  // ---------------------------------------------------------- bevakning
  // ---------- import från skärmdump: läses lokalt med Tesseract (OCR), inget skickas iväg
  function shotHtml() {
    if (!Store.inExtension) return `<div class="card"><h2>Importera från skärmdump</h2><div class="mut">Finns i Chrome-tillägget på datorn.</div></div>`;
    const st = S.shot || {};
    let body = "";
    if (st.busy) body = `<div class="mut">${esc(st.busy)}</div>`;
    else if (st.err) body = `<div class="banner err">${esc(st.err)}</div>`;
    else if (st.rows) {
      if (!st.rows.length) body = `<div class="mut">Hittade inga spelare som radarn följer i bilden. Tydligare bild eller större text hjälper.</div>`;
      else body = `<div class="tw"><table><thead><tr><th></th><th class="l">Hittat i bilden</th><th class="l">Version</th><th>Pris nu</th><th>Snipa ≤</th><th>Maxbud</th><th>Lista på</th><th>Netto</th><th class="l">Status</th></tr></thead><tbody>
        ${st.rows.map((r, i) => {
          const c = r.pick, k = R.snipeCalc(c.price, c, Object.assign({}, S.settings, { bidSellMode: "markup" }));
          const ch = c.ch || {}, warn = [];
          if (r.rating && c.rating !== r.rating) warn.push(`ingen ${r.rating}:a hittad – kontrollera version`);
          if (c.in_packs) warn.push("i packs just nu");
          if ((ch["6h"] ?? 0) <= -5 || (ch["1h"] ?? 0) < -2) warn.push("faller");
          if ((ch["1h"] ?? 0) >= 10) warn.push("rusar");
          const inW = S.watchlist.some(w => String(w.eaId) === String(c.id));
          return `<tr><td><input type="checkbox" data-shot="${i}"${r.on !== false && !inW ? " checked" : ""}${inW ? " disabled" : ""}></td>
            <td class="l">${esc(r.text)}${r.rating ? ` (${r.rating})` : ""}</td>
            <td class="l"><select data-ver="${i}">${r.versions.map(v => `<option value="${v.id}"${v.id === c.id ? " selected" : ""}>${esc(v.name)} ${v.rating || ""} · ${esc(v.rarity || "")} · ${fmt(v.price)}</option>`).join("")}</select></td>
            <td>${fmt(c.price)}</td><td><b>${k ? fmt(k.maxSnipe) : "–"}</b></td><td>${k ? fmt(k.maxBid) : "–"}</td><td>${k ? fmt(k.sell) : "–"}</td><td class="pos">${k ? fmt(k.net) : "–"}</td>
            <td class="l">${inW ? '<span class="mut">bevakas redan</span>' : warn.length ? `<span style="color:#eab308">${esc(warn.join(" · "))}</span>` : '<span class="pos">OK</span>'}</td></tr>`;
        }).join("")}</tbody></table></div>
        <div style="margin-top:8px"><button class="btn pri" id="shot-add">Bevaka markerade</button> <span class="note">Målpris = Snipa ≤. Du får notis när priset når dit.</span></div>`;
    }
    return `<div class="card"><h2>Importera från skärmdump</h2>
      <div class="note">Välj en bild eller klistra in med <b>Ctrl+V</b> här på sidan. Namnen läses lokalt i din dator och matchas mot korten radarn följer.</div>
      <div style="margin:8px 0"><input type="file" id="shot-file" accept="image/*"></div>${body}</div>`;
  }
  let ocrLib = null;
  function loadOcr() {
    if (ocrLib) return ocrLib;
    ocrLib = new Promise((res, rej) => {
      const sc = document.createElement("script");
      sc.src = "vendor/tesseract.min.js";
      sc.onload = () => res(window.Tesseract);
      sc.onerror = () => { ocrLib = null; rej(new Error("Kunde inte ladda bildläsaren (vendor/tesseract.min.js saknas?).")); };
      document.head.appendChild(sc);
    });
    return ocrLib;
  }
  async function readShot(blob) {
    S.shot = { busy: "Läser bilden … (första gången tar det några sekunder)" }; render();
    try {
      const T = await loadOcr();
      const base = new URL("vendor/", location.href).href;
      let fail;
      const failed = new Promise((_, rej) => { fail = rej; setTimeout(() => rej(new Error("tog för lång tid")), 90000); });
      const w = await Promise.race([T.createWorker("eng", 1, { workerPath: base + "worker.min.js", corePath: base + "core", langPath: base + "lang",
        gzip: true, workerBlobURL: false, cacheMethod: "none", errorHandler: e => fail(new Error(String(e))) }), failed]);
      const r = await Promise.race([w.recognize(blob), failed]).finally(() => w.terminate());
      const rows = R.findNamesInText(r.data.text, S.data ? S.data.cards : [], c => nameOf(c));
      S.shot = { rows, text: r.data.text };
    } catch (e) { S.shot = { err: "Kunde inte läsa bilden: " + (e.message || e) }; }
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
      S.shot = null; render(); flash(`${n} kort tillagda i bevakningen.`);
    };
  }
  document.addEventListener("paste", e => {
    if (tab() !== "watch") return;
    const it = [...(e.clipboardData ? e.clipboardData.items : [])].find(x => x.type.startsWith("image/"));
    if (it) { e.preventDefault(); readShot(it.getAsFile()); }
  });

  function viewWatch() {
    let h = `<div class="card"><h2>Bevakning</h2><div class="note">Klicka ★ i tabellen eller "Bevaka" på ett kort, eller importera en skärmdump nedan. Du får notis när lägsta pris når ditt mål (tillägget, var 5:e minut).</div></div>` + shotHtml();
    if (!S.watchlist.length) return h + `<div class="card mut">Inga bevakade kort ännu.</div>`;
    const reg = regime();
    h += `<div class="tw"><table><thead><tr><th class="l">Spelare</th><th>Pris nu</th><th>Ditt mål</th><th>Max köp</th><th>Sälj</th><th>Signal</th><th></th></tr></thead><tbody>
      ${S.watchlist.map((w, i) => {
        const c = S.data && S.data.cards.find(x => String(x.id) === String(w.eaId)), r = c ? rowFor(c, reg) : null;
        const hit = c && w.target && c.price <= w.target;
        return `<tr><td class="l">${esc(w.name)}</td><td class="${hit ? "pos" : ""}">${c ? fmt(c.price) : "–"}</td>
          <td><input data-target="${i}" type="number" value="${w.target || ""}" style="width:110px;background:#151b24;border:1px solid #1f2833;border-radius:6px;padding:4px"></td>
          <td>${r ? fmt(r.st.max_buy) : "–"}</td><td>${r ? fmt(r.st.sell) : "–"}</td><td>${r ? sigTag(r.st.signal) : "–"}</td>
          <td><button class="btn sm" data-open="${w.eaId}">Visa</button> <button class="btn sm" data-rm="${i}">Ta bort</button></td></tr>`;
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
    let h = `<div class="kpis">${k("Realiserat", `<span class="${st.realized >= 0 ? "pos" : "neg"}">${fmt(st.realized)}</span>`, `idag ${fmt(st.today)} · 7 d ${fmt(st.week)}`)}
      ${k("Orealiserat", fmt(st.unrealized), "om du sålde till lägsta pris nu")}${k("Vinstandel", st.winRate != null ? st.winRate + " %" : "–", `${st.closed} avslutade`)}
      ${k("Snitt-ROI", st.avgRoi != null ? st.avgRoi + " %" : "–")}${k("Snitt hålltid", st.avgHoldH != null ? st.avgHoldH + " h" : "–")}
      ${k("Vinst/timme", fmt(st.profitPerHour))}${k("Per investerad miljon", fmt(st.perMillion))}${k("Max drawdown", fmt(st.maxDrawdown))}</div>`;
    if (st.suggestions && st.suggestions.length) h += `<div class="card"><h2>Förslag</h2><ul class="why">${st.suggestions.map(s => `<li>${esc(s)}</li>`).join("")}</ul></div>`;
    h += `<div class="card"><h2>Öppna positioner (${open.length})</h2>${open.length ? `<div class="tw"><table><thead><tr><th class="l">Spelare</th><th>Antal</th><th>Köp</th><th>Nu</th><th>Mål</th><th>Orealiserat</th><th>Hålltid</th><th>Strategi</th><th class="l">Status</th><th></th></tr></thead><tbody>
      ${open.map(p => { const c = currentPrice(p.eaId); const u = c ? (c - R.tax(c) - p.buyPrice) * p.qty : null;
        const ps = R.positionStatus(p, S.data && S.data.cards.find(x => String(x.id) === String(p.eaId)), S.data ? S.data.events : [], regime().state, now()) || { level: "HÅLL", reasons: [] };
        return `<tr><td class="l">${esc(p.name)} ${p.rating || ""}</td><td>${p.qty}</td><td>${fmt(p.buyPrice)}</td><td>${fmt(c)}</td><td>${fmt(p.targetSell)}</td>
        <td class="${u >= 0 ? "pos" : "neg"}">${fmt(u)}</td><td>${((now() - p.buyTs) / 3600000).toFixed(1)} h</td><td>${esc(STRAT[p.strategy] || p.strategy || "")}</td>
        <td class="l" style="white-space:normal;max-width:280px"><b class="${ps.level === "SÄLJ" ? "neg" : ps.level === "VARNING" ? "" : "pos"}">${ps.level}</b> <span class="mut">${esc(ps.reasons.join(" · "))}</span></td>
        <td><input data-sell="${p.id}" type="number" placeholder="Sålt för" style="width:100px;background:#151b24;border:1px solid #1f2833;border-radius:6px;padding:4px"> <button class="btn sm" data-sold="${p.id}">Sålt</button> <button class="btn sm" data-del="${p.id}">×</button></td></tr>`; }).join("")}
      </tbody></table></div>` : '<div class="mut">Inga öppna positioner. Logga ett köp från ett kort i Radar, eller lägg till nedan.</div>'}</div>`;
    h += `<div class="card"><h2>Lägg till köp manuellt</h2><div class="form">
      <label>Spelare<input id="m-name"></label><label>Kort-id (valfritt)<input id="m-id" type="number"></label><label>Antal<input id="m-q" type="number" value="1"></label>
      <label>Köppris<input id="m-p" type="number"></label><label>Strategi<select id="m-s"><option value="safe">SAFE FLIP</option><option value="slow">SLOW FLIP</option><option value="rebound">REBOUND</option><option value="egen">Egen</option></select></label>
      <button class="btn pri" id="m-ok">Lägg till</button></div></div>`;
    const grp = (t, list) => `<div><h2>${t}</h2>${(list || []).slice(0, 8).map(g => `<div class="kv"><span>${esc(STRAT[g.key] || g.key)}</span><span>${g.n} st · ${Math.round(g.wins / g.n * 100)} % · <span class="${g.net >= 0 ? "pos" : "neg"}">${fmt(g.net)}</span></span></div>`).join("") || '<div class="mut">–</div>'}</div>`;
    if (st.closed) h += `<div class="card grid2">${grp("Per strategi", st.byStrategy)}${grp("Per prisklass", st.byRange)}${grp("Bästa/sämsta spelare", st.byPlayer)}</div>`;
    h += `<div class="card"><h2>Avslutade affärer (${closed.length})</h2>${closed.length ? `<div class="tw"><table><thead><tr><th class="l">Spelare</th><th>Antal</th><th>Köp</th><th>Sälj</th><th>Netto</th><th>ROI</th><th>Hålltid</th><th>Strategi</th></tr></thead><tbody>
      ${closed.slice(0, 100).map(p => { const n = R.tradeNet(p); return `<tr><td class="l">${esc(p.name)}</td><td>${p.qty}</td><td>${fmt(p.buyPrice)}</td><td>${fmt(p.sellPrice)}</td><td class="${n >= 0 ? "pos" : "neg"}">${fmt(n)}</td><td>${(n / (p.buyPrice * p.qty) * 100).toFixed(1)} %</td><td>${((p.sellTs - p.buyTs) / 3600000).toFixed(1)} h</td><td>${esc(STRAT[p.strategy] || p.strategy || "")}</td></tr>`; }).join("")}
      </tbody></table></div>` : '<div class="mut">–</div>'}
      <div style="margin-top:10px"><button class="btn" id="exp">Exportera (JSON)</button> <label class="btn">Importera<input id="imp" type="file" accept="application/json" hidden></label>
      <span class="note">Allt sparas bara i den här webbläsaren. Exportera för att flytta mellan dator och mobil.</span></div></div>`;
    return h;
  }
  function bindPortfolio() {
    document.querySelectorAll("[data-sold]").forEach(el => el.onclick = async () => {
      const p = S.positions.find(x => x.id === el.dataset.sold), v = +document.querySelector(`[data-sell="${p.id}"]`).value;
      if (!v) return;
      p.sellPrice = v; p.sellTs = now(); await save("positions", S.positions); render();
    });
    document.querySelectorAll("[data-del]").forEach(el => el.onclick = async () => {
      if (!confirm("Ta bort positionen?")) return;
      S.positions = S.positions.filter(x => x.id !== el.dataset.del); await save("positions", S.positions); render();
    });
    const ok = $("#m-ok");
    if (ok) ok.onclick = async () => {
      const id = +$("#m-id").value || null, c = id && S.data ? S.data.cards.find(x => x.id === id) : null;
      if (!$("#m-p").value) return;
      S.positions.push({ id: "p" + now(), eaId: id, name: $("#m-name").value || (c ? nameOf(c) : "Okänt kort"), group: c ? c.group : null,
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
      } catch (e) { alert("Kunde inte läsa filen: " + e.message); }
    };
  }

  // ---------------------------------------------------------- paper trading
  async function viewPaper() {
    if (!S.paper) { try { S.paper = await fetchData("paper.json"); } catch (e) { return `<div class="banner err">${esc(e.message)}</div>`; } }
    if (S.bt === undefined) { try { S.bt = await fetchData("backtest.json"); } catch (e) { S.bt = null; } }
    const s = S.paper.summary || {}, t = (S.paper.trades || []).slice().reverse();
    const k = (l, v, i = "") => `<div class="kpi"><small>${l}</small><b>${v}</b>${i ? `<i>${i}</i>` : ""}</div>`;
    let h = `<div class="card"><h2>Paper trading – radarns egna signaler, följda framåt</h2><div class="note">Varje köpsignal där marknadspriset redan låg på eller under max köp loggas automatiskt och följs sedan i prisdatan. VINST = lägsta pris nådde säljpriset (din listning är inte garanterad att sälja). FÖRLUST = exit-nivån nåddes först. UTGÅNGEN = 72 h utan träff, värderad till senaste pris. Snipe-signaler ingår inte. Inga påhittade resultat: tomt betyder att det inte finns några ännu.</div></div>`;
    h += `<div class="kpis">${k("Signaler", s.total || 0, `${s.open || 0} öppna`)}${k("Avslutade", s.closed || 0)}${k("Vinstandel", s.win_rate != null ? s.win_rate + " %" : "–")}
      ${k("Snittnetto", fmt(s.avg_net))}${k("Snitt-ROI", s.avg_roi != null ? s.avg_roi + " %" : "–")}${k("Median tid", s.median_hours != null ? s.median_hours + " h" : "–")}${k("Summa netto", fmt(s.sum_net))}</div>`;
    const bt = S.bt;
    h += `<div class="card"><h2>Backtest på egen historik</h2>${!bt ? '<div class="mut">Körs var 6:e timme. Ingen körning ännu.</div>'
      : bt.status === "för lite historik" ? `<div class="mut">För lite historik: ${bt.hours} h av minst ${bt.needed_hours} h. Inga resultat visas förrän det finns data – inga påhittade siffror.</div>`
      : `<div class="note">${new Date(bt.from * 1000).toLocaleString("sv-SE")} – ${new Date(bt.to * 1000).toLocaleString("sv-SE")} · ${esc(bt.status)}</div>
        <div class="kpis">${k("Affärer", bt.summary.total)}${k("Vinstandel", bt.summary.win_rate != null ? bt.summary.win_rate + " %" : "–")}${k("Snittnetto", fmt(bt.summary.avg_net))}${k("Summa netto", fmt(bt.summary.sum_net))}${k("Öppna vid slut", bt.summary.open)}</div>
        <ul class="why">${(bt.caveats || []).map(c => `<li>${esc(c)}</li>`).join("")}</ul>`}</div>`;
    if (s.by_strategy) h += `<div class="card">${Object.entries(s.by_strategy).map(([key, v]) => `<div class="kv"><span>${STRAT[key] || key}</span><span>${v.n} st · ${Math.round(v.wins / v.n * 100)} % vinster · netto ${fmt(v.net)}</span></div>`).join("")}</div>`;
    h += `<div class="tw"><table><thead><tr><th class="l">Tid</th><th class="l">Kort</th><th>Strategi</th><th>Köp</th><th>Sälj</th><th>Exit</th><th>Status</th><th>Netto</th></tr></thead><tbody>
      ${t.slice(0, 100).map(x => `<tr><td class="l">${new Date(x.ts * 1000).toLocaleString("sv-SE", { dateStyle: "short", timeStyle: "short" })}</td><td class="l">${esc(x.name || "#" + x.id)}</td><td>${STRAT[x.strategy]}</td>
        <td>${fmt(x.buy)}</td><td>${fmt(x.sell)}</td><td>${fmt(x.exit)}</td><td>${esc(x.status)}</td><td class="${(x.net || 0) >= 0 ? "pos" : "neg"}">${x.net != null ? fmt(x.net) : "–"}</td></tr>`).join("") || '<tr><td colspan="8" class="mut l">Inga signaler loggade ännu.</td></tr>'}
      </tbody></table></div>`;
    return h;
  }

  // ---------------------------------------------------------- inställningar
  const SETTINGS_FORM = [
    ["Bankrulle", [["budget", "Budget (coins)"], ["reservePct", "Reserv som aldrig investeras (%)"], ["maxPlayerPct", "Max per spelare, BUY (%)"],
      ["maxPlayerPctStrong", "Max per spelare, STRONG BUY (%)"], ["maxTypePct", "Max per korttyp (%)"]]],
    ["Vinstkrav (räknas om i dashboarden)", [["safeMinNet", "SAFE: minsta netto"], ["safeMinRoi", "SAFE: minsta ROI (%)"], ["slowMinNet", "SLOW: minsta netto"], ["slowMinRoi", "SLOW: minsta ROI (%)"],
      ["reboundMinNet", "REBOUND: minsta netto"], ["reboundMinRoi", "REBOUND: minsta ROI (%)"]]],
    ["Budlista", [["bidMinPrice", "Budlista: min pris"], ["bidMaxPrice", "Budlista: max pris"], ["bidMinNet", "Minsta netto per kort (Köpförslag, FUT.GG, budlista, filter)"],
      ["bidMinRoi", "Budlista: minsta ROI (%)"], ["bidMinLiq", "Budlista: minsta aktivitet (0–1)"], ["bidMaxUnder", "Budlista: max % under dagens pris"]]],
    ["Data", [["staleMinutes", "Data räknas som gammal efter (min)"], ["popularMaxAgeH", "FUTBIN Popular giltig i (h)"], ["indexMaxAgeH", "FUTBIN-index giltigt i (h)"]]],
  ];
  async function viewSettings() {
    const s = S.settings;
    let h = `<div class="card"><h2>Inställningar</h2><div class="note">Säljpriser och strategivillkor räknas i insamlaren (GitHub). Här ändrar du bankrulle och vinstkrav – max köp, netto och signal räknas om direkt.</div></div>`;
    for (const [t, fields] of SETTINGS_FORM) h += `<div class="card"><h2>${t}</h2><div class="set">${fields.map(([k, l]) => `<label>${l}<input data-s="${k}" type="number" step="any" value="${s[k]}"></label>`).join("")}</div></div>`;
    h += `<div class="card"><h2>Budlista – övrigt</h2><div class="set"><label>Säljpris i budlistan<select data-s="bidSellMode"><option value="median"${s.bidSellMode !== "markup" ? " selected" : ""}>Där kortet säljer (median 24 h) – större rabatt krävs, säljer snabbt</option><option value="markup"${s.bidSellMode === "markup" ? " selected" : ""}>Markos sätt: marknad + påslag, minsta netto – mindre rabatt, säljer långsammare</option></select></label>
      <label>Hoppa över kort som finns i packs (veckans TOTW, nya promos)<select data-s="bidSkipTotw"><option value="true"${s.bidSkipTotw ? " selected" : ""}>Ja (rekommenderat)</option><option value="false"${!s.bidSkipTotw ? " selected" : ""}>Nej</option></select></label></div>
      <button class="btn" id="s-bidpreset" style="margin-top:8px">Använd rekommenderade budinställningar</button>
      <div class="note">Rekommenderat: 5 000–65 000 coins, minst 1 000 netto och 5 % ROI, aktivitet minst 0,5 (eller 6 sälj/h), högst 10 % under dagens pris, inga TOTW-kort.</div></div>`;
    h += `<div class="card"><h2>Notiser</h2><div class="set"><label>Notiser på<select data-s="notify"><option value="true"${s.notify ? " selected" : ""}>Ja</option><option value="false"${!s.notify ? " selected" : ""}>Nej</option></select></label>
      <label>Exit-varningar för positioner<select data-s="positionAlerts"><option value="true"${s.positionAlerts ? " selected" : ""}>Ja</option><option value="false"${!s.positionAlerts ? " selected" : ""}>Nej</option></select></label>
      <label>Notis vid köpläge (Köpförslag)<select data-s="ideaNotify"><option value="true"${s.ideaNotify !== false ? " selected" : ""}>Ja</option><option value="false"${s.ideaNotify === false ? " selected" : ""}>Nej</option></select></label>
      <label>Påminnelser enligt dagsplanen<select data-s="planAlerts"><option value="true"${s.planAlerts ? " selected" : ""}>Ja</option><option value="false"${!s.planAlerts ? " selected" : ""}>Nej</option></select></label>
      <label>Lägsta signal för notis<select data-s="notifyMin"><option${s.notifyMin === "STRONG BUY" ? " selected" : ""}>STRONG BUY</option><option${s.notifyMin === "BUY" ? " selected" : ""}>BUY</option></select></label></div>
      <div class="note">Notiser kommer från tillägget var 5:e minut, max 3 åt gången och samma kort högst var 6:e timme.${Store.inExtension ? "" : " Fungerar inte på mobilsidan."}</div></div>`;
    if (Store.inExtension) {
      const g = await chrome.storage.sync.get({ ghToken: "", repo: "jontte1208/fut-edge" });
      h += `<div class="card"><h2>Koppling till din data</h2><div class="set"><label>GitHub-repo<input id="g-repo" value="${esc(g.repo)}"></label>
        <label>GitHub-token (valfri)<input id="g-token" type="password" placeholder="tom = inbyggd token, annars ingen" value="${esc(g.ghToken)}"></label></div>
        <div class="note">Repot är publikt, så radarn fungerar utan token. En token behövs bara för knappen "Mät nu" (fine-grained, Actions: Read and write på repot). Sparas bara i din Chrome.</div></div>`;
    }
    h += `<button class="btn pri" id="s-save">Spara</button> <button class="btn" id="s-reset">Återställ standard</button> <span id="s-ok" class="pos"></span>`;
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
      $("#s-ok").textContent = "Sparat"; load(true);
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
    if (!S.data && t !== "settings" && t !== "portfolio") { main.innerHTML = banners() || '<div class="mut">Laddar…</div>'; return; }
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
    flash(S.data.last_snapshot !== before ? "Ny mätning hämtad." :
      `Ingen ny mätning än (senaste för ${a} min sedan). Insamlingen körs ungefär var 5:e min – eller tryck "Mät nu".`);
  };
  if (!Store.inExtension) $("#measure").remove();
  else $("#measure").onclick = async () => {
    const b = $("#measure"), before = S.data && S.data.last_snapshot;
    b.disabled = true; b.textContent = "Mäter…";
    const r = await chrome.runtime.sendMessage({ type: "measureNow" });
    if (!r || r.error) { flash((r && r.error) || "Kunde inte starta mätningen."); b.disabled = false; b.textContent = "Mät nu"; return; }
    flash("Mätning startad på GitHub – nya priser om 1–3 minuter.");
    for (let i = 0; i < 12; i++) {
      await new Promise(res => setTimeout(res, 20000));
      await load(true);
      if (S.data && S.data.last_snapshot !== before) { flash("Ny mätning klar."); break; }
    }
    b.disabled = false; b.textContent = "Mät nu";
  };
  if (Store.inExtension && chrome.storage.onChanged) chrome.storage.onChanged.addListener((_c, area) => { if (area === "local") loadLocal().then(() => (S.check && S.check.on ? renderCalm() : render())); });
  setInterval(() => load(false), 5 * 60 * 1000);
  load(false).then(() => pullLive(true));
})();
