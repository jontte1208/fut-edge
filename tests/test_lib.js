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

console.log(`lib: ${n} tester OK`);
