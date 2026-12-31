// Tre sätt att handla från EnaffCoins video (31 dec 2026), vid sidan av Lazy och Pass i lib.js:
// många billiga kort med liten vinst (volume), dyra kort som dippat (dip) och maxbud på dyra kort (bid).
//
// Omspelat på prishistoriken 24–30 dec 2026. Listan gjordes var tredje timme, köp på nästa mätning, sålt först när lägsta
// priset nådde listpriset, annars sålt till lägsta priset efter 24 h. Pauserna nedan var på:
//   volume: köpgränsen höjdes efteråt för att korten ska gå att få, se volumeIdea
//   dip:    8 köp, alla sålda, ca +10 000 per köp. Med svagare trendkrav (−6 %) 13 köp och 15 % förluster
//   bid:    144 bud (kort upp till 8 miljoner, samma kort högst en gång per 12 h), 99 % sålda, ca 2 % vinst OM budet vinner. Hur ofta det vinner: se bidIdea
// Det är få köp från en enda julvecka, och reglerna valdes på samma data. Räkna med sämre utfall framåt.
// När marknaden fallit senaste dygnet förlorade dipparna 14 000–22 000 per köp, därav MIN_MARKET_24H.
(function (root) {
  "use strict";
  const R = typeof module !== "undefined" && module.exports ? require("./lib.js") : root.Radar;
  const HOLD_H = 24, MIN_HOURS = 12, MAX_VOL = 8, CRASH_6H = -16, RUSH_1H = 8, MIN_MARKET_24H = -1;
  const VOLUME = { min: 10000, max: 30000, liq: 0.4, trend: -6, sellCap: 1.1, net: 500, hits: 24, minHits: 5, rows: 15, copies: 5 };
  const DIP = { min: 200000, max: 1000000, liq: 0.3, trend: -3, under: 0.05, roi: 0.01, rows: 10, budgetShare: 0.25 };
  const BID = { min: 500000, trend: -6, roi: 0.02, maxUnder: 0.08, rows: 15, minWon: 3, wonMs: 12 * 3600000, endsMin: 5 };
  const FROM = { volume: "Lazy, många billiga", dip: "Dyra dippar", bid: "Bud" };

  // Varför inget ska köpas, annars null. opts.m24: hur mycket marknaden rört sig senaste dygnet, i procent.
  const pauseReason = (opts, now) => R.pauseReason(opts, now) || (opts.m24 == null ? "okänd marknad" : opts.m24 < MIN_MARKET_24H ? "marknaden faller" : null);

  // Kortets sida avråder av ett skäl som gäller även här. Liten vinst och fel pris gör det inte, för priserna är egna.
  // Dyra kort säljs alltid sällan.
  const OWN_PRICES = ["Marginal", "Läge", "FUTBIN"], RARE = ["Säljer", "Konkurrens"];
  const FAILS_MS = 2 * 3600000;
  const blocked = (fails, price) => fails.some(f => !OWN_PRICES.includes(f) && !(price >= DIP.min && RARE.includes(f)));

  // Kortets namn, pris nu och säljtak, eller null när kortet inte ska köpas.
  function tradable(c, s, opts, now) {
    const name = opts.nameOf ? opts.nameOf(c) : c.name, ch = c.ch || {};
    if (!name || /^Kort #/.test(name) || !c.price || !c.med3 || !c.med24 || !c.peak3h || (c.hours || 0) < MIN_HOURS) return null;
    if ((c.flags || []).length || c.holo || c.in_packs || (c.vol ?? 0) > MAX_VOL) return null;
    if ((ch["6h"] ?? 0) <= CRASH_6H || (ch["1h"] ?? 0) >= RUSH_1H) return null;
    const pv = (opts.pageVerdicts || {})[c.id], warned = pv && now - pv.failsTs < FAILS_MS ? pv.fails : null, seen = R.seenVerdict(pv, now), page = R.freshSales(pv, now);
    const live = R.liveFor(c, opts.fbPrices, now, s.liveMaxMin, opts.genTs), latest = live ? live.price : c.price;
    const m = seen ? R.seenPrice(seen, c, latest, opts.genTs) : latest;
    // Kort sparade av en äldre version saknar skälen (fails): då räcker det att sidan avrådde.
    if (R.oddPrice(c, m) === "far" || (warned ? blocked(warned, m) : seen && seen.verdict === "AVSTA")) return null;
    return { name, m, page, steady: R.steadyPrice(c, m), cap: (page && page.ceiling) ?? Infinity };
  }
  const row = (tier, c, { name, m, page }, buyMax, sell, rest) => ({ tier, holdH: HOLD_H, c, name, m, buyMax, sell, net: R.netProfit(buyMax, sell),
    ...R.soldAt(page, sell, buyMax), ...rest });

  // Köpgränsen är det högsta priset som ger 500 netto, men aldrig över normalpriset. Radarns lägsta pris är ofta en snipa som
  // redan är såld: på 8 av 8 kort ur listan låg inget ute för gränsen eller mindre (FUT.GG 31 dec 2026). Därför är det aldrig
  // "köp nu", och har kortets sida öppnats krävs VOLUME.hits sälj i timmen för gränsen, två på fem minuter.
  // Uppmätt 31 dec 2026 på 48 aktiva kort: av 1 411 som låg ute klarade inget gränsen, och kort med minst två sälj för gränsen
  // gav i snitt 7 i timmen strax efteråt, på alla som snipar. Därför krävs minst VOLUME.minHits sälj, och okollade kort (hits null)
  // är bara kort att läsa med Kolla alla, aldrig ett köpförslag.
  function volumeIdea(c, s, card) {
    const { m, cap } = card;
    if (m < VOLUME.min || m > VOLUME.max || (c.liq ?? 0) < VOLUME.liq || (c.trend ?? 0) < VOLUME.trend) return null;
    const sell = R.roundDown(Math.min(c.peak3h, c.med3 * VOLUME.sellCap, cap)), buyMax = Math.min(R.roundDown(c.med3), R.maxBuyFor(sell, VOLUME.net));
    if (!buyMax || m > buyMax) return null;
    const r = row("volume", c, card, buyMax, sell, { buyNow: false, under: 1 - buyMax / c.med3 });
    const seen = r.hits == null ? 0 : card.page.bin.filter(p => p <= buyMax).length;
    return r.hits != null && (r.hits < VOLUME.hits || seen < VOLUME.minHits) ? null : r;      // riktiga sälj visar att kortet sällan går att få för priset
  }
  const dipMaxPrice = s => Math.min(DIP.max, s.budget * DIP.budgetShare);
  function dipIdea(c, s, card) {
    const { m, steady, cap } = card, under = 1 - steady / c.med24;
    if (m < DIP.min || m > DIP.max || (c.liq ?? 0) < DIP.liq || (c.trend ?? -Infinity) < DIP.trend || under < DIP.under) return null;
    const sell = R.roundDown(Math.min(c.med24, cap)), buyMax = R.marketLimit(c, m);
    return buyMax > dipMaxPrice(s) || R.netProfit(buyMax, sell) < buyMax * DIP.roi ? null : row("dip", c, card, buyMax, sell, { buyNow: true, under });
  }
  // Ett bud binder hela summan i ett kort, så taket är det som är kvar av budgeten efter reserven.
  const bidMaxPrice = s => s.budget * (1 - s.reservePct / 100);
  // Bud som vunnit på kortet enligt dess sida på FUT.GG, null = sidan har inte öppnats. under: hur många som vann för gränsen eller mindre.
  function wonBids(pv, buyMax, now) {
    if (!pv || !pv.bids || now - pv.bidsTs >= BID.wonMs) return null;
    return { count: pv.bids.length, under: pv.bids.filter(p => p <= buyMax).length };
  }
  const beaten = won => !!won && !won.under && won.count >= BID.minWon;
  // Pågående auktioner på kortets sida där startbudet är gränsen eller mindre. Andra kan ha bjudit över startbudet, det visar FUT.GG inte.
  const openAuctions = (pv, r, now) => ((pv && pv.auctions) || []).filter(a => a.ends > now && a.start <= r.buyMax).map(a => ({ ...r, auction: a }));
  // Uppmätt 31 dec 2026 på 12 kort ur listan: av 42 vunna bud låg bara 2 under den gamla gränsen (5 % vinst på dygnets normalpris),
  // och listpriset låg över priset nu. Med den här gränsen: 6 av 42. Har minst tre bud vunnit, alla för mer, försvinner kortet.
  function bidIdea(c, s, card, pv, now) {
    const { m, cap } = card, sell = R.roundDown(Math.min(c.med24, c.med3, c.peak3h, m, cap)), buyMax = R.maxBuyFor(sell, sell * 0.95 * BID.roi / (1 + BID.roi));
    if (m < BID.min || buyMax > bidMaxPrice(s) || (c.trend ?? -Infinity) < BID.trend) return null;
    // Över lägsta priset nu är budet meningslöst, och för långt under vinner det aldrig.
    if (!buyMax || buyMax >= m || buyMax < m * (1 - BID.maxUnder)) return null;
    return row("bid", c, card, buyMax, sell, { buyNow: false, under: 1 - buyMax / m, won: wonBids(pv, buyMax, now) });
  }

  const deepest = (a, b) => b.under - a.under, closest = (a, b) => a.under - b.under;
  // Kort vars sida visar flest sälj för köpgränsen först, sedan de billigaste: kort för 10–13 000 såldes ca 10 gånger så ofta som
  // de för 18–29 000. Radarns egen siffra (liq) visade inte skillnaden (10 kort, 31 dec 2026).
  const reachable = (a, b) => (b.hits ?? -1) - (a.hits ?? -1) || a.m - b.m;
  // Kort där bud har vunnit för gränsen först, sedan närmast lägsta priset.
  const winnable = (a, b) => (b.won && b.won.under > 0) - (a.won && a.won.under > 0) || closest(a, b);
  // Passar kortet i Lazy, Pass eller Köpförslag gäller priserna där, så att ett kort aldrig får två olika besked.
  // Radarns varningar (faller, låg säkerhetspoäng) stoppar inte: i omspelningen gav sådana kort lika bra utfall som de andra.
  // Kopiorna du har räknas inte in: ett Pass-kort du har tre av ska inte dyka upp här i stället.
  const free = (c, s, opts) => R.cardAdvice(c, s, [], opts).verdict === "AVSTA";
  // Alla tre listorna och pågående auktioner att bjuda på, den som slutar först överst. Dippar: störst rabatt först. Volym: se reachable. Bud: se winnable.
  function lists(cards, s, positions, opts = {}) {
    const now = opts.now || Date.now(), paused = pauseReason(opts, now);
    if (paused) return { paused, volume: [], dips: [], bids: [], auctions: [], nextAuction: null, bidIds: [] };
    const known = (cards || []).map(c => ({ c, card: tradable(c, s, opts, now) })).filter(x => x.card);
    const list = (idea, order, rows, copies = 1) => known.map(({ c, card }) => idea(c, s, card, (opts.pageVerdicts || {})[c.id], now)).filter(Boolean)
      .map(r => ({ ...r, have: R.openCopies(positions, r.c.id) })).filter(r => r.have < copies && free(r.c, s, { ...opts, now })).sort(order).slice(0, rows);
    const dipped = new Set(known.filter(({ c, card }) => dipIdea(c, s, card)).map(({ c }) => c.id));      // köp nu går före bud
    const bids = list((c, ...rest) => (dipped.has(c.id) ? null : bidIdea(c, ...rest)), winnable, Infinity);
    // Bara auktioner du kan vinna: minst ett bud på kortet har vunnit för gränsen, och högst BID.endsMin minuter är kvar.
    const open = bids.filter(r => r.won && r.won.under).flatMap(r => openAuctions((opts.pageVerdicts || {})[r.c.id], r, now)).sort((a, b) => a.auction.ends - b.auction.ends);
    const isSoon = r => r.auction.ends - now <= BID.endsMin * 60000;
    return { paused: null, volume: list(volumeIdea, reachable, VOLUME.rows, VOLUME.copies), dips: list(dipIdea, deepest, DIP.rows), bids: bids.filter(r => !beaten(r.won)).slice(0, BID.rows),
      auctions: open.filter(isSoon), nextAuction: open.find(r => !isSoon(r)) || null, bidIds: bids.map(r => r.c.id) };
  }

  const kr = n => n.toLocaleString("sv-SE");
  const REASON = {
    volume: r => `Billigt kort med liten vinst: snipa flera för ${kr(r.buyMax)} eller mindre (ca ${Math.round(r.hits)} säljs i timmen för det), lista direkt och låt ligga upp till ett dygn.`,
    dip: r => `Har dippat ${Math.round(r.under * 100)} % under dygnets normalpris. Köp för ${kr(r.buyMax)} eller mindre och låt ligga upp till ett dygn.`,
    bid: r => `Köp inte direkt. Bjud högst ${kr(r.buyMax)} på auktioner.`,
  };
  // Byter ett AVSTÅ från cardAdvice mot metoden kortet passar i, så att kortets sida säger samma sak som listorna.
  function adviceWithMethods(advice, c, s, positions, opts = {}) {
    if (advice.verdict !== "AVSTA") return advice;
    const { volume, dips, bids } = lists([c], s, positions, opts), r = volume.find(v => v.hits != null) || dips[0] || bids[0];
    return !r ? advice : { verdict: r.buyNow ? "KOP" : "BEVAKA", price: r.m, buyMax: r.buyMax, sell: r.sell, net: r.net, hits: r.tier === "volume" ? r.hits : null, listSold: r.listSold, listShare: r.listShare,
      reason: REASON[r.tier](r), risk: null, wait: null, from: FROM[r.tier], method: r.tier };
  }

  const api = { VOLUME, DIP, BID, HOLD_H, OWN_PRICES, pauseReason, lists, dipMaxPrice, bidMaxPrice, adviceWithMethods };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.RadarMethods = api;
})(typeof self !== "undefined" ? self : this);
