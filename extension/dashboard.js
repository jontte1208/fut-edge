// FC27 Trading Radar – dashboard (tillägget och mobilsidan).
(() => {
  "use strict";
  const R = self.Radar, M = self.RadarMethods, UI = self.RadarUI, Store = self.RadarStore, fetchData = self.RadarFetch;
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = n => (n == null || Number.isNaN(+n) ? "–" : Math.round(n).toLocaleString("en-US"));
  const pct = (n, d = 1) => (n == null ? '<span class="mut">–</span>' : `<span class="${n > 0 ? "pos" : n < 0 ? "neg" : ""}">${n > 0 ? "+" : ""}${(+n).toFixed(d)}%</span>`);
  const sigCls = s => "s-" + String(s).split(/[ /]/)[0];
  const sigTag = s => `<span class="sig ${sigCls(s)}">${esc(s)}</span>`;
  const STRAT = { safe: "SAFE FLIP", slow: "SLOW FLIP", rebound: "REBOUND", idea: "BUY IDEA", pass: "SESSION", egen: "CUSTOM" };
  // Korttyper som sparats i Chrome före den engelska versionen.
  const OLD_GROUPS = { Ikoner: "Icons", Promokort: "Promo cards" }, newGroup = x => (OLD_GROUPS[x.group] ? { ...x, group: OLD_GROUPS[x.group] } : x);
  const REGC = { BULLISH: "#34d399", STABLE: "#f1f5f9", VOLATILE: "#fbbf24", "MARKET CRASH": "#f87171", "UNKNOWN": "#94a3b8" };

  const S = {
    data: null, paper: null, err: null, settings: R.withDefaults({}), positions: [], watchlist: [],
    pop: null, market: null, futbinIds: {}, futbinPrices: {}, futbinSales: {}, pageVerdicts: {},
    view: "top", sort: { key: "rank", dir: 1 }, sel: null, selList: null, selFrom: null, shown: {}, logFor: null, limit: 100,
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
  // calm = rita inte om det du håller på att skriva, även när filen hämtas om.
  async function load(force, calm) {
    await loadLocal();
    if (!S.data) render();
    try { S.data = await fetchData("cards.json", force); S.err = null; } catch (e) { S.err = e.message; }
    applyLive();
    S.fopts = null;
    if (force && !calm) render(); else renderCalm();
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
      const shown = new Map(S.data.cards.map(c => [String(c.id), c.price]));
      applyLive();
      if (rerender && !isTyping()) { await render(); markChanges(shown); }
      else if (S.data) header();
    } catch (e) { S.liveErr = e.message; }
  }
  // Ritar om medan Kolla alla läser kort, men inte när du skriver i ett fält, har Settings öppen eller har börjat fylla i ett köp.
  const hasDraft = () => ["#m-name", "#m-id", "#m-p"].some(q => $(q) && $(q).value);
  const isTyping = () => { const el = document.activeElement; return !!$("#s-form") || hasDraft() || !!el && /INPUT|SELECT|TEXTAREA/.test(el.tagName) && el.type !== "checkbox"; };
  const renderCalm = () => { if (!isTyping()) render(); else if (S.data) header(); };
  // Priser som ändrats sedan förra prisfilen blinkar till.
  function markChanges(before) {
    document.querySelectorAll("[data-price]").forEach(el => {
      const c = cardOf(el.dataset.price), old = before.get(el.dataset.price);
      if (c && old && c.price !== old) el.classList.add(c.price > old ? "rose" : "fell");
    });
  }
  const save = (k, v) => Store.set(k, v);

  // Förklaringar ligger hopfällda. De öppnade står kvar när sidan ritas om varje minut.
  const openHelp = new Set();
  const help = (key, html, title = "How it works") => `<details class="help" data-help="${key}"${openHelp.has(key) ? " open" : ""}><summary>${title}</summary><div>${html}</div></details>`;
  document.addEventListener("toggle", e => {
    const key = e.target.dataset && e.target.dataset.help;
    if (key) openHelp[e.target.open ? "add" : "delete"](key);
  }, true);

  // Rubrik och en rad om vad sidan är till för.
  const PAGES = {
    home: ["Dashboard", "What to buy, what to sell and how it is going."],
    market: ["Market Overview", "Where prices are heading, and what is coming."],
    pass: ["Trading Session", "Quick flips for an hour or two: buy, list right away, sold within about 3 hours."],
    filters: ["Snipe Filters", "Ready-made searches that find many underpriced cards at once."],
    ideas: ["Buy Ideas", "Every card at a good price right now, with the reason."],
    lazy: ["Lazy Trading", "Buy the cheapest one listed and put it up for more. No sniping needed."],
    big: ["Expensive Cards", "Dips, icons and bids on cards that cost a lot. Fewer trades, longer wait."],
    fodder: ["Fodder", "Cheap gold cards by rating. Buy the floor, sell when SBCs push it up."],
    bids: ["Bid List", "Max bid and max Buy Now for cards that trade often, and a calculator."],
    radar: ["All Cards", "Every tracked card with its signal. Click a card to see all the numbers."],
    rebound: ["Rebound", "Cards that have fallen and are slowing down."],
    popular: ["Popular", "Optional: what others are buying on FUTBIN, and FUTBIN’s own index."],
    portfolio: ["My Portfolio", "Your buys, sales and profit."],
    watch: ["Watchlist", "Cards you wait for, with your target price."],
    paper: ["Paper Trading", "How the radar’s own signals have done, without real coins."],
    settings: ["Settings", "Budget, min profit and notifications."],
  };

  // ---------------------------------------------------------- delar som används på flera sidor
  const cardOf = id => (S.data && S.data.cards.find(x => String(x.id) === String(id))) || null;
  // Ett pris som kopieras med ett klick.
  const px = (v, cls = "") => (v ? `<button type="button" class="px ${cls}" data-copy="${esc(v)}" aria-label="Copy ${fmt(v)}">${fmt(v)}</button>` : '<span class="mut">–</span>');
  // Priser ur strategin. Gråa när villkoren inte är uppfyllda: då är de bara ett räkneexempel.
  const stPrice = (st, key, cls) => (!st.max_buy || !st[key] ? '<span class="mut">–</span>' : st.valid ? px(st[key], cls) : `<span class="mut" data-tip="The strategy’s conditions are not met. This is only an example calculation.">${fmt(st[key])}<span class="sr"> (example only)</span></span>`);
  const netCls = n => (n == null ? "mut" : n > 0 ? "pos" : n < 0 ? "neg" : "");
  const trendLabel = () => { const d = Math.round(S.data.history_hours / 24); return d >= 2 ? `Last ${d} days` : `Last ${Math.round(S.data.history_hours)} h`; };
  // Sorteringen på små skärmar, där tabellhuvudet inte syns.
  const sortTool = (id, opts, cur) => `<span class="stool"><select id="sort-${id}" name="sort-${id}" aria-label="Sort by">${opts.map(([v, t]) => `<option value="${v}"${cur && cur.key === v ? " selected" : ""}>${t}</option>`).join("")}</select><button class="btn" type="button" id="dir-${id}" aria-label="Reverse the order">${UI.icon("sort")}</button></span>`;
  function bindSort(id, set) {
    const el = $(`#sort-${id}`), dir = $(`#dir-${id}`), low = ["name", "rank", "pop", "risk"];
    if (!el) return;
    const cur = id === "home" ? S.homeSort : S.sort;
    el.onchange = () => set(el.value, low.includes(el.value) ? 1 : -1);
    dir.onclick = () => set(el.value, cur && cur.key === el.value ? -cur.dir : 1);
  }
  const tag = (text, cls) => `<span class="tag t-${cls}">${text}</span>`;
  // Spelaren med bild. Namnet öppnar kortet i panelen till höger.
  const who = (c, name, sub = "", rating = c && c.rating) => `<td class="l who"><div class="pc">${UI.thumb(c, name)}<div>${c ? `<a class="pn" href="#card=${c.id}">${esc(name)}</a>` : `<b class="pn">${esc(name)}</b>`} <span class="rt">${esc(rating || "")}</span>${sub ? `<div class="sub">${sub}</div>` : ""}</div></div></td>`;
  const stat = (ic, label, value, sub = "", extra = "") => `<div class="stat"><div class="sl">${UI.icon(ic)}<span>${label}</span></div><b>${value}</b><div class="ss">${sub}</div>${extra}</div>`;
  // Vad raden säger att du ska göra. Kommer helt från listornas egna fält.
  function statusTag(r) {
    if (r.risk) return tag("HIGH RISK", "risk");
    if (r.buyNow) return tag("BUY NOW", "buy");
    if (r.tier === "icon" || r.tier === "bid") return tag("BID", "snipe");
    return r.wait ? tag("WAIT", "wait") : tag("SNIPE", "snipe");
  }
  // Raderna som listorna på sidan visar. Kortets sida tar status och priser härifrån, så att den alltid säger samma sak som listan.
  // list = data-list på tabellraden. En rad har c, name, m, buyMax, sell, net och from, och ibland status och notes (färdig html), bid (maxbud i listan) och noButton (listan saknar Bought).
  const showRows = (list, rows) => { S.shown = { ...S.shown, [list]: new Map(rows.map(r => [String(r.c.id), r])) }; };
  const shownRow = id => [S.shown[S.selList], ...Object.values(S.shown)].map(rows => rows && rows.get(String(id))).find(Boolean) || null;
  const leftText = ms => { const m = Math.max(0, Math.round(ms / 60000)), h = Math.floor(m / 60); return h >= 48 ? `${Math.floor(h / 24)} days` : h ? `${h} h ${m % 60} min` : `${m} min`; };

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
  // FUTBIN är valfritt: utan en färsk FUTBIN Popular visas inget som kräver listan.
  const hasPopular = () => !!S.pop && (now() - S.pop.ts) / 3600000 <= S.settings.popularMaxAgeH;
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
      && (!f.buyNow || r.st.buy_now) && (!f.popular || !hasPopular() || r.popRank != null)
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
    const reg = regime(), el = $("#regime"), a = ageMin();
    el.textContent = reg.state + (reg.note ? " · " + reg.note : "");
    $("#regime-pill").style.color = REGC[reg.state]; $("#regime-pill").dataset.tip = reg.reason || "";
    const lv = S.live && S.live.ts > S.data.generated_at * 1000 ? Math.round((now() - S.live.ts) / 60000) : null;
    const state = S.err ? ["off", "Scanner offline"] : stale() ? ["old", "Data is too old"] : ["on", lv != null ? "Live prices" : "Scanner connected"];
    $("#scanner").className = `scanner ${state[0]}`;
    $("#scanner").dataset.tip = `${state[1]}. Last scan ${a} min ago`;
    $("#scanner").innerHTML = `<i></i><div><b>${state[1]}</b><span>${lv ?? a} min ago, ${fmt(S.data.cards.length)} cards</span></div>`;
    $("#updated").innerHTML = a == null ? "" : `${fmt(S.data.cards.length)} cards, ${Math.round(S.data.history_hours / 24)} days of history. Last scan ${a} min ago${lv != null ? `<span class="pos">, live prices ${lv} min ago</span>` : S.liveErr ? `<span data-tip="${esc(S.liveErr)}">, no live prices</span>` : ""}`;
    const next = R.nextEvent(S.data.events, now()), soon = $("#next");
    soon.hidden = !next || next.ts - now() > 48 * 3600000;
    if (next) soon.innerHTML = `${UI.icon("calendar")}<span>${esc(next.label)} in <b>${leftText(next.ts - now())}</b></span>`;
    counters();
  }
  // Siffrorna i menyn: kort att sänka i Session, övriga som behöver ses över, och bevakade kort på målpriset.
  function counters() {
    const at = p => R.positionStatus(p, cardOf(p.eaId), S.data.events, regime().state, now());
    const need = S.positions.filter(p => !p.sellPrice).map(p => ({ p, ps: at(p) })).filter(x => x.ps && x.ps.level !== "HOLD" && x.ps.reasons[0] !== "No current price for the card");
    const set = (href, n, text) => { const link = $(`#nav a[href="${href}"]`), el = link.querySelector(".cnt"); el.textContent = n || ""; el.hidden = !n; link.setAttribute("aria-label", link.querySelector(".nl").textContent + (n ? `, ${n} ${text}` : "")); };
    set("#pass", need.filter(x => x.p.strategy === "pass").length, "to lower or sell"); set("#portfolio", need.filter(x => x.p.strategy !== "pass").length, "to check");
    set("#watch", S.watchlist.filter(w => { const c = cardOf(w.eaId); return c && w.target && c.price <= w.target; }).length, "at your target");
  }
  // Menyn till vänster (på mobilen: områdena längst ned och områdets sidor längst upp).
  function navigation(isNewPage) {
    const href = "#" + tab(), [title, lead] = PAGES[tab()];
    $("#title").textContent = title; $("#lead").textContent = lead;
    document.title = `${title} – FC27 Trading Radar`;
    document.querySelectorAll("#nav a").forEach(x => { const on = x.getAttribute("href") === href; x.classList.toggle("on", on); if (on) x.setAttribute("aria-current", "page"); else x.removeAttribute("aria-current"); });
    document.querySelectorAll("#nav .grp").forEach(g => g.classList.toggle("on", !!g.querySelector("a.on")));
    const first = $("#nav .grp.on a").getAttribute("href");
    document.querySelectorAll("#tabbar a").forEach(x => x.classList.toggle("on", x.getAttribute("href") === first));
    if (!isNewPage) return;
    window.scrollTo(0, 0);
    const on = $("#nav a.on"), row = on.parentElement;
    row.scrollLeft = on.offsetLeft - (row.clientWidth - on.offsetWidth) / 2;
  }

  // Alla varningar i en ruta: det viktigaste överst, resten som en rad var. lead = [nivå, rubrik, text] från Dashboard.
  function banners(lead) {
    const out = [], reg = regime(), add = (level, title, text) => out.push({ level, title, text });
    if (S.err) add("err", "No data", `${esc(S.err)}${Store.inExtension ? ' Check <a href="#settings">Settings</a>.' : ""}`);
    if (stale()) add("err", "Old data", `The data is ${ageMin()} min old. No buy signals are shown until the data collection has run again.`);
    if (reg.state === "MARKET CRASH") add("err", "Market crash", `Buy signals are paused and max quantity is 0. ${esc(reg.reason || "")}`);
    else if (reg.state === "VOLATILE") add("warn", "Volatile market", "Session, Lazy and Expensive Cards are paused. Signals in All Cards need 2% more profit and use half the quantity per player.");
    const release = S.data && R.releaseWarning(S.data, now());
    if (release && !(lead && lead[2] === release)) add("warn", "New content", esc(release));
    if (S.data && S.data.history_hours < 24) add("info", "Short history", `Own history: ${S.data.history_hours} h. Rebound needs 24 h and full reliability needs 72 h, so expect few buy signals until then.`);
    const all = lead ? [{ level: lead[0], title: lead[1], text: esc(lead[2]) }, ...out] : out;
    if (!all.length) return "";
    const order = ["err", "warn", "info", "ok"], worst = order.find(l => all.some(n => n.level === l));
    return `<div class="notice ${worst}" role="status">${UI.icon({ err: "stop", warn: "alert", info: "info", ok: "check" }[worst])}<div>${all.map(n => `<p><b>${n.title}.</b> ${n.text}</p>`).join("")}</div></div>`;
  }

  const panel = (title, sub, body, tools = "") => `<section class="card flush"><div class="ch"><div><h2>${title}</h2>${sub ? `<p class="mut">${sub}</p>` : ""}</div>${tools ? `<div class="tools">${tools}</div>` : ""}</div>${body}</section>`;
  const kpi = (l, v, i = "") => `<div class="kpi"><small>${l}</small><b>${v}</b>${i ? `<i>${i}</i>` : ""}</div>`;
  const signed = n => `<span class="${n > 0 ? "pos" : n < 0 ? "neg" : ""}">${n > 0 ? "+" : n < 0 ? "−" : ""}${fmt(Math.abs(n))}</span>`;
  const currentPrice = id => { const c = S.data && S.data.cards.find(x => String(x.id) === String(id)); return c ? c.price : null; };

  // ---------------------------------------------------------- radar
  function filtersHtml(showView, hideStrat) {
    const f = S.f, groups = S.data ? [...new Set(S.data.cards.map(c => c.group).filter(Boolean))].sort() : [];
    const sel = (id, label, opts, cur) => `<select id="f-${id}" name="f-${id}" aria-label="${label}">${opts.map(([v, t]) => `<option value="${esc(v)}"${cur === v ? " selected" : ""}>${esc(t)}</option>`).join("")}</select>`;
    const chk = (k, text, tip = "") => `<label class="chk"${tip ? ` data-tip="${esc(tip)}"` : ""}><input type="checkbox" id="f-${k}" name="f-${k}"${f[k] ? " checked" : ""}>${text}</label>`;
    return `<details class="fbox"${window.innerWidth > 640 || S.filtersOpen ? " open" : ""}><summary>Filters</summary><div class="filters">
      ${showView ? sel("view", "Rows", [["top", "Top 10"], ["all", "All cards"]], S.view) : ""}
      <span class="search">${UI.icon("search")}<input id="f-q" name="f-q" type="search" autocomplete="off" aria-label="Search player, club or league" placeholder="Player, club or league…" value="${esc(f.q)}"></span>
      ${hideStrat ? "" : sel("strat", "Strategy", ["best", "safe", "slow", "rebound"].map(k => [k, k === "best" ? "Best strategy" : STRAT[k]]), f.strat)}
      ${sel("minSig", "Lowest signal", ["STRONG BUY", "BUY", "WATCH", "HOLD/WAIT", "AVOID"].map(k => [k, k]), f.minSig)}
      <input id="f-min" name="f-min" type="number" inputmode="numeric" aria-label="Lowest price" placeholder="Price from…" value="${esc(f.min)}"><input id="f-max" name="f-max" type="number" inputmode="numeric" aria-label="Highest price" placeholder="Price to…" value="${esc(f.max)}">
      ${sel("group", "Card type", [["", "All card types"], ...groups.map(g => [g, g])], f.group)}
      ${chk("buyNow", "Buy now")}${hasPopular() ? chk("popular", "Popular only") : ""}${chk("named", "Known names")}${chk("afford", `Up to ${fmt(S.settings.budget * S.settings.maxPlayerPctStrong / 100)}`, "Hides cards that cost more than your max per player")}</div></details>`;
  }
  function bindFilters() {
    const on = (id, ev, fn) => { const el = $(id); if (el) el.addEventListener(ev, fn); };
    for (const k of ["q", "min", "max"]) on("#f-" + k, "change", e => { S.f[k] = e.target.value; save("filters", S.f); render(); });
    for (const k of ["strat", "minSig", "group"]) on("#f-" + k, "change", e => { S.f[k] = e.target.value; save("filters", S.f); render(); });
    for (const k of ["buyNow", "popular", "named", "afford"]) on("#f-" + k, "change", e => { S.f[k] = e.target.checked; save("filters", S.f); render(); });
    on("#f-view", "change", e => { S.view = e.target.value; render(); });
  }

  const COLS = [["rank", "#", "hide-m"], ["name", "Player", "l"], ["sig", "Signal", "l"], ["price", "Price now"], ["max_buy", "Max buy"], ["rec", "Rec. buy", "hide-w"],
    ["sell", "Sell"], ["net", "Net"], ["roi", "ROI"], ["ch30", "30m", "hide-w"], ["ch1", "1h", "hide-m"], ["ch24", "24h", "hide-m"],
    ["pop", "Pop", "hide-t"], ["risk", "Risk", "hide-t"], ["score", "Score"], ["qty", "Qty", "hide-w"]];

  function table(list) {
    if (!list.length) return `<div class="card">${UI.empty("search", "No cards match", "Lower the minimum signal or change the filters.")}</div>`;
    const watched = new Set(S.watchlist.map(w => String(w.eaId))), shown = list.slice(0, S.limit);
    const head = COLS.map(([k, l, c]) => { const on = S.sort.key === k; return `<th class="${c || ""}" aria-sort="${on ? (S.sort.dir > 0 ? "ascending" : "descending") : "none"}"><button type="button" class="ths" data-k="${k}">${l}<i>${on ? (S.sort.dir > 0 ? "▲" : "▼") : ""}</i></button></th>`; }).join("");
    return `<div class="tw long"><table><thead><tr><th><span class="sr">Watch</span></th>${head}</tr></thead><tbody>
      ${shown.map(r => { const c = r.c, st = r.st, on = watched.has(String(c.id)); return `<tr data-id="${c.id}" class="${S.sel === c.id ? "sel" : ""}">
        <td class="st"><button type="button" class="star${on ? " on" : ""}" data-star="${c.id}" aria-pressed="${on}" aria-label="${on ? "Stop watching" : "Watch"} ${esc(r.name)}">${UI.icon("star")}</button></td>
        <td class="hide-m mut rank">${r.rank}</td>
        ${who(c, r.name, `${esc(rar(c))}${c.club ? " · " + esc(c.club) : ""} · ${STRAT[st.key]}${c.in_packs ? ' <span class="warn">· in packs</span>' : ""}${pvTag(c.id)}`)}
        <td class="l">${sigTag(st.signal)}</td><td data-price="${c.id}">${fmt(c.price)}</td>
        <td>${stPrice(st, "max_buy", "buyp")}</td>
        <td class="hide-w">${!st.valid ? '<span class="mut">not valid</span>' : st.buy_now ? fmt(st.rec_buy) : `<span class="mut">snipe</span>`}</td>
        <td>${stPrice(st, "sell", "lst")}</td><td class="${netCls(st.net)}">${fmt(st.net)}</td><td>${st.roi != null ? st.roi.toFixed(1) + "%" : "–"}</td>
        <td class="hide-w">${pct(c.ch?.["30m"])}</td><td class="hide-m">${pct(c.ch?.["1h"])}</td><td class="hide-m">${pct(c.ch?.["24h"])}</td>
        <td class="hide-t">${r.popRank ? "#" + r.popRank : c.meta ? `<span class="mut" data-tip="FUT.GG meta rating">${c.meta.toFixed(1)}</span>` : '<span class="mut">–</span>'}</td>
        <td class="hide-t r-${r.risk.level}">${r.risk.level}</td><td><b>${st.score}</b> <span class="mut sm">${c.rel_label}</span></td>
        <td class="hide-w">${r.qty.qty}</td></tr>`; }).join("")}
      </tbody></table></div>
      ${list.length > shown.length ? `<button class="more" type="button" id="more-rows">Show more (${fmt(shown.length)} of ${fmt(list.length)})</button>` : ""}
      <p class="foot">Scans run about every 5 minutes, and the shortest change shown is 30 min. Score is a weighted rating from 0 to 100, not a probability. HIGH, MEDIUM and LOW next to it is the reliability.</p>`;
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
    return `<br><span class="${cls}" data-tip="${esc(wait || v.reason || "")}">FUT.GG: ${t} ≤ ${fmt(v.buyMax)} → ${fmt(v.sell)} (${Math.round((now() - v.ts) / 60000)} min)</span>`;
  }

  function bindTable() {
    document.querySelectorAll("button[data-k]").forEach(b => b.onclick = () => {
      const k = b.dataset.k; S.sort = { key: k, dir: S.sort.key === k ? -S.sort.dir : (k === "rank" || k === "name" || k === "pop" || k === "risk" ? 1 : -1) }; render();
    });
    bindSort("radar", (key, dir) => { S.sort = { key, dir }; render(); });
    const more = $("#more-rows"), box = $(".fbox");
    if (more) more.onclick = () => { S.limit += 200; render(); };
    if (box) box.ontoggle = () => { S.filtersOpen = box.open; };
  }

  // Klick som fungerar på alla sidor: kopiera ett pris, bevaka, öppna ett kort. En rad öppnar kortet om du inte klickar på något annat i den.
  document.addEventListener("click", e => {
    const at = q => e.target.closest(q), star = at("[data-star]"), price = at("[data-copy]"), link = at('a[href^="#card="]'), row = at("tr[data-id]");
    if (star) return toggleWatch(+star.dataset.star, star.closest("#drawer") && (cardRow(cardOf(star.dataset.star)).row || {}).buyMax);
    if (price) return copyText(price.dataset.copy, `${fmt(price.dataset.copy)} copied`);
    const list = (at("[data-list]") || { dataset: {} }).dataset.list || null;
    if (link && !(e.ctrlKey || e.metaKey || e.shiftKey)) { e.preventDefault(); return openCard(+link.getAttribute("href").slice(6), list); }
    if (row && !at("a,button,input,select,label,summary")) openCard(+row.dataset.id, list);
  });
  const copyText = (text, done) => navigator.clipboard.writeText(text).then(() => UI.toast(done), () => UI.toast("Could not copy. Select the number and copy it yourself.", { kind: "err" }));

  // ---------------------------------------------------------- kortet i panelen till höger
  const COVER_PX = 640;
  let cameFrom = null;
  function openCard(id, list = null) {
    if (S.sel === id && S.selList === list) return closeCard();
    if (!S.sel) cameFrom = document.activeElement;
    S.sel = id; S.selList = list; S.selFrom = null; S.logFor = null; drawCard();
    $("#drawer").focus({ preventScroll: true });
  }
  function closeCard() {
    const id = S.sel;
    S.sel = null; S.selList = null; S.selFrom = null; S.logFor = null; drawCard();
    const back = cameFrom && cameFrom.isConnected ? cameFrom : document.querySelector(`#main a.pn[href="#card=${id}"]`);      // raden kan ha ritats om sedan dess
    if (back) back.focus({ preventScroll: true });
  }
  function drawCard() {
    const box = $("#drawer"), html = detail(), top = box.scrollTop, isSame = box.dataset.card === String(S.sel), back = isSame ? focusKey(box) : null;
    const draft = isSame ? [...box.querySelectorAll("#lg input")].map(el => [el.id, el.value]) : [];      // det du hunnit skriva i Log buy
    box.innerHTML = html; box.hidden = !html; box.dataset.card = S.sel || ""; box.scrollTop = isSame ? top : 0;
    draft.forEach(([id, value]) => { const el = $(`#${id}`); if (el) el.value = value; });
    if (back) { const el = box.querySelector(back); if (el) el.focus({ preventScroll: true }); }
    // På mobilen täcker kortet hela sidan, så det bakom ska inte gå att nå.
    const covers = !!html && window.innerWidth <= COVER_PX;
    document.querySelectorAll(".side, .page, #tabbar").forEach(el => el.toggleAttribute("inert", covers));
    if (covers) { box.setAttribute("role", "dialog"); box.setAttribute("aria-modal", "true"); } else { box.removeAttribute("role"); box.removeAttribute("aria-modal"); }
    if (html) box.setAttribute("aria-labelledby", "d-name"); else box.removeAttribute("aria-labelledby");
    document.querySelectorAll("tr[data-id]").forEach(tr => tr.classList.toggle("sel", tr.dataset.id === String(S.sel)));
    if (html) { bindDetail(); UI.labelTables(box); }
  }
  document.addEventListener("keydown", e => { if (e.key === "Escape" && S.sel && !document.querySelector("dialog[open]")) closeCard(); });

  async function toggleWatch(id, limit) {      // limit = köpgränsen som kortets sida visar
    const c = cardOf(id), at = S.watchlist.findIndex(w => String(w.eaId) === String(id)), gone = S.watchlist[at], isOn = at >= 0;
    const r = !isOn && rowFor(c, regime());
    S.watchlist = isOn ? S.watchlist.filter(w => String(w.eaId) !== String(id)) : [...S.watchlist, { eaId: id, name: nameOf(c), target: limit || r.st.max_buy || null, added: now() }];
    await save("watchlist", S.watchlist); render();
    UI.toast(`${c ? nameOf(c) : "The card"} ${isOn ? "removed from" : "added to"} the watchlist`, isOn ? { label: "Undo", onAction: () => rewatch(gone, at) } : {});
  }
  // Ångrar en borttagen bevakning utan att röra det du ändrat sedan dess.
  async function rewatch(gone, at) {
    if (S.watchlist.some(w => String(w.eaId) === String(gone.eaId))) return;
    S.watchlist = [...S.watchlist.slice(0, at), gone, ...S.watchlist.slice(at)];
    await save("watchlist", S.watchlist); render();
  }

  // ---------------------------------------------------------- graf
  function chart(c, st) {
    const p = c.spark || [];
    if (p.length < 3) return UI.empty("market", "No graph yet");
    const W = window.innerWidth <= COVER_PX ? 360 : 440, H = 170, pad = 34, right = 112;      // right = plats för etiketterna
    const lines = [["floor P10", c.p10, "#64748b"], ["ceiling P80", c.p80, "#94a3b8"], [st.buyLabel || "max buy", st.max_buy, "#34d399"], ["list at", st.sell, "#60a5fa"]].filter(x => x[1]);
    const vals = p.concat(lines.map(x => x[1]));
    const lo = Math.min(...vals) * 0.99, hi = Math.max(...vals) * 1.01;
    const y = v => H - pad / 2 - (v - lo) / (hi - lo || 1) * (H - pad);
    // Etiketter som ligger för nära varandra flyttas isär
    const ly = {};
    lines.map(l => [l[0], y(l[1])]).sort((a, b) => a[1] - b[1]).reduce((prev, [k, v]) => { const yy = Math.max(v, prev + 11); ly[k] = yy; return yy; }, -99);
    const x = i => pad + i / (p.length - 1) * (W - pad - right);
    return `<svg viewBox="0 0 ${W} ${H}" class="pg" role="img" aria-label="Price history">
      ${lines.map(([l, v, col]) => `<line x1="${pad}" x2="${W - right + 4}" y1="${y(v)}" y2="${y(v)}" stroke="${col}" stroke-dasharray="4 4"/><text x="${W - right + 9}" y="${ly[l] + 4}" style="fill:${col}">${l} ${fmt(v)}</text>`).join("")}
      <polyline fill="none" stroke="#e6edf3" stroke-width="1.6" points="${p.map((v, i) => `${x(i)},${y(v)}`).join(" ")}"/>
      <circle cx="${x(p.length - 1)}" cy="${y(p[p.length - 1])}" r="3" fill="#e6edf3"/>
      <text x="2" y="12">${fmt(hi)}</text><text x="2" y="${H - 4}">${fmt(lo)}</text></svg>
      <div class="note">Own history (${c.hours} h, thinned to ${p.length} points). High/low in this window: ${fmt(c.high)} / ${fmt(c.low)}.</div>`;
  }

  // Sidorna vars egna tabeller visar strategins priser. Där gäller de, och köplistans rad nämns bredvid.
  const STRATEGY_PAGES = ["radar", "rebound", "popular", "watch"];
  const openRow = c => rowFor(c, regime(), tab() === "rebound" ? "rebound" : null);      // samma strategi som i tabellen
  const isBid = row => row.tier === "icon" || row.tier === "bid";
  function cardRow(c) {
    const own = shownRow(c.id), best = own ? null : ctx.home.bestRow(c.id);
    if (own || (best && !STRATEGY_PAGES.includes(tab()))) { const row = own || best; S.selFrom = row.from; return { row }; }
    return { row: null, other: best, left: S.selFrom };
  }
  function listNotice({ row, other, left }) {
    if (row) return `<p class="from">Status and prices from <b>${esc(row.from)}</b>.${row.have ? ` You have ${row.have}.` : ""}${row.snipe ? ` Search at ${fmt(row.snipe)} or less for more copies.` : ""}${row.bid ? ` Max bid ${fmt(row.bid)}.` : ""}${row.notes || ""}</p>`;
    const gone = left ? `<div class="notice warn">${UI.icon("alert")}<div>This card is no longer in ${esc(left)}. The numbers below are from All Cards.</div></div>` : "";
    return gone + (other ? `<div class="notice">${UI.icon("info")}<div>Also in <b>${esc(other.from)}</b> ${statusTag(other)}<br>${isBid(other) ? "Max bid" : "Buy ≤"} ${px(other.buyMax, "buyp")} list at ${px(other.sell, "lst")}</div></div>` : "");
  }
  // Strategins egna siffror. Kortet kan stå i en köplista med andra priser, för listorna har andra regler.
  const strategyMore = st => `<div class="kv"><span>Quick sell / normal / slow</span><span>${fmt(st.quick_sell)} / ${fmt(st.sell)} / ${fmt(st.slow_sell)}</span></div>
        <div class="kv"><span>Break-even</span><span>${fmt(st.break_even)}</span></div>
        <div class="kv"><span>Expected / potential profit</span><span>${fmt(st.net_expected)} / ${fmt(st.net_potential)}</span></div>
        <div class="kv"><span>If the market falls 1/3/5/10%</span><span>${st.stress ? ["1", "3", "5", "10"].map(k => `<span class="${st.stress[k] >= 0 ? "pos" : "neg"}">${fmt(st.stress[k])}</span>`).join(" / ") : "–"}</span></div>`;
  function strategyHtml(c, r, why) {
    const st = r.st;
    return `${(() => { const lv = R.liveFor(c, S.futbinPrices, now(), S.settings.liveMaxMin, S.data.generated_at); const mk = lv ? lv.price : c.price; const k = R.snipeCalc(mk, c, Object.assign({}, S.settings, { bidSellMode: "markup" }));
          return k ? `<div class="kv"><span>Snipe at ${fmt(mk)} (${lv ? "FUTBIN" : "FUT.GG"})</span><span>snipe ≤ <b>${fmt(k.maxSnipe)}</b> · bid ≤ ${fmt(k.maxBid)} · list at ${fmt(k.sell)} · net ${fmt(k.net)}</span></div>` : ""; })()}
        <div class="kv"><span>Buy now?</span><span>${st.buy_now ? `<span class="pos">Yes, ≤ ${fmt(st.max_buy)}</span>` : `No – snipe ≤ ${fmt(st.max_buy)} (snipe target ${fmt(st.snipe)})`}</span></div>
        <div class="kv"><span>Recommended buy</span><span>${!st.valid ? "not valid" : st.buy_now ? fmt(st.rec_buy) : "snipe"}</span></div>
        <div class="kv"><span>Exit (sell if the price hits)</span><span>${fmt(st.exit)}${st.exit_loss == null ? "" : ` <span class="neg">${fmt(st.exit_loss)}</span>`}</span></div>
        <div class="kv"><span>Max quantity</span><span>${r.qty.qty} <span class="mut">(limited by ${esc(r.qty.limit)})</span></span></div>
        <div class="kv"><span>Strategy</span><span>${STRAT[st.key]}, score ${st.score}, reliability ${c.rel_label} (${c.reliability})</span></div>
        <div class="kv"><span>Risk</span><span><span class="r-${r.risk.level}">${r.risk.level}</span>${r.risk.why.length ? " " + esc(r.risk.why.join(", ")) : ""}</span></div>
        ${why.length ? `<h3>Why not now</h3><ul class="why">${why.map(w => `<li>${esc(w)}</li>`).join("")}</ul>` : `<p class="pos">All conditions for the strategy are met.</p>`}
        ${st.note ? `<div class="note">${esc(st.note)}</div>` : ""}`;
  }

  function detail() {
    if (!S.sel || !S.data) return "";
    const c = S.data.cards.find(x => x.id === S.sel);
    if (!c) return "";
    const r = openRow(c), st = r.st;
    const found = cardRow(c), row = found.row;
    // Det som visas överst: listans rad när kortet står i en lista, annars strategin.
    const top = row ? { max_buy: row.buyMax, sell: row.sell, net: row.net, price: row.m, buyLabel: isBid(row) ? "max bid" : "buy ≤" } : { ...st, price: c.price };
    const fb = S.futbinPrices[c.id];
    const why = st.capsText.concat(st.reasonsText);
    const strRow = x => `<tr><td class="l">${STRAT[x.key]}</td><td>${x.valid ? '<span class="pos">yes</span>' : '<span class="neg">no</span>'}</td><td>${fmt(x.max_buy)}</td><td>${fmt(x.sell)}</td><td>${fmt(x.net)}</td><td>${x.score}</td><td>${sigTag(x.signal)}</td><td class="l mut" style="white-space:normal">${esc(x.capsText.concat(x.reasonsText).join(" · ") || "conditions met")}</td></tr>`;
    const log = S.logFor === c.id ? `<form class="form lg" id="lg">
        <label>Quantity<input id="lg-q" name="qty" type="number" inputmode="numeric" value="1" min="1"></label>
        <label>Buy price<input id="lg-p" name="buy" type="number" inputmode="numeric" value="${row ? ctx.payFor(row) || c.price : st.buy_now ? st.rec_buy : st.max_buy || c.price}"></label>
        <label>Target price<input id="lg-t" name="target" type="number" inputmode="numeric" value="${top.sell || ""}"></label>
        <button class="btn pri" id="lg-ok" type="submit">Save buy</button></form>` : "";
    return `<header class="dh">${UI.thumb(c, r.name)}<div><h2 id="d-name">${esc(r.name)} <span class="rt">${c.rating || ""}</span></h2><div class="sub">${esc(rar(c))}${c.club ? " · " + esc(c.club) : ""}</div></div>
      ${row ? row.status || statusTag(row) : sigTag(st.signal)}<button class="ib" type="button" id="d-close" aria-label="Close" data-tip="Close (Esc)">${UI.icon("x")}</button></header>
      <div class="db"><div class="big"><div><small>${row ? (isBid(row) ? "Max bid" : "Buy ≤") : "Max buy"}</small>${px(top.max_buy, "buyp")}</div><div><small>List at</small>${px(top.sell, "lst")}</div><div><small>Profit after tax</small><b class="${netCls(top.net)}">${fmt(top.net)}</b></div></div>
        ${listNotice(found)}
        ${UI.ladder({ lo: c.lo24, hi: c.hi24, buy: top.max_buy, price: top.price, sell: top.sell })}
        <div class="da"><button class="btn pri" type="button" id="d-log">Log buy</button>
          <button class="btn" type="button" data-star="${c.id}">${S.watchlist.some(w => String(w.eaId) === String(c.id)) ? "Stop watching" : "Watch"}</button>
          ${c.url ? `<a class="btn" href="${esc(c.url)}#prices" target="_blank" rel="noopener">FUT.GG ${UI.icon("external")}</a>` : ""}<a class="btn" href="${esc(fbUrl(c))}" target="_blank" rel="noopener">FUTBIN ${UI.icon("external")}</a></div>${log}
        ${chart(c, top)}
        ${c.live_odd ? `<div class="notice warn">${UI.icon("alert")}<div>FUT.GG now shows ${fmt(c.live_odd)}, far from the card’s normal level (median ${fmt(c.med24)}). Probably a mispriced listing or a data error – not used. Check the price in the game.</div></div>` : ""}
        <div class="kv"><span>Market price (FUT.GG${c.price_ts ? " live" : ""})</span><span>${fmt(c.price)} <span class="mut">${c.price_ts ? Math.round((now() - c.price_ts) / 60000) : c.age_min} min${c.radar_price != null && c.radar_price !== c.price ? ` · at the scan ${fmt(c.radar_price)}` : ""}</span></span></div>
        ${row && row.m !== c.price ? `<div class="kv"><span>Price now in the list</span><span>${fmt(row.m)}</span></div>` : ""}
        ${row ? "" : strategyHtml(c, r, why)}
        ${fb ? `<div class="kv"><span>FUTBIN (last time you opened the page)</span><span>${fmt(fb.price)} <span class="mut">${Math.round((now() - fb.ts) / 60000)} min ago</span></span></div>` : ""}
        ${pv(c.id) ? `<div class="kv"><span>3-day graph FUT.GG (${esc(pv(c.id).basis)})</span><span>${pvTag(c.id).replace("<br>", "")}${pv(c.id).reason ? `<br><span class="mut">${esc(pv(c.id).reason)}</span>` : ""}</span></div>` : `<div class="kv"><span>3-day graph</span><span class="mut">open the card on FUT.GG to read the graph</span></div>`}
        ${row ? help("score", strategyHtml(c, r, why) + strategyMore(st), `All Cards score: ${st.signal}, ${st.score}`) : ""}
        ${help("numbers", `${row ? `<div class="kv"><span>Break-even at ${fmt(top.max_buy || top.price)}</span><span>${fmt(R.breakEven(top.max_buy || top.price))}</span></div>` : strategyMore(st)}
        <div class="kv"><span>Change 30m/1h/3h/6h/12h/24h/7d</span><span>${["30m", "1h", "3h", "6h", "12h", "24h", "7d"].map(k => pct(c.ch?.[k])).join(" ")}</span></div>
        <div class="kv"><span>Volatility / swing / liquidity*</span><span>${c.vol ?? "–"}% / ${c.range_pct ?? "–"}% / ${c.liq != null ? Math.round(c.liq * 100) + "%" : "–"}</span></div>
        <div class="kv"><span>Peaks at the ceiling (72 h)</span><span>${c.touches ?? "–"}</span></div>
        <div class="kv"><span>Popularity / meta</span><span>${r.popRank ? `FUTBIN Popular #${r.popRank} · ` : hasPopular() ? "not on FUTBIN Popular · " : ""}FUT.GG meta ${c.meta != null ? c.meta.toFixed(1) : "–"}${st.meta_ok ? " (meta card)" : ""}</span></div>
        <div class="note">*Liquidity is an estimate: how often the lowest price changes between scans. Sales volume, supply and whether the card is in packs cannot be read from the data sources, so they are not shown.</div>`, "More numbers")}
        ${help("strategies", `<div class="tw"><table><thead><tr><th class="l">Strategy</th><th>Valid</th><th>Max buy</th><th>Sell</th><th>Net</th><th>Score</th><th>Signal</th><th class="l">Why</th></tr></thead>
        <tbody>${r.all.map(strRow).join("")}</tbody></table></div><div class="note" style="margin-top:6px">${esc(st.rule || "")}</div>`, "Compare strategies")}</div>`;
  }
  function bindDetail() {
    $("#d-close").onclick = closeCard;
    const c = cardOf(S.sel), { row } = cardRow(c);
    // Kort från en köplista loggas som med Bought i listan, så att listpriset och uppföljningen blir desamma.
    $("#d-log").onclick = row && !row.noButton ? async () => { if (await ctx.logBuy(row)) { closeCard(); render(); } } : () => { S.logFor = S.logFor ? null : S.sel; drawCard(); const f = $("#lg-p"); if (f) { f.focus(); f.select(); } };
    const form = $("#lg");
    if (form) form.onsubmit = async e => {
      e.preventDefault();
      const r = openRow(c), price = +$("#lg-p").value;
      if (!price) { $("#lg-p").focus(); return; }
      await addPosition({ id: "p" + now(), eaId: c.id, name: nameOf(c), rating: c.rating, group: c.group, ...(row ? ctx.followAs(row, price) : { strategy: r.st.key, exitPrice: r.st.exit || null }),
        qty: Math.max(1, +$("#lg-q").value || 1), buyPrice: price, targetSell: +$("#lg-t").value || null, buyTs: now() });
      closeCard(); render();
    };
  }
  // Sparar ett köp. Notisen i hörnet kan ångra det.
  async function addPosition(p) {
    S.positions = [...S.positions, p];
    await save("positions", S.positions);
    UI.toast(`${p.name} logged at ${fmt(p.buyPrice)}`, { label: "Undo", onAction: async () => { S.positions = S.positions.filter(x => x.id !== p.id); await save("positions", S.positions); render(); } });
  }

  const ideaOpts = () => ({ now: now(), nameOf, fbPrices: S.futbinPrices, genTs: S.data.generated_at, pageVerdicts: pages(), pop: S.pop, regime: regime().state, m24: regime().m24, events: S.data.events, window: S.data.window });
  const PASS_PAUSED = { "unsettled market": "The market is unsettled. Buy nothing now, sell what you have listed.", "data is too old": "The prices are too old. Wait for a new scan before you buy." };
  const METHOD_PAUSED = { ...PASS_PAUSED, "market is falling": "The market has fallen in the last 24h. Buy nothing now: more cards sell at a loss when it falls.", "unknown market": "The market’s move in the last 24h is unknown. Buy nothing now." };

  // Knapparna på korten du har: Lowered, Sold for, Log sale och ta bort.
  const changePosition = async (id, fields) => { S.positions = S.positions.map(p => (p.id === id ? { ...p, ...fields } : p)); await save("positions", S.positions); render(); };
  async function sell(p, price) {
    await changePosition(p.id, { sellPrice: price, sellTs: now() });
    UI.toast(`${p.name} sold for ${fmt(price)}`, { label: "Undo", onAction: () => changePosition(p.id, { sellPrice: null, sellTs: null }) });
  }
  function bindPositions() {
    const on = (key, fn) => document.querySelectorAll(`[data-${key}]`).forEach(el => el.onclick = () => { const p = S.positions.find(x => x.id === el.dataset[key]); if (p) fn(p); });
    on("plower", p => { const { lowerTo } = S.passOpen.find(o => o.p.id === p.id); changePosition(p.id, { targetSell: lowerTo }); UI.toast(`${p.name} is now listed at ${fmt(lowerTo)}`, { label: "Undo", onAction: () => changePosition(p.id, { targetSell: p.targetSell }) }); });
    on("psold", p => sell(p, p.targetSell));
    on("sold", async p => {
      const answer = await UI.ask({ title: `What did ${p.name} sell for?`, label: "Price per card", value: String(p.targetSell || currentPrice(p.eaId) || ""), ok: "Log sale", text: `Bought for ${fmt(p.buyPrice)}. The 5% tax is taken off for you.`, check: v => (R.parseCoins(v) ? "" : "Enter the full price, for example 54500.") });
      if (answer != null) sell(p, R.parseCoins(answer));
    });
    on("del", async p => {
      if (!await UI.ask({ title: `Remove ${p.name}?`, text: "The buy is deleted and does not count in your profit. If the card sold, use Log sale instead.", ok: "Remove", danger: true })) return;
      S.positions = S.positions.filter(x => x.id !== p.id); await save("positions", S.positions); render();
    });
  }

  // Senaste notiserna från tillägget (sparas när de skickas).
  function notifCard() {
    const log = (S.notifLog || []).filter(n => now() - n.ts < 24 * 3600000), ago = ts => { const m = Math.round((now() - ts) / 60000); return m < 60 ? `${m} min` : `${Math.round(m / 60)} h`; };
    const item = n => { const c = n.eaId ? cardOf(n.eaId) : null; return `<li>${c ? UI.thumb(c, nameOf(c)) : UI.icon("bell")}<div class="rx">${c ? `<a class="pn" href="#card=${c.id}">${esc(n.title)}</a>` : `<b>${esc(n.title)}</b>`}<div class="sub">${esc(n.message)}${c ? ` · now ${fmt(c.price)}` : ""}</div></div><time datetime="${new Date(n.ts).toISOString()}">${ago(n.ts)} ago</time></li>`; };
    return panel(`Alerts${log.length ? ` <span class="n">${log.length}</span>` : ""}`, "Sent in the last 24 h. Check the price in the game before you buy", log.length ? `<ul class="rows">${log.slice(0, 8).map(item).join("")}</ul>`
      : UI.empty("bell", "No alerts in the last 24 h", Store.inExtension ? "The extension checks prices every minute." : "Alerts are sent by the extension on the computer."));
  }

  function planCard() {
    if (!S.data) return "";
    const p = R.dayPlan(now(), S.data.events), cls = { BUY: "buy", SELL: "sell", CALM: "wait", NEUTRAL: "wait" }[p.mode];
    return `<section class="card"><div class="ch"><h2>Plan for today</h2>${tag(p.mode, cls)}</div><p><b>${esc(p.title)}</b></p>${p.warn ? `<p class="warn">${esc(p.warn)}</p>` : ""}
      <ul class="why">${p.tasks.map(t => `<li>${esc(t)}</li>`).join("")}</ul></section>`;
  }

  function viewRadar(onlyRebound) {
    let list = rows(onlyRebound ? "rebound" : null);
    const top = !onlyRebound && S.view === "top", signals = list.filter(r => R.isBuy(r.st.signal)).length;
    if (top) list = list.filter(r => R.SIG_RANK[r.st.signal] >= R.SIG_RANK.WATCH || r.rank <= 10).slice(0, 10);
    const how = onlyRebound ? help("rebound", `<div class="note">A fall is never enough: it needs a confirmed ceiling (at least 2 peaks), a higher low, no ongoing fall in the last hour, no crash that points to a new version/SBC, and the card type as a whole must not be falling.</div>`) : "";
    return banners() + filtersHtml(!onlyRebound, onlyRebound) + `<div class="bar"><span><b class="${signals ? "pos" : ""}">${signals}</b> <span class="mut">${signals === 1 ? "card has" : "cards have"} a buy signal with these filters</span></span>${sortTool("radar", COLS.map(([k, l]) => [k, { rank: "Best first", pop: "Popularity", qty: "Quantity" }[k] || l]), S.sort)}</div>` + table(list) + how;
  }


  // ---------------------------------------------------------- routing
  const tab = () => { const h = location.hash.slice(1); return h.startsWith("card=") ? "radar" : Object.hasOwn(PAGES, h) ? h : "home"; };
  const ctx = { S, R, M, UI, Store, $, esc, fmt, pct, signed, now, save, render, renderCalm, load, tab, fetchData, banners, help, who, px, tag, stat, statusTag, showRows, panel, kpi, sigTag, regime, stale, rowFor, nameOf, rar, popName, fbUrl, fbSalesUrl, pages, cardOf, currentPrice, stPrice, trendLabel, sortTool, bindSort, rewatch,
    hasPopular, ideaOpts, PASS_PAUSED, METHOD_PAUSED, REGC, STRAT, leftText, planCard, notifCard, bindPositions, addPosition, copyText };
  ctx.home = self.RadarHome(ctx);
  const buy = self.RadarBuy(ctx), mine = self.RadarMine(ctx);
  Object.assign(ctx, { logBuy: buy.logBuy, payFor: buy.payFor, followAs: buy.followAs, buyNotes: buy.buyNotes, methodLists: buy.methodLists, ideaRow: buy.ideaRow });
  const radar = only => [() => viewRadar(only), () => { bindFilters(); bindTable(); }];
  const VIEWS = { home: [ctx.home.viewHome, ctx.home.bindHome], market: [ctx.home.viewMarket], radar: radar(false), rebound: radar(true), ...buy.pages, ...mine.pages };
  let lastTab = null;
  // Knappen som hade fokus får det tillbaka när sidan ritas om.
  // I en tabell pekas raden ut med kortet och inte med radnumret, för listan kan ha ändrat ordning.
  function focusKey(box) {
    const el = document.activeElement;
    if (!el || !box.contains(el) || el === box) return null;
    if (el.id) return `#${CSS.escape(el.id)}`;
    if (el.tagName === "SUMMARY") { const key = el.parentElement.dataset.help; return key ? `[data-help="${key}"] > summary` : null; }
    const row = el.closest("tr[data-id]"), part = ["a.pn", ".buyp", ".lst", ".star", ".act .btn", ".act .ib"].find(q => el.matches(q));
    if (row) return part ? `tr[data-id="${CSS.escape(row.dataset.id)}"] ${part}` : null;
    const data = [...el.attributes].find(a => a.name === "href" || (a.name.startsWith("data-") && !/tip/.test(a.name)));
    return data ? `[${data.name}="${CSS.escape(data.value)}"]` : null;
  }
  async function render() {
    const h = location.hash.slice(1), isCard = h.startsWith("card=");
    if (isCard) { S.sel = +h.slice(5); history.replaceState(null, "", "#radar"); }
    const t = tab(), isNewPage = lastTab !== null && lastTab !== t;
    lastTab = t;
    if (isNewPage) { S.selList = null; S.selFrom = null; }
    if (isNewPage && !isCard) { S.sel = null; S.logFor = null; }
    navigation(isNewPage);
    if (S.data) header();
    const main = $("#main"), back = isNewPage ? null : focusKey(main), [view, bind] = VIEWS[t];
    if (!S.data && t !== "settings" && t !== "portfolio") { main.innerHTML = S.err ? banners() : UI.skeleton(); return; }
    S.shown = {};
    let html = view();
    if (typeof html !== "string") { html = await html; if (tab() !== t) return; }      // Paper och Settings hämtar data, och du kan ha bytt sida under tiden
    main.innerHTML = html;
    if (bind) bind();
    UI.labelTables(main);
    if (back) { const el = main.querySelector(back); if (el) el.focus({ preventScroll: true }); }
    if (!$("#drawer").contains(document.activeElement) || !/INPUT/.test(document.activeElement.tagName)) drawCard();
  }
  window.addEventListener("hashchange", render);
  if (Store.inExtension) window.addEventListener("pagehide", () => self.RadarCheck.closeTab());
  setInterval(() => pullLive(true), LIVE_MS);
  setInterval(() => { if (tab() === "big" && S.data && ((S.auctionBuys || []).length || S.nextAuction)) renderCalm(); }, 20000);      // räknar ned auktionerna
  document.querySelectorAll("[data-ic]").forEach(a => {
    const name = a.textContent.trim();
    a.innerHTML = `${UI.icon(a.dataset.ic)}<span class="nl">${esc(name)}</span>${a.closest("#nav") ? '<span class="cnt" hidden></span>' : ""}`;
    if (a.closest("#nav")) Object.assign(a.dataset, { tip: name, tipWhen: "mini" });
    a.setAttribute("aria-label", name);
  });
  // Menyn kan fällas ihop till bara ikoner. Valet sparas i webbläsaren.
  const isMini = () => document.documentElement.classList.contains("mini");
  function setMini(on) {
    const b = $("#collapse"), text = on ? "Expand the menu" : "Collapse the menu";
    document.documentElement.classList.toggle("mini", on);
    b.innerHTML = UI.icon(on ? "expand" : "collapse"); b.setAttribute("aria-label", text); b.setAttribute("aria-expanded", String(!on)); b.dataset.tip = text;
  }
  setMini(localStorage.getItem("radar:menu") === "mini");
  $("#collapse").onclick = () => { setMini(!isMini()); localStorage.setItem("radar:menu", isMini() ? "mini" : "full"); };
  // Hoppa till innehållet utan att byta adress, för adressen styr vilken sida som visas.
  $(".skip").onclick = e => { e.preventDefault(); $("#main").focus(); };
  UI.bindTips(); UI.bindImages();
  $("#refresh").setAttribute("aria-label", "Refresh");
  $("#refresh").innerHTML = `${UI.icon("refresh")}<span>Refresh</span>`;
  $("#refresh").onclick = async () => {
    const before = S.data && S.data.last_snapshot, b = $("#refresh");
    S.paper = null; S.bt = undefined;
    b.disabled = true; await load(true); b.disabled = false;
    if (S.err) return UI.toast(S.err, { kind: "err" });
    UI.toast(S.data.last_snapshot !== before ? "New scan loaded" : `No new scan yet. The latest was ${ageMin()} min ago, and they run about every 5 min.`, { kind: "info" });
  };
  if (!Store.inExtension) $("#measure").remove();
  else $("#measure").onclick = async () => {
    const b = $("#measure"), before = S.data && S.data.last_snapshot, ready = () => { b.disabled = false; b.textContent = "Scan now"; };
    b.disabled = true; b.textContent = "Scanning…";
    const r = await chrome.runtime.sendMessage({ type: "measureNow" });
    if (!r || r.error) { UI.toast((r && r.error) || "Could not start the scan.", { kind: "err" }); return ready(); }
    UI.toast("Scan started on GitHub. New prices in 1–3 minutes.", { kind: "info" });
    for (let i = 0; i < 12; i++) {
      await new Promise(res => setTimeout(res, 20000));
      await load(true, true);
      if (S.data && S.data.last_snapshot !== before) { UI.toast("New scan done"); break; }
    }
    ready();
  };
  if (Store.inExtension && chrome.storage.onChanged) chrome.storage.onChanged.addListener((_c, area) => { if (area === "local") loadLocal().then(renderCalm); });
  setInterval(() => load(false), 5 * 60 * 1000);
  load(false).then(() => pullLive(true));
})();
