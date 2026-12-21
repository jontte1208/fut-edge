// node tests/test_extension.js - beslutsmotorn i Chrome-tillägget
const assert = require("assert");
const FE = require("../extension/analysis.js");

// ---- priser och skatt (samma som Python)
assert.strictEqual(FE.roundDown(13950), 13750);
assert.strictEqual(FE.roundUp(13950), 14000);
assert.strictEqual(FE.roundDown(324500), 324000);
assert.strictEqual(FE.tax(15750), 788);
assert.strictEqual(FE.netAfterTax(15500), 14725);
const be = FE.breakEven(14000);
assert.ok(FE.netAfterTax(be) >= 14000 && be % FE.priceStep(be) === 0);

// ---- text från sidan
assert.strictEqual(FE.parseAgo("1 minute ago"), 1);
assert.strictEqual(FE.parseAgo("2 hours ago"), 120);
assert.strictEqual(FE.parseAgo("just now"), 0);
assert.strictEqual(FE.parsePrice("12,500"), 12500);
assert.strictEqual(FE.parsePrice("14.5K"), 14500);
assert.strictEqual(FE.parsePrice("1.8M"), 1800000);
assert.strictEqual(FE.parsePrice("359000"), 359000);

// ---- grafavläsning: SVG-path + y-axel -> priser
const pts = FE.parsePathPoints("M0,100 L10,50 C12,40 14,30 20,0 H30 V100 Z");
assert.deepStrictEqual(pts.map(p => [p.x, p.y]), [[0, 100], [10, 50], [20, 0], [30, 0], [30, 100]]);
const prices = FE.pointsToPrices([{ x: 0, y: 100 }, { x: 1, y: 0 }, { x: 2, y: 50 }],
  [{ y: 100, value: 14000 }, { y: 0, value: 16000 }]);
assert.deepStrictEqual(prices.map(Math.round), [14000, 16000, 15000]);

// ---- hjälpare
const osc = (low, high, n = 72) => Array.from({ length: n }, (_, i) => (Math.floor(i / 6) % 2 ? high : low));
const sales = (list, perMinute = 10) => list.map((p, i) => ({ minutesAgo: i * perMinute + 1, type: "Buy Now", price: p }));
const viegaSales = sales([14000, 14250, 15500, 15500, 13250, 15750, 14000, 17750, 14250, 15500, 12000, 15500, 19000, 14250]);

// 1. Stabilt mönster, pris under max köp -> BRA KÖP
let r = FE.verdict({ current: 13500, graph: FE.analyseSeries(osc(14000, 15500)), sales: FE.analyseSales(viegaSales),
  listings: [13500, 15250, 15750], rarity: "UEFA Champions League RTTK", addedDaysAgo: 30 });
assert.strictEqual(r.verdict, "KOP", r.reason);
assert.strictEqual(r.sell, 15500);
assert.strictEqual(r.buyMax, 13750);
for (const k of ["sell", "buyMax", "quick", "lazy", "breakEven"]) assert.strictEqual(r[k] % FE.priceStep(r[k]), 0, k);
assert.ok(r.quick > r.buyMax && r.quick <= r.sell && r.lazy >= r.sell);

// 2. Samma kort men för dyrt just nu -> BEVAKA
r = FE.verdict({ current: 14250, graph: FE.analyseSeries(osc(14000, 15500)), sales: FE.analyseSales(viegaSales), listings: [14250] });
assert.strictEqual(r.verdict, "BEVAKA", r.reason);

// 3. Beckham: jämn uppgång och sedan fall -> AVSTÅ (spik)
const rise = Array.from({ length: 60 }, (_, i) => 160000 + 41000 * i / 59);
const drop = Array.from({ length: 12 }, (_, i) => 201000 - 32000 * i / 11);
r = FE.verdict({ current: 169000, graph: FE.analyseSeries([...rise, ...drop]), sales: null, listings: [169000] });
assert.strictEqual(r.verdict, "AVSTA", r.reason);
assert.ok(r.checks.some(c => c.label === "Spik" && c.status === "fail"));

// 4. Fallande kniv -> AVSTÅ
r = FE.verdict({ current: 15000, graph: FE.analyseSeries(Array.from({ length: 72 }, (_, i) => 20000 - i * 60)), listings: [15000] });
assert.strictEqual(r.verdict, "AVSTA", r.reason);

// 5. TOTW -> AVSTÅ även om allt annat ser bra ut
r = FE.verdict({ current: 13500, graph: FE.analyseSeries(osc(14000, 15500)), sales: FE.analyseSales(viegaSales),
  listings: [13500], rarity: "Team of the week" });
assert.strictEqual(r.verdict, "AVSTA");

// 6. Nytt promokort -> varning, inte automatiskt köp med varning kvar
r = FE.verdict({ current: 13500, graph: FE.analyseSeries(osc(14000, 15500)), sales: FE.analyseSales(viegaSales),
  listings: [13500], rarity: "Winter Wildcards Hero", addedDaysAgo: 2 });
assert.ok(r.checks.some(c => c.label === "Korttyp" && c.status === "warn"));

// 7. Säljmålet tar aldrig grafens topp om försäljningarna ligger lägre
r = FE.verdict({ current: 13000, graph: FE.analyseSeries(osc(14000, 17000)), sales: FE.analyseSales(viegaSales), listings: [] });
assert.ok(r.sell <= 15500, String(r.sell));

// 8. Egen data varnar -> AVSTÅ
r = FE.verdict({ current: 13500, graph: FE.analyseSeries(osc(14000, 15500)), sales: FE.analyseSales(viegaSales),
  listings: [13500], own: { action: "UNDVIK", flags: ["FALLANDE_TREND"] } });
assert.strictEqual(r.verdict, "AVSTA");

// 9. Hela gruppen faller -> AVSTÅ
const good = { current: 13500, graph: FE.analyseSeries(osc(14000, 15500)), sales: FE.analyseSales(viegaSales), listings: [13500] };
r = FE.verdict({ ...good, rarity: "Base Icon", market: { window: { label: "Normalt läge", buy_ok: true }, groups: { Ikoner: { "24h": -7.2 } } } });
assert.strictEqual(r.verdict, "AVSTA", r.reason);
// ...men en annan grupp som faller påverkar inte kortet
r = FE.verdict({ ...good, rarity: "Base Hero", market: { window: { label: "Normalt läge", buy_ok: true }, groups: { Ikoner: { "24h": -7.2 } } } });
assert.strictEqual(r.verdict, "KOP", r.reason);

// 10. Fel tidpunkt -> BEVAKA i stället för KÖP
r = FE.verdict({ ...good, market: { window: { label: "Nytt innehåll kl 19 – vänta med köp", buy_ok: false }, groups: {} } });
assert.strictEqual(r.verdict, "BEVAKA", r.reason);

// 11. Inget att gå på
assert.strictEqual(FE.verdict({}).verdict, "OKAND");

console.log("extension: alla tester OK");
