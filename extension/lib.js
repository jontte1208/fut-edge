// FC27 Trading Radar – delad logik för dashboard, FUTBIN-läsare och bakgrund.
// Ren logik utan DOM, så allt kan testas med Node (tests/test_lib.js).
// Tunga beräkningar (strategier, score-komponenter, marknadsläge) görs i
// insamlaren. Här läggs bara det till som beror på dina egna inställningar,
// din portfölj eller FUTBIN-sidor du själv har öppnat.
(function (root) {
  "use strict";

  // ------------------------------------------------------------ priser & skatt
  const priceStep = p => (p < 1000 ? 50 : p < 10000 ? 100 : p < 50000 ? 250 : p < 100000 ? 500 : 1000);
  const roundDown = p => (p <= 0 ? 0 : Math.floor(p / priceStep(p)) * priceStep(p));
  const roundUp = p => { if (p <= 0) return 0; const d = roundDown(p); return d >= p ? d : d + priceStep(d); };
  const tax = s => Math.ceil(s * 0.05);
  const netProfit = (buy, sell) => sell - tax(sell) - buy;
  function maxBuyFor(sell, required) {
    let b = roundDown(sell - tax(sell) - required);
    while (b > 0 && netProfit(b, sell) < required) b = roundDown(b - priceStep(b));
    return Math.max(0, b);
  }
  function breakEven(buy) {
    let s = roundUp(Math.ceil(buy / 0.95));
    while (netProfit(buy, s) < 0) s = roundUp(s + priceStep(s));
    return s;
  }

  // ------------------------------------------------------------ inställningar
  const DEFAULT_SETTINGS = {
    budget: 2000000, reservePct: 25, maxPlayerPct: 5, maxPlayerPctStrong: 7.5, maxTypePct: 30,
    safeMinNet: 500, safeMinRoi: 5, slowMinNet: 1000, slowMinRoi: 1.5, reboundMinNet: 1000, reboundMinRoi: 5,
    bidMinPrice: 5000, bidMaxPrice: 65000, bidMinNet: 1000, bidMinRoi: 5, bidMinLiq: 0.5, bidMaxUnder: 10,
    bidSkipTotw: true, bidPreset: 2,
    notify: true, notifyMin: "BUY", staleMinutes: 75, popularMaxAgeH: 24, indexMaxAgeH: 3,
  };
  // Rekommenderade budinställningar (se README). Skrivs över en gång för äldre sparade inställningar.
  const BID_PRESET = { bidMinPrice: 5000, bidMaxPrice: 65000, bidMinNet: 1000, bidMinRoi: 5, bidMinLiq: 0.5,
    bidMaxUnder: 10, bidSkipTotw: true, bidPreset: 2 };
  const withDefaults = s => {
    const out = Object.assign({}, DEFAULT_SETTINGS, s || {});
    const stored = s && Object.keys(s).length ? (s.bidPreset || 0) : 2;
    return stored < 2 ? Object.assign(out, BID_PRESET) : out;
  };

  // ------------------------------------------------------------ score & signal
  const WEIGHTS = { popularity: 20, trend: 15, recovery: 15, liquidity: 15, net: 15, stability: 10, market: 10 };
  const SIGNALS = [[90, "STRONG BUY"], [80, "BUY"], [70, "WATCH"], [60, "HOLD/WAIT"], [0, "AVOID"]];
  const SIG_RANK = { "STRONG BUY": 4, "BUY": 3, "WATCH": 2, "HOLD/WAIT": 1, "AVOID": 0 };
  const isBuy = s => s === "STRONG BUY" || s === "BUY";
  const signalOf = score => SIGNALS.find(([t]) => score >= t)[1];
  const clamp = (x, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, x));

  function combine(comp) {
    let tot = 0, sum = 0;
    for (const [k, w] of Object.entries(WEIGHTS)) {
      if (comp[k] == null) continue;
      tot += w; sum += w * comp[k];
    }
    return tot ? Math.round(sum / tot) : 0;
  }
  const popularityComponent = rank => (rank == null ? null : clamp(100 - (rank - 1) * 2, 20, 100));

  // Popularitet från FUTBIN Popular (sparad när du öppnade sidan).
  function popularityFor(id, pop, s, now) {
    if (!pop || !pop.items) return null;
    if ((now - pop.ts) / 3600000 > s.popularMaxAgeH) return null;
    const it = pop.items.find(x => String(x.eaId) === String(id));
    return it ? it.rank : null;
  }

  // Räknar om en strategi med dina krav på vinst och FUTBIN-popularitet.
  function applyUser(card, strat, s, popRank, regimeState) {
    const st = Object.assign({}, strat);
    const reasons = (st.reasons || []).slice();
    const caps = (st.caps || []).slice();
    const req = { safe: Math.max(s.safeMinNet, 0), slow: s.slowMinNet, rebound: s.reboundMinNet }[st.key] || 0;
    if (st.sell && st.market != null && st.max_buy) {
      // Ditt krav (netto/ROI) räknas om här, utan att ändra säljpriset från motorn
      let required = req;
      if (st.key === "safe") required = Math.max(req, (st.sell - tax(st.sell)) - Math.floor((st.sell - tax(st.sell)) / (1 + s.safeMinRoi / 100)));
      if (st.key === "rebound") required = Math.max(req, st.market * s.reboundMinRoi / 100);
      if (st.key === "slow") required = Math.max(req, st.market * s.slowMinRoi / 100);
      const mb = maxBuyFor(st.sell, required);
      st.max_buy = mb;
      st.rec_buy = Math.min(mb, st.market);
      st.buy_now = mb > 0 && st.market <= mb;
      st.net = st.rec_buy ? netProfit(st.rec_buy, st.sell) : 0;
      st.roi = st.rec_buy ? +(st.net / st.rec_buy * 100).toFixed(2) : 0;
      st.break_even = st.rec_buy ? breakEven(st.rec_buy) : null;
    }
    // Kortformat (ogiltig sidostrategi) saknar komponenter: behåll motorns score
    if (st.components) {
      const comp = Object.assign({}, st.components);
      // FUTBIN Popular (om du öppnat den) går före FUT.GG:s meta-betyg från motorn
      if (popRank != null) comp.popularity = popularityComponent(popRank);
      st.components = comp;
      st.score = combine(comp);
    }
    let sig = signalOf(st.score);
    if (!st.valid) sig = (strat.signal === "AVOID" || st.score < 60) ? "AVOID" : "HOLD/WAIT";
    if (isBuy(sig) && caps.length) sig = "WATCH";
    if (isBuy(sig) && st.key === "slow" && popRank == null && !st.meta_ok) {
      sig = "WATCH"; caps.push("inte bekräftat populärt eller meta – öppna FUTBIN Popular");
    }
    if (isBuy(sig) && regimeState === "MARKET CRASH") { sig = "WATCH"; caps.push("marknadskrasch – köp pausade"); }
    st.signal = sig; st.reasonsText = reasons; st.capsText = caps;
    return st;
  }

  // Bästa strategin för ett kort efter dina inställningar.
  function bestFor(card, texts, s, pop, regimeState, now) {
    const rank = popularityFor(card.id, pop, s, now);
    const strats = (card.strategies || []).map(x => {
      const t = Object.assign({}, x, {
        reasons: (x.reasons || []).map(i => texts[i] ?? String(i)),
        caps: (x.caps || []).map(i => texts[i] ?? String(i)),
        note: x.note != null ? texts[x.note] : undefined,
      });
      return applyUser(card, t, s, rank, regimeState);
    });
    strats.sort((a, b) => (b.valid - a.valid) || (SIG_RANK[b.signal] - SIG_RANK[a.signal]) || (b.score - a.score));
    return { best: strats[0], strategies: strats, popRank: rank };
  }

  // ------------------------------------------------------------ risk
  function riskOf(card, regimeState) {
    const why = [];
    if ((card.flags || []).length) why.push("avvikande prisdata");
    if (card.range_pct != null && card.range_pct > 30) why.push("stora svängningar");
    if (card.reliability < 45) why.push("lite data");
    if (why.length) return { level: "HÖG", why };
    if ((card.range_pct || 0) > 15) why.push("märkbara svängningar");
    if (regimeState === "VOLATILE" || regimeState === "OKÄNT") why.push("osäker marknad");
    return { level: why.length ? "MEDEL" : "LÅG", why };
  }

  // ------------------------------------------------------------ bankrulle
  const REGIME_QTY = { BULLISH: 1, STABLE: 1, VOLATILE: 0.5, "OKÄNT": 0.5, "MARKET CRASH": 0 };

  function exposure(positions) {
    const open = (positions || []).filter(p => !p.sellPrice);
    const byType = {}, byPlayer = {};
    let invested = 0;
    for (const p of open) {
      const c = p.buyPrice * p.qty;
      invested += c;
      byType[p.group || "Övrigt"] = (byType[p.group || "Övrigt"] || 0) + c;
      byPlayer[p.eaId] = (byPlayer[p.eaId] || 0) + c;
    }
    return { invested, byType, byPlayer, open };
  }

  function capital(s, positions, realized) {
    const ex = exposure(positions);
    const bank = s.budget + (realized || 0);
    const reserve = bank * s.reservePct / 100;
    return { bank, reserve, invested: ex.invested, available: Math.max(0, bank - reserve - ex.invested) };
  }

  function maxQty(buy, signal, group, eaId, s, positions, regimeState, realized) {
    if (!buy) return { qty: 0, limit: "inget köppris" };
    const ex = exposure(positions);
    const cap = capital(s, positions, realized);
    const pct = signal === "STRONG BUY" ? s.maxPlayerPctStrong : s.maxPlayerPct;
    const limits = [
      ["per spelare", s.budget * pct / 100 - (ex.byPlayer[eaId] || 0)],
      ["per korttyp", s.budget * s.maxTypePct / 100 - (ex.byType[group || "Övrigt"] || 0)],
      ["tillgängligt kapital", cap.available],
    ];
    limits.sort((a, b) => a[1] - b[1]);
    const f = REGIME_QTY[regimeState] ?? 0.5;
    const qty = Math.max(0, Math.floor(limits[0][1] * f / buy));
    return { qty, limit: f === 0 ? "marknadskrasch" : limits[0][0] };
  }

  // ------------------------------------------------------------ portfölj & statistik
  const DAY = 86400000;
  function tradeNet(p) { return p.sellPrice ? (p.sellPrice - tax(p.sellPrice) - p.buyPrice) * p.qty : 0; }

  function stats(positions, currentPrice, now) {
    const closed = (positions || []).filter(p => p.sellPrice).sort((a, b) => a.sellTs - b.sellTs);
    const open = (positions || []).filter(p => !p.sellPrice);
    const realized = closed.reduce((a, p) => a + tradeNet(p), 0);
    const unrealized = open.reduce((a, p) => {
      const c = currentPrice(p.eaId);
      return a + (c ? (c - tax(c) - p.buyPrice) * p.qty : 0);
    }, 0);
    const since = ms => closed.filter(p => now - p.sellTs < ms).reduce((a, p) => a + tradeNet(p), 0);
    const out = { realized, unrealized, today: since(DAY), week: since(7 * DAY), closed: closed.length, open: open.length };
    if (!closed.length) return out;
    const wins = closed.filter(p => tradeNet(p) > 0);
    const invested = closed.reduce((a, p) => a + p.buyPrice * p.qty, 0);
    const hours = closed.reduce((a, p) => a + Math.max(0.1, (p.sellTs - p.buyTs) / 3600000), 0);
    out.winRate = +(wins.length / closed.length * 100).toFixed(1);
    out.avgRoi = +(closed.reduce((a, p) => a + tradeNet(p) / (p.buyPrice * p.qty) * 100, 0) / closed.length).toFixed(2);
    out.avgHoldH = +(hours / closed.length).toFixed(1);
    out.profitPerHour = Math.round(realized / hours);
    out.perMillion = Math.round(realized / (invested / 1e6));
    // Max drawdown på kumulativ realiserad vinst
    let peak = 0, cum = 0, dd = 0;
    for (const p of closed) { cum += tradeNet(p); peak = Math.max(peak, cum); dd = Math.min(dd, cum - peak); }
    out.maxDrawdown = dd;
    const group = key => {
      const m = {};
      for (const p of closed) {
        const k = key(p); m[k] = m[k] || { n: 0, net: 0, wins: 0 };
        m[k].n++; m[k].net += tradeNet(p); m[k].wins += tradeNet(p) > 0;
      }
      return Object.entries(m).map(([k, v]) => Object.assign({ key: k }, v)).sort((a, b) => b.net - a.net);
    };
    out.byPlayer = group(p => p.name || p.eaId);
    out.byStrategy = group(p => p.strategy || "egen");
    out.byRange = group(p => priceRange(p.buyPrice));
    out.suggestions = suggestions(out);
    return out;
  }

  function priceRange(p) {
    const r = [[10000, "<10k"], [20000, "10–20k"], [40000, "20–40k"], [70000, "40–70k"], [100000, "70–100k"], [200000, "100–200k"]];
    for (const [hi, l] of r) if (p < hi) return l;
    return "200k+";
  }

  function suggestions(st) {
    const out = [];
    for (const g of st.byStrategy || []) {
      if (g.n >= 5 && g.net < 0) out.push(`Strategin ${g.key} har gått back över ${g.n} affärer – pausa den eller höj kravet på vinst.`);
      if (g.n >= 5 && g.wins / g.n >= 0.7 && g.net > 0) out.push(`${g.key} fungerar bra för dig (${Math.round(g.wins / g.n * 100)} % vinster).`);
    }
    for (const g of st.byRange || []) {
      if (g.n >= 5 && g.net < 0) out.push(`Prisklassen ${g.key} går back – undvik den tills vidare.`);
    }
    if (st.closed >= 10 && st.maxDrawdown < -0.1 * Math.max(1, st.realized + -st.maxDrawdown)) out.push("Stort fall i resultatet nyligen – sänk antal per spelare.");
    if (st.closed < 10) out.push("Under 10 avslutade affärer: statistiken säger ännu inte mycket.");
    return out;
  }

  // ------------------------------------------------------------ snipe- och budlista
  // Kort som handlas ofta, inte faller och där ett köp lite under marknaden ger vinst.
  // Säljpriset är där kortet faktiskt handlas (median senaste 24 h, högst P80).
  function bidList(cards, s, regimeState, pageVerdicts, nameOf, now, limit = 40) {
    if (regimeState === "MARKET CRASH") return { rows: [], paused: "Marknadskrasch – budlistan är pausad." };
    const maxPrice = Math.min(s.bidMaxPrice, s.budget * s.maxPlayerPct / 100);
    const rows = [];
    for (const c of cards || []) {
      const name = nameOf ? nameOf(c) : c.name;
      if (!c.name && !(nameOf && name && !/^Kort #/.test(name))) continue;
      if (c.price < s.bidMinPrice || c.price > maxPrice) continue;
      if ((c.hours || 0) < 12 || (c.flags || []).length) continue;
      // Kort som finns i packs just nu (veckans TOTW, nya promos): utbudet ökar
      const packs = c.in_packs != null ? c.in_packs : /team of the week/i.test(c.rarity || "");
      if (s.bidSkipTotw && packs) continue;
      const ch = c.ch || {};
      if ((ch["6h"] ?? 0) <= -5 || (ch["1h"] ?? 0) < -2) continue;     // pågående fall
      if ((ch["1h"] ?? 0) >= 10 || (ch["6h"] ?? 0) >= 15) continue;      // rusar just nu – vänta tills det lugnat sig
      if (c.trend != null && c.trend < -8) continue;                      // fallande trend
      const pv = pageVerdicts && pageVerdicts[c.id] && now - pageVerdicts[c.id].ts < 12 * 3600000 ? pageVerdicts[c.id] : null;
      const sph = pv && pv.sph != null ? pv.sph : null;
      const active = sph != null ? sph >= 6 : (c.liq ?? 0) >= s.bidMinLiq;
      if (!active) continue;
      const base = c.med24 ?? c.p50;
      const sell = roundDown(Math.min(base, c.p80 ?? base));
      if (!sell) continue;
      const req = Math.max(s.bidMinNet, sell * s.bidMinRoi / 100);
      const maxSnipe = maxBuyFor(sell, req);
      if (!maxSnipe) continue;
      const under = (1 - maxSnipe / c.price) * 100;                       // hur långt under dagens pris
      if (under > s.bidMaxUnder) continue;                                // orealistiskt långt under
      const maxBid = roundDown(maxSnipe * 0.97);
      const net = netProfit(maxSnipe, sell);
      const activity = sph != null ? Math.min(1, sph / 20) : Math.min(1, c.liq ?? 0);
      rows.push({ c, name, sell, maxSnipe, maxBid, net, roi: +(net / maxSnipe * 100).toFixed(1),
        under: +under.toFixed(1), buyNow: c.price <= maxSnipe, sph, liq: c.liq,
        totw: c.in_packs != null ? c.in_packs : /team of the week/i.test(c.rarity || ""), rank: net * activity * (c.price <= maxSnipe ? 1.5 : 1) });
    }
    rows.sort((a, b) => b.rank - a.rank);
    return { rows: rows.slice(0, limit) };
  }

  // ------------------------------------------------------------ FUTBIN-tolkning
  function parseCoins(t) {
    if (t == null) return null;
    const m = String(t).replace(/\s/g, "").match(/^(\d+(?:[.,]\d+)?)([KkMm]?)$/);
    if (!m) {
      const n = String(t).replace(/[^\d]/g, "");
      return n ? Number(n) : null;
    }
    const num = parseFloat(m[1].replace(",", "."));
    const mult = /m/i.test(m[2]) ? 1e6 : /k/i.test(m[2]) ? 1e3 : 1;
    if (!m[2] && /,/.test(m[1]) && m[1].split(",")[1].length === 3) return Number(m[1].replace(",", ""));
    return Math.round(num * mult);
  }
  // "45 secs ago", "3 mins ago", "1 hour ago", "2 days ago"
  function parseAgoMin(t) {
    const m = String(t || "").match(/(\d+)\s*(sec|min|hour|hr|day)/i);
    if (!m) return null;
    const n = Number(m[1]), u = m[2].toLowerCase();
    return u.startsWith("sec") ? 0 : u.startsWith("min") ? n : u.startsWith("h") ? n * 60 : n * 1440;
  }
  // FUTBIN:s kortbild innehåller samma resurs-id som FUT.GG använder: p100853338 → 100853338
  function eaIdFromImg(src) {
    let s = String(src || "");
    try { s = decodeURIComponent(s); } catch (e) { /* lämna som den är */ }
    const m = s.match(/\/players\/p?(\d{3,})\.(?:png|webp)/);
    return m ? Number(m[1]) : null;
  }

  const api = {
    priceStep, roundDown, roundUp, tax, netProfit, maxBuyFor, breakEven,
    DEFAULT_SETTINGS, BID_PRESET, withDefaults, WEIGHTS, SIGNALS, SIG_RANK, isBuy, signalOf, combine,
    popularityComponent, popularityFor, applyUser, bestFor, riskOf,
    exposure, capital, maxQty, stats, bidList, tradeNet, priceRange, suggestions,
    parseCoins, parseAgoMin, eaIdFromImg,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Radar = api;
})(typeof self !== "undefined" ? self : this);
