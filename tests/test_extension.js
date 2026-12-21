// node tests/test_extension.js - samma regler som Python-analysen
const assert = require("assert");
const FE = require("../extension/analysis.js");

assert.strictEqual(FE.roundDown(13950), 13750);
assert.strictEqual(FE.roundUp(13950), 14000);
assert.strictEqual(FE.roundDown(324500), 324000);
assert.strictEqual(FE.tax(15750), 788);
assert.strictEqual(FE.netAfterTax(15500), 14725);
const be = FE.breakEven(14000);
assert.ok(FE.netAfterTax(be) >= 14000 && be % FE.priceStep(be) === 0);

assert.strictEqual(FE.parseAgo("1 minute ago"), 1);
assert.strictEqual(FE.parseAgo("2 hours ago"), 120);
assert.strictEqual(FE.parseAgo("just now"), 0);
assert.strictEqual(FE.parsePrice("12,500"), 12500);
assert.strictEqual(FE.parsePrice("14.5K"), 14500);
assert.strictEqual(FE.parsePrice("1.8M"), 1800000);
assert.strictEqual(FE.parsePrice("359000"), 359000);

// Videons Viega-exempel: säljer 14-15,5K, lazy-sales upp mot 19K
const prices = [14000, 14250, 15500, 15500, 13250, 15750, 14000, 17750, 14250, 15500, 12000, 15500, 19000, 14250];
const sales = prices.map((p, i) => ({ minutesAgo: i * 10 + 1, type: "Buy Now", price: p }));
const a = FE.analyseSales(sales, [15250, 15750, 16000]);
assert.strictEqual(a.sell, 15500);
assert.strictEqual(a.buyMax, 13750);
assert.ok(a.net > 0);
assert.ok(a.lazy >= a.sell && a.quickSell <= a.sell && a.quickSell > a.buyMax);
assert.strictEqual(a.action, "VANTA");          // billigast listad 15 250 > max köp
assert.strictEqual(a.listingsUnderSell, 1);
for (const k of ["sell", "buyMax", "quickSell", "lazy", "breakEven", "floor", "ceiling"])
  assert.strictEqual(a[k] % FE.priceStep(a[k]), 0, k);

const few = FE.analyseSales([{ minutesAgo: 5, type: "Bid", price: 14000 }], []);
assert.ok(few.warnings.length > 0);

console.log("extension: alla tester OK");
