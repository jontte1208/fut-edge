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
  assert.ok(!R.isBuy(R.applyUser({}, strat({ components: strong, caps: ["låg datapålitlighet"] }), s, 1, "STABLE").signal));
  assert.ok(!R.isBuy(R.applyUser({}, strat({ components: strong, valid: false }), s, 1, "STABLE").signal));
});

t("bankrulle: per spelare, korttyp, kapital och marknadsläge", () => {
  const s = R.withDefaults({});
  assert.deepStrictEqual(R.maxQty(20000, "BUY", "Ikoner", 1, s, [], "STABLE"), { qty: 5, limit: "per spelare" });
  assert.strictEqual(R.maxQty(20000, "STRONG BUY", "Ikoner", 1, s, [], "STABLE").qty, 7);
  assert.strictEqual(R.maxQty(20000, "BUY", "Ikoner", 1, s, [], "VOLATILE").qty, 2);
  assert.strictEqual(R.maxQty(20000, "BUY", "Ikoner", 1, s, [], "MARKET CRASH").qty, 0);
  const held = [{ eaId: 1, group: "Ikoner", qty: 4, buyPrice: 20000 }];
  assert.strictEqual(R.maxQty(20000, "BUY", "Ikoner", 1, s, held, "STABLE").qty, 1);
  const big = [{ eaId: 9, group: "Ikoner", qty: 1, buyPrice: 590000 }];
  assert.deepStrictEqual(R.maxQty(20000, "BUY", "Ikoner", 1, s, big, "STABLE"), { qty: 0, limit: "per korttyp" });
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
  assert.strictEqual(R.riskOf({ flags: ["PRISHOPP"], reliability: 80 }, "STABLE").level, "HÖG");
  assert.strictEqual(R.riskOf({ flags: [], range_pct: 8, reliability: 80 }, "STABLE").level, "LÅG");
  assert.strictEqual(R.riskOf({ flags: [], range_pct: 20, reliability: 80 }, "STABLE").level, "MEDEL");
});

t("bestFor: texttabell och sortering", () => {
  const card = { id: 5, strategies: [
    { key: "safe", valid: false, reasons: [0], score: 60, signal: "HOLD/WAIT", components: comp },
    Object.assign(strat(), { reasons: [], caps: [] }),
  ] };
  const r = R.bestFor(card, ["för lite egen historik (<12 h)"], R.withDefaults({}), null, "STABLE", Date.now());
  assert.strictEqual(r.best.key, "rebound");
  assert.strictEqual(r.strategies[1].reasonsText[0], "för lite egen historik (<12 h)");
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
  assert.ok(!x.capsText.some(c => /populärt/.test(c)));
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
  assert.strictEqual(R.dayPlan(thuMorning, []).mode, "KÖP");
  const fri = Date.parse("2026-12-25T15:00:00Z");           // fre 16:00
  const ev = [{ at: "2026-12-25T18:00:00Z", label: "Winter Wildcards lag 2" }];
  const p = R.dayPlan(fri, ev);
  assert.strictEqual(p.mode, "SÄLJ");
  assert.ok(/Winter Wildcards/.test(p.warn));
  assert.strictEqual(R.dayPlan(Date.parse("2026-12-21T15:00:00Z"), []).mode, "KÖP"); // måndag
});

t("exit-varningar: mål nått, under exit, faller, innehåll nära", () => {
  const now = Date.parse("2026-12-22T12:00:00Z");
  const p = { id: "a", eaId: 1, name: "Valverde", qty: 2, buyPrice: 50000, targetSell: 53000, exitPrice: 46500, buyTs: now - 3600000 };
  assert.strictEqual(R.positionStatus(p, { price: 51000, ch: { "1h": 0, "6h": 1 } }, [], "STABLE", now).level, "HÅLL");
  assert.strictEqual(R.positionStatus(p, { price: 53500, ch: {} }, [], "STABLE", now).level, "SÄLJ");
  const low = R.positionStatus(p, { price: 46000, ch: {} }, [], "STABLE", now);
  assert.strictEqual(low.level, "SÄLJ");
  assert.ok(low.reasons[0].includes(String((46000 - 2300 - 50000) * 2)));
  assert.strictEqual(R.positionStatus(p, { price: 50000, ch: { "1h": -4 } }, [], "STABLE", now).level, "VARNING");
  const ev = [{ at: "2026-12-22T14:00:00Z", label: "Promo" }];
  assert.strictEqual(R.positionStatus(p, { price: 51000, ch: {} }, ev, "STABLE", now).level, "SÄLJ");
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

t("lazy-lista: påslag, aktivitet och varning", () => {
  const s = R.withDefaults({ bidPreset: 2, lazyPct: 8, budget: 2000000 });
  const base = { rarity: "Rare", hours: 20, flags: [], ch: { "1h": 0, "6h": 0 }, p90: 40000 };
  const cards = [
    Object.assign({ id: 1, name: "Aktiv", rating: 87, price: 30000, liq3: 0.8 }, base),
    Object.assign({ id: 2, name: "Död", rating: 87, price: 30000, liq3: 0.1 }, base),
    Object.assign({ id: 3, name: "Packs", rating: 87, price: 30000, liq3: 0.9, in_packs: true }, base),
  ];
  const rows = R.lazyList(cards, s, {}, null, Date.now(), {}, null);
  assert.deepStrictEqual(rows.map(r => r.name), ["Aktiv", "Packs"]);
  assert.strictEqual(rows[0].list, 32500);                 // 30 000 + 8 % = 32 400 → prissteg 250 uppåt
  assert.strictEqual(rows[0].netMarket, 32500 - Math.ceil(32500 * 0.05) - 30000);
  assert.ok(rows[1].warn.length);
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
  assert.deepStrictEqual(rows.map(r => r.conf), ["HÖG", "HÖG", "LÅG"]);
  assert.strictEqual(rows[2].name, "Osäker");
  assert.ok(rows.every(r => r.hits === null));
  // 50 sälj på en halvtimme, varav 10 på köpgränsen eller lägre -> 20/h
  const buyMax = rows[0].buyMax, sold = n => Array.from({ length: 50 }, (_, i) => (i < n ? buyMax : buyMax + 1000));
  const pv = { 2: { ts: now, sold: sold(10), soldHours: 0.5 }, 3: { ts: now, sold: sold(50), soldHours: 0.5 } };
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
  assert.ok(/fallit 9 %/.test(at(-9, -4).idea.why[0]));
  assert.strictEqual(at(-9, -4, { vol: 6, touches: 1, trend: 5 }).skip, "faller");
  assert.strictEqual(at(-20, -4).skip, "rasar");
  assert.strictEqual(at(-2, -4).skip, "börjar falla");
  assert.strictEqual(at(0, 0, { in_packs: true }).skip, "finns i packs");
  assert.strictEqual(at(-9, -4, { med24: 17000 }).skip, "stort prisfall");
  assert.strictEqual(at(0, 0, { price: 500000 }).skip, "över din prisgräns");
});

t("30–100k: köp 2–3k under och lista 2–5k över efter dagens nivå", () => {
  const strong = R.marketPlan(52000, 58000, 2000), weak = R.marketPlan(52000, 54000, 2000);
  assert.deepStrictEqual([strong.buyMax, strong.sell], [50000, 57000]);   // +5k idag: 2k under räcker
  assert.deepStrictEqual([weak.buyMax, weak.sell], [49000, 54000]);       // bara +2k: 3k under
  assert.strictEqual(R.marketPlan(98000, 100000, 2000).worth, false);           // skatten äter upp vinsten
  assert.deepStrictEqual([R.marketPlan(52000, 52500, 2000).quick, R.marketPlan(52000, 52500, 2000).worth], [false, false]);
  assert.strictEqual(R.marketPlan(25000, 30000, 2000), null);
  assert.strictEqual(R.marketPlan(100000, 110000, 2000), null);
  const c = { id: 1, name: "Dyr", hours: 100, flags: [], ch: {}, price: 49500, liq3: 0.6, vol: 3, trend: 0, touches: 8,
    p10: 49000, low: 48000, med24: 52000, p50: 52000, p80: 54000, p90: 56000, med3: 52000, hi24: 57000 };
  const s = R.withDefaults({ budget: 2000000, bidPreset: 2, netPreset: 1 }), idea = R.ideaFor(c, s).idea;
  assert.deepStrictEqual([idea.buyMax, idea.sell, idea.buyNow], [50000, 57000, true]);
  assert.ok(/2k under, lista 5k över/.test(idea.why[0]), idea.why[0]);
  const cheap = Object.assign({}, c, { id: 2, price: 14500, p10: 14000, low: 13900, med24: 15000, p50: 15000, p80: 15500, p90: 16000, med3: 15000, hi24: 16000 });
  assert.deepStrictEqual(R.buyIdeas([c, cheap], s, { planOnly: true }).map(r => r.name + r.c.id), ["Dyr1"]);
});

t("minst 2k netto: köpgränsen sänks högst till 4k under, annars inget förslag", () => {
  const p = R.marketPlan(60000, 62000, 2000);
  assert.deepStrictEqual([p.sell, p.buyMax], [62000, 56500]);            // 3k under hade gett 1 900 netto
  assert.ok(p.net >= 2000 && p.worth);
  assert.strictEqual(R.marketPlan(90000, 92000, 2000).worth, false);     // 4k under räcker inte
  const thin = { id: 1, name: "Tunn", hours: 100, flags: [], ch: {}, price: 14500, liq3: 0.6, vol: 3, trend: 0, touches: 8,
    p10: 14000, low: 13900, med24: 15000, p50: 15000, p80: 15500, p90: 16000 };
  assert.strictEqual(R.ideaFor(thin, R.withDefaults({})).skip, "för liten vinst");
});

t("populära kort: säljs ofta eller topp 50, och säkra populära först", () => {
  assert.strictEqual(R.isPopular({ liq: 0.7 }, null, null), true);
  assert.strictEqual(R.isPopular({ liq: 0.3 }, null, null), false);
  assert.strictEqual(R.isPopular({ liq: 0.7 }, 4, null), false);         // riktiga försäljningar går före
  assert.strictEqual(R.isPopular({ liq: 0.3 }, 20, null), true);
  assert.strictEqual(R.isPopular({ liq: 0.3 }, null, 12), true);
  const base = { hours: 100, flags: [], ch: {}, price: 49500, liq3: 0.6, vol: 3, trend: 0, touches: 8,
    p10: 49000, low: 48000, med24: 52000, p50: 52000, p80: 54000, p90: 56000, med3: 52000, hi24: 57000 };
  const quiet = { ...base, id: 1, name: "Säkrast", liq: 0.4 }, sells = { ...base, id: 2, name: "Populär", liq: 0.8, vol: 5 };
  const risky = { ...sells, id: 3, name: "Osäker", hours: 20 };
  const rows = R.buyIdeas([risky, quiet, sells], R.withDefaults({}));
  assert.deepStrictEqual(rows.map(r => [r.name, r.popular]), [["Populär", true], ["Säkrast", false], ["Osäker", true]]);
  assert.ok(rows.every(r => r.net >= 2000));
  const top = R.ideaFor({ ...sells, price: 55500 }, R.withDefaults({}));
  assert.deepStrictEqual([top.skip, top.wait], ["nära toppen", 50000]);  // köpgräns att vänta på
});

t("säljs inom 3 timmar: säljpriset följer peak3h, annars inget förslag", () => {
  const s = R.withDefaults({});
  const c = { id: 1, name: "Snabb", hours: 100, flags: [], ch: {}, price: 49500, liq: 0.8, liq3: 0.6, vol: 3, trend: 0, touches: 8,
    p10: 49000, low: 48000, med24: 52000, p50: 52000, p80: 54000, p90: 56000, med3: 52000, hi24: 57000, peak3h: 54500 };
  const idea = R.ideaFor(c, s).idea;
  assert.strictEqual(idea.sell, 54500);                                  // inte dygnets topp på 57 000
  assert.ok(idea.net >= 2000 && idea.why.some(w => /tretimmarsperioder/.test(w)));
  assert.strictEqual(R.ideaFor({ ...c, peak3h: 52500 }, s).skip, "säljs för långsamt");
  const dear = { ...c, price: 120000, p10: 118000, low: 117000, med24: 126000, p50: 126000, p80: 132000, p90: 136000, med3: 126000, hi24: 136000 };
  assert.strictEqual(R.ideaFor({ ...dear, peak3h: 127000 }, s).idea.sell, 127000);
  assert.ok(R.ideaFor({ ...dear, peak3h: undefined }, s).idea.sell > 127000);
});

t("påminnelse när ett köpt kort inte sålts på 3 timmar", () => {
  const now = Date.now(), p = { buyPrice: 50000, qty: 1, targetSell: 57000, exitPrice: 47500, strategy: "idea", buyTs: now - 3.5 * 3600000 };
  const at = (price, extra) => R.positionStatus({ ...p, ...extra }, { price, ch: {} }, [], "STABLE", now);
  assert.deepStrictEqual([at(54000).level, /sänk till 54000/.test(at(54000).reasons[0])], ["VARNING", true]);
  assert.ok(/sänk till 53000 \(går jämnt ut\)/.test(at(51000).reasons[0]), at(51000).reasons[0]);
  assert.strictEqual(at(54000, { buyTs: now - 3600000 }).level, "HÅLL");
  assert.strictEqual(at(54000, { strategy: "slow" }).level, "HÅLL");
  assert.strictEqual(at(57000).level, "SÄLJ");
});

t("svängiga kort som byter pris ofta: med på 30–100k, pausade i orolig marknad", () => {
  const s = R.withDefaults({});
  const c = { id: 1, name: "Svänger", hours: 100, flags: [], ch: { "1h": 0, "6h": 0 }, price: 49500, liq: 0.8, liq3: 0.9, vol: 6, trend: 4, touches: 2,
    p10: 45000, low: 44000, med24: 52000, p50: 52000, p80: 54000, p90: 57000, med3: 52000, hi24: 57000 };
  const at = (extra, regime) => R.ideaFor({ ...c, ...extra }, s, { regime });
  const r = at({}, "STABLE").idea;
  assert.deepStrictEqual([r.conf, r.swing, r.buyMax, r.sell], ["MEDEL", true, 50000, 57000]);
  assert.ok(r.points < 4 && /svänger/.test(r.why.join(" ")));
  assert.ok(at({ ch: { "1h": -5, "6h": -1 } }, "STABLE").idea.buyNow);              // dyket är själva köpläget
  assert.strictEqual(at({ ch: { "1h": -5, "6h": -1 } }, "VOLATILE").skip, "börjar falla");
  assert.strictEqual(at({}, "MARKET CRASH").idea.conf, "LÅG");
  assert.strictEqual(at({ liq: 0.4 }, "STABLE").idea.conf, "LÅG");                   // byter pris för sällan
  assert.strictEqual(at({ vol: 9 }, "STABLE").skip, "hackig graf");
  assert.strictEqual(at({ ch: { "1h": -5, "6h": -20 } }, "STABLE").skip, "rasar");
  assert.strictEqual(at({ hours: 20 }, "STABLE").idea.conf, "LÅG");
});

t("svängiga kort pausas från 24 h före till 6 h efter ett släpp, säkra kort är kvar", () => {
  const s = R.withDefaults({}), at = "2027-01-01T18:00:00Z", events = [{ at, label: "Running Riot" }], T = Date.parse(at), H = 3600000;
  assert.deepStrictEqual([-25, -23, 0, 5, 7].map(h => R.nearRelease(events, T + h * H)), [false, true, true, true, false]);
  assert.strictEqual(R.nearRelease(undefined, T), false);
  const c = { id: 1, name: "Svänger", hours: 100, flags: [], ch: {}, price: 49500, liq: 0.8, liq3: 0.9, vol: 6, trend: 4, touches: 2,
    p10: 45000, low: 44000, med24: 52000, p50: 52000, p80: 54000, p90: 57000, med3: 52000, hi24: 57000 };
  const run = (card, h) => R.ideaFor(card, s, { regime: "STABLE", events, now: T + h * H });
  assert.strictEqual(run(c, -30).idea.swing, true);
  assert.strictEqual(run(c, -20).skip, "paus vid släpp");
  assert.strictEqual(run(c, 3).skip, "paus vid släpp");
  assert.ok(run({ ...c, p10: 49000, liq3: 0.6, vol: 3, trend: 0, touches: 8 }, -20).idea);
});

t("30–60k först bland populära kort, även före säkrare och dyrare", () => {
  const mk = (id, m, extra) => ({ id, name: "K" + id, hours: 100, flags: [], ch: {}, price: m - 2500, liq: 0.8, liq3: 0.6, vol: 3, trend: 0, touches: 8,
    p10: m * 0.94, low: m * 0.93, med24: m, p50: m, p80: m * 1.04, p90: m * 1.08, med3: m, hi24: m + 5000, ...extra });
  const rows = R.buyIdeas([mk(1, 52000, { liq: 0.4 }), mk(2, 80000), mk(3, 52000, { vol: 6, liq3: 0.9, trend: 4 })], R.withDefaults({}), { regime: "STABLE" });
  assert.deepStrictEqual(rows.map(r => [r.c.id, R.ideaRank(r)]), [[3, 3], [2, 2], [1, 1]]);
  assert.strictEqual(R.ideaRank({ conf: "LÅG", popular: true, m: 50000 }), 0);
});

t("fodder: köpsignal när golvet ligger nära botten", () => {
  const mk = (id, price) => ({ id, name: "F" + id, rating: 86, rarity: "Rare", price, p10: 3000, low: 2950, p80: 3700, p90: 3800, med24: 3400, p50: 3400, hours: 20, flags: [], ch: { "6h": -2 } });
  const b = R.fodderBoard([mk(1, 3000), mk(2, 3050), mk(3, 3100), mk(4, 3300)], R.withDefaults({}));
  const r = b.find(x => x.rating === 86);
  assert.strictEqual(r.signal, "KÖP");
  assert.ok(r.net > 0 && r.sell > r.buy);
});

console.log(`lib: ${n} tester OK`);
