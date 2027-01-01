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
    safeMinNet: 2000, safeMinRoi: 5, slowMinNet: 2000, slowMinRoi: 1.5, reboundMinNet: 2000, reboundMinRoi: 5,
    bidMinPrice: 5000, bidMaxPrice: 65000, bidMinNet: 2000, bidMinRoi: 5, bidMinLiq: 0.5, bidMaxUnder: 10,
    bidSkipTotw: true, bidPreset: 2, netPreset: 1, bidSellMode: "median", liveMaxMin: 30, markupMinRoi: 1.5, ideaMinRoi: 4, ideaNotify: true,
    notify: true, notifyMin: "BUY", positionAlerts: true, planAlerts: true, staleMinutes: 75, popularMaxAgeH: 24, indexMaxAgeH: 3,
  };
  // Rekommenderade budinställningar (se README). Skrivs över en gång för äldre sparade inställningar.
  const BID_PRESET = { bidMinPrice: 5000, bidMaxPrice: 65000, bidMinNet: 1000, bidMinRoi: 5, bidMinLiq: 0.5,
    bidMaxUnder: 10, bidSkipTotw: true, bidPreset: 2 };
  const withDefaults = s => {
    const out = Object.assign({}, DEFAULT_SETTINGS, s || {});
    const stored = s && Object.keys(s).length ? (s.bidPreset || 0) : 2;
    const withBid = stored < 2 ? Object.assign(out, BID_PRESET) : out;
    return s && Object.keys(s).length && !s.netPreset ? raiseMinNet(withBid) : withBid;
  };
  // Minst 2 000 netto per kort överallt. Höjer äldre sparade inställningar en gång; egna val därefter behålls.
  const NET_KEYS = ["safeMinNet", "slowMinNet", "reboundMinNet", "bidMinNet"];
  const raiseMinNet = s => NET_KEYS.reduce((o, k) => ({ ...o, [k]: Math.max(o[k], DEFAULT_SETTINGS[k]) }), { ...s, netPreset: 1 });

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
      sig = "WATCH"; caps.push("not confirmed as popular or meta – open FUTBIN Popular");
    }
    if (isBuy(sig) && regimeState === "MARKET CRASH") { sig = "WATCH"; caps.push("market crash – buying paused"); }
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
    if ((card.flags || []).length) why.push("abnormal price data");
    if (card.range_pct != null && card.range_pct > 30) why.push("big swings");
    if (card.reliability < 45) why.push("little data");
    if (why.length) return { level: "HIGH", why };
    if ((card.range_pct || 0) > 15) why.push("noticeable swings");
    if (regimeState === "VOLATILE" || regimeState === "UNKNOWN") why.push("uncertain market");
    return { level: why.length ? "MEDIUM" : "LOW", why };
  }

  // ------------------------------------------------------------ bankrulle
  const REGIME_QTY = { BULLISH: 1, STABLE: 1, VOLATILE: 0.5, "UNKNOWN": 0.5, "MARKET CRASH": 0 };

  function exposure(positions) {
    const open = (positions || []).filter(p => !p.sellPrice);
    const byType = {}, byPlayer = {};
    let invested = 0;
    for (const p of open) {
      const c = p.buyPrice * p.qty;
      invested += c;
      byType[p.group || "Other"] = (byType[p.group || "Other"] || 0) + c;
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
    if (!buy) return { qty: 0, limit: "no buy price" };
    const ex = exposure(positions);
    const cap = capital(s, positions, realized);
    const pct = signal === "STRONG BUY" ? s.maxPlayerPctStrong : s.maxPlayerPct;
    const limits = [
      ["max per player", s.budget * pct / 100 - (ex.byPlayer[eaId] || 0)],
      ["max per card type", s.budget * s.maxTypePct / 100 - (ex.byType[group || "Other"] || 0)],
      ["available capital", cap.available],
    ];
    limits.sort((a, b) => a[1] - b[1]);
    const f = REGIME_QTY[regimeState] ?? 0.5;
    const qty = Math.max(0, Math.floor(limits[0][1] * f / buy));
    return { qty, limit: f === 0 ? "market crash" : limits[0][0] };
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
      const name = g.key === "egen" ? "Custom" : g.key;
      if (g.n >= 5 && g.net < 0) out.push(`The strategy ${name} has lost money over ${g.n} trades – pause it or raise the min profit.`);
      if (g.n >= 5 && g.wins / g.n >= 0.7 && g.net > 0) out.push(`${name} works well for you (${Math.round(g.wins / g.n * 100)}% wins).`);
    }
    for (const g of st.byRange || []) {
      if (g.n >= 5 && g.net < 0) out.push(`The price range ${g.key} is losing money – avoid it for now.`);
    }
    if (st.closed >= 10 && st.maxDrawdown < -0.1 * Math.max(1, st.realized + -st.maxDrawdown)) out.push("Big drop in your results recently – lower the quantity per player.");
    if (st.closed < 10) out.push("Fewer than 10 closed trades: the statistics do not say much yet.");
    return out;
  }

  // Påslag för slow flip (Markos hypotesband, lägsta nivån) – samma som i insamlaren.
  function markupFor(price) {
    // Marko: aldrig sälja till marknadspris, minst +5k på kort över 100k.
    const bands = [[10000, 20000, 500], [20000, 40000, 1000], [40000, 70000, 2000], [70000, 100000, 2500]];
    for (const [lo, hi, m] of bands) if (price >= lo && price < hi) return m;
    return price >= 100000 ? Math.max(5000, Math.round(price * 0.025)) : 0;
  }

  // Rimlighetskoll: ett pris långt från kortets normala nivå är oftast ett datafel
  // (en enstaka felprisad listning) – inte ett fynd. Kontrollera alltid i spelet.
  function oddPrice(c, mkt) {
    const base = c && (c.med24 ?? c.p50);
    if (!base || !mkt) return null;
    const d = mkt / base - 1;
    if (d < -0.3 || d > 0.3) return "far";          // mer än 30 % från dygnets median
    if (d < -0.12) return "low";                    // misstänkt lågt
    return null;
  }

  // Färskt FUTBIN-pris (sidan du öppnade) går före radarns mätning om det är högst liveMaxMin gammalt.
  // När radarns pris för kortet mättes (livepris från FUT.GG om dashboarden hämtat ett).
  function priceTs(c, genTs) {
    if (c.price_ts) return c.price_ts;
    return genTs ? genTs * 1000 - (c.age_min || 0) * 60000 : null;
  }
  function liveFor(c, fbPrices, now, maxMin, genTs) {
    const fb = fbPrices && c && fbPrices[c.id];
    if (!fb || !fb.price || fb.platform === "pc") return null;
    const seenTs = fb.ts - (fb.updatedMin || 0) * 60000;              // när FUTBIN senast uppdaterade priset
    const age = (now - seenTs) / 60000;
    if (age > (maxMin || 30)) return null;
    const radarTs = priceTs(c, genTs);
    if (radarTs && radarTs > seenTs) return null;                       // radarns mätning är färskare
    return { price: fb.price, age: Math.round(age), src: "FUTBIN" };
  }

  // Snipe-, bud- och säljpris från ett marknadspris. c (historik) är valfri.
  // markup: max(marknad + påslag, där kortet säljer) men aldrig över p90 – mest vinst som historiken stöder.
  // median: sälj där kortet säljer, kräv bidMinRoi.
  function snipeCalc(mkt, c, s) {
    if (!mkt) return null;
    // Om priset du ser skiljer från radarns mätning skalas historiken om, så median/p80/p90 hamnar i samma nivå.
    const ref = c ? (c.radar_price ?? c.price) : null;               // radarns mätning (före livepris)
    const k = ref && Math.abs(mkt / ref - 1) > 0.02 ? mkt / ref : 1;
    const h = c ? { med: (c.med24 ?? c.p50) != null ? (c.med24 ?? c.p50) * k : null, p80: c.p80 != null ? c.p80 * k : null, p90: c.p90 != null ? c.p90 * k : null } : {};
    const base = h.med;
    let sell, req;
    if (s.bidSellMode === "markup" || !base) {
      const mk = markupFor(mkt);
      if (!mk) return null;
      sell = roundUp(mkt + mk);
      if (base) sell = Math.max(sell, roundDown(Math.min(base, h.p80 ?? base)));
      if (h.p90 && sell > h.p90) sell = roundDown(h.p90);
      req = Math.max(s.bidMinNet, mkt * (s.markupMinRoi ?? 1.5) / 100);   // dyra kort: minst 1,5 % av priset
    } else {
      sell = roundDown(Math.min(base, h.p80 ?? base));
      req = Math.max(s.bidMinNet, sell * s.bidMinRoi / 100);
    }
    if (!sell) return null;
    const maxSnipe = maxBuyFor(sell, req);
    if (!maxSnipe) return null;
    const maxBid = roundDown(maxSnipe * 0.97);
    return { sell, maxSnipe, maxBid, net: netProfit(maxSnipe, sell), netBid: netProfit(maxBid, sell),
      roi: +(netProfit(maxSnipe, sell) / maxSnipe * 100).toFixed(1), under: +((1 - maxSnipe / mkt) * 100).toFixed(1) };
  }

  // ------------------------------------------------------------ snipe- och budlista
  // Kort som handlas ofta, inte faller och där ett köp lite under marknaden ger vinst.
  // Säljpriset är där kortet faktiskt handlas (median senaste 24 h, högst P80).
  function bidList(cards, s, regimeState, pageVerdicts, nameOf, now, limit = 40, fbPrices = null, genTs = null) {
    if (regimeState === "MARKET CRASH") return { rows: [], paused: "Market crash – the Bid list is paused." };
    const maxPrice = Math.min(s.bidMaxPrice, s.budget * s.maxPlayerPct / 100);
    const rows = [];
    for (const c of cards || []) {
      const name = nameOf ? nameOf(c) : c.name;
      if (!c.name && !(nameOf && name && !/^Card #/.test(name))) continue;
      if (c.price < s.bidMinPrice || c.price > maxPrice) continue;
      if ((c.hours || 0) < 12 || (c.flags || []).length || c.holo) continue;   // holo: eget pris, svårt att skilja i sökningen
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
      const live = liveFor(c, fbPrices, now, s.liveMaxMin, genTs);
      const mkt = live ? live.price : c.price;
      if (live && (mkt < s.bidMinPrice || mkt > maxPrice)) continue;
      const odd = oddPrice(c, mkt);
      if (odd === "far") continue;                                        // datafel, inte ett fynd
      const k = snipeCalc(mkt, c, s);
      if (!k) continue;
      if (k.under > s.bidMaxUnder) continue;                              // orealistiskt långt under
      const activity = sph != null ? Math.min(1, sph / 20) : Math.min(1, c.liq ?? 0);
      rows.push(Object.assign({ c, name, mkt, src: live ? "FUTBIN" : c.price_ts ? "FUT.GG live" : "FUT.GG",
        srcAge: live ? live.age : (priceTs(c, genTs) ? Math.max(0, Math.round((now - priceTs(c, genTs)) / 60000)) : c.age_min),
        diff: live && c.price ? +((live.price / c.price - 1) * 100).toFixed(1) : null,
        buyNow: mkt <= k.maxSnipe && !odd, check: odd === "low", sph, liq: c.liq,
        totw: c.in_packs != null ? c.in_packs : /team of the week/i.test(c.rarity || "") }, k,
        { rank: k.net * activity * (mkt <= k.maxSnipe ? 1.5 : 1) }));
    }
    rows.sort((a, b) => b.rank - a.rank);
    return { rows: rows.slice(0, limit) };
  }

  // Markos råd: följ de mest trendande korten (FUTBIN Popular topp 10). Visar snipe-siffror för
  // vart och ett, även när radarn avråder – med skälet, så du ser varför ett kort inte är läge nu.
  function topTrending(pop, cards, s, now, fbPrices, genTs, n = 10, inBudget = false) {
    if (!pop || !pop.items) return { rows: [], old: true };
    const old = (now - pop.ts) / 3600000 > s.popularMaxAgeH;
    const byId = new Map((cards || []).map(c => [String(c.id), c]));
    const limit = s.budget * s.maxPlayerPctStrong / 100;
    const pick = inBudget ? pop.items.filter(it => {
      const c = it.eaId ? byId.get(String(it.eaId)) : null;
      const p = c ? c.price : it.price;
      return p && p <= limit && p >= 5000;
    }) : pop.items;
    const rows = pick.slice(0, n).map(it => {
      const c = it.eaId ? byId.get(String(it.eaId)) : null;
      const live = c ? liveFor(c, fbPrices, now, s.liveMaxMin, genTs) : null;
      const tileFresh = it.price && (now - pop.ts) / 60000 <= s.liveMaxMin;
      let mkt, src;
      if (live) { mkt = live.price; src = "FUTBIN"; }
      else if (c && (!tileFresh || (priceTs(c, genTs) || 0) > pop.ts)) { mkt = c.price; src = c.price_ts ? "FUT.GG live" : "FUT.GG"; }
      else { mkt = it.price; src = "FUTBIN Popular"; }
      const k = snipeCalc(mkt, c, Object.assign({}, s, { bidSellMode: "markup" }));
      const why = [];
      if (it.holo) why.push("holographic version – own price, check that it is the right card");
      if (!c) why.push("no price history – markup only, not checked against past sales");
      else {
        const ch = c.ch || {};
        if (c.in_packs) why.push("in packs right now – supply is growing");
        if ((ch["6h"] ?? 0) <= -5 || (ch["1h"] ?? 0) < -2) why.push(`falling (1h ${ch["1h"] ?? "–"}%, 6h ${ch["6h"] ?? "–"}%)`);
        if ((ch["1h"] ?? 0) >= 10 || (ch["6h"] ?? 0) >= 15) why.push("spiking right now – risk of buying the top");
        if ((c.flags || []).length) why.push("price anomaly in the data");
        if ((c.hours || 0) < 12) why.push("less than 12 h of history");
        if (c.holo) why.push("holographic version – own price, check that it is the right card");
        const odd = oddPrice(c, mkt);
        if (odd) why.push(odd === "far" ? "price deviates a lot from normal – probably a data error, check in game" : "unusually low price – check in game");
      }
      if (mkt > s.budget * s.maxPlayerPctStrong / 100) why.push("above your limit per card");
      if (!k) why.push(`does not give ${s.bidMinNet} net`);
      const hard = why.some(w => /packs|falling|spiking|anomaly|deviates|limit|net|holographic/.test(w));
      return { it, c, mkt, src, k, why, ok: !!k && !hard, trend6h: c && c.ch ? c.ch["6h"] : null };
    });
    return { rows, old, limit, total: pop.items.length };
  }

  // ------------------------------------------------------------ lazy: köp till lägsta priset nu, snipa extra kopior efteråt
  // Kort som säljs ofta, ligger under normalpriset (median senaste 3 h) och ger minst 2k netto på listpriset: nivån de når
  // inom 3 h (peak3h), men högst 4 % över normalpriset. Störst rabatt mot normalpriset först. Omspelat på prishistoriken
  // 22–29 dec 2026, pass på 2 h och 30 kort: +74k per pass senaste 48 h och +13k över veckan. Utan 4 %-taket +77k och +21k,
  // men då såldes 64 % av alla lägen inom 3 h i stället för 74 %, och 9 % gick med förlust i stället för 5 % (48 h).
  // Aktivitet minst 0,6 i stället för 0,4 gav mindre vinst och var inte säkrare. Det var en enda julvecka och reglerna
  // valdes på samma data, så räkna med lägre vinst framåt.
  // buyMax: marketLimit, inte det högsta priset som ger 2k netto. Med gränsen på marknadspriset gav köp 5 minuter senare
  // +61k per pass mot +63k med den högre gränsen, men +49k mot +15k om man betalar hela gränsen.
  // snipe: priset att leta extra kopior för när du redan köpt det som låg ute. Att snipa först kostade vinst: efter
  // 5 minuter gick bara 77 % av korten att köpa. 2 % under dök upp inom 5 minuter i 14 % av fallen, 5 % under i 3 %.
  // Priset som hållit i två mätningar: det högsta av priset nu (m) och mätningen före. Är det högre än köpgränsen var
  // kortet oftast en enda billig listning som redan är såld (Pass 22–29 dec 2026: 4 av 5 var borta vid nästa mätning).
  // Ett livepris som är lika med radarns är ingen ny mätning: då gäller radarns förra pris (prev).
  // Har dashboarden hämtat två prisfiler är filen före mätningen före (live_prev). Av 76 prisfall på minst 4 % den 1 jan 2027
  // (kort 20k–1M, 12 minuter) stod 75 % kvar efter en minut, 67 % efter två och 49 % efter fem.
  const steadyPrice = (c, m) => Math.max(m, m !== c.price ? c.price : c.live_prev != null ? c.live_prev : c.radar_price != null && c.radar_price !== m ? c.radar_price : c.prev ?? m);
  // Köpgränsen på ett kort som går att köpa nu: högst 1 % över priset nu, så att den inte ligger över marknaden.
  const MARKET_SLACK = 1.01;
  const marketLimit = (c, m) => Math.min(steadyPrice(c, m), Math.max(m, roundDown(m * MARKET_SLACK)));

  // FUT.GG blandar in Pristine Holo-versionen i Recent Sales. Sälj närmare holokortets pris än kortets eget räknas inte.
  // Kortets eget pris är normalpriset när det dippar. Är holokortet högst 10 % dyrare går de inte att skilja åt på priset.
  const HOLO_MIN_GAP = 1.1, HOLO_ID_STEP = 16777216;    // samma spelare har samma rest, versionerna skiljer sig med hela steg
  function salesCap(c, cards) {
    const holo = c.holo ? null : (cards || []).find(x => x.holo && x.id % HOLO_ID_STEP === c.id % HOLO_ID_STEP && x.rating === c.rating && x.rarity === c.rarity);
    const own = Math.max(c.price, c.med3 ?? 0);
    return holo && holo.price > own * HOLO_MIN_GAP ? Math.sqrt(holo.price * own) : Infinity;
  }

  const LAZY_MIN_PRICE = 10000, LAZY_ROWS = 15, LAZY_LIQ = 0.4, LAZY_SNIPE = 0.02, LAZY_SELL_CAP = 1.04;
  // Priset ligger i prisklassen och nära kortets normala nivå.
  const inRange = (c, s, price) => price >= LAZY_MIN_PRICE && price <= Math.min(s.budget * s.maxPlayerPctStrong / 100, TIER_MAX_PRICE) && oddPrice(c, price) !== "far";
  // Kortets namn och pris nu (m), samma krav i Lazy och när du snipar. null = kortet ska inte köpas.
  // opts.price: priset på sidan du har öppen.
  function tradable(c, s, opts, now, minLiq) {
    const name = opts.nameOf ? opts.nameOf(c) : c.name, pv = (opts.pageVerdicts || {})[c.id], seen = seenVerdict(pv, now);
    if (!name || /^Card #/.test(name) || !c.price || !c.med3 || !c.peak3h || (c.hours || 0) < 12) return null;
    const live = liveFor(c, opts.fbPrices, now, s.liveMaxMin, opts.genTs), latest = opts.price ?? (live ? live.price : c.price);
    const m = seen ? seenPrice(seen, c, latest, opts.genTs) : latest;
    if ((c.flags || []).length || c.holo || c.in_packs || (c.liq ?? 0) < minLiq || (c.vol ?? 0) > MAX_VOL || (seen && seen.verdict === "AVSTA")) return null;
    const ch = c.ch || {};
    if ((ch["6h"] ?? 0) <= CRASH_6H || (ch["1h"] ?? 0) >= RUSH_1H) return null;
    const page = freshSales(pv, now);
    return { name, m, page, seen, sellCap: opts.sellCap ?? (page && page.ceiling) ?? Infinity };
  }
  function lazyIdea(c, s, opts, now) {
    const card = tradable(c, s, opts, now, LAZY_LIQ);
    if (!card || !inRange(c, s, card.m)) return null;
    const { name, m, page, sellCap } = card, sell = roundDown(Math.min(c.peak3h, c.med3 * LAZY_SELL_CAP, sellCap));
    const steady = steadyPrice(c, m), buyMax = marketLimit(c, m);
    if (steady > maxBuyFor(sell, s.bidMinNet)) return null;   // kräver alltid ett pris under normalpriset, eftersom taket är 4 %
    const target = roundDown(m * (1 - LAZY_SNIPE)), hits = hitsPerHour(page, target);
    const snipe = hits == null || hits >= MIN_HITS ? target : null;     // null = säljs för sällan för det priset
    return { c, name, m, buyMax, snipe, sell, net: netProfit(buyMax, sell), under: 1 - steady / c.med3, buyNow: true, tier: "lazy", ...soldAt(page, sell, buyMax) };
  }
  // Samma köp- och listpris på FUT.GG-sidan som i Lazy, för priset som visas där. null = kortet hör inte hemma i Lazy nu.
  function lazyPlan(c, price, s, opts) {
    const now = opts.now || Date.now(), card = price && price !== c.price ? { ...c, price, radar_price: c.price } : c;
    const r = pauseReason(opts) ? null : lazyIdea(card, { ...s, budget: Infinity }, { ...opts, pageVerdicts: null, fbPrices: null }, now);
    return r && { tier: "lazy", market: c.med3, sell: r.sell, buyMax: r.buyMax, net: r.net, capped: opts.sellCap < c.med3 * LAZY_SELL_CAP };
  }
  function lazyList(cards, s, positions, opts = {}) {
    const now = opts.now || Date.now(), paused = pauseReason(opts);
    const buys = paused ? [] : (cards || []).map(c => lazyIdea(c, s, opts, now)).filter(Boolean)
      .map(r => ({ ...r, have: openCopies(positions, r.c.id) })).filter(r => r.have < PASS_COPIES)
      .sort((a, b) => b.under - a.under).slice(0, LAZY_ROWS)
      .map(r => ({ ...r, risk: radarRisk(r.c, s, { ...opts, now }, (freshSales((opts.pageVerdicts || {})[r.c.id], now) || {}).sph).risk }));
    return { paused, buys };
  }

  // ------------------------------------------------------------ snipa: köp 2–3k under priset nu, lista 2–5k över
  // Jonathans sätt att handla. Listpriset är högst nivån kortet når inom 3 h (peak3h), så det har varit där uppe i minst
  // 7 av 10 tretimmarsperioder senaste dygnet. Bara kort som säljs ofta och som inte är dyrare än normalpriset nu.
  // Omspelat på listorna 27–28 dec 2026 gav FUT.GG 161k netto på 103 köp mot 154k på 91 med SÖK på dygnslägsta och 6 %
  // under (inom felmarginalen), och 33k på 24 köp mot 30k på 16 den 29 dec. I Pass 195k på 130 köp mot 140k på 90, och 25k
  // på 30 mot 21k på 14. Vinsten kommer av fler köp, netto per köp blev lite lägre. Reglerna valdes på samma dagar, så
  // räkna med lägre vinst framåt.
  // Köpgränsen får ligga högst 5 % under priset nu (PASS_MAX_GAP), så kort under ca 40k snipas inte. Omspelat i listan på FUT.GG
  // 28 och 29 dec 2026 nåddes 36 % av sökningarna inom en timme mot 29–31 % utan regeln, med samma vinst (161k mot 161k, 34k mot 33k).
  // Över ca 115k räcker 3k under och 5k över inte till 2k netto efter skatt, så dyrare kort kommer aldrig med.
  const SNIPE_UNDER = 2000, SNIPE_UNDER_MAX = 3000, SNIPE_OVER = 2000, SNIPE_OVER_MAX = 5000;
  // Köp- och listpris när marknadspriset är market. null = går inte att snipa där.
  function snipeLevel(c, s, market, sellCap) {
    const target = Math.min(market + SNIPE_OVER_MAX, c.peak3h), sell = roundDown(Math.min(target, sellCap));
    if (market > c.med3 || sell < market + SNIPE_OVER || !inRange(c, s, market)) return null;
    const buyMax = Math.min(roundDown(market - SNIPE_UNDER), maxBuyFor(sell, s.bidMinNet) || 0);
    return buyMax < roundDown(market - SNIPE_UNDER_MAX) ? null : { market, sell, buyMax, net: netProfit(buyMax, sell), capped: sellCap < target };
  }
  // Samma sätt att handla när kortets riktiga sälj är kända: marknadspriset är mitten av Köp nu-säljen (eller av de
  // 12 senaste om den är lägre, så att ett fallande kort inte köps på gamla priser), och listpriset är
  // högst nivån där var femte sälj ligger (sellCap), så kortet har varit där uppe. Köpgränsen är minst 2 000 under mitten.
  // Lägsta priset i radarns historik säger inte vad kortet säljs för: av 24 populära kort den 29 dec 2026 hade 2 minst sex
  // Köp nu-sälj i timmen för radarns köpgräns. Med de här priserna klarade 12 av 50 kort det.
  // Priser från riktiga sälj ger SÖK i stället för KÖP NU i två fall. Listpriset ligger över nivån lägsta priset når inom 3 h
  // (peak3h): i ett förenklat test på prishistoriken 22–29 dec 2026 såldes 33 % av sådana kort inom 3 h och 51 % gick med
  // förlust, mot 68 % och 23 % när lägsta priset varit uppe på listpriset i minst 7 av 10 perioder.
  // Eller så är säljen äldre än 30 minuter: öppna kortet igen. På prishistoriken 22–29 dec 2026 gick köp på en
  // 10–30 minuter gammal nivå med förlust i 28 % av fallen, och på en 90–120 minuter gammal i 35 %.
  const LATEST_SALES = 12, SALES_BUY_MS = 30 * 60000;
  const notYet = (c, sell, salesAt, now) => now - salesAt > SALES_BUY_MS ? "The sales are older than 30 minutes. Open or reload the card’s page before you buy."
    : !c || !c.peak3h ? "The radar’s price history is missing, so the list price cannot be checked."
    : sell > c.peak3h ? `The lowest price rarely reaches ${kr(sell)}, so the card may be hard to sell. Search for a lower price.` : null;
  const median = prices => [...prices].sort((a, b) => a - b)[Math.floor(prices.length / 2)];
  const knownSales = (page, now) => !!freshSales(page, now) && !!page.salesMedian && (page.bin || []).length >= MIN_CEILING_SALES;
  function salesLevel(c, s, page, sellCap) {
    const market = Math.min(page.salesMedian, median(page.bin.slice(0, LATEST_SALES))), sell = roundDown(Math.min(market + SNIPE_OVER_MAX, sellCap));
    const buyMax = Math.min(roundDown(market - SNIPE_UNDER), maxBuyFor(sell, s.bidMinNet) || 0);
    return inRange(c, s, market) && buyMax > 0 ? { market, sell, buyMax, net: netProfit(buyMax, sell), capped: false, sales: true } : null;
  }
  // Varningen gäller kortet på marknadspriset, inte den billiga listningen du letar efter.
  const snipeRisk = (c, market, s, opts, sph) => radarRisk({ ...c, price: market }, s, { ...opts, fbPrices: null }, sph);
  function snipeIdea(c, s, opts, now) {
    const real = knownSales((opts.pageVerdicts || {})[c.id], now), card = tradable(c, s, opts, now, real ? 0 : POPULAR_LIQ);
    if (!card) return null;
    const { name, m, page, seen, sellCap } = card;
    // Listningen du letar efter sänker inte köpgränsen när den dyker upp i prisfilen: då gäller priset från mätningen före.
    const held = real ? salesLevel(c, s, page, sellCap) : snipeLevel(c, s, Math.max(m, Math.min(steadyPrice(c, c.price), c.med3)), sellCap);
    const plan = real || (held && m <= held.buyMax) ? held : snipeLevel(c, s, Math.max(m, c.price), sellCap);
    if (!plan) return null;
    const { market, buyMax, sell } = plan, down = m <= buyMax, wait = real ? notYet(c, sell, salesTime(page), now) : null;
    const found = down && !wait && (!!seen || opts.price != null);   // ligger ute på sidan du öppnat
    const hits = found || (real && down) ? null : hitsPerHour(page, buyMax), gap = gapTo(buyMax, m);
    if (!real && gap > PASS_MAX_GAP) return null;     // med kända sälj avgör träffarna
    if ((hits != null && hits < MIN_HITS) || snipeRisk(c, market, s, { ...opts, now }, page ? page.sph : null).risk) return null;
    return { c, name, m, ...plan, buyNow: found, wait: down ? wait : null, tier: "snipe",
      gap, dip: dipShare(c, buyMax, 1), ...soldAt(page, sell, buyMax) };
  }
  // Är priset redan nere på köpgränsen gäller den raden, annars snipar du under priset nu när det går. Ett köpförslag
  // utan steg (tier) byts mot snipan bara när listningen redan är hittad: priserna är desamma, men Köpförslag visas inte på FUT.GG.
  // Är priserna räknade på riktiga sälj (sales) gäller de före radarns.
  function orSnipe(row, snipe) {
    const ready = row && row.m <= row.buyMax, found = snipe();
    return found && (!ready || (found.sales && !row.buyNow) || (found.buyNow && (found.sales || !row.tier))) ? found : row;
  }
  // Köp- och listpris på FUT.GG-sidan för priset som visas där, i samma ordning som i cardAdvice.
  // opts.page: försäljningarna på sidan, eller från FUTBIN när de är färska.
  function pagePlan(c, price, s, opts) {
    const now = opts.now || Date.now(), lazy = lazyPlan(c, price, s, opts);
    if (lazy) return lazy;
    const tier = tierPlan(c, price, s.bidMinNet, opts.sellCap), calm = !pauseReason(opts);
    const snipe = calm ? snipeIdea(c, { ...s, budget: Infinity }, { ...opts, pageVerdicts: { [c.id]: opts.page }, fbPrices: null, price }, now) : null;
    return snipe && (!tier || price > tier.buyMax || (snipe.sales && snipe.buyNow)) ? snipe : tier;
  }

  // Säkerhetspoäng 0–6. Varje egenskap gav färre förlustköp på prishistoriken 22–27 dec 2026.
  // Köp med minst 4 poäng: ca 17 % förluster. Köp med högst 2: ca 31 %. Högt meta-betyg gjorde inte korten säkrare.
  // Reglerna valdes på samma vecka som de mättes på, så räkna med något sämre utfall framåt.
  const SAFE_HIGH = 5, SAFE_MEDIUM = 4;
  function safetyPoints(c, price, range) {
    const act = c.liq3 ?? c.liq ?? 0, vol = c.vol ?? 0;
    const why = [
      [range >= 0.08 && range < 0.18, "moderate swing"],
      [vol >= 2 && vol < 4, "smooth graph"],
      [act >= 0.4 && act < 0.8, "sells regularly"],
      [c.trend != null && c.trend >= -6 && c.trend < 2, "stable trend"],
      [(c.touches || 0) >= 5, `has reached the top ${c.touches} times`],
      [price >= 10000 && price < 20000, "safest price range (10–20k)"],
    ].filter(([ok]) => ok).map(([, text]) => text);
    return { points: why.length, why };
  }
  const IDEA_GOOD_HITS = 10;        // sålda/h under köpgränsen som räknas som bra träffchans
  const DIP_MIN_SAMPLES = 5;

  // Hur stor andel av mätningarna senaste 6 h där lägsta pris låg på köpgränsen eller lägre. Bland säkra kort
  // gav de med flest sådana köp i 60 % av lägena mot 38 % med säkrast först (22–27 dec 2026).
  // Insamlaren sparar bara de lägsta priserna, så andelen har ett tak (15 av ca 72).
  function dipShare(c, buyMax, k) {
    if (!c.low6 || !(c.n6 >= DIP_MIN_SAMPLES)) return null;
    return c.low6.filter(p => p * k <= buyMax).length / c.n6;
  }

  // ------------------------------------------------------------ köpförslag (graf + aktivitet)
  // Fallande kort: på 22–27 dec 2026 gav säkra kort som fallit 5–16 % på 6 h +2,1 % per köp och 11 % förluster,
  // mot +1,0 % och 17 % för övriga säkra kort. Osäkra kort som föll gick back, så de sorteras bort.
  const FALL_6H = -5, CRASH_6H = -16, DROP_1H = -2, RUSH_1H = 8;

  // Kort på 30–200k som säljs ofta köps i två steg. 67 metoder jämfördes på prishistoriken 22–29 dec 2026 (3 köp/h,
  // budget 2 miljoner, pauserna nedan). Vinst per dag senaste 48 h och hela veckan: bara dygnslägsta 161k och 50k,
  // med 6 % under som reserv 144k och 59k. Gamla regeln (2–3k under, 2–5k över) gav 61k och −20k med budget 1 miljon.
  // Omspelning med radarns egen kod och alla filter: 75k mot 35k för gamla regeln, och 76k mot 7k över veckan.
  // low:   dygnets lägsta nivå (lo24), listas på normalpriset (median senaste 3 h). Ca 75 % sålda inom 3 h.
  // under: minst 6 % under normalpriset, listas på nivån kortet når inom 3 h (peak3h). Ca hälften sålda inom 3 h.
  // Det var en enda julvecka och regeln valdes på samma data, så räkna med lägre vinst framåt.
  const TIER_MIN_PRICE = 30000, TIER_MAX_PRICE = 200000, TIER_UNDER = 0.06;
  function isTierCard(c) {
    const market = c.med3 ?? c.price;
    return market >= TIER_MIN_PRICE && market < TIER_MAX_PRICE && (c.liq ?? 0) >= POPULAR_LIQ;
  }
  // Steget som gäller vid priset price, annars det steg som nås först när priset sjunker.
  // sellCap: högsta nivån kortet faktiskt säljs på (försäljningarna på FUT.GG-sidan).
  function tierPlan(c, price, minNet, sellCap = Infinity) {
    if (!isTierCard(c)) return null;
    const market = c.med3 ?? c.price;
    const step = (tier, level, target) => {
      if (!level || !target) return null;
      const sell = roundDown(Math.min(target, sellCap)), buyMax = Math.min(roundDown(level), maxBuyFor(sell, minNet));
      return buyMax > 0 ? { tier, market, sell, buyMax, net: netProfit(buyMax, sell), capped: sellCap < target } : null;
    };
    const steps = [step("low", c.lo24 ?? c.p10, market), step("under", market * (1 - TIER_UNDER), c.peak3h)].filter(Boolean);
    return steps.find(p => price <= p.buyMax) || steps.sort((a, b) => b.buyMax - a.buyMax)[0] || null;
  }

  // Populärt kort = säljs ofta. Sålda/h från FUT.GG när kortet är öppnat, annars hur ofta lägsta priset ändras
  // (0,6 = de ca 40 % mest aktiva på 20–150k), eller topp 50 på FUTBIN Popular. Prishistorik 22–28 dec 2026, minst
  // 2k netto: säkra populära kort +2,2 % per köp och 8 % förluster, alla säkra +0,6 % och 13 % (36 och 98 köp).
  // Byter till livepriserna ur FUT.GG:s prisfil när de är nyare än insamlingen. Analysen kommer fortfarande från insamlingen.
  function withLivePrices(data, live) {
    if (!data || !live || !live.prices || live.ts <= data.generated_at * 1000) return data;
    // Samma prisfil som radarn redan läst är ingen ny mätning.
    if (!live.before && data.cards.every(c => !live.prices[c.id] || live.prices[c.id] === c.price)) return data;
    const cards = data.cards.map(c => {
      const p = live.prices[c.id];
      if (!p) return c;
      const { live_odd, price_ts, live_prev, ...rest } = c, radar_price = c.radar_price ?? c.price;
      // Ett livepris långt från kortets normala nivå används inte (oftast en felprisad listning).
      return oddPrice(c, p) === "far" ? { ...rest, radar_price, price: radar_price, live_odd: p } : { ...rest, radar_price, price: p, price_ts: live.ts, ...(live.before && live.before[c.id] ? { live_prev: live.before[c.id] } : {}) };
    });
    return { ...data, cards };
  }
  // Väntar högst så här länge på livepriserna. Dröjer de gäller insamlingens.
  const LIVE_WAIT_MS = 3000;
  const liveOrNull = reply => Promise.race([reply.catch(() => null), new Promise(done => setTimeout(done, LIVE_WAIT_MS, null))]);
  const POPULAR_LIQ = 0.6, POPULAR_SPH = 15, POPULAR_RANK = 50;
  const sellsOften = (c, sph) => (sph != null ? sph >= POPULAR_SPH : (c.liq ?? 0) >= POPULAR_LIQ);
  const isPopular = (c, sph, rank) => (rank != null && rank <= POPULAR_RANK) || sellsOften(c, sph);

  // Korten i de två stegen köps när de dyker, så de pausas helt när marknaden inte är lugn.
  // Juldagens ras gav annars stora förluster: med pauserna blev 11 % av dygnslägsta-köpen förluster, utan dem 15 %.
  const MAX_VOL = 8, RESTLESS = ["VOLATILE", "MARKET CRASH"];

  // Raset på juldagen kom vid släppet kl 19, och köp redan kvällen innan gick back. Ett släpp stoppar ändå inga köp,
  // det ger bara en varning, från ett dygn före till några timmar efter, tills marknadsläget hunnit slå om.
  const RELEASE_BEFORE_H = 24, RELEASE_AFTER_H = 6;
  // Insamlarens marknadsläge, sänkt när FUTBIN Index 100 faller (läses när du öppnar FUTBIN Market).
  function marketState(base, market, s, now) {
    const fresh = market && (now - market.ts) / 3600000 <= s.indexMaxAgeH;
    const index = fresh ? (market.indices || []).find(x => x.name === "Index 100") : null;
    if (!index) return { ...base, note: null };
    const state = index.change <= -5 ? "MARKET CRASH"
      : index.change <= -3 && (base.state === "STABLE" || base.state === "BULLISH") ? "VOLATILE" : base.state;
    return { ...base, state, note: `FUTBIN Index 100 ${index.change > 0 ? "+" : ""}${index.change}%` };
  }
  const timeText = ms => (ms < 3600000 ? `${Math.max(1, Math.round(ms / 60000))} min` : `${Math.round(ms / 3600000)} h`);
  // Varningen vid ett släpp, annars null. Nästa släpp går före det senaste.
  // window: insamlarens köpfönster, stängt fredagar före kl 19 även när inget släpp är inlagt.
  function releaseWarning(opts, now) {
    const near = (opts.events || []).map(e => ({ label: e.label || "New content", left: Date.parse(e.at) - now }))
      .filter(e => e.left <= RELEASE_BEFORE_H * 3600000 && e.left >= -RELEASE_AFTER_H * 3600000).sort((a, b) => a.left - b.left);
    const next = near.find(e => e.left > 0), last = near[near.length - 1], advice = "Prices may fall then, so buy fewer cards and sell before the release.";
    if (next) return `${next.label} releases in ${timeText(next.left)}. ${advice}`;
    if (last) return `${last.label} was released ${timeText(-last.left)} ago. Prices may still fall.`;
    return opts.window && opts.window.buy_ok === false ? `New content releases at 19:00 Swedish time. ${advice}` : null;
  }

  // Ordning i listorna: 3 = på dygnslägsta nu, 2 = minst 6 % under nu (reserv), 1 = övriga, 0 = osäkert.
  const TIER_RANK = { low: 3, under: 2 };
  function ideaRank(r) {
    if (r.conf === "LOW") return 0;
    return r.buyNow && r.tier ? TIER_RANK[r.tier] : 1;
  }

  // Läser ett korts egen prisgraf och ger konkreta priser: köp ≤, maxbud, lista på – med skäl i klartext
  // och säkerhet. Svarar { idea } eller { skip: "skäl" } när kortet inte är ett köpläge.
  function ideaFor(c, s, opts = {}) {
    const now = opts.now || Date.now();
    const skip = reason => ({ skip: reason });
    const name = opts.nameOf ? opts.nameOf(c) : c.name;
    if (!name || /^Card #/.test(name)) return skip("unknown card");
    const live = opts.fbPrices ? liveFor(c, opts.fbPrices, now, s.liveMaxMin, opts.genTs) : null;
    const m = live ? live.price : c.price;
    if (!m || m < 3000) return skip("too cheap");
    if (m > s.budget * s.maxPlayerPctStrong / 100) return skip("above your price limit");
    if ((c.hours || 0) < 12) return skip("not enough history");
    const odd = oddPrice(c, m), tiered = isTierCard(c);
    if ((c.flags || []).length || odd === "far") return skip("unusual price");
    if (odd === "low" && !tiered) return skip("big price drop");   // över 12 % under dygnets median: 32 % av köpen gick back (mot 15 %)
    if (c.in_packs) return skip("in packs");
    if (c.holo) return skip("holographic");
    const ch6 = (c.ch || {})["6h"] ?? 0, ch1 = (c.ch || {})["1h"] ?? 0, falling = ch6 <= FALL_6H;
    if (ch6 <= CRASH_6H) return skip("crashing");
    const pv = opts.pageVerdicts && opts.pageVerdicts[c.id] && now - opts.pageVerdicts[c.id].ts < 12 * 3600000 ? opts.pageVerdicts[c.id] : null;
    if (tiered && RESTLESS.includes(opts.regime)) return skip("unsettled market");
    if (ch1 < DROP_1H && !falling && !tiered) return skip("starting to fall");
    if (ch1 >= RUSH_1H) return skip("spiking");
    if (c.trend != null && c.trend < -6 && !tiered) return skip("downtrend");
    const act = pv && pv.sph != null ? Math.min(1, pv.sph / 20) : (c.liq3 ?? c.liq ?? 0);
    if (act < 0.3) return skip("rarely sells");
    const ref = c.radar_price ?? c.price, k = ref ? m / ref : 1;
    const lo = (c.p10 ?? c.low) * k, hi = (c.p90 ?? c.high) * k, med = (c.med24 ?? c.p50) * k, p80 = (c.p80 ?? hi) * k;
    if (!lo || !hi || hi <= lo) return skip("not enough history");
    const range = hi / lo - 1;
    if (range < 0.04) return skip("swing too small");
    const pos = Math.max(0, Math.min(1, (m - lo) / (hi - lo)));      // 0 = botten, 1 = toppen
    const popular = isPopular(c, pv && pv.sph, opts.pop ? popularityFor(c.id, opts.pop, s, now) : null);
    const plan = tierPlan(c, m, s.bidMinNet);
    if (tiered && !plan) return skip("profit too small");
    if (pos > 0.8 && !(plan && m <= plan.buyMax)) return { skip: "near the top", wait: popular && plan ? plan.buyMax : null };
    if ((range > 0.3 && !tiered) || (c.vol ?? 0) > MAX_VOL) return skip("choppy graph");   // toppar är inga riktiga försäljningar
    const safe = safetyPoints(c, m, range);
    const high = plan ? plan.tier === "low" : safe.points >= SAFE_HIGH, medium = !!plan || safe.points >= SAFE_MEDIUM;
    let conf = (c.hours || 0) < 24 ? "LOW" : high ? "HIGH" : medium ? "MEDIUM" : "LOW";
    if (falling && conf === "LOW") return skip("falling");
    const wanted = Math.max((med + p80) / 2, m + priceStep(m) * 2);
    const sell = plan ? plan.sell : roundDown(Math.min(wanted, c.peak3h ?? wanted));
    if (!plan && sell > hi) return skip("profit too small");
    const buyMax = plan ? plan.buyMax : maxBuyFor(sell, Math.max(s.bidMinNet, sell * (s.ideaMinRoi ?? 4) / 100));
    const buyNow = m <= buyMax;
    if (!buyMax || (buyMax < lo * 0.97 && !(plan && buyNow))) return skip("profit too small");  // kräver ett pris under grafens botten
    const maxBid = roundDown(buyMax * 0.97);
    const why = [...safe.why, `price range ${fmtK(lo)}–${fmtK(hi)}`];
    if (plan) why.unshift(plan.tier === "low" ? `24h low, ${fmtK(plan.market - buyMax)} below the normal price ${fmtK(plan.market)}: list at the normal price`
      : `at least 6% below the normal price ${fmtK(plan.market)}: list at ${fmtK(sell)}`);
    if (c.peak3h && sell <= c.peak3h) why.push("the sell price was reached in at least 7 of 10 three-hour periods in the last 24h");
    if (popular) why.unshift("popular, sells often");
    if (falling) why.unshift(`down ${String(Math.abs(ch6))}% in 6 h, ${plan ? "popular" : "safe"} cards have usually bounced back`);
    // Riktig träffchans: Köp nu-sälj per timme för köpgränsen eller mindre (läses när du öppnar kortet på FUT.GG).
    const sold = hitsPerHour(pv, buyMax), hits = sold == null ? null : Math.round(sold);
    // FUT.GG:s 3-dagarsgraf (läses när du öppnar kortet på FUT.GG) väger in.
    const graph3 = pv && pv.verdict && /gra(f|ph)/.test(pv.basis || "") ? pv : null;
    if (graph3) {
      if (graph3.verdict === "KOP" || graph3.verdict === "BEVAKA") {
        conf = conf === "LOW" ? "MEDIUM" : "HIGH";
        why.unshift("FUT.GG 3-day graph confirms it");
      } else if (graph3.verdict === "AVSTA") {
        conf = "LOW";
        why.unshift("FUT.GG 3-day graph advises against it – be careful");
      }
    }
    const net = netProfit(buyNow ? m : buyMax, sell);
    return { idea: { c, name, m, src: live ? "FUTBIN" : c.price_ts ? "FUT.GG live" : "FUT.GG", buyMax, maxBid, sell, net, gap: gapTo(buyMax, m),
      netBid: netProfit(maxBid, sell), roi: +(net / (buyNow ? m : buyMax) * 100).toFixed(1), buyNow, pos, act, why, conf, lo, hi, falling, popular,
      tier: plan ? plan.tier : null, under: plan ? +((1 - m / plan.market) * 100).toFixed(1) : null,
      points: safe.points, hits, dip: dipShare(c, buyMax, plan ? 1 : k) } };
  }

  // Alla köpförslag: dygnslägsta först, sedan minst 6 % under (ideaRank), med störst rabatt överst i varje steg.
  // Störst rabatt först gav mer än slumpvis ordning i båda perioderna. Övriga: populära först, sedan säkrast, eller med opts.sort "hits" flest träffar.
  function buyIdeas(cards, s, opts = {}) {
    const inBand = r => !opts.planOnly || r.tier != null;
    const out = (cards || []).map(c => ideaFor(c, s, opts).idea).filter(r => r && inBand(r));
    const confRank = r => ({ HIGH: 2, MEDIUM: 1 }[r.conf] || 0);
    const hitRank = r => (r.hits == null ? 1 : r.hits >= IDEA_GOOD_HITS ? 2 : 0);   // okänt hamnar mellan bra och dåligt
    const byDip = (a, b) => (b.dip ?? 0) - (a.dip ?? 0) || a.gap - b.gap || b.net - a.net;
    const byTier = (a, b) => ideaRank(b) - ideaRank(a) || (ideaRank(a) > 1 ? b.under - a.under : b.popular - a.popular);
    const safest = (a, b) => byTier(a, b) || confRank(b) - confRank(a) || b.points - a.points || byDip(a, b);
    const mostHits = (a, b) => ideaRank(b) - ideaRank(a) || b.popular - a.popular || hitRank(b) - hitRank(a) || byDip(a, b);
    return [...out].sort(opts.sort === "hits" ? mostHits : safest).slice(0, opts.limit || 40);
  }
  function fmtK(n) { return n >= 1000 ? (Math.round(n / 100) / 10).toLocaleString("en-US") + "k" : String(Math.round(n)); }

  // ------------------------------------------------------------ fodder (snabba flippar per rating)
  // Golvpriset per rating (de billigaste guldkorten) svänger under dygnet: packsläpp kl 19 trycker
  // ner det, nya SBC:er trycker upp det. Köp nära golvets botten, sälj nära toppen – timmar, inte veckor.
  function fodderBoard(cards, s, opts = {}) {
    const med = a => { const b = a.filter(v => v != null).sort((x, y) => x - y); return b.length ? b[Math.floor((b.length - 1) / 2)] : null; };
    const out = [];
    for (let r = 83; r <= 90; r++) {
      const pool = (cards || []).filter(c => c.rating === r && /^(Rare|Common)$/.test(c.rarity || "") && c.price && (c.hours || 0) >= 6
        && !oddPrice(c, c.price) && !(c.flags || []).length).sort((a, b) => a.price - b.price);
      if (pool.length < 3) { out.push({ rating: r, cards: pool.slice(0, 5), none: true }); continue; }
      const top = pool.slice(0, 3);
      const now = med(top.map(c => c.price)), lo = med(top.map(c => c.p10 ?? c.low)), hi = med(top.map(c => c.p80 ?? c.p90)), mid = med(top.map(c => c.med24 ?? c.p50));
      const buy = roundDown(Math.min(now, lo * 1.02)), sell = roundDown(hi);
      const net = netProfit(buy, sell);
      const pos = hi > lo ? (now - lo) / (hi - lo) : 0.5;
      const ch6 = med(top.map(c => (c.ch || {})["6h"]));
      let signal = "WAIT", why = "the floor is in the middle of its range";
      if (net <= 0 || hi <= lo * 1.04) { signal = "FLAT"; why = "swing too small for a profit after tax"; }
      else if (pos <= 0.25) { signal = "BUY"; why = `the floor is near the 24h low (${fmtK(lo)}–${fmtK(hi)})`; }
      else if (pos >= 0.8) { signal = "SELL"; why = `the floor is near the 24h high (${fmtK(lo)}–${fmtK(hi)}) – sell what you have`; }
      out.push({ rating: r, now, lo, hi, mid, buy, sell, net, pos, ch6, signal, why, cards: pool.slice(0, 5), n: pool.length });
    }
    return out;
  }

  // ------------------------------------------------------------ snipe-filter
  // Räknar fram sökfilter för transfermarknaden (kvalitet/sällsynthet + liga/nation/position/klubb
  // + min/max Köp nu) där nästan allt som dyker upp är lönsamt att köpa.
  // Max Köp nu (X): det högsta du kan betala och ändå få minst bidMinNet på flera kort i filtret.
  // Min Köp nu (Y): strax över de kort i filtret som normalt kostar under X – de skulle annars fylla
  // sökresultaten med listningar som inte är fynd. Mål = kort i filtret som normalt kostar mer än X.
  function qualityOf(c) {
    if (!c.rarity) return null;
    if (!/^(Rare|Common)$/.test(c.rarity)) return "SPECIAL";                // promokort, Icons, Heroes
    if (c.quality) return String(c.quality).toUpperCase();
    if (/^(Rare|Common)$/.test(c.rarity)) return (c.rating || 0) >= 75 ? "GOLD" : (c.rating || 0) >= 65 ? "SILVER" : "BRONZE";
    return "SPECIAL";
  }
  const QUAL_SV = { GOLD: "Gold", SILVER: "Silver", BRONZE: "Bronze", SPECIAL: "Special" };
  const RAR_SV = { Rare: "Rare", Common: "Common" };
  // Förbereder alla kort: marknadspris, kvalitet, om de duger som mål och säljpris.
  function filterPool(cards, s, opts) {
    const now = opts.now || Date.now();
    const maxPrice = s.budget * s.maxPlayerPctStrong / 100;
    const all = [];
    for (const c of cards || []) {
      const live = opts.fbPrices ? liveFor(c, opts.fbPrices, now, s.liveMaxMin, opts.genTs) : null;
      const m = live ? live.price : c.price;
      if (!m) continue;
      const x = { c, m, q: qualityOf(c), known: !!c.rarity };
      const ch = c.ch || {};
      x.target = x.known && !c.holo && (c.hours || 0) >= 12 && !(c.flags || []).length && !c.in_packs && !oddPrice(c, m)
        && (ch["6h"] ?? 0) > -5 && (ch["1h"] ?? 0) >= -2 && (ch["1h"] ?? 0) < 10 && (c.trend == null || c.trend >= -8)
        && m >= 3000 && m <= maxPrice * 1.15;
      if (x.target) {
        const k = snipeCalc(m, c, s);
        x.sell = k && k.sell > m ? k.sell : null;                       // säljpris måste ligga över marknaden
        x.act = Math.max(0.1, Math.min(1, c.liq3 ?? c.liq ?? 0.3));
      }
      all.push(x);
    }
    return { all, maxPrice };
  }
  const FDIM = {
    q: x => x.q, r: x => x.c.rarity, l: x => x.c.league, na: x => x.c.nation, p: x => x.c.pos, c: x => x.c.club,
  };
  // Bästa Min/Max Köp nu för en grupp kort som matchar ett filter.
  function bestWindow(members, pool, s, minHits = 2) {
    const minNet = s.bidMinNet;
    const tg = members.filter(x => x.target && x.sell);
    if (tg.length < minHits) return null;
    let best = null;
    const cands = new Set(tg.map(x => maxBuyFor(x.sell, minNet)).filter(v => v && v <= pool.maxPrice));
    for (const X of cands) {
      // Billigare kort i filtret listas ofta över sitt pris. Min Köp nu läggs minst 20 % över det
      // dyraste av dem, så att de flesta sådana listningar hamnar under spannet.
      const below = members.filter(x => x.m <= X);
      const hiNoise = below.length ? Math.max(...below.map(x => x.m)) : 0;
      const Y = Math.max(roundUp(hiNoise * 1.2 + 1), roundDown(X * 0.6), 2000);
      if (Y >= X) continue;
      const noise = members.filter(x => x.m < Y && x.m * 1.35 >= Y);   // kan dyka upp om de överprisas 20–35 %
      const hits = [];
      let score = 0;
      for (const x of tg) {
        if (x.m <= X) continue;
        const net = netProfit(X, x.sell);
        if (net < minNet) continue;
        const disc = 1 - X / x.m;                                       // hur långt under marknad
        const like = Math.max(0, 1 - disc / 0.15);                      // 0–15 % under är vanligt, mer är sällsynt
        const lo = Math.max(Y, x.m * 0.75);
        const cover = X > lo ? Math.min(1, (X - lo) / Math.max(1, X - x.m * 0.75)) : 0;
        if (like <= 0 || cover <= 0) continue;
        const w = x.act * like * cover;
        score += w * net;
        hits.push({ x, net, disc: +(disc * 100).toFixed(1), w });
      }
      if (hits.length < minHits) continue;
      const unknown = pool.all.filter(x => !x.known && x.m * 1.35 >= Y && x.m <= X).length;
      if (unknown > Math.max(3, hits.length)) continue;                // för många kort vi inte vet typen på
      score *= 1 / (1 + unknown * 0.5 + noise.length * 0.3);
      if (!best || score > best.score) best = { X, Y, hits, score, unknown,
        ignore: noise.sort((a, b) => b.m - a.m).slice(0, 10).map(x => ({ c: x.c, m: x.m })) };
    }
    return best;
  }
  function decorate(f) {
    f.hits.sort((a, b) => b.w * b.net - a.w * a.net);
    const lab = {};
    f.dm.forEach((d, i) => { lab[d] = f.vals[i]; });
    f.fields = [
      lab.q ? ["Quality", QUAL_SV[lab.q] || lab.q] : null,
      lab.r ? ["Rarity", RAR_SV[lab.r] || lab.r] : null,
      lab.p ? ["Position", lab.p] : null,
      lab.na ? ["Nation", lab.na] : null,
      lab.l ? ["League", lab.l] : null,
      lab.c ? ["Club", lab.c] : null,
      ["Min Buy Now", f.Y], ["Max Buy Now", f.X],
    ].filter(Boolean);
    f.avgNet = Math.round(f.hits.reduce((t, h) => t + h.net, 0) / f.hits.length);
    return f;
  }
  // Alla meningsfulla filterkombinationer, rangordnade.
  function snipeFilters(cards, s, opts = {}) {
    const pool = filterPool(cards, s, opts);
    const dims = opts.dims || [
      ["q", "r"], ["q", "r", "l"], ["q", "r", "na"], ["q", "r", "p"], ["q", "r", "c"],
      ["q", "r", "l", "p"], ["q", "r", "na", "p"], ["q", "r", "l", "na"],
      ["q", "l"], ["q", "na"], ["q", "p"], ["q", "l", "p"], ["q", "na", "p"], ["q", "l", "na"],
    ];
    const out = [];
    for (const dm of dims) {
      const groups = new Map();
      for (const x of pool.all) {
        if (!x.known) continue;
        const vals = dm.map(d => FDIM[d](x));
        if (vals.some(v => v == null || v === "")) continue;
        const key = vals.join("|");
        if (!groups.has(key)) groups.set(key, { dm, vals, members: [] });
        groups.get(key).members.push(x);
      }
      for (const g of groups.values()) {
        const best = bestWindow(g.members, pool, s);
        if (best) out.push(Object.assign({ dm: g.dm, vals: g.vals }, best));
      }
    }
    out.sort((a, b) => b.score - a.score);
    const res = [];
    for (const f of out) {
      const ids = f.hits.map(h => h.x.c.id).sort().join(",");
      if (res.some(r => r.ids === ids || (r.X === f.X && f.hits.every(h => r.hits.some(q => q.x.c.id === h.x.c.id))))) continue;
      f.ids = ids;
      res.push(decorate(f));
      if (res.length >= (opts.limit || 20)) break;
    }
    return res;
  }
  // Eget filter: du väljer fälten, radarn räknar Min/Max Köp nu och vilka kort som är fynd.
  function customFilter(cards, s, crit, opts = {}) {
    const pool = filterPool(cards, s, opts);
    const dm = Object.keys(FDIM).filter(d => crit[d]);
    const members = pool.all.filter(x => x.known && dm.every(d => FDIM[d](x) === crit[d]));
    const best = bestWindow(members, pool, s, 1);
    const n = members.length;
    if (!best) return { none: true, members: n, targets: members.filter(x => x.target && x.sell).length };
    return Object.assign(decorate(Object.assign({ dm, vals: dm.map(d => crit[d]) }, best)), { members: n });
  }
  // Värden som finns i datan för varje fält (för rullistorna).
  function filterOptions(cards) {
    const o = { q: new Set(), r: new Set(), l: new Set(), na: new Set(), p: new Set(), c: new Set() };
    for (const c of cards || []) {
      if (!c.rarity) continue;
      const x = { c, q: qualityOf(c) };
      for (const d of Object.keys(o)) { const v = FDIM[d](x); if (v) o[d].add(v); }
    }
    const out = {};
    for (const d of Object.keys(o)) out[d] = [...o[d]].sort((a, b) => String(a).localeCompare(String(b), "en"));
    return out;
  }

  // ------------------------------------------------------------ namn i skärmdump (OCR-text)
  function normName(x) {
    return String(x || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
      .replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
  }
  function similar(a, b) {
    if (a === b) return 1;
    const m = a.length, n = b.length;
    if (Math.abs(m - n) > 3) return 0;
    let prev = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) {
      const cur = [i];
      for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return 1 - prev[n] / Math.max(m, n);
  }
  // Hittar spelarnamn i text (t.ex. från en skärmdump). Flerordsnamn matchas även med OCR-fel,
  // ettordsnamn (Pedri, Gabriel) bara exakt och minst 5 tecken. Rating efter namnet väljer version.
  function findNamesInText(text, cards, nameOf) {
    const name = nameOf || (c => c.name);
    const idx = new Map();
    for (const c of cards || []) {
      const n = normName(name(c));
      if (!n || n.length < 4 || /^card \d/.test(n)) continue;
      if (!idx.has(n)) idx.set(n, []);
      idx.get(n).push(c);
    }
    const multi = [...idx.keys()].filter(k => k.includes(" "));
    const found = new Map();
    for (const line of String(text || "").split(/\n/)) {
      const w = normName(line).split(" ").filter(Boolean);
      for (let i = 0; i < w.length; i++) {
        for (let len = 4; len >= 1; len--) {
          if (i + len > w.length) continue;
          const g = w.slice(i, i + len).join(" ");
          let key = null;
          if (idx.has(g) && (len > 1 || g.length >= 5)) key = g;
          else if (len > 1 && g.length >= 8) {
            let best = 0;
            for (const k of multi) {
              if (Math.abs(k.length - g.length) > 2 || k[0] !== g[0]) continue;
              const sc = similar(k, g);
              if (sc > best) { best = sc; key = sc >= 0.85 ? k : key; }
            }
            if (best < 0.85) key = null;
          }
          if (!key) continue;
          const next = Number(w[i + len]);
          const rating = next >= 40 && next <= 99 ? next : null;
          const prevHit = found.get(key);
          if (!prevHit || (!prevHit.rating && rating)) found.set(key, { key, text: g, rating, cards: idx.get(key) });
          i += len - 1;
          break;
        }
      }
    }
    return [...found.values()].map(f => {
      const vs = f.cards.slice().sort((a, b) => (a.price || 0) - (b.price || 0));
      const pick = (f.rating && vs.find(c => c.rating === f.rating)) || vs[0];
      return Object.assign(f, { versions: vs, pick });
    });
  }

  // ------------------------------------------------------------ dagsplan
  // Svensk tid: veckodag (0=sön) och timme.
  function swedishTime(ms) {
    const parts = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false })
      .formatToParts(new Date(ms));
    const get = t => (parts.find(p => p.type === t) || {}).value;
    const wd = ["sön", "mån", "tis", "ons", "tors", "fre", "lör"].indexOf(String(get("weekday")).replace(".", ""));
    return { wd, h: Number(get("hour")) % 24, m: Number(get("minute")) };
  }
  function nextEvent(events, now) {
    return (events || []).map(e => Object.assign({}, e, { ts: Date.parse(e.at) }))
      .filter(e => e.ts > now).sort((a, b) => a.ts - b.ts)[0] || null;
  }
  function dayPlan(now, events) {
    const { wd, h } = swedishTime(now);
    const ev = nextEvent(events, now);
    const hoursTo = ev ? (ev.ts - now) / 3600000 : Infinity;
    let mode = "NEUTRAL", title = "", tasks = [];
    if (wd === 1) { mode = "BUY"; title = "Monday – buying day after the weekend’s Champs rewards";
      tasks = ["Check FUT.GG Momentum 6h/12h for drops (verify the graph)", "Bid list: place bids that end late this evening or overnight", "Snipe with \"max Buy Now\""]; }
    else if (wd === 2) { mode = "CALM"; title = "Tuesday – calm day";
      tasks = ["Snipe from the Bid list", "Champions League night: fewer bidders – check open bids on special cards", "Relist what did not sell"]; }
    else if (wd === 3) { mode = h < 12 ? "SELL" : "BUY"; title = h < 12 ? "Wednesday morning – sell expensive cards before lunch" : "Wednesday – buy ahead of Thursday";
      tasks = h < 12 ? ["Sell more expensive cards before prices peak around midday", "Keep coins ready"] : ["19:00 Swedish time: check if new packs push prices down", "Bid after 20:00", "Buy cards that are not in packs ahead of Thursday"]; }
    else if (wd === 4) { mode = h < 12 ? "BUY" : "SELL"; title = h < 12 ? "Thursday 08:00–12:00 Swedish time – the best buying chance of the week (Rivals dump)" : "Thursday evening – selling evening";
      tasks = h < 12 ? ["Mass bid from the Bid list from about 09:00", "Gold cards dip one hour after the rewards", "TOTW cards often hit their low around 11:00–12:00"] : ["List everything you bought today", "Sell meta cards and Icons this evening"]; }
    else if (wd === 5) { mode = h < 19 ? "SELL" : "BUY"; title = h < 19 ? "Friday – sell before the content at 19:00 Swedish time" : "Friday evening – buy the dip after the pack release";
      tasks = h < 19 ? ["Sell or lower the price of what you hold", "Have coins ready for the evening"] : ["Bid one hour after the pack release (about 20:00 Swedish time)", "Promo cards may hit their low late tonight"]; }
    else if (wd === 6) { mode = h < 15 ? "SELL" : "BUY"; title = h < 15 ? "Saturday morning – sell at the peak (about 12:00–14:00 Swedish time)" : "Saturday evening – buy the evening dip";
      tasks = h < 15 ? ["Sell during the morning rise"] : ["Buy gold cards and promo cards in the evening selling wave"]; }
    else { mode = "CALM"; title = "Sunday – lazy list and watch for dips";
      tasks = ["Relist what did not sell", "Watch for Hero/Icon dips when people sell for new SBCs"]; }
    const warn = ev && hoursTo <= 24 ? `New content: ${ev.label} in ${Math.max(0, Math.round(hoursTo))} h – prices may fall, preferably sell what you hold before then.` : null;
    if (warn) mode = "SELL";
    return { mode, title, tasks, warn, nextEvent: ev, hoursToEvent: hoursTo };
  }

  // ------------------------------------------------------------ exit-varningar för positioner
  // level: SÄLJ (gör något nu) | VARNING | HÅLL
  const SELL_WITHIN_H = 3;   // kort från Köpförslag ska vara sålda inom så här många timmar
  // Släppet som gör att kortet ska säljas nu. Kort du köpt så sent att släppet redan var nära köptes med flit.
  const SELL_BEFORE_RELEASE_MS = 3 * 3600000;
  function releaseToSellBefore(p, events, now) {
    const ev = nextEvent(events, now);
    return ev && ev.ts - now <= SELL_BEFORE_RELEASE_MS && p.buyTs <= ev.ts - SELL_BEFORE_RELEASE_MS ? ev : null;
  }
  function positionStatus(p, card, events, regimeState, now) {
    if (p.sellPrice) return null;
    if (p.strategy === "pass") return passStatus(p, card ? card.price : null, events, regimeState, now);
    const out = [];
    const price = card ? card.price : null;
    const exit = p.exitPrice || roundDown(p.buyPrice * 0.93);
    if (price && p.targetSell && price >= p.targetSell) out.push(["SELL", `Target price reached (${price} ≥ ${p.targetSell}) – list/sell now`]);
    if (price && price <= exit) out.push(["SELL", `Below the exit level ${exit} – sell to limit the loss (${netProfit(p.buyPrice, price) * p.qty} if you sell now)`]);
    const ch = (card && card.ch) || {};
    if ((ch["1h"] ?? 0) <= -3 || (ch["6h"] ?? 0) <= -6) out.push(["WARNING", `Falling: ${ch["1h"] ?? "–"}% 1h, ${ch["6h"] ?? "–"}% 6h`]);
    const ev = releaseToSellBefore(p, events, now);
    if (ev) out.push(["SELL", `${ev.label} releases in ${Math.max(0, Math.round((ev.ts - now) / 60000))} min – sell or lower the price`]);
    if (regimeState === "MARKET CRASH") out.push(["WARNING", "Market crash – consider selling"]);
    if (price && p.strategy === "idea" && now - p.buyTs >= SELL_WITHIN_H * 3600000 && !out.length) {
      const zero = roundUp(p.buyPrice / 0.95);
      out.push(["WARNING", price >= zero ? `Not sold in ${SELL_WITHIN_H} h – lower to ${price}` : `Not sold in ${SELL_WITHIN_H} h – lower to ${zero} (breaks even)`]);
    }
    if (!card) out.push(["WARNING", "No current price for the card"]);
    if (!out.length) return { level: "HOLD", reasons: ["Nothing to do – leave it listed"] };
    const level = out.some(x => x[0] === "SELL") ? "SELL" : "WARNING";
    return { level, reasons: out.map(x => x[1]) };
  }

  // ------------------------------------------------------------ Pass: köp i 1–2 h, kortet sålt inom ca 3 h
  // Samma priser som på FUT.GG. Kortet ligger på listpriset i 3 h och sänks sedan till lägsta
  // priset, men inte under det det går jämnt ut på. Efter 12 h säljs det ändå. Omspelat på prishistoriken
  // 22–29 dec 2026 (pass på 2 h, högst 3 av samma kort): +62k per pass senaste 48 h och +13k över hela veckan.
  // Att sälja när priset fallit 5 % under köppriset gav −7k och +5k, så passkort har inget sådant larm.
  const PASS_COPIES = 3, PASS_ROWS = 12, PASS_HARD_H = 12, PASS_SOLD_H = 12, HOUR = 3600000;
  const SEEN_MAX_H = 2;   // så länge gäller beskedet från ett kort du öppnat på FUT.GG

  // Det som sparas när du öppnar ett kort på FUT.GG: r = beskedet, sa = försäljningarna. null = sidan gav inget eget
  // underlag, varken graf eller försäljningar, och då skulle radarns egna priser bara bekräfta sig själva.
  const MIN_PAGE_SALES = 5, MIN_CEILING_SALES = 20;
  // Högsta nivån kortet faktiskt säljs på, när sidan visar tillräckligt många Köp nu-sälj.
  const sellCeiling = sa => (sa && sa.bin && sa.bin.length >= MIN_CEILING_SALES ? sa.ceiling : undefined);
  // salesAt: när försäljningarna lästes, om sidan stått öppen sedan dess.
  // pricedAt: samma sak för säljen bakom priserna, som kan komma från FUTBIN.
  function pageRecord(r, sa, now, salesAt = now, pricedAt = salesAt) {
    const hasSales = !!sa && sa.count >= MIN_PAGE_SALES;
    const hasVerdict = !!r && !!r.sell && (hasSales || /gra(f|ph)|försälj|sales/.test(r.basis || ""));
    if (!hasSales && !hasVerdict) return null;
    return { ts: now,
      ...(hasVerdict ? { verdict: r.verdict, buyMax: r.buyMax, sell: r.sell, net: r.net, roi: r.roi, basis: r.basis, reason: r.reason, price: r.current ?? null, tier: r.plan ? r.plan.tier : null, sales: salesPriced(r), pricedTs: pricedAt } : {}),
      ...(hasSales ? { ...salesFields(sa, salesAt), ceiling: sellCeiling(sa) ?? null } : {}) };
  }
  // Priserna i beskedet är räknade på försäljningarna, med eller utan plan från radarn.
  const salesPriced = r => (r.plan ? !!r.plan.sales : /försälj|sales/.test(r.basis || ""));
  const salesFields = (sa, now) => ({ salesTs: now, sph: sa.perHour, salesMedian: sa.median, salesCount: sa.count, soldHours: sa.hours, bin: sa.bin });

  // FUTBIN visar även auktioner som inte såldes, och holo-kortet har en egen sida. Då går det att räkna ut hur stor andel
  // som säljs för ett visst pris: sälj för priset eller mer, mot osålda som låg ute för priset eller mindre.
  // Listpriset sänks till den högsta nivå där minst 70 % såldes, samma andel som bakom peak3h. 0 = ingen nivå klarar det,
  // och då försvinner kortet. Regeln är inte omspelad: historiken saknar försäljningar.
  const SALES_WINDOW_MIN = 180, SALES_SHARE = 0.7, PAGE_MAX_H = 12;
  function soldShare(bin, unsold, sell) {
    const sold = bin.filter(p => p >= sell).length, left = unsold.filter(p => p <= sell).length;
    return sold + left >= MIN_PAGE_SALES ? sold / (sold + left) : null;
  }
  function soldLevel(bin, unsold) {
    const sells = p => { const share = soldShare(bin, unsold, p); return share == null ? !unsold.some(u => u <= p) : share >= SALES_SHARE; };
    return Math.max(0, ...bin.filter(sells));
  }
  // rows = P.readSales, analyse = FutEdge.analyseSales. null = för få auktioner för att säga något.
  function futbinSales(rows, analyse, now) {
    const recent = rows.filter(r => r.minutesAgo <= SALES_WINDOW_MIN);
    if (recent.length < MIN_PAGE_SALES) return null;
    const minutes = Math.min(SALES_WINDOW_MIN, Math.max(...rows.map(r => r.minutesAgo)));
    const sa = analyse(recent.filter(r => r.price), minutes) || { perHour: 0, median: null, count: 0, prices: [], hours: Math.max(minutes, 1) / 60, bin: [], ceiling: 0 };
    const unsold = recent.filter(r => !r.price).map(r => r.listed);
    return { ...salesFields(sa, now), unsold, ceiling: Math.min(soldLevel(sa.bin, unsold), sa.ceiling), salesSrc: "FUTBIN" };
  }
  // Lägger försäljningarna från FUTBIN på korten du öppnat där. De gäller i 2 h även om du öppnar kortet på FUT.GG efteråt,
  // för där syns inte de osålda. Har FUT.GG nyare försäljningar gäller det lägsta av de två taken, och träffarna räknas på de nyare.
  function withFutbinSales(pages, sales, now) {
    const old = pages || {};
    const merge = (gg, r) => {
      const newer = gg && gg.bin && salesTime(gg) >= r.salesTs ? gg : null;
      return { ...(gg && now - gg.ts < PAGE_MAX_H * HOUR ? gg : { ts: r.salesTs, ...(gg && gg.fails && { fails: gg.fails, failsTs: gg.failsTs }), ...(gg && gg.bids && { bids: gg.bids, bidsTs: gg.bidsTs }), ...(gg && gg.auctions && { auctions: gg.auctions, auctionsTs: gg.auctionsTs }) }), ...r,
        ...(newer && { salesTs: salesTime(newer), sph: newer.sph, salesMedian: newer.salesMedian, salesCount: newer.salesCount, bin: newer.bin, soldHours: newer.soldHours, unsold: null }),
        ceiling: Math.min(r.ceiling, (newer && newer.ceiling) || Infinity) };
    };
    const fresh = Object.entries(sales || {}).filter(([, r]) => freshSales(r, now));
    return { ...old, ...Object.fromEntries(fresh.map(([id, r]) => [id, merge(old[id], r)])) };
  }
  // Säljtaket på FUT.GG-sidan: sidans egna försäljningar (sa), och kortets från FUTBIN (fb) om de är färska.
  const pageCap = (sa, fb, now) => Math.min(sellCeiling(sa) ?? Infinity, fb && freshSales(fb, now) ? fb.ceiling : Infinity);
  // När säljen bakom priserna i beskedet lästes. FUTBIN kan ha nyare sälj än sidan priserna räknades på, och tvärtom.
  const pricedTime = pv => pv.pricedTs ?? salesTime(pv);
  const salesTime = pv => (pv ? pv.salesTs ?? pv.ts : 0);   // äldre sparade kort saknar salesTs
  // Det som lästs på kortets sida om försäljningarna är färska, annars null.
  const freshSales = (pv, now) => (now - salesTime(pv) < SEEN_MAX_H * HOUR ? pv : null);
  // Det listan visar om priserna: Köp nu-sälj per timme för köpgränsen eller mindre (hits) och för listpriset eller mer,
  // och andelen som säljs för listpriset (bara från FUTBIN).
  const soldAt = (page, sell, buyMax) => ({ hits: hitsPerHour(page, buyMax), listSold: binPerHour(page, p => p >= sell), listShare: page && page.unsold ? soldShare(page.bin, page.unsold, sell) : null });

  // Beskedet från FUT.GG-sidan om det är färskt, annars null.
  const freshPage = (pv, now) => (pv && now - pv.ts < SEEN_MAX_H * HOUR ? pv : null);
  function seenVerdict(pv, now) {
    const page = freshPage(pv, now);
    return page && page.verdict && page.buyMax && !(page.sales && now - pricedTime(page) >= SEEN_MAX_H * HOUR) ? page : null;
  }
  // Priset på sidan gäller tills radarn har ett nyare. Prisfilen kan visa en billig listning som redan är såld.
  const seenPrice = (seen, c, price, genTs) => (seen.price && seen.ts > (priceTs(c, genTs) || 0) ? seen.price : price);
  // BEVAKA räknas som köp när priset sjunkit till köpgränsen, om det bara var priset som var för högt på sidan.
  // Är priserna räknade på riktiga sälj (sales) gäller samma krav som i snipeIdea.
  const seenWait = (seen, c, now) => (seen.sales ? notYet(c, seen.sell, pricedTime(seen), now) : null);
  const seenBuyNow = (seen, price, c, now) => price <= seen.buyMax && !seenWait(seen, c, now) && (seen.verdict === "KOP" || (seen.verdict === "BEVAKA" && seen.price > seen.buyMax));

  // Så länge kortet får ligga innan priset sänks. Metoderna i methods.js sparar en egen tid (holdH).
  const holdHours = p => p.holdH ?? SELL_WITHIN_H;
  // lowerTo: priset kortet ska sänkas till nu. Saknas när listningen ska ligga kvar.
  function passStatus(p, price, events, regimeState, now) {
    const within = holdHours(p), hard = Math.max(PASS_HARD_H, within);
    const hours = (now - p.buyTs) / HOUR, ev = releaseToSellBefore(p, events, now), late = hours >= within;
    const hold = { level: "HOLD", reasons: ["Nothing to do – leave it listed"] };
    if (!price) return late ? { level: "WARNING", reasons: ["No current price for the card"] } : hold;
    const lower = (level, why, to) => (to < p.targetSell ? { level, reasons: [`${why} – lower to ${to}`], lowerTo: to } : hold);
    if (ev) return lower("SELL", `${ev.label} releases in ${Math.round((ev.ts - now) / 60000)} min`, price);
    if (hours >= hard) return lower("SELL", `Not sold in ${hard} h`, price);
    const even = Math.max(price, breakEven(p.buyPrice));
    if (regimeState === "MARKET CRASH") return lower("WARNING", "Market crash", even);
    return late ? lower("WARNING", `Not sold in ${within} h`, even) : hold;
  }

  // Väntande kort visas bara när köpgränsen är rimlig att nå. Prishistorik 27–29 dec 2026, andel som nådde gränsen
  // inom en timme: 34 % vid högst 3 % avstånd, 23 % vid 4–5 %, 7 % vid 8–11 %. Med högst 5 % och minst en mätning
  // vid gränsen senaste 6 h: 36 %. Har du öppnat kortet krävs också minst 6 Köp nu-sälj i timmen för köpgränsen eller
  // mindre, alltså ett var tionde minut. Gränsen var 3 med buden inräknade, och då gav sökningarna nästan inga träffar.
  // Den är inte testad på historiken, som saknar försäljningar.
  const PASS_MAX_GAP = 5, MIN_HITS = 6;
  const gapTo = (buyMax, m) => +Math.max(0, (1 - buyMax / m) * 100).toFixed(1);
  // Köp nu-sälj per timme som uppfyller test(pris), utan buden: bara de priserna går att få med en Köp nu-sökning.
  const binPerHour = (pv, test) => (pv && pv.bin && pv.soldHours ? pv.bin.filter(test).length / pv.soldHours : null);
  const hitsPerHour = (pv, buyMax) => binPerHour(pv, p => p <= buyMax);
  function unreachable(r, pv, now) {
    if (r.buyNow) return null;
    const hits = hitsPerHour(freshSales(pv, now), r.buyMax), limit = kr(r.buyMax);
    if (r.gap > PASS_MAX_GAP) return `the price ${kr(r.m)} is too far above the buy limit ${limit}`;
    if (r.dip === 0 && r.m > r.buyMax) return `has not been down to the buy limit ${limit} in the last 6 hours`;
    return hits == null || hits >= MIN_HITS ? null : `too few Buy Now sales at ${limit} or less`;
  }
  const kr = n => n.toLocaleString("en-US");
  const cardCount = n => `${n} ${n === 1 ? "card" : "cards"}`;

  // Köpraden med priserna från FUT.GG-sidan när du nyss öppnat kortet. null = köp inte.
  function passRow(r, pv, s, now, genTs) {
    const saved = seenVerdict(pv, now);
    // Priserna för en snipa följer priset nu, så de sparade gäller bara tills radarn har ett nyare.
    // Priser räknade på sälj gäller inte när nyare sälj har lästs på FUTBIN.
    const seen = saved && ((saved.tier === "snipe" && saved.ts <= (priceTs(r.c, genTs) || 0)) || (saved.sales && salesTime(saved) > saved.ts)) ? null : saved;
    if (!seen) {
      const buyNow = r.buyNow && steadyPrice(r.c, r.m) <= r.buyMax;
      return { ...r, buyNow, buyMax: buyNow ? marketLimit(r.c, r.m) : r.buyMax };
    }
    const m = seenPrice(seen, r.c, r.m, genTs), buyNow = seenBuyNow(seen, m, r.c, now), net = netProfit(buyNow ? m : seen.buyMax, seen.sell);
    if (seen.verdict === "AVSTA" || net < s.bidMinNet) return null;
    return { ...r, m, buyMax: seen.buyMax, sell: seen.sell, net, buyNow, wait: m <= seen.buyMax ? seenWait(seen, r.c, now) : null, dip: dipShare(r.c, seen.buyMax, 1),
      gap: gapTo(seen.buyMax, m) };
  }

  // Sänker listpriset, och köpgränsen med det, till nivån kortet säljs på enligt FUTBIN. null = ger inte tillräckligt netto då.
  function capRow(r, page, s) {
    const cap = page && page.salesSrc === "FUTBIN" ? page.ceiling : null;
    if (!r || cap == null || r.sell <= cap) return r;
    const sell = roundDown(cap), buyMax = Math.min(r.buyMax, maxBuyFor(sell, s.bidMinNet)), buyNow = r.buyNow && steadyPrice(r.c, r.m) <= buyMax;
    if (!buyMax) return null;
    return { ...r, sell, buyMax, buyNow, net: netProfit(buyNow ? r.m : buyMax, sell), dip: dipShare(r.c, buyMax, 1), gap: gapTo(buyMax, r.m) };
  }

  // Köpförslaget som rad i Pass: { row }, eller { why } när kortet inte ska vara med.
  function passStep(r, pv, s, now, genTs) {
    const seen = seenVerdict(pv, now), page = freshSales(pv, now);
    if (seen && seen.verdict === "AVSTA") return { why: "the FUT.GG page advises against it" };
    if (r.conf === "LOW") return { why: "uncertain card" };
    const priced = passRow(r, pv, s, now, genTs), row = capRow(priced, page, s);
    if (!row) return { why: priced ? "sells for too little on FUTBIN" : "profit too small" };
    const why = unreachable(row, pv, now);
    return why ? { why } : { row: { ...row, ...soldAt(page, row.sell, row.buyMax) } };
  }

  // Beskedet på kortets sida på FUT.GG (r från FutEdge.verdict) med samma krav som i listan: ett pris som nästan aldrig nås, eller
  // ett kort radarn varnar för, är inget att vänta på. Omspelat 27–29 dec 2026 nåddes sådana gränser inom en timme i 8–14 % av
  // fallen, mot ca 30 % för snipan. Snipa och Lazy är redan prövade i pagePlan.
  // page: försäljningarna på sidan, eller från FUTBIN när de är färska. Saknar sidan pris gäller radarns.
  // salesAt: när sidans egna försäljningar lästes.
  function pageVerdict(r, c, page, risk, now, salesAt = salesTime(page)) {
    const wait = r.verdict !== "KOP" ? null : r.plan ? r.plan.wait : salesPriced(r) ? notYet(c, r.sell, salesAt, now) : null;
    if (wait) return { ...r, verdict: "BEVAKA", reason: wait };
    if (r.verdict !== "BEVAKA" || (r.plan && /^(snipe|lazy)$/.test(r.plan.tier))) return r;
    const m = r.current || (c ? c.price : null), limit = r.buyMax;
    // Sidans graf väger upp en låg säkerhetspoäng, precis som i ideaFor.
    const warning = LOW_POINTS.test(risk || "") && /gra(f|ph)/.test(r.basis || "") ? null : risk;
    const why = warning || (m && m > limit ? unreachable({ m, buyMax: limit, gap: gapTo(limit, m), dip: c ? dipShare(c, limit, 1) : null }, page, now) : null);
    return why ? { ...r, verdict: "AVSTA", reason: `Not a buy: ${why}.` } : r;
  }

  // Varför inget ska köpas just nu, annars null. Ett släpp är bara en varning, se releaseWarning.
  function pauseReason(opts) {
    return opts.stale ? "data is too old" : RESTLESS.includes(opts.regime) ? "unsettled market" : null;
  }
  const openCopies = (positions, id) => (positions || []).filter(p => p.strategy === "pass" && !p.sellPrice && String(p.eaId) === String(id))
    .reduce((sum, p) => sum + p.qty, 0);

  // Allt fliken Pass visar: kort att köpa, kort som ligger ute (de som ska sänkas först) och vad du sålt.
  function passView(cards, s, positions, opts = {}) {
    const now = opts.now || Date.now(), byId = new Map((cards || []).map(c => [String(c.id), c]));
    const mine = (positions || []).filter(p => p.strategy === "pass"), pages = opts.pageVerdicts || {};
    const urgency = { SELL: 2, WARNING: 1, HOLD: 0 };
    const open = mine.filter(p => !p.sellPrice)
      .map(p => ({ p, hoursLeft: holdHours(p) - (now - p.buyTs) / HOUR, ...positionStatus(p, byId.get(String(p.eaId)), opts.events, opts.regime, now) }))
      .sort((a, b) => urgency[b.level] - urgency[a.level] || a.p.buyTs - b.p.buyTs);
    const sold = mine.filter(p => p.sellPrice && now - p.sellTs <= PASS_SOLD_H * HOUR);
    const paused = pauseReason(opts), copies = id => openCopies(positions, id);
    const tiers = paused ? [] : buyIdeas(cards, s, { ...opts, now, planOnly: true, limit: Infinity })
      .map(r => passStep(r, pages[r.c.id], s, now, opts.genTs).row).filter(Boolean);
    const inTiers = new Set(tiers.map(r => r.c.id)), snipe = c => (lazyIdea(c, s, opts, now) ? null : snipeIdea(c, s, opts, now));
    const others = paused ? [] : (cards || []).filter(c => !inTiers.has(c.id)).map(snipe).filter(Boolean);
    const buys = [...tiers.map(r => orSnipe(r, () => snipe(r.c))), ...others]
      .filter(r => copies(r.c.id) < PASS_COPIES)
      .map(r => ({ ...r, have: copies(r.c.id) }))
      .sort((a, b) => b.buyNow - a.buyNow || (a.buyNow ? 0 : a.gap - b.gap || (b.dip ?? 0) - (a.dip ?? 0)))
      .slice(0, PASS_ROWS);
    return { paused, buys, open, sold: sold.reduce((sum, p) => sum + p.qty, 0), net: sold.reduce((sum, p) => sum + tradeNet(p), 0) };
  }

  // Radarns varning utifrån prishistoriken, utan budgetgräns och utan beskedet från FUT.GG-sidan (annars skulle det
  // bekräfta sig självt). sph = sålda/h på sidan du öppnat, med samma gräns som i ideaFor. risk = null: ingen varning.
  const MIN_SPH = 6, LOW_POINTS = /confidence points$/;
  const RISKS = ["unusual price", "big price drop", "in packs", "crashing", "starting to fall", "spiking", "downtrend", "falling", "choppy graph", "unsettled market"];
  function radarRisk(c, s, opts, sph) {
    const now = opts.now || Date.now(), sales = sph == null ? null : { [c.id]: { ts: now, sph } };
    const { idea, skip } = ideaFor(c, { ...s, budget: Infinity }, { ...opts, now, pageVerdicts: sales, pop: null });
    const risk = RISKS.includes(skip) ? skip : idea && idea.conf === "LOW" ? `only ${idea.points} of 6 confidence points` : null;
    return { idea, risk: risk || (sph != null && sph < MIN_SPH ? "rarely sells" : null) };
  }

  // Ett enda besked för ett kort, med samma rad som i Lazy eller Pass, annars Köpförslag. Används på FUTBIN och FUT.GG.
  // Finns kortet i både Lazy och Pass gäller raden i Lazy. Ligger priset över köpgränsen gäller snipeIdea, så då kan
  // fliken Köpförslag visa en annan gräns (dygnslägsta eller 6 % under).
  // KOP = går att köpa nu, BEVAKA = vänta på köpgränsen, AVSTA = kortet är inget köpläge.
  function cardAdvice(c, s, positions, opts = {}) {
    const now = opts.now || Date.now(), live = liveFor(c, opts.fbPrices, now, s.liveMaxMin, opts.genTs);
    const no = why => ({ verdict: "AVSTA", price: live ? live.price : c.price, reason: `Not a buy: ${why}.` });
    const { paused, buys: [lazy] } = lazyList([c], s, positions, { ...opts, now });
    if (paused) return no(paused);
    if (openCopies(positions, c.id) >= PASS_COPIES) return no(`you already have ${PASS_COPIES} of this card`);
    const { idea, skip } = lazy ? {} : ideaFor(c, s, { ...opts, now });
    const step = lazy ? { row: lazy } : skip ? { why: skip } : passStep(idea, (opts.pageVerdicts || {})[c.id], s, now, opts.genTs);
    const row = lazy || orSnipe(step.row, () => snipeIdea(c, s, opts, now));
    if (!row) return no(step.why);
    const { m, buyMax, sell, hits, listSold, listShare } = row, limit = kr(buyMax), risk = lazy ? lazy.risk : null;
    const reason = risk ? `The price is right, but the card is uncertain: ${risk}.` : row.buyNow ? `Buy at ${limit} or less and list right away.`
      : row.wait ? row.wait
      : row.tier === "snipe" && m > buyMax ? `Snipe: search at ${limit} or less, ${kr(m - buyMax)} below the price now.`
      : m > buyMax ? `The price ${kr(m)} is too high. Only buy if someone lists at ${limit} or less.`
      : `Only one cheap listing, and it may already be sold. Search at ${limit} or less for a few minutes.`;
    return { verdict: row.buyNow && !risk ? "KOP" : "BEVAKA", price: m, buyMax, sell, net: netProfit(buyMax, sell), hits, listSold, listShare, reason, risk, wait: row.wait || null,
      from: lazy ? "Lazy" : row.tier ? "Session" : "Buy ideas" };
  }

  // Det sparade i Chrome som beskeden bygger på, och hur det blir underlag till cardAdvice och topFlips. d = cards.json.
  const SAVED = { settings: {}, positions: [], futbinPrices: {}, futbinSales: {}, pageVerdicts: {}, futbinPopular: null, futbinMarket: null };
  function adviceInput(d, saved, now) {
    const s = withDefaults(saved.settings);
    return { s, positions: saved.positions, opts: { now, fbPrices: saved.futbinPrices, pop: saved.futbinPopular, genTs: d.generated_at, events: d.events,
      window: d.window, regime: marketState(d.regime, saved.futbinMarket, s, now).state, m24: d.regime ? d.regime.m24 : null, stale: (now / 1000 - d.last_snapshot) / 60 > s.staleMinutes,
      pageVerdicts: withFutbinSales(saved.pageVerdicts, saved.futbinSales, now) } };
  }

  // Listan på FUT.GG: de bästa korten ur Lazy och Pass, bara sådana som säljs ofta och utan varning. Köpbara nu först, sedan de som säljs oftast.
  // Omspelat 27–29 dec 2026 med fem kort per lista: 1 400–1 600 netto per köp och 17 % förluster. Med alla kort i listorna
  // (v0.12.17): 300–1 200 och 29–34 %. Ordningen betyder mindre, slumpvis ordning bland korten som säljs ofta låg nära.
  const FLIP_ROWS = 5;
  function topFlips(cards, s, positions, opts = {}) {
    const now = opts.now || Date.now(), paused = pauseReason(opts);
    const pages = opts.pageVerdicts || {}, listed = a => !a.risk && (a.from === "Lazy" || a.from === "Session");
    const all = paused ? [] : (cards || []).filter(c => sellsOften(c) || knownSales(pages[c.id], now))
      .map(c => ({ c, ...cardAdvice(c, s, positions, { ...opts, now }) }));
    const buys = all.filter(listed).sort((a, b) => (b.verdict === "KOP") - (a.verdict === "KOP") || b.c.liq - a.c.liq).slice(0, FLIP_ROWS);
    // Kort som försvann ur listan när du öppnade dem, för att de riktiga säljen inte räckte.
    const dropped = all.filter(a => freshSales(pages[a.c.id], now) && !listed(a) && listed(cardAdvice(a.c, s, positions, { ...opts, now, pageVerdicts: null }))).length;
    return { paused, buys, dropped, warning: releaseWarning(opts, now) };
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
  const futbinSalesUrl = futbinId => `https://www.futbin.com/27/sales/${futbinId}/-?platform=ps`;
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
    cardCount, exposure, capital, maxQty, stats, bidList, markupFor, snipeCalc, liveFor, priceTs, topTrending, findNamesInText, normName, lazyList, lazyPlan, pagePlan, salesCap, oddPrice, buyIdeas, ideaFor, dipShare, tierPlan, isPopular, ideaRank, releaseWarning, fodderBoard, snipeFilters, customFilter, filterOptions, qualityOf, QUAL_SV, RAR_SV, swedishTime, nextEvent, dayPlan, positionStatus, pageRecord, futbinSales, withFutbinSales, soldShare, pageCap, sellCeiling, seenVerdict, seenPrice, seenBuyNow, seenWait, hitsPerHour, pageVerdict, passView, pauseReason, openCopies, steadyPrice, marketLimit, soldAt, MIN_HITS, cardAdvice, radarRisk, snipeRisk, topFlips, SAVED, adviceInput, withLivePrices, liveOrNull, freshSales, marketState, tradeNet, priceRange, suggestions,
    parseCoins, parseAgoMin, eaIdFromImg, futbinSalesUrl,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Radar = api;
})(typeof self !== "undefined" ? self : this);
