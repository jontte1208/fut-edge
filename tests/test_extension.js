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

// Ett felsälj långt under de andra räknas inte
assert.strictEqual(FE.analyseSales(sales([62000, 61500, 12250, 62000, 65000])).count, 4);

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

// 10. Släpp nära: bara en varning, köpet står kvar
r = FE.verdict({ ...good, market: { window: { label: "Nytt innehåll kl 19 – vänta med köp", buy_ok: false }, groups: {} } });
assert.strictEqual(r.verdict, "KOP", r.reason);
assert.ok(r.checks.some(c => c.label === "Marknad" && c.status === "warn"));

// 11. Inget att gå på
assert.strictEqual(FE.verdict({}).verdict, "OKAND");

// 12. Kort som säljs ofta (riktiga sälj, Guarín 88, 28 dec 2026): priset följer försäljningarna, inte fasta 10 %
const row = (minutesAgo, k, type = "Buy Now") => ({ minutesAgo, type, price: k * 1000 });
const guarin = [row(3, 53), row(3, 57), row(4, 52, "Bid"), row(4, 57.5), row(6, 55.5), row(7, 53, "Bid"), row(8, 53, "Bid"),
  row(9, 57), row(9, 57), row(9, 60), row(9, 57), row(11, 56.5), row(12, 56), row(12, 57), row(13, 56), row(14, 58.5), row(14, 57),
  row(14, 58), row(15, 57), row(18, 55), row(19, 53, "Bid"), row(19, 54, "Bid"), row(19, 57), row(21, 56.5), row(21, 55.5),
  row(24, 56, "Bid"), row(24, 58.5, "Bid"), row(24, 57.5), row(24, 61.5), row(26, 57.5), row(26, 57), row(29, 58), row(29, 59),
  row(29, 56, "Bid"), row(29, 55, "Bid"), row(29, 55.5, "Bid"), row(29, 55.5), row(29, 58), row(29, 58), row(31, 57.5), row(32, 59.5),
  row(33, 58), row(34, 60), row(34, 57), row(34, 58.5), row(34, 55), row(34, 58.5), row(34, 59.5), row(34, 59.5), row(34, 60.5)];
// FUTBIN: säljs kortet inte så högt som listpriset blir beskedet AVSTÅ, annars påverkas det inte
const futbin = futbinCap => FE.verdict({ ...good, radar: { conf: "HÖG", futbinCap } });
const openPrice = futbin(Infinity);
assert.deepStrictEqual([openPrice.verdict, futbin(undefined).verdict, futbin(openPrice.sell).verdict], ["KOP", "KOP", "KOP"]);
assert.deepStrictEqual([futbin(openPrice.sell - 250).verdict, futbin(0).verdict, futbin(0).reason], ["AVSTA", "AVSTA", "Säljs för sällan på FUTBIN."]);

const gs = FE.analyseSales(guarin), p80 = FE.roundDown(gs.ceiling), oldBuy = FE.roundDown(p80 * 0.9);
r = FE.verdict({ current: 54000, sales: gs, listings: [57500, 57500, 58000, 59500, 60000, 65000] });
assert.ok(r.sell > p80 && r.sell <= gs.median * 1.08, `sälj ${r.sell}`);
assert.ok(r.buyMax > oldBuy, `max köp ${r.buyMax} ska ligga över ${oldBuy}`);
assert.ok(r.roi >= 5 && r.buyMax % FE.priceStep(r.buyMax) === 0, `roi ${r.roi}`);
assert.ok(r.checks.some(c => c.label === "Tillgång" && /2 Köp nu-sälj\/h/.test(c.text)));   // 1 av 50 sälj på 34 min, buden räknas inte

// 12b. Radarns säkerhet: samma kort ger ett enda besked, och risk stoppar BRA KÖP
const cheapGuarin = { current: r.buyMax, sales: gs, listings: [] };
const okRadar = FE.verdict({ ...cheapGuarin, radar: { risk: null, conf: "HÖG", points: 5, touches: 13 } });
assert.strictEqual(okRadar.verdict, "KOP");
assert.ok(okRadar.checks.some(c => c.label === "Mönster" && c.status === "pass" && /13 gånger/.test(c.text)));
const risky = FE.verdict({ ...cheapGuarin, radar: { risk: "hackig graf", conf: null, points: null, touches: 0 } });
assert.strictEqual(risky.verdict, "BEVAKA");
assert.ok(/osäkert: hackig graf/.test(risky.reason));
assert.strictEqual(FE.verdict(cheapGuarin).verdict, "KOP");   // utan radardata som förut

// 12c. Kort på 30–200k: radarns upplägg (dygnslägsta till normalpris) styr priserna, och säkra TOTW får köpas
const plan = { market: 56000, buyMax: 54000, sell: 61000, net: 3950, tier: "under", capped: true };
const planned = FE.verdict({ current: 54000, sales: gs, listings: [], rarity: "Team of the week", radar: { risk: null, conf: "HÖG", points: 5, touches: 9, plan } });
assert.deepStrictEqual([planned.verdict, planned.buyMax, planned.sell], ["KOP", 54000, 61000]);
assert.ok(/försäljningar/.test(planned.basis));
assert.strictEqual(FE.verdict({ current: 54000, sales: gs, listings: [], rarity: "Team of the week" }).verdict, "AVSTA");
// TOTW ur Lazy får köpas när radarn inte varnar, även utan eget säkerhetsbetyg
const lazyTotw = risk => FE.verdict({ current: 54000, sales: gs, listings: [], rarity: "Team of the week", radar: { risk, conf: null, points: null, touches: 9, plan: { ...plan, tier: "lazy" } } }).verdict;
assert.deepStrictEqual([lazyTotw(null), lazyTotw("hackig graf")], ["KOP", "AVSTA"]);
// Snipa: TOTW är ok, och köpgränsen ligger alltid en bit under priset, så avståndet är inget fel
const snipe = FE.verdict({ current: 27500, listings: [], rarity: "Team of the week", radar: { risk: null, conf: null, touches: 9, plan: { tier: "snipe", market: 27500, buyMax: 25500, sell: 32000 } } });
assert.deepStrictEqual([snipe.verdict, snipe.checks.find(c => c.label === "Läge").status], ["BEVAKA", "warn"]);

assert.ok(FE.verdict({ ...cheapGuarin, radar: { risk: null, conf: "MEDEL", points: 2, tier: "low", touches: 3 } }).checks.some(c => c.label === "Säkerhet" && /dygnslägsta/.test(c.text)));

// 12d. Minsta vinst per kort: samma kort är inget köp om vinsten är lägre än du vill ha
const netFail = c => c.label === "Marginal" && c.status === "fail";
const thin = FE.verdict({ ...cheapGuarin, minNet: 50000 });
assert.notStrictEqual(thin.verdict, "KOP");
assert.ok(thin.checks.some(c => netFail(c) && /du vill ha minst/.test(c.text)));
assert.ok(!FE.verdict({ ...cheapGuarin, minNet: 100 }).checks.some(netFail));

// 13. Få sälj per timme: 10 %-regeln gäller fortfarande
r = FE.verdict({ current: 54000, sales: FE.analyseSales(guarin.map(x => ({ ...x, minutesAgo: x.minutesAgo * 10 }))), listings: [] });
assert.strictEqual(r.sell, p80);
assert.strictEqual(r.buyMax, oldBuy);

// 14. Enstaka överbetalda kort drar inte upp säljpriset
r = FE.verdict({ current: 54000, sales: FE.analyseSales(guarin.map((x, i) => (i % 5 ? x : { ...x, price: 90000 }))), listings: [] });
assert.ok(r.sell <= 58000 * 1.08, `sälj ${r.sell}`);

// 15. Säljs ofta men nästan aldrig så billigt som max köp -> det syns i Tillgång, och kortsidan avråder (pageVerdict i lib.js)
r = FE.verdict({ current: 104000, sales: FE.analyseSales(Array.from({ length: 50 }, (_, i) => row(i + 1, 104 + i % 5))), listings: [107000] });
assert.strictEqual(r.verdict, "BEVAKA", r.reason);
assert.ok(r.checks.some(c => c.label === "Tillgång" && c.status === "warn"));

console.log("extension: alla tester OK");
