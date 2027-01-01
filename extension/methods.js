// Tre sätt att handla från EnaffCoins video (31 dec 2026), vid sidan av Lazy och Pass i lib.js:
// många billiga kort med liten vinst (volume), dyra kort som dippat (dip) och maxbud på dyra kort (bid).
// Ikoner vid dygnets botten (icon) kommer från Big Jeads video, se iconIdea.
//
// Omspelat på prishistoriken 24–30 dec 2026. Listan gjordes var tredje timme, köp på nästa mätning, sålt först när lägsta
// priset nådde listpriset, annars sålt till lägsta priset efter 24 h. Pauserna nedan var på:
//   volume: ersatt av en regel på riktiga sälj, se volumeIdea
//   dip:    8 köp, alla sålda, ca +10 000 per köp. Med svagare trendkrav (−6 %) 13 köp och 15 % förluster
//   bid:    144 bud (kort upp till 8 miljoner, samma kort högst en gång per 12 h), 99 % sålda, ca 2 % vinst OM budet vinner. Hur ofta det vinner: se bidIdea
// Det är få köp från en enda julvecka, och reglerna valdes på samma data. Räkna med sämre utfall framåt.
// När marknaden fallit senaste dygnet förlorade dipparna 14 000–22 000 per köp, därav MIN_MARKET_24H.
(function (root) {
  "use strict";
  const R = typeof module !== "undefined" && module.exports ? require("./lib.js") : root.Radar;
  const HOLD_H = 24, MIN_HOURS = 12, MAX_VOL = 8, CRASH_6H = -16, RUSH_1H = 8, MIN_MARKET_24H = -1;
  const VOLUME = { min: 10000, max: 30000, liq: 0.4, trend: -6, over: 1.12, band: 1.08, net: 500, minOut: 3, minSold: 3, perHour: 10, readMs: 30 * 60000, rows: 10, copies: 5 };
  const DIP = { min: 200000, max: 1000000, liq: 0.3, trend: -3, under: 0.05, crash: 0.25, roi: 0.01, rows: 10, budgetShare: 0.25 };
  const BID = { min: 500000, trend: -6, roi: 0.02, maxUnder: 0.08, rows: 15, minWon: 3, wonMs: 12 * 3600000, endsMin: 5 };
  const ICON = { min: 100000, max: 200000, under: 0.05, steady: 1.02, swing: 1.1, sell: 0.97, rows: 15 };
  const FROM = { icon: "Icons", volume: "Lazy, many cheap cards", dip: "Expensive dips", bid: "Bid" };

  // Varför inget ska köpas, annars null. opts.m24: hur mycket marknaden rört sig senaste dygnet, i procent.
  const pauseReason = opts => R.pauseReason(opts) || (opts.m24 == null ? "unknown market" : opts.m24 < MIN_MARKET_24H ? "market is falling" : null);

  // Kortets sida avråder av ett skäl som gäller även här. Liten vinst och fel pris gör det inte, för priserna är egna.
  // Dyra kort säljs alltid sällan, och billiga kort listas över andra med flit och har ett eget krav på sälj.
  const OWN_PRICES = ["Margin", "Entry", "FUTBIN"], RARE = ["Sales", "Competition"];
  const FAILS_MS = 2 * 3600000;
  const ignores = (fail, price) => OWN_PRICES.includes(fail) || (RARE.includes(fail) && (price >= ICON.min || price <= VOLUME.max));
  const blocked = (fails, price) => fails.some(f => !ignores(f, price));

  // Kortets namn, pris nu och säljtak, eller null när kortet inte ska köpas.
  function tradable(c, s, opts, now) {
    const name = opts.nameOf ? opts.nameOf(c) : c.name, ch = c.ch || {};
    if (!name || /^Card #/.test(name) || !c.price || !c.med3 || !c.med24 || !c.peak3h || (c.hours || 0) < MIN_HOURS) return null;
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

  // Som i videon: köp ett av de billigaste som ligger ute nu, lista VOLUME.over över och lista om i upp till ett dygn. Det säljs till
  // köpare som inte letar efter det billigaste. Därför gäller varken peak3h eller sidans säljtak här: de följer lägsta priset.
  // Köpgränsen är det tredje billigaste på kortets sida, så att det finns fler än ett att köpa. Radarns eget pris är ofta en redan såld snipa.
  // Kortet kräver VOLUME.minSold Köp nu-sälj, och VOLUME.perHour i timmen, från listpriset till VOLUME.band över. Dyrare sälj
  // har oftast en kemistil. Prövat 31 dec 2026: 11 kort valda kl 17:22 sålde 30 i timmen i nivån då och 27 i timmen den
  // närmaste halvtimmen, de 34 bortvalda 5. Hur många som blir osålda visar FUT.GG inte.
  // sold null = kortets sida är inte läst: ett kort för Kolla alla, aldrig ett köpförslag.
  function volumeIdea(c, s, card, pv, now) {
    const { m, page } = card;
    if (m < VOLUME.min || m > VOLUME.max || (c.liq ?? 0) < VOLUME.liq || (c.trend ?? 0) < VOLUME.trend) return null;
    const unread = () => row("volume", c, card, m, R.roundDown(m * VOLUME.over), { buyNow: false, sold: null });
    if (!pv || !pv.auctions || now - pv.auctionsTs >= VOLUME.readMs) return unread();
    const out = pv.auctions.filter(a => a.ends > now).map(a => a.bin).sort((x, y) => x - y);
    if (out.length < VOLUME.minOut && pv.auctions.length >= VOLUME.minOut) return unread();      // auktionerna har slutat sedan sidan lästes
    // Säljen får inte vara äldre än priserna: ett nytt besök med för få sälj behåller de gamla.
    if (!page || !page.bin || out.length < VOLUME.minOut || (page.salesTs ?? page.ts) < pv.auctionsTs) return null;
    const buyMax = out[VOLUME.minOut - 1], sell = R.roundDown(buyMax * VOLUME.over);
    const count = page.bin.filter(p => p >= sell && p <= sell * VOLUME.band).length, sold = count / page.soldHours;
    if (count < VOLUME.minSold || sold < VOLUME.perHour || R.netProfit(buyMax, sell) < VOLUME.net) return null;
    return row("volume", c, { ...card, m: out[0] }, buyMax, sell, { buyNow: true, sold, soldCount: count, soldMin: page.soldHours * 60, listSold: sold, readTs: pv.auctionsTs });
  }
  // Ett ras, inte en dipp: priset har fallit DIP.crash från högsta nivån senaste 6 h (hi6). CRASH_6H räcker inte, för den jämför med en
  // enda mätning: Quinten Timber gick 341 000 till 214 000 på drygt fem timmar 1 jan 2027, men låg bara 15 % under priset sex timmar tidigare.
  // Omspelat 25 dec 2026–1 jan 2027: inget av de 30 andra dippköpen stoppas, så gränsen är bara prövad på det raset.
  const hasCrashed = (c, m) => !!c.hi6 && m <= c.hi6 * (1 - DIP.crash);
  const dipMaxPrice = s => Math.min(DIP.max, s.budget * DIP.budgetShare);
  function dipIdea(c, s, card) {
    const { m, steady, cap } = card, under = 1 - steady / c.med24;
    if (m < DIP.min || m > DIP.max || (c.liq ?? 0) < DIP.liq || (c.trend ?? -Infinity) < DIP.trend || under < DIP.under) return null;
    const sell = R.roundDown(Math.min(c.med24, cap)), buyMax = R.marketLimit(c, m);
    return buyMax > dipMaxPrice(s) || R.netProfit(buyMax, sell) < buyMax * DIP.roi ? null : row("dip", c, card, buyMax, sell, { buyNow: true, under });
  }
  // Ikoner som ligger vid dygnets botten (lo24) och svänger minst ICON.swing: bjud ICON.under under priset nu, lista strax under dygnets topp (hi24)
  // och håll i upp till ett dygn. Sidans säljtak gäller inte, för det följer priset nu.
  // Omspelat 25 dec 2026–1 jan 2027 med spärrarna här: 75 köp av 49 kort, median ca +9 % efter skatt OM budet vinner, 79 % med vinst och 65 % nådde listpriset.
  // Till priset nu, utan bud, blev det ca +3 % (i snitt +1 %). Juldagens köp förlorade 14 %. När marknaden föll gav 100–150k −2 % i stället för +9 %.
  // Varför inte en lägre gräns: av 112 vunna bud på fem ikoner låg 100 inom 5 % under priset nu, men bara 29 inom 12 %. Förlorade bud syns inte.
  function iconIdea(c, s, card, pv, now) {
    const { m, steady } = card;
    if (c.group !== "Icons" || m < ICON.min || m >= ICON.max || !c.lo24 || !c.hi24) return null;
    if (m > c.lo24 || steady > c.lo24 * ICON.steady || c.hi24 < c.lo24 * ICON.swing) return null;
    const buyMax = R.roundDown(m * (1 - ICON.under));
    return buyMax > bidMaxPrice(s) ? null : row("icon", c, card, buyMax, R.roundDown(c.hi24 * ICON.sell), { buyNow: false, under: 1 - buyMax / m, won: wonBids(pv, buyMax, now) });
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
  const openAuctions = (pv, r, now) => ((pv && pv.auctions) || []).filter(a => !a.rough && a.ends > now && a.start <= r.buyMax).map(a => ({ ...r, auction: a }));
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
  // Lästa kort med flest sälj kring listpriset först, sedan de olästa som säljs oftast enligt radarn.
  const sellsMost = (a, b) => (b.sold ?? -1) - (a.sold ?? -1) || b.c.liq - a.c.liq;
  // Kort där bud har vunnit för gränsen först, sedan närmast lägsta priset.
  const hasWon = r => !!r.won && r.won.under > 0;
  const winnable = (a, b) => hasWon(b) - hasWon(a) || closest(a, b);
  // Ikoner: samma sak, sedan störst vinst i procent.
  const bestIcon = (a, b) => hasWon(b) - hasWon(a) || b.net / b.buyMax - a.net / a.buyMax;
  // Passar kortet i Lazy, Pass eller Köpförslag gäller priserna där, så att ett kort aldrig får två olika besked.
  // Radarns varningar (faller, låg säkerhetspoäng) stoppar inte: i omspelningen gav sådana kort lika bra utfall som de andra.
  // Kopiorna du har räknas inte in: ett Pass-kort du har tre av ska inte dyka upp här i stället.
  const free = (c, s, opts) => R.cardAdvice(c, s, [], opts).verdict === "AVSTA";
  // Alla listorna och pågående auktioner att bjuda på, den som slutar först överst. Dippar: störst rabatt först. Volym: flest sälj kring listpriset. Bud: se winnable.
  function lists(cards, s, positions, opts = {}) {
    const now = opts.now || Date.now(), paused = pauseReason(opts);
    if (paused) return { paused, volume: [], dips: [], bids: [], icons: [], auctions: [], nextAuction: null, bidIds: [] };
    const known = (cards || []).map(c => ({ c, card: tradable(c, s, opts, now) })).filter(x => x.card);
    const list = (idea, order, rows, copies = 1) => known.map(({ c, card }) => idea(c, s, card, (opts.pageVerdicts || {})[c.id], now)).filter(Boolean)
      .map(r => ({ ...r, have: R.openCopies(positions, r.c.id) })).filter(r => r.have < copies && free(r.c, s, { ...opts, now })).sort(order).slice(0, rows);
    const dipped = new Set(known.filter(({ c, card }) => dipIdea(c, s, card)).map(({ c }) => c.id));      // köp nu går före bud, och ett ras blir inget bud i stället
    const bids = list((c, ...rest) => (dipped.has(c.id) ? null : bidIdea(c, ...rest)), winnable, Infinity);
    const icons = list(iconIdea, bestIcon, Infinity), toBid = [...icons, ...bids];
    // Bara auktioner du kan vinna: minst ett bud på kortet har vunnit för gränsen, och högst BID.endsMin minuter är kvar.
    const open = toBid.filter(hasWon).flatMap(r => openAuctions((opts.pageVerdicts || {})[r.c.id], r, now)).sort((a, b) => a.auction.ends - b.auction.ends);
    const isSoon = r => r.auction.ends - now <= BID.endsMin * 60000;
    return { paused: null, volume: list(volumeIdea, sellsMost, VOLUME.rows, VOLUME.copies), dips: list((c, s, card) => (hasCrashed(c, card.m) ? null : dipIdea(c, s, card)), deepest, DIP.rows), bids: bids.filter(r => !beaten(r.won)).slice(0, BID.rows),
      icons: icons.filter(r => !beaten(r.won)).slice(0, ICON.rows),
      auctions: open.filter(isSoon), nextAuction: open.find(r => !isSoon(r)) || null, bidIds: toBid.map(r => r.c.id) };
  }

  const soldTime = min => (min < 90 ? `${Math.max(1, Math.round(min))} min` : `${Math.round(min / 60)} h`);
  const kr = n => n.toLocaleString("en-US");
  const REASON = {
    volume: r => `Buy the cheapest one, at most ${kr(r.buyMax)}, and list above the others at ${kr(r.sell)}. ${r.soldCount} sold around that price in ${soldTime(r.soldMin)}. Relist unsold cards for up to 24h.`,
    dip: r => `Has dipped ${Math.round(r.under * 100)}% below the 24h normal price. Buy at ${kr(r.buyMax)} or less and leave it listed for up to 24h.`,
    icon: r => `At the 24h low. Do not use Buy Now. Bid at most ${kr(r.buyMax)} on auctions, list at ${kr(r.sell)} and leave it listed for up to 24h.`,
    bid: r => `Do not use Buy Now. Bid at most ${kr(r.buyMax)} on auctions.`,
  };
  // Byter ett AVSTÅ från cardAdvice mot metoden kortet passar i, så att kortets sida säger samma sak som listorna.
  function adviceWithMethods(advice, c, s, positions, opts = {}) {
    if (advice.verdict !== "AVSTA") return advice;
    const { volume, dips, icons, bids } = lists([c], s, positions, opts), r = volume.find(v => v.sold != null) || dips[0] || icons[0] || bids[0];
    return !r ? advice : { verdict: r.buyNow ? "KOP" : "BEVAKA", price: r.m, buyMax: r.buyMax, sell: r.sell, net: r.net, hits: null, listSold: r.listSold, listShare: r.listShare,
      reason: REASON[r.tier](r), risk: null, wait: null, from: FROM[r.tier], method: r.tier };
  }

  const api = { VOLUME, DIP, BID, ICON, HOLD_H, soldTime, ignores, pauseReason, lists, dipMaxPrice, bidMaxPrice, adviceWithMethods };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.RadarMethods = api;
})(typeof self !== "undefined" ? self : this);
