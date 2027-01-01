// Tester för extension/lib.js (node tests/test_lib.js)
const assert = require("assert");
const R = require("../extension/lib.js");

let n = 0;
const t = (name, fn) => { fn(); n++; };

t("pris och skatt som i insamlaren", () => {
  assert.strictEqual(R.netProfit(50000, 52000), -600);
  assert.strictEqual(R.maxBuyFor(52000, 1000), 48250);
  assert.strictEqual(R.breakEven(50000), 53000);
  assert.strictEqual(R.roundUp(50250), 50500);
  assert.strictEqual(R.roundDown(9999), 9900);
  assert.strictEqual(R.maxBuyFor(1000, 2000), 0);
});

t("FUTBIN-tal", () => {
  assert.strictEqual(R.parseCoins("801K"), 801000);
  assert.strictEqual(R.parseCoins("1.3M"), 1300000);
  assert.strictEqual(R.parseCoins("29.1K"), 29100);
  assert.strictEqual(R.parseCoins("2.21M"), 2210000);
  assert.strictEqual(R.parseCoins("340,000"), 340000);
  assert.strictEqual(R.parseCoins("280"), 280);
  assert.strictEqual(R.parseAgoMin("45 secs ago"), 0);
  assert.strictEqual(R.parseAgoMin("3 mins ago"), 3);
  assert.strictEqual(R.parseAgoMin("1 hour ago"), 60);
});

t("kort-id ur FUTBIN-bild (samma som FUT.GG)", () => {
  assert.strictEqual(R.eaIdFromImg("https://cdn3.futbin.com/content/fifa27/img/players/p100853338.png?fm=png&w=200"), 100853338);
  assert.strictEqual(R.eaIdFromImg("https://cdn2.futbin.com/https%3A%2F%2Fcdn3.futbin.com%2Fcontent%2Ffifa27%2Fimg%2Fplayers%2Fp50608975.png?w=1"), 50608975);
  assert.strictEqual(R.eaIdFromImg("https://cdn3.futbin.com/content/fifa27/img/players/190042.png"), 190042);
  assert.strictEqual(R.eaIdFromImg("https://cdn3.futbin.com/content/fifa27/img/cards/hd/35_winter_wildcards_icon.png"), null);
});

const comp = { popularity: null, trend: 90, recovery: 100, liquidity: 100, net: 57, stability: 81, market: 80 };
const strat = (o = {}) => Object.assign({ key: "rebound", valid: true, market: 44000, max_buy: 44750, rec_buy: 44000, sell: 49500,
  buy_now: true, score: 80, signal: "BUY", components: comp, reasons: [], caps: [] }, o);

t("popularitet höjer score, saknad popularitet räknas inte som noll", () => {
  const s = R.withDefaults({});
  const a = R.applyUser({}, strat(), s, null, "STABLE");
  const b = R.applyUser({}, strat(), s, 1, "STABLE");
  assert.strictEqual(a.score, R.combine(comp));
  assert.ok(b.score > a.score);
  assert.strictEqual(R.popularityComponent(1), 100);
  assert.strictEqual(R.popularityComponent(60), 20);
});

t("eget vinstkrav räknar om max köp", () => {
  const s = R.withDefaults({ reboundMinNet: 3000, reboundMinRoi: 1 });
  const x = R.applyUser({}, strat(), s, null, "STABLE");
  assert.strictEqual(x.max_buy, R.maxBuyFor(49500, 3000));
  assert.ok(R.netProfit(x.max_buy, 49500) >= 3000);
  assert.strictEqual(x.buy_now, 44000 <= x.max_buy);
});

t("slow flip utan bekräftad popularitet blir aldrig köp", () => {
  const s = R.withDefaults({});
  const x = R.applyUser({}, strat({ key: "slow", market: 50000, max_buy: 48250, rec_buy: 48250, sell: 52000, buy_now: false }), s, null, "STABLE");
  assert.ok(!R.isBuy(x.signal));
});

t("krasch och spärrar stoppar köp", () => {
  const s = R.withDefaults({});
  const strong = Object.assign({}, comp, { popularity: 100, net: 100 });
  assert.ok(R.isBuy(R.applyUser({}, strat({ components: strong }), s, 1, "STABLE").signal));
  assert.ok(!R.isBuy(R.applyUser({}, strat({ components: strong }), s, 1, "MARKET CRASH").signal));
  assert.ok(!R.isBuy(R.applyUser({}, strat({ components: strong, caps: ["low data reliability"] }), s, 1, "STABLE").signal));
  assert.ok(!R.isBuy(R.applyUser({}, strat({ components: strong, valid: false }), s, 1, "STABLE").signal));
});

t("bankrulle: per spelare, korttyp, kapital och marknadsläge", () => {
  const s = R.withDefaults({});
  assert.deepStrictEqual(R.maxQty(20000, "BUY", "Icons", 1, s, [], "STABLE"), { qty: 5, limit: "max per player" });
  assert.strictEqual(R.maxQty(20000, "STRONG BUY", "Icons", 1, s, [], "STABLE").qty, 7);
  assert.strictEqual(R.maxQty(20000, "BUY", "Icons", 1, s, [], "VOLATILE").qty, 2);
  assert.strictEqual(R.maxQty(20000, "BUY", "Icons", 1, s, [], "MARKET CRASH").qty, 0);
  const held = [{ eaId: 1, group: "Icons", qty: 4, buyPrice: 20000 }];
  assert.strictEqual(R.maxQty(20000, "BUY", "Icons", 1, s, held, "STABLE").qty, 1);
  const big = [{ eaId: 9, group: "Icons", qty: 1, buyPrice: 590000 }];
  assert.deepStrictEqual(R.maxQty(20000, "BUY", "Icons", 1, s, big, "STABLE"), { qty: 0, limit: "max per card type" });
  const cap = R.capital(s, [{ eaId: 2, qty: 1, buyPrice: 1400000 }], 0);
  assert.strictEqual(cap.available, 100000);
});

t("statistik: realiserat, vinstandel, drawdown", () => {
  const H = 3600000, T = Date.UTC(2026, 11, 21);
  const p = [
    { eaId: 1, name: "A", strategy: "rebound", qty: 1, buyPrice: 44000, sellPrice: 49500, buyTs: T, sellTs: T + 2 * H },
    { eaId: 2, name: "B", strategy: "slow", qty: 2, buyPrice: 48250, sellPrice: 50000, buyTs: T, sellTs: T + 4 * H },
    { eaId: 3, name: "C", strategy: "slow", qty: 1, buyPrice: 30000, sellPrice: 27000, buyTs: T, sellTs: T + 6 * H },
    { eaId: 4, name: "D", strategy: "safe", qty: 1, buyPrice: 10000, buyTs: T },
  ];
  const st = R.stats(p, id => (id === 4 ? 11000 : null), T + 7 * H);
  const nets = [49500 - 2475 - 44000, (50000 - 2500 - 48250) * 2, 27000 - 1350 - 30000];
  assert.strictEqual(st.realized, nets.reduce((a, b) => a + b));
  assert.strictEqual(st.unrealized, 11000 - 550 - 10000);
  assert.strictEqual(st.winRate, 33.3);
  assert.strictEqual(st.maxDrawdown, nets[1] + nets[2]); // B och C i rad efter toppen
  assert.strictEqual(st.closed, 3);
  assert.strictEqual(st.open, 1);
  assert.strictEqual(st.byStrategy[0].key, "rebound");
  assert.ok(st.suggestions.length >= 1);
});

t("risk", () => {
  assert.strictEqual(R.riskOf({ flags: ["PRISHOPP"], reliability: 80 }, "STABLE").level, "HIGH");
  assert.strictEqual(R.riskOf({ flags: [], range_pct: 8, reliability: 80 }, "STABLE").level, "LOW");
  assert.strictEqual(R.riskOf({ flags: [], range_pct: 20, reliability: 80 }, "STABLE").level, "MEDIUM");
});

t("bestFor: texttabell och sortering", () => {
  const card = { id: 5, strategies: [
    { key: "safe", valid: false, reasons: [0], score: 60, signal: "HOLD/WAIT", components: comp },
    Object.assign(strat(), { reasons: [], caps: [] }),
  ] };
  const r = R.bestFor(card, ["not enough own price history (<12 h)"], R.withDefaults({}), null, "STABLE", Date.now());
  assert.strictEqual(r.best.key, "rebound");
  assert.strictEqual(r.strategies[1].reasonsText[0], "not enough own price history (<12 h)");
});

t("kortformat utan komponenter behåller motorns score", () => {
  const x = R.applyUser({}, { key: "safe", valid: false, score: 41, signal: "AVOID", reasons: [], caps: [] }, R.withDefaults({}), 1, "STABLE");
  assert.strictEqual(x.score, 41);
  assert.strictEqual(x.signal, "AVOID");
});

t("meta-betyg från motorn behålls utan FUTBIN-rang, och meta låser upp slow flip", () => {
  const s = R.withDefaults({});
  const c2 = Object.assign({}, comp, { popularity: 91, net: 100 });
  const x = R.applyUser({}, strat({ key: "slow", components: c2, meta_ok: true, market: 50000, max_buy: 48250, rec_buy: 48250, sell: 52000, buy_now: false }), s, null, "STABLE");
  assert.strictEqual(x.components.popularity, 91);
  assert.ok(!x.capsText.some(c => /popular/.test(c)));
});

t("budlista: aktiva kort som inte faller, rätt max köp och maxbud", () => {
  const s = R.withDefaults({ bidMinPrice: 3000, bidMinNet: 500, bidMinLiq: 0.35, bidMaxUnder: 12, bidPreset: 2, netPreset: 1 });
  const base = { name: "A", rating: 86, rarity: "Winter Wildcards", hours: 20, flags: [], ch: { "1h": 0, "6h": 1 }, trend: null, liq: 0.6 };
  const cards = [
    Object.assign({ id: 1, price: 20000, med24: 21000, p50: 21000, p80: 22000 }, base),
    Object.assign({ id: 2, price: 20000, med24: 21000, p50: 21000, p80: 22000 }, base, { liq: 0.1 }),               // inaktiv
    Object.assign({ id: 3, price: 20000, med24: 21000, p50: 21000, p80: 22000 }, base, { ch: { "1h": -3, "6h": -6 } }), // faller
    Object.assign({ id: 4, price: 20000, med24: 30000, p50: 30000, p80: 31000 }, base, { flags: ["PRISHOPP"] }),     // avvikelse
    Object.assign({ id: 5, price: 200000, med24: 210000, p50: 210000, p80: 220000 }, base),                          // för dyr
    Object.assign({ id: 6, price: 20000, med24: 19500, p50: 19500, p80: 20500 }, base),                              // kräver >12 % under
  ];
  const r = R.bidList(cards, s, "STABLE", { 2: { ts: Date.now(), sph: 12 } }, null, Date.now());
  const ids = r.rows.map(x => x.c.id).sort();
  assert.deepStrictEqual(ids, [1, 2]); // kort 2 räknas som aktivt tack vare 12 sälj/h från FUT.GG
  const a = r.rows.find(x => x.c.id === 1);
  assert.strictEqual(a.sell, 21000);
  assert.strictEqual(a.maxSnipe, R.maxBuyFor(21000, 1050));
  assert.ok(R.netProfit(a.maxSnipe, a.sell) >= 1050);
  assert.ok(a.maxBid < a.maxSnipe);
  assert.deepStrictEqual(R.bidList(cards, s, "MARKET CRASH", {}, null, Date.now()).rows, []);
});

t("rekommenderade budinställningar läggs på äldre sparade inställningar en gång", () => {
  const old = R.withDefaults({ budget: 1300000, bidMinNet: 500, bidMinPrice: 3000 });
  assert.strictEqual(old.bidMinNet, 2000);
  assert.strictEqual(old.bidSkipTotw, true);
  assert.strictEqual(old.budget, 1300000);
  const mine = R.withDefaults({ bidPreset: 2, netPreset: 1, bidMinNet: 700 });
  assert.strictEqual(mine.bidMinNet, 700); // egna val efter förinställningen behålls
  const totw = { id: 9, name: "T", rarity: "Team of the week", price: 20000, med24: 21000, p50: 21000, p80: 22000, hours: 20, flags: [], ch: {}, liq: 0.9 };
  assert.strictEqual(R.bidList([totw], R.withDefaults({}), "STABLE", {}, null, Date.now()).rows.length, 0);
});

t("dagsplan: torsdag morgon köp, fredag före 19 sälj, varning före innehåll", () => {
  const thuMorning = Date.parse("2026-12-24T08:30:00Z");   // tor 09:30 svensk tid
  assert.strictEqual(R.swedishTime(thuMorning).wd, 4);
  assert.strictEqual(R.dayPlan(thuMorning, []).mode, "BUY");
  const fri = Date.parse("2026-12-25T15:00:00Z");           // fre 16:00
  const ev = [{ at: "2026-12-25T18:00:00Z", label: "Winter Wildcards Team 2" }];
  const p = R.dayPlan(fri, ev);
  assert.strictEqual(p.mode, "SELL");
  assert.ok(/Winter Wildcards/.test(p.warn));
  assert.strictEqual(R.dayPlan(Date.parse("2026-12-21T15:00:00Z"), []).mode, "BUY"); // måndag
});

t("exit-varningar: mål nått, under exit, faller, innehåll nära", () => {
  const now = Date.parse("2026-12-22T12:00:00Z");
  const p = { id: "a", eaId: 1, name: "Valverde", qty: 2, buyPrice: 50000, targetSell: 53000, exitPrice: 46500, buyTs: now - 3600000 };
  assert.strictEqual(R.positionStatus(p, { price: 51000, ch: { "1h": 0, "6h": 1 } }, [], "STABLE", now).level, "HOLD");
  assert.strictEqual(R.positionStatus(p, { price: 53500, ch: {} }, [], "STABLE", now).level, "SELL");
  const low = R.positionStatus(p, { price: 46000, ch: {} }, [], "STABLE", now);
  assert.strictEqual(low.level, "SELL");
  assert.ok(low.reasons[0].includes(String((46000 - 2300 - 50000) * 2)));
  assert.strictEqual(R.positionStatus(p, { price: 50000, ch: { "1h": -4 } }, [], "STABLE", now).level, "WARNING");
  const ev = [{ at: "2026-12-22T14:00:00Z", label: "Promo" }];
  assert.strictEqual(R.positionStatus(p, { price: 51000, ch: {} }, ev, "STABLE", now).level, "SELL");
  assert.strictEqual(R.positionStatus(Object.assign({}, p, { sellPrice: 53000 }), null, [], "STABLE", now), null);
});

t("budlista i Markos läge: marknad + påslag, minsta netto 1 000", () => {
  const s = R.withDefaults({ bidPreset: 2, bidSellMode: "markup", netPreset: 1, bidMinNet: 1000 });
  const g = { id: 1, name: "Gervinho", rarity: "Hall of FUT", price: 62000, med24: 63500, p50: 63000, p80: 64000, p90: 65000,
    hours: 20, flags: [], ch: { "1h": 0, "6h": 0 }, liq: 0.8 };
  const r = R.bidList([g], s, "STABLE", {}, null, Date.now()).rows[0];
  assert.strictEqual(r.sell, 64000);                       // 62 000 + 2 000
  assert.strictEqual(r.maxSnipe, R.maxBuyFor(64000, 1000)); // 59 750
  assert.strictEqual(r.maxSnipe, 59500);                     // 59 800 avrundat till prissteg 500
  assert.ok(62000 - r.maxSnipe <= 2500);                    // cirka 2k under marknaden
});

t("snipeCalc skalar historiken till priset du ser", () => {
  const s = R.withDefaults({ bidPreset: 2, bidSellMode: "markup", netPreset: 1, bidMinNet: 1000 });
  const c = { price: 62000, med24: 62500, p50: 62500, p80: 64000, p90: 65000 };
  const k = R.snipeCalc(59500, c, s);
  assert.strictEqual(k.sell, 61500);
  assert.strictEqual(k.maxSnipe, 57000);
  assert.ok(k.net >= 1000);
});

t("FUTBIN-pris används bara när det är färskare än radarn", () => {
  const gen = 1797868934, c = { id: 7, price: 62000, age_min: 10 };
  const fresh = { 7: { price: 59500, ts: gen * 1000 + 60000, updatedMin: 1, platform: "console" } };
  assert.strictEqual(R.liveFor(c, fresh, gen * 1000 + 120000, 30, gen).price, 59500);
  const old = { 7: { price: 59500, ts: gen * 1000 - 40 * 60000, updatedMin: 0, platform: "console" } };
  assert.strictEqual(R.liveFor(c, old, gen * 1000, 30, gen), null);
  const pc = { 7: { price: 59500, ts: gen * 1000 + 60000, platform: "pc" } };
  assert.strictEqual(R.liveFor(c, pc, gen * 1000 + 120000, 30, gen), null);
});

t("lazy: köp till priset nu när det ligger under normalpriset och ger minst 2k netto, störst rabatt först", () => {
  const now = Date.now(), H = 3600000, s = R.withDefaults({});
  const mk = (id, price, extra) => ({ id, name: "L" + id, hours: 100, flags: [], ch: { "1h": -1, "6h": -2 }, price, liq: 0.8, vol: 5, med24: 50000, med3: 51000, peak3h: 53000, ...extra });
  const list = (cards, opts, positions = []) => R.lazyList(cards, s, positions, { now, genTs: (now - 60000) / 1000, regime: "STABLE", events: [], ...opts });
  const ids = (cards, opts, positions) => list(cards, opts, positions).buys.map(r => r.c.id);
  const [first] = list([mk(1, 47000)]).buys;
  assert.deepStrictEqual([first.buyMax, first.sell, first.net, first.snipe], [47000, 53000, 3350, 46000]);
  const [dip] = list([mk(1, 46500, { prev: 47500 })]).buys;                                             // köpgränsen följer marknaden
  assert.deepStrictEqual([dip.m, dip.buyMax, dip.net], [46500, 46750, 3600]);
  assert.strictEqual(list([mk(1, 47000, { peak3h: 60000 })]).buys[0].sell, 53000);                       // högst 4 % över normalpriset
  assert.deepStrictEqual(ids([mk(1, 48000), mk(2, 46000), mk(3, 48500)]), [2, 1]);                      // 3 ger under 2 000 netto
  assert.deepStrictEqual(ids([mk(1, 48500, { peak3h: 60000 }), mk(2, 48250, { peak3h: 60000 })]), [2]);  // 1 ger under 2 000 med taket
  assert.deepStrictEqual(ids([mk(1, 45000, { prev: 49500 }), mk(2, 47000, { prev: 47500 })]), [2]);      // 1 är en enda billig listning
  assert.deepStrictEqual(ids([mk(1, 45000, { radar_price: 49500 })]), []);
  for (const extra of [{ holo: "pristine" }, { in_packs: true }, { flags: ["x"] }, { liq: 0.3 }, { vol: 9 }, { hours: 5 }, { ch: { "6h": -17 } }, { ch: { "1h": 9 } }, { peak3h: undefined }, { name: null }])
    assert.deepStrictEqual(ids([mk(1, 46000, extra)]), [], JSON.stringify(extra));
  assert.deepStrictEqual(ids([mk(1, 9000, { med3: 15000, med24: 12000, peak3h: 16000 })]), []);
  const page = extra => ({ 1: { ts: now, verdict: "BEVAKA", buyMax: 45000, sell: 51000, price: 47000, ...extra } });
  assert.strictEqual(list([mk(1, 46000)], { pageVerdicts: page() }).buys[0].m, 47000);
  assert.deepStrictEqual(ids([mk(1, 46000)], { pageVerdicts: page({ price: 49750 }) }), []);             // dyrare på FUT.GG
  assert.deepStrictEqual(ids([mk(1, 46000)], { pageVerdicts: page({ ceiling: 50500 }) }), []);           // säljs inte för 53 000
  assert.deepStrictEqual(ids([mk(1, 46000)], { pageVerdicts: page({ verdict: "AVSTA" }) }), []);
  assert.deepStrictEqual(ids([mk(1, 46000, { liq: 0.4 })]), [1]);
  const sales = bin => list([mk(1, 47000)], { pageVerdicts: page({ bin, soldHours: 1 }) }).buys[0];
  assert.deepStrictEqual([sales([...Array(6).fill(46000), 47000]).snipe, sales([...Array(5).fill(46000), 47000]).snipe], [46000, null]);   // 46 000 är 2 % under
  assert.deepStrictEqual([sales([47000, 52500, 53000, 54000]).listSold, sales([47000]).listSold, list([mk(1, 47000)]).buys[0].listSold], [2, 0, null]);
  const plan = (c, price, opts) => R.lazyPlan(c, price, s, { now, regime: "STABLE", events: [], ...opts });      // samma priser på FUT.GG-sidan
  assert.deepStrictEqual([plan(mk(1, 47000), 47000).buyMax, plan(mk(1, 47000), 47000).sell], [47000, 53000]);
  assert.deepStrictEqual([plan(mk(1, 47000), 47000, { sellCap: 50500 }), plan(mk(1, 47000), 52000), plan(mk(1, 47000), 47000, { regime: "VOLATILE" })], [null, null, null]);
  const own = n => Array.from({ length: n }, (_, i) => ({ id: "p" + i, eaId: 1, strategy: "pass", qty: 1, buyPrice: 46000, targetSell: 53000, buyTs: now - H }));
  assert.deepStrictEqual([list([mk(1, 46000)], {}, own(2)).buys[0].have, ids([mk(1, 46000)], {}, own(3)).length], [2, 0]);
  assert.deepStrictEqual([list([mk(1, 46000)], { regime: "VOLATILE" }).paused, ids([mk(1, 46000)], { stale: true }).length], ["unsettled market", 0]);
});

t("FUTBIN-sälj: listpriset sänks till nivån där minst 70 % av auktionerna går", () => {
  const FE = require("../extension/analysis.js"), now = Date.now(), H = 3600000, s = R.withDefaults({});
  const row = (minutesAgo, listed, sold) => ({ minutesAgo, listed, price: sold ? listed : null, type: sold ? "Buy Now" : null });
  const rows = (sold, unsold, at = 60) => [...sold.map(p => row(at, p, true)), ...unsold.map(p => row(at, p, false)), row(200, 60000, true)];
  const read = (sold, unsold, at) => R.futbinSales(rows(sold, unsold, at), FE.analyseSales, now);
  // 53 000: 1 såld mot 4 osålda. 52 000: 4 sålda mot 1 osåld.
  const sold = [53000, 52000, 52000, 52000, 50000, 49000], left = [52000, 53000, 53000, 53000, 56000];
  assert.deepStrictEqual([R.soldShare(sold, left, 53000), R.soldShare(sold, left, 52000), R.soldShare([50000], [], 50000)], [0.2, 0.8, null]);
  const r = read(sold, left);
  assert.deepStrictEqual([r.ceiling, r.soldHours, r.sph, r.unsold.length, r.salesTs], [52000, 3, 2, 5, now]);          // raden för 200 min sedan räknas inte
  assert.strictEqual(read([50000, 50000], []), null);                                                                // för få auktioner
  assert.deepStrictEqual([read([], [50000, 51000, 52000, 53000, 54000]).sph, read([], [50000, 51000, 52000, 53000, 54000]).ceiling], [0, 0]);
  const level = (sold, unsold) => read(sold, unsold).ceiling;
  assert.strictEqual(level([52000], [49000, 50000, 51000, 52000, 52000, 52000]), 0);                                  // 14 % går för 52 000
  assert.deepStrictEqual([level([53000, 53000, 53500, 47000], [58000]) >= 53000, level([53000, 47000], [50000, 51000, 58000])], [true, 47000]);   // få auktioner: bara osålda sänker

  const c = { id: 1, name: "L1", hours: 100, flags: [], ch: { "1h": -1, "6h": -2 }, price: 46000, liq: 0.8, vol: 5, med24: 50000, med3: 51000, peak3h: 53000 };
  const lazy = pages => R.lazyList([c], s, [], { now, genTs: (now - 60000) / 1000, regime: "STABLE", events: [], pageVerdicts: pages }).buys[0];
  const row1 = lazy(R.withFutbinSales({}, { 1: r }, now));
  assert.deepStrictEqual([row1.sell, row1.listShare, +row1.listSold.toFixed(1)], [52000, 0.8, 1.3]);
  assert.deepStrictEqual([lazy({}).sell, lazy({}).listShare], [53000, null]);
  assert.strictEqual(lazy(R.withFutbinSales({}, { 1: read([50000, 50000, 49000], [51000, 51000]) }, now)), undefined);   // säljs bara för 50 000
  assert.strictEqual(lazy(R.withFutbinSales({}, { 1: read([], [51000, 52000, 53000, 53000, 53000]) }, now)), undefined);  // inget sålt alls

  // FUTBIN gäller även när FUT.GG öppnats efteråt, beskedet därifrån behåller sin egen tid och gamla försäljningar används inte.
  const gg = ts => ({ 1: { ts, salesTs: ts, verdict: "KOP", buyMax: 46000, sell: 52000, bin: [50000], soldHours: 1 } });
  const older = R.withFutbinSales(gg(now - H), { 1: r }, now)[1];
  assert.deepStrictEqual([older.ts, older.salesTs, older.verdict, older.salesSrc], [now - H, now, "KOP", "FUTBIN"]);
  const later = ceiling => { const p = gg(now)[1]; return R.withFutbinSales({ 1: { ...p, ceiling } }, { 1: r }, now)[1]; };
  assert.deepStrictEqual([later(null).salesSrc, later(null).ceiling, later(51000).ceiling, later(53000).ceiling], ["FUTBIN", 52000, 51000, 52000]);
  assert.deepStrictEqual([later(null).bin, older.bin], [[50000], r.bin]);      // träffarna räknas på de nyaste försäljningarna
  assert.deepStrictEqual([R.withFutbinSales(gg(now - 13 * H), { 1: r }, now)[1].ts, R.withFutbinSales(gg(now - 13 * H), { 1: r }, now)[1].verdict], [now, undefined]);
  assert.deepStrictEqual([R.pageCap(null, r, now), R.pageCap({ bin: Array(20).fill(1), ceiling: 50500 }, r, now), R.pageCap(null, { ...r, salesTs: now - 3 * H }, now), R.pageCap(null, undefined, now)],
    [52000, 50500, Infinity, Infinity]);
  assert.deepStrictEqual(R.withFutbinSales({}, { 1: { ...r, salesTs: now - 3 * H } }, now), {});
});

t("sälj av Pristine Holo-versionen räknas inte på det vanliga kortet", () => {
  const c = { id: 156616, rating: 88, rarity: "Base Icon", price: 123000 }, holo = { ...c, id: 156616 + 4 * 16777216, holo: "pristine", price: 194000 };
  assert.strictEqual(Math.round(R.salesCap(c, [c, holo])), Math.round(Math.sqrt(123000 * 194000)));
  assert.strictEqual(R.salesCap(c, [c, { ...holo, rarity: "TOTY" }]), Infinity);   // annan version
  assert.strictEqual(R.salesCap(holo, [c, holo]), Infinity);
  const riise = { ...c, price: 82000, med3: 86000 }, near = price => R.salesCap(riise, [riise, { ...holo, price }]);
  assert.deepStrictEqual([Math.round(near(98000)), near(94000)], [Math.round(Math.sqrt(98000 * 86000)), Infinity]);      // kortet dippar, holo nästan lika billigt
});

t("säljtak från FUT.GG bara med minst 20 Köp nu-sälj", () => {
  assert.strictEqual(R.sellCeiling({ bin: Array(20).fill(1), ceiling: 50500 }), 50500);
  assert.strictEqual(R.sellCeiling({ bin: Array(19).fill(1), ceiling: 50500 }), undefined);
  assert.strictEqual(R.sellCeiling(null), undefined);
});

t("orimligt pris (Fellaini 26 750 mot median 170 000) visas inte som köp", () => {
  const s = R.withDefaults({ bidPreset: 2, bidSellMode: "markup", budget: 5000000 });
  const c = { id: 9, name: "Fellaini", rating: 88, price: 26750, radar_price: 168000, med24: 170000, p50: 170000, p80: 175000, p90: 178000,
    hours: 20, flags: [], ch: { "1h": 0, "6h": 0 }, liq: 0.8 };
  assert.strictEqual(R.oddPrice(c, 26750), "far");
  assert.strictEqual(R.bidList([c], s, "STABLE", {}, null, Date.now()).rows.length, 0);
  assert.strictEqual(R.oddPrice(c, 145000), "low");
});

t("snipe-filter: min köp nu över billiga kort, max ger netto, minst två mål", () => {
  const s = R.withDefaults({ bidPreset: 2, bidSellMode: "markup", budget: 2000000 });
  const mk = (id, name, price) => ({ id, name, rating: 85, rarity: "Thunderstruck", league: "Premier League", price,
    med24: price, p50: price, p80: price * 1.04, p90: price * 1.08, hours: 30, flags: [], ch: { "1h": 0, "6h": 0 }, liq3: 0.8 });
  const cards = [mk(1, "Billig", 6000), mk(2, "Mål A", 20000), mk(3, "Mål B", 20500), mk(4, "Mål C", 21000)];
  const f = R.snipeFilters(cards, s, { now: Date.now() })[0];
  assert.ok(f, "inget filter");
  assert.ok(f.Y > 6000, "min köp nu måste ligga över billiga kortet");
  assert.ok(f.X < 20000, "max köp nu under målens marknadspris");
  assert.ok(f.hits.length >= 2);
  for (const h of f.hits) assert.ok(h.net >= s.bidMinNet);
  assert.ok(!f.hits.some(h => h.x.c.id === 1));
});

t("eget filter: position + liga ger fönster och mål", () => {
  const s = R.withDefaults({ bidPreset: 2, bidSellMode: "markup", netPreset: 1, bidMinNet: 1000, budget: 2000000 });
  const mk = (id, price, pos) => ({ id, name: "K" + id, rating: 85, rarity: "Rare", quality: "GOLD", league: "Premier League", pos, nation: "England",
    price, med24: price, p50: price, p80: price * 1.04, p90: price * 1.08, hours: 30, flags: [], ch: { "1h": 0, "6h": 0 }, liq3: 0.8 });
  const cards = [mk(1, 20000, "ST"), mk(2, 21000, "ST"), mk(3, 20500, "CB")];
  const f = R.customFilter(cards, s, { q: "GOLD", l: "Premier League", p: "ST" });
  assert.ok(!f.none);
  assert.deepStrictEqual(f.hits.map(h => h.x.c.id).sort(), [1, 2]);
  assert.ok(f.fields.some(x => x[0] === "Position" && x[1] === "ST"));
  assert.deepStrictEqual(R.filterOptions(cards).p, ["CB", "ST"]);
});

t("köpförslag: nedre delen av grafen, inte fallande, priser i rätt ordning", () => {
  const s = R.withDefaults({ bidPreset: 2, budget: 2000000 });
  const base = { rarity: "Rare", rating: 87, hours: 30, flags: [], liq3: 0.8, p10: 26000, low: 25500, p90: 30800, high: 31000, med24: 28500, p50: 28500, p80: 30000, touches: 4 };
  const ok = Object.assign({ id: 1, name: "Botten", price: 26500, ch: { "1h": 0.5, "6h": -1 } }, base);
  const top = Object.assign({ id: 2, name: "Toppen", price: 30500, ch: { "1h": 0, "6h": 0 } }, base);
  const fall = Object.assign({ id: 3, name: "Faller", price: 26500, ch: { "1h": -3, "6h": -6 } }, base);
  const rows = R.buyIdeas([ok, top, fall], s, { now: Date.now() });
  assert.deepStrictEqual(rows.map(r => r.name), ["Botten"]);
  const r = rows[0];
  assert.ok(r.maxBid < r.buyMax && r.buyMax < r.sell && r.sell <= 30800);
  assert.ok(r.net >= s.bidMinNet);
});

const LOW_NET = { bidPreset: 2, netPreset: 1, bidMinNet: 300 };   // billiga testkort når inte 2k netto

t("köpförslag: säkrast först, och flest träffar bland säkra kort", () => {
  const s = R.withDefaults(LOW_NET), now = Date.now();
  const base = { hours: 100, flags: [], ch: { "1h": 0, "6h": 0 }, p10: 14000, low: 13900, med24: 15000, p50: 15000, p80: 15500, p90: 16000 };
  const safe = Object.assign({}, base, { id: 1, name: "Säker", price: 14500, liq3: 0.6, vol: 3, trend: 0, touches: 8 });
  const safe2 = Object.assign({}, safe, { id: 2, name: "Säker två" });
  const risky = Object.assign({}, base, { id: 3, name: "Osäker", price: 14500, liq3: 0.95, vol: 6, trend: 5, touches: 1 });
  const rows = R.buyIdeas([risky, safe, safe2], s, { now });
  assert.deepStrictEqual(rows.map(r => r.conf), ["HIGH", "HIGH", "LOW"]);
  assert.strictEqual(rows[2].name, "Osäker");
  assert.ok(rows.every(r => r.hits === null));
  // 50 Köp nu-sälj på en halvtimme, varav 10 på köpgränsen eller lägre -> 20/h
  const buyMax = rows[0].buyMax, bin = n => Array.from({ length: 50 }, (_, i) => (i < n ? buyMax : buyMax + 1000));
  const pv = { 2: { ts: now, bin: bin(10), soldHours: 0.5 }, 3: { ts: now, bin: bin(50), soldHours: 0.5 } };
  const hits = R.buyIdeas([risky, safe, safe2], s, { now, pageVerdicts: pv, sort: "hits" });
  assert.deepStrictEqual(hits.map(r => [r.name, r.hits]), [["Säker två", 20], ["Säker", null], ["Osäker", 100]]);
  // utan FUT.GG-data: kortet vars pris oftast nått köpgränsen senaste 6 h först, okänt och osäkert sist
  const low6 = n => ({ n6: 72, low6: Array.from({ length: 15 }, (_, i) => (i < n ? buyMax : buyMax + 500)) });
  const dips = R.buyIdeas([Object.assign({}, risky, low6(15)), safe, Object.assign({}, safe2, low6(9))], s, { now, sort: "hits" });
  assert.deepStrictEqual(dips.map(r => [r.name, r.dip]), [["Säker två", 0.125], ["Säker", null], ["Osäker", 15 / 72]]);
});

t("köpförslag: säkra fallande kort är med, osäkra och rasande får ett skäl", () => {
  const s = R.withDefaults(LOW_NET), safe = { id: 1, name: "Säker", hours: 100, flags: [], price: 14500, liq3: 0.6, vol: 3, trend: 0, touches: 8,
    p10: 14000, low: 13900, med24: 15000, p50: 15000, p80: 15500, p90: 16000 };
  const at = (h6, h1, extra) => R.ideaFor(Object.assign({}, safe, { ch: { "1h": h1, "6h": h6 } }, extra), s);
  assert.strictEqual(at(-9, -4).idea.falling, true);
  assert.ok(/down 9%/.test(at(-9, -4).idea.why[0]));
  assert.strictEqual(at(-9, -4, { vol: 6, touches: 1, trend: 5 }).skip, "falling");
  assert.strictEqual(at(-20, -4).skip, "crashing");
  assert.strictEqual(at(-2, -4).skip, "starting to fall");
  assert.strictEqual(at(0, 0, { in_packs: true }).skip, "in packs");
  assert.strictEqual(at(-9, -4, { med24: 17000 }).skip, "big price drop");
  assert.strictEqual(at(0, 0, { price: 500000 }).skip, "above your price limit");
});

// Kort på 30–200k som säljs ofta: normalpris 50 000, dygnslägsta 46 000, nås inom 3 h 53 000
const TIER = { id: 1, name: "Dippar", hours: 100, flags: [], ch: { "1h": -3, "6h": -4 }, price: 45000, liq: 0.8, liq3: 0.9, vol: 5, trend: 0, touches: 2,
  p10: 46000, low: 44000, med24: 50000, p50: 50000, p80: 52000, p90: 54000, med3: 50000, lo24: 46000, hi24: 54000, peak3h: 53000 };

t("dygnslägsta till normalpris, minst 6 % under som reserv", () => {
  const at = price => { const p = R.tierPlan(TIER, price, 2000); return [p.tier, p.buyMax, p.sell]; };
  assert.deepStrictEqual(at(45000), ["low", 45500, 50000]);              // 46 000 hade gett 1 500 netto
  assert.deepStrictEqual(at(46500), ["under", 47000, 53000]);
  assert.deepStrictEqual(at(49000), ["under", 47000, 53000]);            // steget som nås först när priset sjunker
  assert.deepStrictEqual(R.tierPlan({ ...TIER, lo24: 44000 }, 44000, 2000).buyMax, 44000);
  assert.strictEqual(R.tierPlan({ ...TIER, peak3h: undefined }, 46500, 2000).tier, "low");
  const capped = R.tierPlan(TIER, 45000, 2000, 48000);                   // säljs i verkligheten för högst 48 000
  assert.deepStrictEqual([capped.sell, capped.buyMax, capped.capped], [48000, 43500, true]);
  for (const price of [44000, 46500, 49000]) assert.ok(R.tierPlan(TIER, price, 2000).net >= 2000);
  assert.strictEqual(R.tierPlan({ ...TIER, liq: 0.4 }, 45000, 2000), null);       // säljs för sällan
  assert.strictEqual(R.tierPlan({ ...TIER, med3: 29000 }, 25000, 2000), null);
  assert.strictEqual(R.tierPlan({ ...TIER, med3: 200000 }, 180000, 2000), null);
});

t("köpförslag i två steg: dygnslägsta först, sedan 6 % under, störst rabatt överst", () => {
  const s = R.withDefaults({}), mk = (id, extra) => ({ ...TIER, id, name: "K" + id, ...extra });
  const safe = { id: 5, name: "Säker", hours: 100, flags: [], ch: {}, price: 25500, liq3: 0.6, vol: 3, trend: 0, touches: 8,
    p10: 26000, low: 25500, med24: 28500, p50: 28500, p80: 30000, p90: 30600 };
  const rows = R.buyIdeas([safe, mk(1, { price: 46500 }), mk(2, { price: 45500 }), mk(3, { price: 43000 }), mk(4, { price: 49000 })], s, { regime: "STABLE" });
  assert.deepStrictEqual(rows.map(r => [r.c.id, r.tier, r.buyNow, r.conf]).slice(0, 3), [[3, "low", true, "HIGH"], [2, "low", true, "HIGH"], [1, "under", true, "MEDIUM"]]);
  assert.deepStrictEqual(rows.slice(3).map(r => R.ideaRank(r)), [1, 1]);          // väntar på priset, och övriga säkra kort
  assert.ok(rows.every(r => r.net >= 2000));
  assert.deepStrictEqual(R.buyIdeas([safe, mk(1)], s, { planOnly: true }).map(r => r.c.id), [1]);
  assert.ok(rows[0].why.some(w => /^24h low, /.test(w)) && rows[2].why.some(w => /^at least 6% below/.test(w)));
  assert.strictEqual(R.ideaRank({ conf: "LOW", tier: "low", buyNow: true }), 0);
});

t("dippen är köpläget: fall, trend och stort prisfall stoppar inte, men ras och hackig graf gör det", () => {
  const s = R.withDefaults({}), at = extra => R.ideaFor({ ...TIER, ...extra }, s, { regime: "STABLE" });
  assert.strictEqual(at({ ch: { "1h": -6, "6h": -10 }, trend: -8, price: 43000 }).idea.buyNow, true);
  assert.strictEqual(at({ ch: { "1h": -6, "6h": -17 } }).skip, "crashing");
  assert.strictEqual(at({ price: 34000 }).skip, "unusual price");
  assert.strictEqual(at({ vol: 9 }).skip, "choppy graph");
  assert.strictEqual(at({ hours: 20 }).idea.conf, "LOW");
  assert.strictEqual(at({ price: 49000, med3: 44000, lo24: 43000, peak3h: 46000 }).skip, "profit too small");   // köpgräns under grafens botten
  assert.strictEqual(at({ liq: 0.4 }).skip, "starting to fall");                      // säljs sällan: de vanliga reglerna gäller
});

t("ett kort köpt strax före släppet ska inte säljas direkt, men ett äldre ska", () => {
  const T = Date.parse("2027-01-01T18:00:00Z"), H = 3600000, now = T - 2 * H, events = [{ at: new Date(T).toISOString(), label: "Running Riot" }];
  const ask = (strategy, buyTs) => R.positionStatus({ buyPrice: 45000, targetSell: 52000, qty: 1, strategy, buyTs }, { price: 45000, ch: {} }, events, "STABLE", now).level;
  for (const strategy of ["pass", "idea"]) assert.deepStrictEqual([ask(strategy, now - 60000), ask(strategy, now - 1.5 * H)], ["HOLD", "SELL"]);
});

t("dygnslägsta och 6 % under pausas i orolig marknad, släpp ger bara en varning", () => {
  const s = R.withDefaults({}), at = "2027-01-01T18:00:00Z", events = [{ at, label: "Running Riot" }], T = Date.parse(at), H = 3600000;
  const warn = (h, o = { events }) => R.releaseWarning(o, T + h * H), part = h => (warn(h) || "").split(". ")[0];
  assert.deepStrictEqual([-25, -23, -0.5, 0, 5, 7].map(part), ["", "Running Riot releases in 23 h", "Running Riot releases in 30 min", "Running Riot was released 1 min ago", "Running Riot was released 5 h ago", ""]);
  assert.match(warn(2, { events: [...events, { at: new Date(T + 5 * H).toISOString(), label: "Nästa" }] }), /^Nästa releases in 3 h/);
  assert.deepStrictEqual([warn(0, {}), warn(0, { window: { buy_ok: true } })], [null, null]);
  assert.match(warn(-30, { events, window: { buy_ok: false } }), /^New content releases at 19:00/);
  const run = (card, h, regime = "STABLE") => R.ideaFor(card, s, { regime, events, now: T + h * H });
  assert.strictEqual(run(TIER, -30).idea.tier, "low");
  assert.deepStrictEqual([run(TIER, -20).idea.tier, run(TIER, 3).idea.tier], ["low", "low"]);
  assert.deepStrictEqual([run(TIER, -30, "VOLATILE").skip, run(TIER, -30, "MARKET CRASH").skip], ["unsettled market", "unsettled market"]);
  const safe = { id: 5, name: "Säker", hours: 100, flags: [], ch: {}, price: 25500, liq3: 0.6, vol: 3, trend: 0, touches: 8,
    p10: 26000, low: 25500, med24: 28500, p50: 28500, p80: 30000, p90: 30600 };
  assert.ok(run(safe, -20).idea);
});

t("populära kort: säljs ofta eller topp 50", () => {
  assert.strictEqual(R.isPopular({ liq: 0.7 }, null, null), true);
  assert.strictEqual(R.isPopular({ liq: 0.3 }, null, null), false);
  assert.strictEqual(R.isPopular({ liq: 0.7 }, 4, null), false);         // riktiga försäljningar går före
  assert.strictEqual(R.isPopular({ liq: 0.3 }, 20, null), true);
  assert.strictEqual(R.isPopular({ liq: 0.3 }, null, 12), true);
  const top = R.ideaFor({ ...TIER, price: 53500, ch: {} }, R.withDefaults({}));
  assert.deepStrictEqual([top.skip, top.wait], ["near the top", 47000]);  // köpgräns att vänta på
});

t("dyra kort som säljs mer sällan: säljpriset sänks till peak3h", () => {
  const s = R.withDefaults({});
  const dear = { id: 1, name: "Dyr", hours: 100, flags: [], ch: {}, price: 120000, liq: 0.4, liq3: 0.6, vol: 3, trend: 0, touches: 8,
    p10: 118000, low: 117000, med24: 126000, p50: 126000, p80: 132000, p90: 136000, med3: 126000, hi24: 136000 };
  assert.strictEqual(R.ideaFor({ ...dear, peak3h: 127000 }, s).idea.sell, 127000);
  assert.ok(R.ideaFor(dear, s).idea.sell > 127000);
});

t("påminnelse när ett köpt kort inte sålts på 3 timmar", () => {
  const now = Date.now(), p = { buyPrice: 50000, qty: 1, targetSell: 57000, exitPrice: 47500, strategy: "idea", buyTs: now - 3.5 * 3600000 };
  const at = (price, extra) => R.positionStatus({ ...p, ...extra }, { price, ch: {} }, [], "STABLE", now);
  assert.deepStrictEqual([at(54000).level, /lower to 54000/.test(at(54000).reasons[0])], ["WARNING", true]);
  assert.ok(/lower to 53000 \(breaks even\)/.test(at(51000).reasons[0]), at(51000).reasons[0]);
  assert.strictEqual(at(54000, { buyTs: now - 3600000 }).level, "HOLD");
  assert.strictEqual(at(54000, { strategy: "slow" }).level, "HOLD");
  assert.strictEqual(at(57000).level, "SELL");
});

t("pass: listpriset i 3 timmar, sedan lägsta pris utan förlust, efter 12 timmar säljs det ändå", () => {
  const now = Date.now(), p = { eaId: 1, buyPrice: 50000, qty: 1, targetSell: 57000, strategy: "pass", buyTs: now };
  const at = (hours, price, { events = [], regime = "STABLE", ...extra } = {}) =>
    R.positionStatus({ ...p, buyTs: now - hours * 3600000, ...extra }, price && { price, ch: { "6h": -8 } }, events, regime, now);
  assert.strictEqual(at(1, 54000).level, "HOLD");
  assert.strictEqual(at(1, 45000).level, "HOLD");                                  // inget stopp vid −5 %
  assert.deepStrictEqual([at(3.1, 54000).level, at(3.1, 54000).lowerTo], ["WARNING", 54000]);
  assert.strictEqual(at(3.1, 51000).lowerTo, 53000);                               // går jämnt ut
  assert.strictEqual(at(3.1, 58000).level, "HOLD");                                // listpriset är redan lägst
  assert.strictEqual(at(4, 54000, { targetSell: 54000 }).level, "HOLD");           // redan sänkt
  assert.deepStrictEqual([at(12.5, 47000).level, at(12.5, 47000).lowerTo], ["SELL", 47000]);
  assert.strictEqual(at(1, null).level, "HOLD");
  assert.strictEqual(at(4, null).level, "WARNING");
  assert.strictEqual(at(1, 54000, { regime: "MARKET CRASH" }).lowerTo, 54000);
  const soon = at(1, 52000, { events: [{ at: new Date(now + 2 * 3600000).toISOString(), label: "Promo" }] });
  assert.deepStrictEqual([soon.level, soon.lowerTo], ["SELL", 52000]);
});

t("pass: kort att köpa, högst 3 av samma, och det som ska sänkas överst", () => {
  const now = Date.now(), s = R.withDefaults({}), H = 3600000;
  const mk = (id, extra) => ({ ...TIER, id, name: "K" + id, n6: 70, low6: [46000, 46500], ...extra });
  const cards = [mk(1), mk(2, { price: 49000 }), mk(3, { price: 49000, low6: [48500] }), mk(4, { price: 49000, low6: [45000, 46000, 46500] })];
  const pos = (id, eaId, hours, extra) => ({ id, eaId, strategy: "pass", qty: 1, buyPrice: 45500, targetSell: 50000, buyTs: now - hours * H, ...extra });
  const view = (positions, opts) => R.passView(cards, s, positions, { now, regime: "STABLE", events: [], ...opts });
  assert.deepStrictEqual(view([]).buys.map(r => r.c.id), [1, 4, 2, 3]);            // köp nu, sedan närmast och flest träffar; 3 har aldrig varit där
  const three = [pos("a", 1, 1), pos("b", 1, 4), pos("c", 1, 2)], v = view(three);
  assert.ok(!v.buys.some(r => r.c.id === 1));
  assert.deepStrictEqual(v.open.map(o => o.p.id), ["b", "c", "a"]);
  assert.strictEqual(view(three.slice(1)).buys[0].have, 2);
  const done = view([pos("a", 1, 5, { sellPrice: 50000, sellTs: now - H }), pos("b", 1, 40, { sellPrice: 50000, sellTs: now - 30 * H }), { ...pos("c", 1, 1), strategy: "slow" }]);
  assert.deepStrictEqual([done.sold, done.net, done.open.length], [1, 2000, 0]);
  assert.deepStrictEqual([view([], { regime: "VOLATILE" }).paused, view([], { stale: true }).paused, view([], { stale: true }).buys.length], ["unsettled market", "data is too old", 0]);
  const near = view([], { events: [{ at: new Date(now + 5 * H).toISOString() }] });
  assert.deepStrictEqual([near.paused, near.buys.length], [null, view([]).buys.length]);      // ett släpp stoppar inga köp
});

t("pass: bara kort som går att få tag i för köpgränsen", () => {
  const now = Date.now(), s = R.withDefaults({}), mk = (id, price) => ({ ...TIER, id, name: "K" + id, price, n6: 70, low6: [45000, 46500] });
  const ids = (cards, pageVerdicts) => R.passView(cards, s, [], { now, regime: "STABLE", events: [], pageVerdicts }).buys.map(r => r.c.id);
  assert.deepStrictEqual(ids([mk(1, 49000), mk(2, 47500), mk(3, 50500)]), [1, 2]); // närmast först, 3 ligger över normalpriset
  const page = (bin, extra) => ({ 1: { ts: now, verdict: "BEVAKA", buyMax: 47000, sell: 53000, bin, soldHours: 1, ...extra } });
  assert.deepStrictEqual(ids([mk(1, 49000)], page([...Array(5).fill(46500), 50000, 51000])), []);     // 5 Köp nu-sälj/h för 47 000 eller mindre
  assert.deepStrictEqual(ids([mk(1, 49000)], page([...Array(6).fill(47000), 51000])), [1]);
  assert.deepStrictEqual(ids([mk(1, 46500)], page([46500, 50000], { verdict: "KOP" })), [1]); // ligger ute under gränsen nu
  assert.deepStrictEqual(ids([mk(1, 49000)], page([46500, 50000], { ts: now - 3 * 3600000 })), [1]);
});

t("pass: kortet försvinner när FUT.GG-sidan visar högre pris och få sälj, även utan 3-dagarsgrafen", () => {
  const now = Date.now(), s = R.withDefaults({}), genTs = (now - 60000) / 1000;
  const dias = { ...TIER, name: "Dias", price: 46000, n6: 70, low6: [45500, 46500] };                // prisfilen: en billig listning
  const shown = page => R.passView([dias], s, [], { now, genTs, regime: "STABLE", events: [], pageVerdicts: page ? { 1: page } : {} }).buys[0];
  assert.strictEqual(shown(null).buyNow, true);
  const r = { verdict: "BEVAKA", buyMax: 45500, sell: 50000, net: 2000, basis: "normal price + today’s prices", current: 49750 };
  const sales = n => ({ count: 20, perHour: 20, hours: 1, bin: [...Array(n).fill(45000), ...Array(20 - n).fill(49000)] });
  assert.strictEqual(R.pageRecord(r, null, now), null);                                             // bara radarns egna priser
  assert.strictEqual(shown(R.pageRecord(r, sales(2), now)), undefined);
  assert.strictEqual(shown(R.pageRecord({ ...r, current: 47000 }, sales(2), now)), undefined);      // nära, men 2 Köp nu-sälj/h
  assert.deepStrictEqual([shown(R.pageRecord({ ...r, current: 47000 }, sales(6), now)).m, shown(R.pageRecord({ ...r, current: 47000 }, sales(6), now)).buyNow], [47000, false]);
  const later = { ...R.pageRecord(r, sales(2), now - 10 * 60000) };                                  // radarn har mätt igen sedan dess
  assert.strictEqual(R.passView([{ ...dias, price: 45500 }], s, [], { now, genTs, regime: "STABLE", events: [], pageVerdicts: { 1: later } }).buys[0].buyNow, true);
  assert.strictEqual(R.seenBuyNow({ verdict: "BEVAKA", buyMax: 45500, price: 45000 }, 45000), false); // rätt pris men osäkert kort
});

t("pass: samma besked som på FUT.GG när kortet nyss öppnats", () => {
  const now = Date.now(), s = R.withDefaults({}), cards = [{ ...TIER, peak3h: 46500 }];   // går inte att snipa
  const at = pv => R.passView(cards, s, [], { now, regime: "STABLE", events: [], pageVerdicts: { 1: { ts: now, buyMax: 44500, sell: 49000, ...pv } } }).buys[0];
  assert.deepStrictEqual([at({ verdict: "BEVAKA" }).buyMax, at({ verdict: "BEVAKA" }).sell, at({ verdict: "BEVAKA" }).buyNow], [44500, 49000, false]);
  assert.strictEqual(at({ verdict: "KOP", buyMax: 45000 }), undefined);            // 1 550 netto är under 2 000
  assert.strictEqual(at({ verdict: "KOP", buyMax: 45000, sell: 49500 }).buyNow, true);
  assert.strictEqual(at({ verdict: "AVSTA" }), undefined);
  assert.strictEqual(at({ verdict: "AVSTA", ts: now - 3 * 3600000 }).buyMax, 45000); // för gammalt besked: radarns egen gräns, på priset nu
});

t("pass: köp nu bara när priset hållit i två mätningar, och gränsen följer marknaden", () => {
  const now = Date.now(), s = R.withDefaults({}), buys = extra => R.passView([{ ...TIER, n6: 70, low6: [44000, 45000], ...extra }], s, [], { now, regime: "STABLE", events: [] }).buys[0];
  const at = extra => { const r = buys(extra); return [r.m, r.buyNow, r.buyMax]; };
  assert.deepStrictEqual(at({ price: 43000, prev: 43250 }), [43000, true, 43250]);
  assert.deepStrictEqual(at({ price: 43000, prev: 45250 }), [43000, true, 43250]);     // högst 1 % över priset nu
  assert.deepStrictEqual(at({ price: 43000, prev: 49000 }), [43000, false, 45500]);    // en enda billig listning
  assert.deepStrictEqual(at({ price: 43000, radar_price: 49000 }), [43000, false, 45500]);
});

t("pass: listpriset och köpgränsen sänks när kortet säljs lägre på FUTBIN", () => {
  const now = Date.now(), s = R.withDefaults({}), c = { ...TIER, n6: 70, low6: [44000, 45000] };
  const at = ceiling => R.passView([c], s, [], { now, regime: "STABLE", events: [],
    pageVerdicts: R.withFutbinSales({}, { 1: { salesTs: now, bin: Array(6).fill(44000), soldHours: 1, unsold: [], ceiling, salesSrc: "FUTBIN" } }, now) }).buys[0];
  const plain = R.passView([c], s, [], { now, regime: "STABLE", events: [] }).buys[0];
  assert.deepStrictEqual([at(60000).sell, at(60000).buyMax], [plain.sell, plain.buyMax]);
  const capped = at(49000);
  assert.deepStrictEqual([capped.sell, capped.buyMax, capped.net >= 2000], [49000, 44500, true]);
  assert.deepStrictEqual([at(40000), at(0)], [undefined, undefined]);
});

t("fodder: köpsignal när golvet ligger nära botten", () => {
  const mk = (id, price) => ({ id, name: "F" + id, rating: 86, rarity: "Rare", price, p10: 3000, low: 2950, p80: 3700, p90: 3800, med24: 3400, p50: 3400, hours: 20, flags: [], ch: { "6h": -2 } });
  const b = R.fodderBoard([mk(1, 3000), mk(2, 3050), mk(3, 3100), mk(4, 3300)], R.withDefaults({}));
  const r = b.find(x => x.rating === 86);
  assert.strictEqual(r.signal, "BUY");
  assert.ok(r.net > 0 && r.sell > r.buy);
});

t("ett besked per kort: samma priser som i Lazy, Pass och Köpförslag", () => {
  const now = Date.now(), H = 3600000, s = R.withDefaults({}), genTs = now / 1000 - 60, one = { stale: false, regime: "STABLE", events: [], now, genTs };
  const c = { ...TIER, prev: 45000, low6: Array(15).fill(46000), n6: 60 };
  const advice = (extra, opts, positions = []) => R.cardAdvice({ ...c, ...extra }, s, positions, { ...one, ...opts });
  const list = (view, extra) => R[view]([{ ...c, ...extra }], s, [], one).buys[0];

  const buy = advice({}), lazy = list("lazyList", {});
  assert.deepStrictEqual([buy.verdict, buy.from, buy.buyMax, buy.sell, buy.net], ["KOP", "Lazy", lazy.buyMax, lazy.sell, R.netProfit(lazy.buyMax, lazy.sell)]);
  const wait = advice({ price: 48000, prev: 48000 }), pass = list("passView", { price: 48000, prev: 48000 });
  assert.deepStrictEqual([wait.verdict, wait.from, wait.buyMax, wait.sell, /2.000 below the price now/.test(wait.reason)], ["BEVAKA", "Session", pass.buyMax, pass.sell, true]);
  const low = advice({ price: 47000, prev: 47000, peak3h: 48900, low6: [45000] });   // har inte varit 2 000 över priset nu
  assert.deepStrictEqual([low.verdict, low.buyMax, /47.000 is too high/.test(low.reason)], ["BEVAKA", 45500, true]);
  const single = advice({ prev: 52000 });                                          // en enda billig listning
  assert.deepStrictEqual([single.verdict, /one cheap listing/.test(single.reason)], ["BEVAKA", true]);

  const why = (...args) => { const a = advice(...args); assert.deepStrictEqual([a.verdict, a.buyMax], ["AVSTA", undefined]); return a.reason; };
  assert.match(why({ price: 51000, prev: 51000 }), /the price 51.000 is too far above the buy limit 47.000/);
  assert.match(why({ price: 47000, prev: 47000, peak3h: 48900 }), /not been down to the buy limit/);
  assert.match(why({}, { stale: true }), /data is too old/);
  assert.match(why({}, { regime: "MARKET CRASH" }), /unsettled market/);
  assert.match(why({}, {}, [{ strategy: "pass", eaId: 1, qty: 3 }]), /you already have 3/);
  assert.match(why({}, { pageVerdicts: { 1: { ts: now, verdict: "AVSTA", buyMax: 40000, sell: 45000, price: 45000 } } }), /the FUT.GG page advises against it/);
  const sales = ceiling => ({ pageVerdicts: { 1: { ts: now, salesTs: now, bin: [ceiling], unsold: [], soldHours: 1, ceiling, salesSrc: "FUTBIN" } } });
  assert.match(why({}, sales(0)), /sells for too little on FUTBIN/);
  assert.deepStrictEqual([advice({}, sales(50000)).sell, advice({}, sales(50000)).listSold], [50000, 1]);

  const fb = { 1: { price: 47250, ts: now, updatedMin: 0, platform: "console" } };  // nyare pris på FUTBIN-sidan gäller
  assert.deepStrictEqual([advice({}, { fbPrices: fb }).verdict, advice({}, { fbPrices: fb }).price], ["KOP", 47250]);
  assert.strictEqual(advice({}, { fbPrices: { 1: { ...fb[1], ts: now - H } } }).price, 45000);
});

t("snipa: köp 2–3k under priset nu, lista 2–5k över där kortet varit uppe", () => {
  const now = Date.now(), genTs = now / 1000 - 60, s = R.withDefaults({}), one = { stale: false, regime: "STABLE", events: [], now, genTs };
  const card = extra => ({ ...TIER, price: 49000, prev: 49000, low6: Array(15).fill(47000), n6: 60, ...extra });
  const at = (extra, opts) => { const r = R.passView([card(extra)], s, [], { ...one, ...opts }).buys[0]; return r && r.tier === "snipe" ? [r.buyMax, r.sell] : null; };
  assert.deepStrictEqual(at({}), [47000, 53000]);                                  // kortet når 53 000 inom 3 h
  assert.deepStrictEqual(at({ peak3h: 60000 }), [47000, 54000]);                   // högst 5 000 över
  assert.strictEqual(at({ peak3h: 50750 }), null);                                 // har inte varit 2 000 över
  assert.strictEqual(at({ price: 50500, prev: 50500 }), null);                     // dyrare än normalpriset
  assert.strictEqual(at({ liq: 0.59 }), null);                                     // säljs för sällan
  const dearCard = (price, peak3h) => ({ price, prev: price, peak3h, med3: price, med24: price, p10: price * 0.92, lo24: price * 0.92, p50: price, p80: price * 1.03, p90: price * 1.08, low6: [] });
  const dear = (...args) => at(dearCard(...args));
  assert.deepStrictEqual(dear(100000, 110000), [97500, 105000]);                   // 2 500 under för att ge 2 000 netto
  assert.strictEqual(dear(118000, 130000), null);                                  // skatten äter upp vinsten
  for (const [buy, sell] of [at({}), dear(100000, 110000)]) assert.ok(R.netProfit(buy, sell) >= 2000);
  assert.deepStrictEqual([dear(40000, 45000), dear(39000, 44000)], [[38000, 45000], null]);   // köpgränsen högst 5 % under priset nu
  const cheap = { ...dearCard(28000, 32000), price: 27500, prev: 27500, vol: 3, touches: 6, ch: {} };   // under 30 000: bara när listningen är hittad
  // Listningen du letar efter på sidan du har öppen är ett köp och sänker inte köpgränsen
  const open = card(dearCard(100000, 110000)), plan = R.pagePlan(open, 97500, s, one);
  assert.deepStrictEqual([plan.tier, plan.buyMax, plan.sell], ["snipe", 97500, 105000]);
  const seen = { pageVerdicts: { 1: { ts: now, verdict: "KOP", buyMax: 97500, sell: 105000, price: 97500 } } };
  assert.strictEqual(R.cardAdvice(open, s, [], { ...one, ...seen }).verdict, "KOP");
  const found = { pageVerdicts: { 1: { ts: now, verdict: "KOP", buyMax: 25500, sell: 32000, price: 25500 } } };
  const bought = extra => R.passView([card({ ...cheap, ...extra })], s, [], { ...one, ...found }).buys.map(r => r.buyNow);
  assert.deepStrictEqual([at(cheap), bought({}), bought({ trend: -8 })], [null, [true], []]);
  assert.deepStrictEqual([R.pagePlan(card(), 49000, s, one).tier, R.pagePlan(card(), 49000, s, { ...one, regime: "VOLATILE" }).tier], ["snipe", "under"]);
});

t("snipa: listningen du letar efter flyttar inte köpgränsen och ger samma besked överallt", () => {
  const now = Date.now(), genTs = now / 1000 - 60, s = R.withDefaults({}), one = { stale: false, regime: "STABLE", events: [], now, genTs };
  const mk = (price, market, peak3h, extra) => ({ ...TIER, price, prev: price, peak3h, med3: market, med24: market, p50: market, p10: market * 0.92, lo24: market * 0.92, p80: market * 1.03, p90: market * 1.08, low6: [], n6: 60, vol: 3, touches: 6, ch: {}, ...extra });
  const prices = a => a && [a.verdict ?? a.tier, a.buyMax, a.sell], dear = mk(100000, 100000, 110000);
  // Listningen kommer in via prisfilen, eller som radarns nya mätning
  for (const held of [{ radar_price: 100000 }, { prev: 100000 }, { prev: 100500 }]) {
    const c = { ...dear, price: 97500, ...held }, a = R.cardAdvice(c, s, [], one);
    assert.deepStrictEqual([prices(R.pagePlan(c, 97500, s, one)), prices(a), /one cheap listing/.test(a.reason)], [["snipe", 97500, 105000], ["BEVAKA", 97500, 105000], true]);
  }
  assert.deepStrictEqual(prices(R.cardAdvice({ ...dear, price: 99000, prev: 100000 }, s, [], one)), ["BEVAKA", 96500, 104000]);   // inte nere än: priset nu gäller
  // Sparade priser för en snipa gäller inte när priset hållit i två mätningar: då är det marknadspriset
  const old = { pageVerdicts: { 1: { ts: genTs * 1000 - 60000, verdict: "BEVAKA", buyMax: 97500, sell: 105000, price: 100000, tier: "snipe" } } };
  assert.deepStrictEqual(prices(R.cardAdvice({ ...dear, price: 97500, prev: 97500 }, s, [], { ...one, ...old })), ["BEVAKA", 94500, 102000]);
  assert.strictEqual(R.pageRecord({ verdict: "KOP", buyMax: 1, sell: 2, basis: "graph", plan: { tier: "snipe" } }, null, now).tier, "snipe");
  // Listningen syns på FUTBIN: kortet bedöms på marknadspriset, och texten räknar från priset som visas
  const fb = (c, price) => R.cardAdvice(c, s, [], { ...one, fbPrices: { 1: { price, ts: now, updatedMin: 0, platform: "console" } } });
  const small = mk(18500, 19000, 23000);
  assert.deepStrictEqual([prices(fb(small, 16500)), /one cheap listing/.test(fb(small, 16500).reason), /500 below the price now/.test(fb(small, 17000).reason)], [["BEVAKA", 16500, 23000], true, true]);
  assert.deepStrictEqual(prices(R.pagePlan(mk(11500, 11750, 13750), 9500, s, one)), ["snipe", 9500, 13750]);           // under 10 000 bara när den är hittad
  assert.strictEqual(R.pagePlan(mk(9900, 10000, 13000), 9900, s, one), null);
  // Hittad på sidan: köp även om få sålts så billigt, och kortet är kvar i listan
  const cheap = mk(27500, 28000, 32000), sold = { salesTs: now, sph: 15, bin: [25500, ...Array(14).fill(31000)], soldHours: 1 };
  const seen = { pageVerdicts: { 1: { ts: now, ...sold, verdict: "KOP", buyMax: 25500, sell: 32000, price: 25500, tier: "snipe" } } };
  assert.deepStrictEqual([prices(R.cardAdvice(cheap, s, [], { ...one, ...seen })), R.topFlips([cheap], s, [], { ...one, ...seen }).buys.length], [["KOP", 25500, 32000], 1]);
  assert.strictEqual(R.pagePlan(cheap, 25500, s, { ...one, page: sold }).tier, "snipe");
  assert.strictEqual(R.pagePlan(cheap, 27500, s, { ...one, page: sold }), null);
  // Få sålda 2 000 under men fler på 6 % under: sidan och listan går båda till 6 % under
  const mid = { ...TIER, price: 48000, prev: 48000, low6: Array(15).fill(46000), n6: 60 }, few = { salesTs: now, sph: 15, bin: [...Array(6).fill(47000), ...Array(9).fill(52000)], soldHours: 1 };
  assert.deepStrictEqual([R.pagePlan(mid, 48000, s, { ...one, page: few }).buyMax, R.cardAdvice(mid, s, [], { ...one, pageVerdicts: { 1: { ts: now, ...few } } }).buyMax], [47000, 47000]);
  const onTier = { pageVerdicts: { 1: { ts: now, verdict: "KOP", buyMax: 47000, sell: 53000, price: 46000, tier: "under" } } };
  assert.deepStrictEqual([prices(R.pagePlan(mid, 46000, s, one)), prices(R.cardAdvice(mid, s, [], { ...one, ...onTier }))], [["under", 47000, 53000], ["KOP", 47000, 53000]]);
  // Köpförslag under 30 000: KÖP NU ligger kvar, och en hittad snipa syns i listan på FUT.GG
  const idea = { ...TIER, price: 20000, prev: 20000, med3: 21000, med24: 22500, p10: 19500, p50: 22500, p80: 24500, p90: 25000, low: 19000, lo24: 19500, peak3h: 24000, vol: 3, liq: 0.7, liq3: 0.7, touches: 6, ch: {}, low6: [18000], n6: 60 };
  assert.deepStrictEqual(prices(R.cardAdvice(idea, s, [], one)), ["KOP", 20000, 23500]);
  const up = { ...idea, price: 21000, prev: 21000 }, hit = { ...one, pageVerdicts: { 1: { ts: now, verdict: "KOP", buyMax: 19000, sell: 24000, price: 19000, tier: "snipe" } } };
  assert.deepStrictEqual([R.cardAdvice(up, s, [], one).verdict, prices(R.cardAdvice(up, s, [], hit)), R.topFlips([up], s, [], hit).buys.length], ["BEVAKA", ["KOP", 19000, 24000], 1]);
  // Kort som är KÖP NU i Lazy får ingen rad med lägre pris i Pass
  const lazy = mk(89500, 93500, 98000);
  assert.deepStrictEqual([R.lazyList([lazy], s, [], one).buys.length, R.passView([lazy], s, [], one).buys.filter(r => r.tier === "snipe").length], [1, 0]);
});

t("kortsidan: ett pris som nästan aldrig går att få är inget att vänta på", () => {
  const FE = require("../extension/analysis.js"), now = Date.now(), s = R.withDefaults({}), one = { stale: false, regime: "STABLE", events: [], now, genTs: now / 1000 - 60 };
  // Kortet som gav nästan inga träffar 29 dec 2026: pris 115 000, dygnslägsta 109 000, normalpris 117 000
  const c = { ...TIER, price: 115000, prev: 115000, med3: 117000, med24: 117000, lo24: 109000, p10: 110000, p50: 117000, p80: 118000, p90: 121000, peak3h: 118000, low: 108000, high: 123000, low6: Array(15).fill(112000), n6: 60 };
  const page = (type, n, price) => R.pageRecord(null, FE.analyseSales([...Array(40).fill(117000), ...Array(n).fill(price)].map((p, i) => ({ minutesAgo: 60, price: p, type: i < 40 ? "Buy Now" : type }))), now);
  const verdict = (card, price, sales, risk = null) => {
    const plan = R.pagePlan(card, price, s, { ...one, page: sales });
    return R.pageVerdict(FE.verdict({ current: price, radar: { risk, conf: "HIGH", touches: 5, plan } }), card, sales, risk, now);
  };
  const far = verdict(c, 115000, null);
  assert.deepStrictEqual([far.plan.tier, far.buyMax, far.verdict, far.reason], ["low", 109000, "AVSTA", R.cardAdvice(c, s, [], one).reason]);     // samma ord som listan
  assert.match(far.reason, /the price 115.000 is too far above the buy limit 109.000/);
  const near = { ...c, price: 112000, prev: 112000, peak3h: 113000, low6: Array(15).fill(109000) }, calm = verdict(near, 112000, null);
  assert.deepStrictEqual([calm.plan.tier, calm.buyMax, calm.verdict], ["low", 109000, "BEVAKA"]);
  assert.match(verdict({ ...near, low6: Array(15).fill(110000) }, 112000, null).reason, /not been down to the buy limit/);
  // Minst 6 Köp nu-sälj i timmen för köpgränsen. Buden räknas inte: de går inte att få med en Köp nu-sökning.
  assert.deepStrictEqual([["Buy Now", 6], ["Buy Now", 5], ["Bid", 30]].map(([type, n]) => verdict(near, 112000, page(type, n, 109000)).verdict), ["BEVAKA", "AVSTA", "AVSTA"]);
  assert.match(verdict(near, 112000, page("Bid", 30, 109000)).reason, /too few Buy Now sales at 109.000 or less/);
  assert.strictEqual(verdict(near, 112000, null, "crashing").reason, "Not a buy: crashing.");
  assert.deepStrictEqual([verdict(c, 109000, page("Bid", 30, 109000)).verdict, verdict(c, 109000, null, "choppy graph").reason], ["KOP", "Not a buy: choppy graph."]);   // priset är redan rätt
  // Sidans graf väger upp en låg säkerhetspoäng, som i listan. Saknar sidan pris gäller radarns.
  const weak = graph => R.pageVerdict({ verdict: "BEVAKA", buyMax: 109000, current: 112000, basis: graph }, near, null, "only 3 of 6 confidence points", now).verdict;
  assert.deepStrictEqual([weak("graph + sales"), weak("sales")], ["BEVAKA", "AVSTA"]);
  const unpriced = card => R.pageVerdict({ verdict: "BEVAKA", buyMax: 109000, current: null }, card, null, null, now).verdict;
  assert.deepStrictEqual([unpriced(near), unpriced(c)], ["BEVAKA", "AVSTA"]);
  // Sidans försäljningar räknas in i varningen: säljs sällan enligt radarn, ofta på sidan, men grafen är hackig
  const rough = { ...near, ch: {}, liq: 0.2, liq3: 0.2, vol: 30 };
  assert.deepStrictEqual([null, 30].map(sph => R.radarRisk(rough, s, one, sph).risk), [null, "choppy graph"]);
  const snipe = { ...c, peak3h: 122000 };
  assert.deepStrictEqual([verdict(snipe, 115000, null).plan.tier, verdict(snipe, 115000, null).verdict], ["snipe", "BEVAKA"]);
  assert.strictEqual(R.pageVerdict(FE.verdict({ current: 14250, graph: { ceiling: 15500, median: 14500, lazyLevel: 15500, touches: 3 } }), undefined, null, null, now).verdict, "BEVAKA");   // kort utan egen historik
  assert.strictEqual(R.pageVerdict(FE.verdict({ current: 15500, graph: { ceiling: 15500, median: 14500, lazyLevel: 15500, touches: 3 } }), undefined, null, null, now).verdict, "AVSTA");
});

t("träffar: Köp nu-sälj i timmen för köpgränsen följer med till listan", () => {
  const now = Date.now(), s = R.withDefaults({}), one = { stale: false, regime: "STABLE", events: [], now, genTs: now / 1000 - 60 };
  const c = { ...TIER, price: 48000, prev: 48000, low6: Array(15).fill(46000), n6: 60 }, sold = n => ({ pageVerdicts: { 1: { ts: now, salesTs: now, sph: 15, bin: [...Array(n).fill(46000), ...Array(20).fill(53000)], soldHours: 1 } } });
  assert.deepStrictEqual([R.cardAdvice(c, s, [], one).hits, R.cardAdvice(c, s, [], { ...one, ...sold(9) }).hits, R.cardAdvice(c, s, [], { ...one, ...sold(5) }).verdict], [null, 9, "AVSTA"]);
});

t("riktiga sälj: köp- och listpris följer vad kortet säljs för, inte lägsta priset i historiken", () => {
  const FE = require("../extension/analysis.js"), now = Date.now(), s = R.withDefaults({}), one = { stale: false, regime: "STABLE", events: [], now, genTs: now / 1000 - 60 };
  // Wesley Sneijder 29 dec 2026: panelen sa avstå och listpris 79 500, men kortet såldes för 83 000–84 000 varannan minut
  const card = extra => ({ ...TIER, price: 78000, prev: 78000, med3: 80000, med24: 82000, lo24: 73150, p10: 74000, p50: 81000, p80: 84000, p90: 86000, peak3h: 79500, low: 70000, high: 90000, low6: [], n6: 60, ch: {}, vol: 5.97, ...extra });
  const bin = [80000, 79000, 78500, 80500, 72000, 84500, 77000, 77000, 79000, 82000, 79000, 79000, 80500, 82500, 74500, 76500, 77000, 74000, 81500, 83000, 76500, 77500, 84000, 79500, 79000, 83000, 75000, 83500, 84000, 70500, 84000, 82500, 82000, 83000, 84000, 77000, 81000, 83000, 82000, 74500, 83500, 79500, 82500, 88500, 83500, 75000, 83000];
  const sold = (prices = bin, minutes = 30) => R.pageRecord(null, FE.analyseSales(prices.map(price => ({ minutesAgo: minutes, price, type: "Buy Now" })), minutes), now);
  const both = (c, page, at = now) => {
    const o = { ...one, now: at }, p = R.pagePlan(c, c.price, s, { ...o, page, sellCap: page.ceiling }), a = R.cardAdvice(c, s, [], { ...o, pageVerdicts: { 1: page } });
    return [p && p.sales ? [p.buyMax, p.sell] : null, a.verdict, a.buyMax, a.sell];
  };
  assert.deepStrictEqual(both(card(), sold()), [[76500, 83000], "BEVAKA", 76500, 83000]);
  assert.ok(R.netProfit(76500, 83000) >= 2000);
  // Säljs kortet aldrig 2 000 under mitten är det inget köpläge, och sälj äldre än 2 h ger inga priser
  assert.deepStrictEqual(both(card(), sold(bin.map(p => Math.max(p, 77000))))[0], null);
  assert.deepStrictEqual(both(card(), sold(), now + 121 * 60000)[0], null);
  assert.deepStrictEqual(both(card(), sold(), now + 90 * 60000)[0], [76500, 83000]);     // kortet ligger kvar i listan
  assert.deepStrictEqual(both(card(), sold(bin.slice(0, 19)))[0], null);              // för få sälj
  // Högst 5 000 över mitten, och samma krav som annars på kortet
  assert.strictEqual(both(card(), sold(bin.map(p => (p >= 82000 ? 95000 : p))))[0][1], 84000);
  // Ligger kortet på köpgränsen är det ett köp i 30 minuter, sedan ska det öppnas igen
  const up = { price: 76000, prev: 76000, med3: 79000, peak3h: 84000 }, at = (c, min) => R.cardAdvice(c, s, [], { ...one, now: now + min * 60000, pageVerdicts: { 1: { ...sold(), verdict: "KOP", buyMax: 76500, sell: 83000, price: 76000, sales: true } } }).verdict;
  assert.deepStrictEqual([5, 29, 31, 90].map(min => at(card(up), min)), ["KOP", "KOP", "BEVAKA", "BEVAKA"]);
  const onPage = (min, extra) => { const t = now + min * 60000, c = card({ ...up, ...extra }), plan = R.pagePlan(c, 76000, s, { ...one, now: t, page: sold(), sellCap: 83000 });
    return R.pageVerdict({ verdict: "KOP", buyMax: 76500, sell: 83000, plan }, c, sold(), null, t).verdict; };
  assert.deepStrictEqual([onPage(5), onPage(31)], ["KOP", "BEVAKA"]);
  // Når lägsta priset sällan listpriset 83 000 är det SÖK, på sidan och i listan
  assert.deepStrictEqual([82500, 83000].map(peak3h => [onPage(5, { peak3h }), at(card({ ...up, peak3h }), 5)]), [["BEVAKA", "BEVAKA"], ["KOP", "KOP"]]);
  assert.match(R.cardAdvice(card({ ...up, peak3h: 82500 }), s, [], { ...one, pageVerdicts: { 1: sold() } }).reason, /The lowest price rarely reaches 83,000/);
  // Säljen är äldre än beskedet (gammal flik), och träffarna räcker inte: SÖK med orsaken
  const saved = { ...sold(), verdict: "KOP", buyMax: 76500, sell: 83000, price: 76000, tier: "snipe", sales: true }, listed = (page, extra) => R.cardAdvice(card({ ...up, ...extra }), s, [], { ...one, pageVerdicts: { 1: page } });
  assert.match(listed({ ...saved, salesTs: now - 31 * 60000 }).wait, /older than 30 minutes/);
  const few = { ...saved, bin: Array(25).fill(83000).concat(Array(20).fill(79000)) };
  assert.deepStrictEqual([listed(few, { peak3h: 82500 }).verdict, /rarely reaches/.test(listed(few, { peak3h: 82500 }).wait)], ["BEVAKA", true]);
  // Nyare och lägre sälj på FUTBIN: de sparade priserna från FUT.GG gäller inte längre, i listan och i Pass
  for (const drop of [1500, 2500, 4000]) {
    const { ts, ...sales } = sold(bin.map(p => (p < 82500 ? p - drop : p))), lower = { ...sales, unsold: [], salesSrc: "FUTBIN", ceiling: 83000 }, first = { ...saved, ts: now - 600000, salesTs: now - 600000 };
    const pageVerdicts = R.withFutbinSales({ 1: first }, { 1: lower }, now), c = card(up), plan = R.pagePlan(c, c.price, s, { ...one, page: pageVerdicts[1], sellCap: 83000 });
    const pass = R.passView([c], s, [], { ...one, pageVerdicts }).buys[0], a = R.cardAdvice(c, s, [], { ...one, pageVerdicts });
    assert.deepStrictEqual([a.verdict, a.buyMax, a.sell, pass.buyNow, pass.buyMax, pass.sell], [plan.buyNow ? "KOP" : "BEVAKA", plan.buyMax, plan.sell, plan.buyNow, plan.buyMax, plan.sell]);
    assert.ok(a.buyMax < 76500);
  }
  // Priserna kan bygga på FUTBIN-sälj som är äldre än besöket på FUT.GG, och ett kort utan prishistorik får aldrig KÖP NU
  const { salesTs, bin: _, ...bare } = saved;
  assert.match(R.seenWait({ ...bare, pricedTs: now - 31 * 60000 }, card(up), now), /older than 30 minutes/);
  assert.strictEqual(R.seenVerdict({ ...bare, pricedTs: now - 121 * 60000 }, now), null);
  assert.match(R.seenWait(saved, null, now), /price history is missing/);
  // Utan plan från radarn räknar sidan priserna på säljen själv. Samma krav där
  const own = (sell, min) => R.pageVerdict({ verdict: "KOP", buyMax: 76000, sell, basis: "sales" }, card(up), sold(), null, now + min * 60000).verdict;
  assert.deepStrictEqual([own(84000, 5), own(84500, 5), own(84000, 31)], ["KOP", "BEVAKA", "BEVAKA"]);
  assert.deepStrictEqual(["sales", "graph"].map(basis => R.pageRecord({ verdict: "KOP", buyMax: 1, sell: 2, basis }, FE.analyseSales(bin.map(price => ({ minutesAgo: 1, price, type: "Buy Now" })), 30), now).sales), [true, false]);
  // Faller kortet gäller de 12 senaste säljen, inte mitten av alla
  const falling = [...Array(12).fill(76000), ...Array(30).fill(82000), ...Array(10).fill(74000)];
  assert.ok(both(card({ price: 77000, prev: 77000 }), sold(falling))[2] <= 74000);
  assert.strictEqual(FE.analyseSales([{ minutesAgo: 9, price: 80000, type: "Buy Now" }, { minutesAgo: 1, price: 76000, type: "Buy Now" }]).bin[0], 76000);
  // Köpgränsen får ligga mer än 5 % under priset nu när kortet ofta säljs så billigt
  assert.deepStrictEqual(both(card({ price: 82000, prev: 82000, med3: 83000 }), sold())[0], [76500, 83000]);
  // Nyare sälj från FUT.GG går före äldre från FUTBIN, på sidan och i listan
  const old = { ...sold(bin.map(p => p - 9000)), salesTs: now - 3600000, salesSrc: "FUTBIN", unsold: [], ceiling: 83000 }, merged = R.withFutbinSales({ 1: sold() }, { 1: old }, now)[1];
  assert.deepStrictEqual([merged.salesTs, merged.salesMedian, merged.unsold], [now, sold().salesMedian, null]);
  assert.deepStrictEqual(both(card(), merged)[0], [76500, 83000]);
  for (const bad of [{ holo: "x" }, { in_packs: true }, { ch: { "6h": -20 } }]) assert.strictEqual(both(card(bad), sold())[1], "AVSTA");
  assert.strictEqual(both(card({ liq: 0.3, liq3: 0.3, vol: 3, touches: 6 }), sold())[1], "BEVAKA");       // säljs ofta på sidan, vad radarn än gissar
});

t("bästa flippen nu: kort du öppnat som inte håller räknas i den tomma listan", () => {
  const now = Date.now(), s = R.withDefaults({}), one = { now, genTs: now / 1000 - 60, regime: "STABLE", events: [] };
  const c = { ...TIER, price: 48000, prev: 48000, low6: Array(15).fill(46000), n6: 60 }, page = { ts: now, salesTs: now, sph: 25, salesMedian: 50000, ceiling: 51000, soldHours: 1, bin: Array(25).fill(50000) };
  const top = pageVerdicts => { const f = R.topFlips([c], s, [], { ...one, pageVerdicts }); return [f.buys.length, f.dropped]; };
  assert.deepStrictEqual([top({}), top({ 1: page })], [[1, 0], [0, 1]]);
});

t("marknadsläget sänks när FUTBIN Index 100 faller", () => {
  const now = Date.now(), s = R.withDefaults({}), state = (change, base = "STABLE", age = 0) =>
    R.marketState({ state: base, reason: "r" }, { ts: now - age * 3600000, indices: [{ name: "Index 100", change }] }, s, now).state;
  assert.deepStrictEqual([state(-2), state(-3), state(-5), state(-3, "MARKET CRASH"), state(-9, "STABLE", 4)], ["STABLE", "VOLATILE", "MARKET CRASH", "MARKET CRASH", "STABLE"]);
  assert.deepStrictEqual(R.marketState({ state: "STABLE" }, null, s, now), { state: "STABLE", note: null });
});

t("livepriser: nyare prisfil byter priset, felprisade listningar och gamla filer gör det inte", () => {
  const card = { id: 1, price: 50000, med24: 50000 }, data = { generated_at: 1000, cards: [card, { ...card, id: 2 }] };
  const live = (prices, ts = 2000000) => R.withLivePrices(data, { ts, prices });
  assert.deepStrictEqual(live({ 1: 47000 }).cards, [{ ...card, radar_price: 50000, price: 47000, price_ts: 2000000 }, data.cards[1]]);
  assert.deepStrictEqual(live({ 1: 20000 }).cards[0], { ...card, radar_price: 50000, live_odd: 20000 });
  const again = R.withLivePrices(live({ 1: 47000 }), { ts: 3000000, prices: { 1: 46000 } }).cards[0];
  assert.deepStrictEqual([again.radar_price, again.price, again.price_ts], [50000, 46000, 3000000]);
  for (const same of [live({ 1: 47000 }, 900000), live({ 1: 50000 }), R.withLivePrices(data, null), R.withLivePrices(data, { error: "nere" })]) assert.strictEqual(same, data);
  assert.strictEqual(card.price, 50000);
});

t("livepriser: ett fall räknas som stabilt först när det står i två prisfiler", () => {
  const data = { generated_at: 1000, cards: [{ id: 1, price: 50000, med24: 50000 }] };
  const first = R.withLivePrices(data, { ts: 2000000, prices: { 1: 47000 }, before: { 1: 50000 } });
  assert.strictEqual(R.steadyPrice(first.cards[0], 47000), 50000);
  const second = R.withLivePrices(first, { ts: 2060000, prices: { 1: 47000 }, before: { 1: 47000 } }).cards[0];
  assert.deepStrictEqual([second.price, second.radar_price, R.steadyPrice(second, 47000)], [47000, 50000, 47000]);
  const single = R.withLivePrices(first, { ts: 2060000, prices: { 1: 46000 } }).cards[0];   // ingen fil före: radarns pris gäller
  assert.deepStrictEqual([single.live_prev, R.steadyPrice(single, 46000)], [undefined, 50000]);
});

t("bästa flippen nu: bara kort som säljs ofta, köpbara först, högst fem", () => {
  const now = Date.now(), s = R.withDefaults({}), base = { ...TIER, prev: 45000, low6: Array(15).fill(46000), n6: 60, liq: 0.7, liq3: 0.7, ch: {}, vol: 3, touches: 6, p10: 45000, p90: 55000 };
  const wait = { price: 48000, prev: 48000 }, cards = [{ ...base, ...wait, id: 1, liq: 0.8 }, { ...base, id: 2, liq: 0.6 }, { ...base, id: 3, liq: 0.59 }, { ...base, id: 4, liq: 0.65 }];
  const top = (list, opts) => R.topFlips(list, s, [], { now, genTs: now / 1000 - 60, regime: "STABLE", events: [], ...opts });
  assert.deepStrictEqual(top(cards).buys.map(a => [a.c.id, a.verdict]), [[4, "KOP"], [2, "KOP"], [1, "BEVAKA"]]);
  assert.strictEqual(top(Array.from({ length: 9 }, (_, i) => ({ ...base, id: i + 1 }))).buys.length, 5);
  assert.deepStrictEqual(top(cards, { regime: "MARKET CRASH" }), { paused: "unsettled market", buys: [], dropped: 0, warning: null });
});

t("bästa flippen nu: kort som radarn varnar för är inget köp", () => {
  const now = Date.now(), s = R.withDefaults({}), opts = { now, genTs: now / 1000 - 60, regime: "STABLE", events: [] };
  const shaky = { ...TIER, prev: 25000, price: 25000, p10: 24000, p50: 27000, med24: 27000, med3: 28000, peak3h: 29500, p80: 29000, p90: 34000, low: 23500, high: 35000, low24: 23500, low6: Array(15).fill(25000), n6: 60, liq: 0.7 };
  assert.strictEqual(R.lazyList([shaky], s, [], opts).buys.length, 1);
  const a = R.cardAdvice(shaky, s, [], opts);
  assert.deepStrictEqual([a.verdict, a.risk, a.reason], ["BEVAKA", "starting to fall", "The price is right, but the card is uncertain: starting to fall."]);
  assert.deepStrictEqual(R.topFlips([shaky], s, [], opts).buys, []);
});

t("underlaget till beskedet: gammal data, fallande index, släpp, FUTBIN-pris och FUTBIN-sälj räknas med", () => {
  const now = Date.now(), H = 3600000, d = { generated_at: now / 1000 - 600, last_snapshot: now / 1000 - 600, regime: { state: "STABLE" }, events: [{ at: new Date(now + 9 * H).toISOString(), label: "x" }] };
  const input = (saved, data = d) => R.adviceInput(data, { ...R.SAVED, ...saved }, now).opts;
  const sales = { 1: { salesTs: now, sph: 9, bin: [], ceiling: 1 } }, prices = { 1: { price: 5 } };
  assert.deepStrictEqual([input({}).stale, input({}, { ...d, last_snapshot: now / 1000 - 5 * 3600 }).stale], [false, true]);
  assert.strictEqual(input({ futbinMarket: { ts: now, indices: [{ name: "Index 100", change: -6 }] } }).regime, "MARKET CRASH");
  assert.deepStrictEqual([input({}).events, input({ futbinPrices: prices }).fbPrices, input({ futbinSales: sales }).pageVerdicts[1].sph], [d.events, prices, 9]);
});

t("besked: sällan sålda kort är inget köp, och fredag före kl 19 ger bara en varning", () => {
  const now = Date.now(), s = R.withDefaults({}), c = { ...TIER, prev: 45000, low6: Array(15).fill(46000), n6: 60 }, one = { stale: false, regime: "STABLE", events: [], now, genTs: now / 1000 - 60 };
  const rate = sph => ({ ...one, pageVerdicts: { 1: { ts: now, salesTs: now, sph, bin: [], soldHours: 1 } } });
  assert.deepStrictEqual([R.cardAdvice(c, s, [], rate(5)).risk, R.cardAdvice(c, s, [], rate(5)).verdict], ["rarely sells", "BEVAKA"]);
  assert.strictEqual(R.cardAdvice(c, s, [], rate(6)).verdict, "KOP");
  assert.strictEqual(R.lazyList([c], s, [], rate(5)).buys[0].risk, "rarely sells");
  const friday = { ...one, window: { buy_ok: false, label: "New content at 19:00 – wait to buy" } };
  const flips = R.topFlips([c], s, [], friday);
  assert.deepStrictEqual([flips.paused, R.lazyList([c], s, [], friday).paused, R.passView([c], s, [], friday).paused], [null, null, null]);
  assert.ok(/at 19:00/.test(flips.warning) && R.topFlips([c], s, [], one).warning === null);
  assert.strictEqual(R.cardAdvice(c, s, [], { ...friday, ...rate(6), window: friday.window }).verdict, "KOP");
  assert.strictEqual(R.adviceInput({ window: friday.window, regime: {} }, R.SAVED, now).opts.window, friday.window);
});

console.log(`lib: ${n} tester OK`);
