// Tester för extension/methods.js (node tests/test_methods.js)
const assert = require("assert");
const R = require("../extension/lib.js"), M = require("../extension/methods.js");

let n = 0;
const t = (name, fn) => { fn(); n++; };
const now = Date.now(), s = R.withDefaults({});
const card = (o = {}) => ({ id: 1, name: "Test", rating: 88, rarity: "Rare", hours: 100, ch: {}, flags: [], vol: 3, liq: 0.7, trend: 0, ...o });
const cheap = card({ price: 20000, prev: 20000, med3: 21250, med24: 21250, peak3h: 23000 });
const dear = card({ id: 2, price: 400000, prev: 400000, med3: 402000, med24: 430000, peak3h: 440000, liq: 0.4 });
const rare = card({ id: 3, price: 1200000, prev: 1200000, med3: 1200000, med24: 1250000, peak3h: 1260000, liq: 0.2 });
const calm = { now, genTs: (now - 60000) / 1000, regime: "STABLE", m24: 0, events: [] };
// Kortets sida läst nyss: priserna som ligger ute, Köp nu-sälj, och hur många timmar säljen täcker.
const pageOf = (id, out, bin, o = {}) => ({ [id]: { ts: now, salesTs: now, sph: bin.length, bin, soldHours: 1, ceiling: null, bids: [], bidsTs: now, auctionsTs: now, auctions: out.map(p => ({ ends: now + 9e5, start: 1000, bin: p })), ...o } });
const lazyPage = (id = 1, count = 12) => pageOf(id, [20000, 20250, 20500, 21000], Array(count).fill(23000));
const lists = (cards, opts, positions = []) => M.lists(cards, s, positions, { ...calm, ...opts });
const ids = l => [l.volume, l.dips, l.bids].map(rows => rows.map(r => r.c.id));

t("varje kort hamnar i rätt lista med pris, netto och ett dygns tid", () => {
  const l = lists([cheap, dear, rare]);
  assert.deepStrictEqual(ids(l), [[1], [2], [3]]);
  const [v, d, b] = [l.volume[0], l.dips[0], l.bids[0]];
  assert.deepStrictEqual([v.sold, v.buyNow], [null, false]);      // kortets sida är inte läst
  assert.deepStrictEqual([d.buyMax, d.sell, d.buyNow], [400000, 430000, true]);
  assert.deepStrictEqual([b.sell, b.buyNow, b.won], [1200000, false, null]);      // aldrig över priset nu
  assert.strictEqual(lists([{ ...rare, prev: 1250000, med3: 1250000 }]).bids[0].sell, 1200000);      // inte heller när priset just sjunkit
  assert.ok(b.buyMax < b.m && b.net / b.buyMax >= 0.0199 && b.net / b.buyMax < 0.022, String(b.net / b.buyMax));
  assert.ok([v, d, b].every(r => r.holdH === 24));
});

t("paus när marknaden faller, är orolig eller okänd, men inte före släpp", () => {
  for (const [opts, why] of [[{ m24: -1.1 }, "market is falling"], [{ m24: null }, "unknown market"], [{ regime: "VOLATILE" }, "unsettled market"],
    [{ stale: true }, "data is too old"]]) {
    const l = lists([cheap, dear, rare], opts);
    assert.strictEqual(l.paused, why);
    assert.deepStrictEqual(ids(l), [[], [], []]);
  }
  assert.strictEqual(lists([cheap], { m24: -1 }).paused, null);
  assert.deepStrictEqual(ids(lists([cheap, dear, rare], { events: [{ at: new Date(now + 5 * 3600000).toISOString() }], window: { buy_ok: false } })), [[1], [2], [3]]);
});

t("kort som faller, saknar trend eller är opålitliga kommer inte med", () => {
  assert.deepStrictEqual(ids(lists([{ ...cheap, trend: -7 }, { ...dear, trend: -4 }, { ...rare, trend: -7 }])), [[], [], []]);
  assert.deepStrictEqual(ids(lists([{ ...dear, trend: null }, { ...rare, trend: null }])), [[], [], []]);
  for (const bad of [{ holo: "x" }, { in_packs: true }, { flags: ["PRISHOPP"] }, { hours: 5 }, { vol: 9 }, { ch: { "6h": -20 } }, { name: "" }])
    assert.deepStrictEqual(ids(lists([cheap, dear, rare].map(c => ({ ...c, ...bad })))), [[], [], []], JSON.stringify(bad));
});

t("en enda billig listning räcker inte: priset ska ha hållit i två mätningar", () => {
  const l = lists([{ ...cheap, prev: 21500 }, { ...dear, prev: 425000 }]);
  assert.deepStrictEqual(ids(l), [[1], [], []]);
  assert.strictEqual(l.volume[0].buyNow, false);      // sök på priset, det är inget säkert köp nu
});

t("taket följer budgeten", () => {
  assert.deepStrictEqual([M.dipMaxPrice(s), M.bidMaxPrice(s)], [500000, 1500000]);
  const small = { ...s, budget: 1000000 };
  const l = M.lists([cheap, dear, rare], small, [], calm);
  assert.deepStrictEqual(ids(l), [[1], [], []]);
});

t("billiga kort: köp det billigaste nu, lista 12 % över, oavsett sidans säljtak", () => {
  const [r] = lists([cheap], { pageVerdicts: lazyPage() }).volume;
  assert.deepStrictEqual([r.m, r.buyMax, r.sell, r.net, r.buyNow, r.sold, r.listSold], [20000, 20500, 22750, 1112, true, 12, 12]);
  assert.strictEqual(lists([cheap], { pageVerdicts: pageOf(1, [20000, 20250, 20500], Array(12).fill(23000), { ceiling: 21000 }) }).volume[0].sell, 22750);
});

t("sidan får avråda för liten vinst, men inte av andra skäl", () => {
  const seen = (id, price, fails) => ({ [id]: { ts: now, verdict: "AVSTA", buyMax: 1000, sell: 2000, price, ...(fails && { fails, failsTs: now }) } });
  assert.strictEqual(lists([cheap], { pageVerdicts: seen(1, 20000, ["Margin"]) }).volume.length, 1);
  assert.strictEqual(lists([cheap], { pageVerdicts: seen(1, 20000, ["Margin", "Trend"]) }).volume.length, 0);
  assert.strictEqual(lists([cheap], { pageVerdicts: seen(1, 20000, ["Sales", "Competition"]) }).volume.length, 1);      // har ett eget krav på sälj, och listas över andra med flit
  assert.strictEqual(lists([rare], { pageVerdicts: seen(3, 1200000, ["Sales", "Margin"]) }).bids.length, 1);   // dyra kort säljs alltid sällan
  assert.strictEqual(lists([dear], { pageVerdicts: { 2: { fails: ["Card type"], failsTs: now - 60000 } } }).dips.length, 0);   // sidan saknade graf och sälj
  assert.strictEqual(lists([cheap], { pageVerdicts: seen(1, 20000, undefined) }).volume.length, 0);               // sparat av en äldre version
});

t("kort som passar i Lazy eller Pass får bara de priserna", () => {
  const lazy = { ...cheap, price: 20000, prev: 20000, med3: 22500, med24: 22500, peak3h: 26000 };
  assert.strictEqual(R.cardAdvice(lazy, s, [], calm).from, "Lazy");
  assert.deepStrictEqual(ids(lists([lazy])), [[], [], []]);
  const more = Array.from({ length: 15 }, (_, i) => ({ ...lazy, id: 10 + i, price: 50000, prev: 50000, med3: 58000, med24: 58000, peak3h: 65000 }));
  assert.strictEqual(lists([...more, lazy]).volume.length, 0);      // får inte plats bland Lazy-raderna, men är ändå ett Lazy-kort
});

t("skälen och buden från kortets sida finns kvar när FUTBIN-sälj läggs till", () => {
  const sales = { 2: { salesTs: now, bin: [430000], unsold: [], soldHours: 3, sph: 1, salesCount: 5, ceiling: 430000 } };
  const pages = R.withFutbinSales({ 2: { fails: ["Card type"], failsTs: now } }, sales, now);
  assert.strictEqual(lists([dear], { pageVerdicts: pages }).dips.length, 0);
  assert.strictEqual(lists([dear], { pageVerdicts: R.withFutbinSales({}, sales, now) }).dips.length, 1);
  assert.deepStrictEqual(R.withFutbinSales({ 2: { bids: [1], bidsTs: now } }, sales, now)[2].bids, [1]);
  assert.deepStrictEqual(R.withFutbinSales({ 2: { auctions: [7], auctionsTs: now } }, sales, now)[2].auctions, [7]);
});

t("ett kort som dippat får inget bud, och ett Pass-kort du har tre av byter inte lista", () => {
  const both = { ...dear, price: 900000, prev: 900000, med3: 910000, med24: 970000, peak3h: 980000 }, rich = { ...s, budget: 8000000 };
  assert.deepStrictEqual(ids(M.lists([both], rich, [], calm)), [[], [2], []]);
  assert.strictEqual(M.lists([{ ...both, trend: -5 }], rich, [], calm).bids.length, 1);
  const lazy = { ...cheap, med3: 22500, med24: 22500, peak3h: 26000 }, own = [{ eaId: 1, qty: 3, strategy: "pass", buyPrice: 1, buyTs: now }];
  assert.deepStrictEqual(ids(lists([lazy], {}, own)), [[], [], []]);
});

t("ett livepris som är lika med radarns räknas inte som en andra mätning", () => {
  // Valverde 1 jan 2027: 570 000 → 463 000 i en enda mätning, och kopian var redan såld.
  const flash = { ...dear, price: 463000, prev: 570000, med3: 520000, med24: 540000, peak3h: 559000 };
  const live = (c, price) => R.withLivePrices({ generated_at: 1000, cards: [c, { id: 99, price: 5000 }] }, { ts: 2000000, prices: { [c.id]: price, 99: 5100 } }).cards.slice(0, 1);
  const rich = { ...s, budget: 2300000 }, dips = cards => M.lists(cards, rich, [], calm).dips.map(r => r.m);
  assert.deepStrictEqual(dips([flash]), []);
  assert.deepStrictEqual(dips(live(flash, 463000)), []);
  assert.deepStrictEqual(dips(live({ ...flash, prev: 463000 }, 463000)), [463000]);   // höll i två av radarns mätningar
  assert.deepStrictEqual(dips(live(flash, 464000)), [464000]);                        // en ny mätning på samma nivå
});

t("ett ras på 6 timmar är ingen dipp, även om priset för 6 timmar sedan råkade vara lågt", () => {
  // Quinten Timber 1 jan 2027 kl 21:16 UTC
  const timber = card({ id: 4, price: 214000, prev: 214000, med3: 220000, med24: 253500, peak3h: 273000, liq: 0.39, trend: 28.7, ch: { "6h": -14.7, "1h": 0 } });
  const dips = (c, opts) => lists([c], opts).dips.length;
  assert.strictEqual(dips(timber), 1);                            // äldre data utan hi6: som förut
  assert.strictEqual(dips({ ...timber, hi6: 341000 }), 0);
  assert.strictEqual(R.cardAdvice({ ...timber, hi6: 341000 }, s, [], calm).verdict, "AVSTA");
  assert.strictEqual(M.adviceWithMethods(R.cardAdvice(timber, s, [], calm), { ...timber, hi6: 341000 }, s, [], calm).verdict, "AVSTA");      // kortets sida säger samma sak
  assert.deepStrictEqual([dips({ ...dear, hi6: 533000 }), dips({ ...dear, hi6: 534000 })], [1, 0]);      // gränsen går vid 25 %
  const big = { ...dear, price: 600000, prev: 600000, med3: 602000, med24: 650000, peak3h: 660000, hi6: 850000 };
  const l = M.lists([big], { ...s, budget: 4000000 }, [], calm);
  assert.deepStrictEqual(ids(l), [[], [], []]);                   // blir inte ett bud i stället
});

t("dippens köpgräns ryms i taket", () => {
  assert.strictEqual(lists([{ ...dear, price: 498000, prev: 504000, med3: 505000, med24: 540000, peak3h: 545000 }]).dips.length, 0);
});

t("billiga kort: bara lästa kort med nog med riktiga sälj kring listpriset, flest överst", () => {
  const ask = (...x) => lists([cheap], { pageVerdicts: pageOf(1, ...x) }).volume.map(r => r.sold), out = [20000, 20250, 20500];
  assert.deepStrictEqual(ask(out, Array(10).fill(22750)), [10]);
  assert.deepStrictEqual(ask(out, Array(9).fill(22750)), []);                                     // för få i timmen
  assert.deepStrictEqual(ask(out, [22750, 22750], { soldHours: 0.1 }), []);                       // två sälj på sex minuter kan vara tur
  assert.deepStrictEqual(ask(out, [22750, 22750, 22750], { soldHours: 0.1 }).length, 1);
  assert.deepStrictEqual(ask(out, [...Array(10).fill(22500), ...Array(10).fill(24750)]), []);     // under listpriset, eller så dyrt att det nog är en kemistil
  assert.deepStrictEqual(ask(out.slice(1), Array(20).fill(23000)), []);                           // för få ute för att räkna med att få ett
  assert.deepStrictEqual(ask(out, Array(20).fill(23000), { auctions: out.map(bin => ({ ends: now - 1, start: 1, bin })) }), [null]);      // alla har slutat: läs om
  assert.deepStrictEqual(ask(out, Array(20).fill(23000), { salesTs: now - 60000 }), []);      // gamla sälj mot nya priser
  // Olästa kort, eller lästa för mer än en halvtimme sedan, är bara kort att läsa. De som säljs oftast enligt radarn först.
  const busy = { ...cheap, id: 4, liq: 0.9 }, l = lists([cheap, busy]).volume;
  assert.deepStrictEqual(l.map(r => [r.c.id, r.sold, r.buyNow]), [[4, null, false], [1, null, false]]);
  assert.deepStrictEqual(ask(out, Array(20).fill(23000), { auctionsTs: now - 31 * 60000 }), [null]);
  assert.deepStrictEqual(lists([cheap, busy], { pageVerdicts: lazyPage() }).volume.map(r => r.c.id), [1, 4]);
  assert.deepStrictEqual(lists([cheap, busy], { pageVerdicts: { ...lazyPage(1, 30), ...lazyPage(4, 12) } }).volume.map(r => r.c.id), [1, 4]);
  const advise = pageVerdicts => M.adviceWithMethods({ verdict: "AVSTA" }, cheap, s, [], { ...calm, now, pageVerdicts });
  assert.deepStrictEqual([advise({}).method, advise(lazyPage()).method, advise(lazyPage()).verdict], [undefined, "volume", "KOP"]);
});

t("bud: riktiga vunna bud avgör, och kort där bud vunnit för gränsen kommer först", () => {
  const limit = lists([rare]).bids[0].buyMax, page = (bids, age = 0) => ({ ts: now, salesTs: now, sph: 5, bin: [1200000], soldHours: 8, ceiling: null, bids, bidsTs: now - age * 3600000 });
  const ask = (bids, age) => lists([rare], { pageVerdicts: { 3: page(bids, age) } }).bids.map(r => r.won);
  assert.deepStrictEqual(ask([1190000, 1195000, 1180000]), []);                                  // alla vann för mer
  assert.deepStrictEqual(ask([1190000, limit, 1180000]), [{ count: 3, under: 1 }]);
  assert.deepStrictEqual(ask([1190000, 1195000]), [{ count: 2, under: 0 }]);                     // för få för att avgöra
  assert.deepStrictEqual(ask([1190000, 1195000, 1180000], 13), [null]);                          // för gammalt
  const near = { ...rare, id: 5 }, cards = [{ ...rare, id: 6, med24: 1190000 }, rare, near];
  assert.deepStrictEqual(lists(cards, { pageVerdicts: { 3: page([limit]) } }).bids.map(r => r.c.id), [3, 5, 6]);
  assert.strictEqual(lists([{ ...rare, med24: 1150000 }]).bids.length, 0);      // gränsen hamnar för långt under priset för att vinna
});

t("pågående auktioner: högst fem minuter kvar, startbud under gränsen, och bud på kortet har vunnit för gränsen", () => {
  const limit = lists([rare]).bids[0].buyMax, at = (min, start) => ({ ends: now + min * 60000, start, bin: 1300000 });
  const seen = (bids, auctions = [at(5.1, limit), at(5, limit), at(2, limit + 1000), at(-1, 1000000), at(4, 1000000), at(30, 1000000)]) => ({ 3: { bids, bidsTs: now, auctions, auctionsTs: now } });
  const ask = (...x) => lists([rare], { pageVerdicts: seen(...x) }), l = ask([limit, 1190000]);
  assert.deepStrictEqual(l.auctions.map(r => [r.auction.start, r.buyMax]), [[1000000, limit], [limit, limit]]);
  assert.strictEqual(l.nextAuction.auction.ends, now + 5.1 * 60000);
  for (const bids of [[1190000, 1195000, 1180000], [1190000], []]) assert.deepStrictEqual([ask(bids).auctions, ask(bids).nextAuction], [[], null]);      // inget bud har vunnit för gränsen
  assert.strictEqual(ask([limit], [at(4, 1000000)]).nextAuction, null);
  assert.deepStrictEqual(lists([rare], { pageVerdicts: seen([limit]), m24: -5 }).auctions, []);
});

t("billiga kort: priserna kommer från sidan oavsett ordning, och en sida utan sälj eller med för liten vinst ger inget köp", () => {
  const ask = (c, ...x) => lists([c], { pageVerdicts: pageOf(1, ...x) }).volume.map(r => [r.m, r.buyMax, r.sell]);
  assert.deepStrictEqual(ask(cheap, [21000, 20750, 20500, 20750], Array(12).fill(23500)), [[20500, 20750, 23000]]);      // radarns 20 000 är redan såld
  assert.deepStrictEqual(ask(cheap, [20000, 20250, 20500], [], { bin: undefined, soldHours: undefined, salesTs: undefined }), []);
  const small = { ...cheap, price: 10000, prev: 10000, med3: 10500, med24: 10500, peak3h: 11500 };
  assert.deepStrictEqual(ask(small, [7000, 7000, 7000], Array(12).fill(7900)), []);
  assert.strictEqual(ask(small, [10500, 10500, 10500], Array(12).fill(11750)).length, 1);
});

const icon = card({ id: 7, group: "Icons", price: 130000, prev: 130000, med3: 132000, med24: 140000, peak3h: 150000, lo24: 131000, hi24: 152000, liq: 0.4 });
t("ikoner vid dygnets botten: bjud 5 % under, lista strax under dygnets topp", () => {
  const ask = (o = {}, opts) => lists([{ ...icon, ...o }], opts).icons, [r] = ask();
  assert.deepStrictEqual([r.buyMax, r.sell, r.net, r.buyNow, r.holdH, r.won], [R.roundDown(123500), R.roundDown(147440), R.netProfit(r.buyMax, r.sell), false, 24, null]);
  assert.ok(r.net / r.buyMax > 0.1, String(r.net));
  assert.deepStrictEqual(ids(lists([icon])), [[], [], []]);      // bara i ikonlistan
  for (const bad of [{ group: "Heroes" }, { price: 132000, prev: 132000 }, { prev: 140000 }, { hi24: 143000 }, { lo24: undefined }, { hi24: undefined }, { holo: "pristine" },
    { price: 99000, prev: 99000, lo24: 99000 }, { price: 200000, prev: 200000, lo24: 200000, hi24: 240000, med3: 201000, med24: 205000 }]) assert.deepStrictEqual(ask(bad), [], JSON.stringify(bad));
  assert.strictEqual(ask({ trend: -12 }).length, 1);             // trenden gjorde ingen skillnad i omspelningen
  assert.deepStrictEqual([ask({}, { m24: -2 }), M.lists([icon], { ...s, budget: 150000 }, [], calm).icons], [[], []]);
  assert.strictEqual(lists([icon], {}, [{ eaId: 7, qty: 1, strategy: "pass", buyPrice: 1, buyTs: now }]).icons.length, 0);
});

t("ikoner: kortets sida, vunna bud och pågående auktioner räknas som för andra bud", () => {
  const limit = lists([icon]).icons[0].buyMax, pv = (o, id = 7) => ({ [id]: { bidsTs: now, auctionsTs: now, auctions: [{ ends: now + 3 * 60000, start: 90000, bin: 140000 }], ...o } });
  const ask = o => lists([icon], { pageVerdicts: pv(o) });
  assert.deepStrictEqual(ask({ bids: [limit, 129000] }).icons.map(r => r.won), [{ count: 2, under: 1 }]);
  assert.deepStrictEqual(ask({ bids: [limit] }).auctions.map(r => [r.c.id, r.buyMax, r.auction.start]), [[7, limit, 90000]]);
  assert.deepStrictEqual([ask({ bids: [128000, 129000, 130000] }).icons, ask({ bids: [128000] }).auctions], [[], []]);
  assert.deepStrictEqual(["Sales", "Competition", "Trend"].map(f => ask({ bids: [], fails: [f], failsTs: now }).icons.length), [1, 1, 0]);
  const wide = { ...icon, id: 8, hi24: 170000 };
  assert.deepStrictEqual(lists([icon, wide]).icons.map(r => r.c.id), [8, 7]);
  assert.deepStrictEqual(lists([wide, icon], { pageVerdicts: pv({ bids: [limit] }) }).icons.map(r => r.c.id), [7, 8]);
  const advice = M.adviceWithMethods({ verdict: "AVSTA" }, icon, s, [], calm);
  assert.deepStrictEqual([advice.verdict, advice.method, advice.from, advice.buyMax], ["BEVAKA", "icon", "Icons", limit]);
});

t("en auktion med oklar sluttid går att köpa men inte att bjuda på", () => {
  const bid = rough => lists([rare], { pageVerdicts: { 3: { bids: [1000000], bidsTs: now, auctionsTs: now, auctions: [{ ends: now + 60000, start: 1000, bin: 2000000, ...(rough && { rough }) }] } } });
  assert.deepStrictEqual([bid(false), bid(true)].map(l => l.auctions.length + (l.nextAuction ? 1 : 0)), [1, 0]);
});

t("egna kopior: fem av de billiga, ett av de dyra", () => {
  const own = (id, qty) => [{ eaId: id, qty, strategy: "pass", buyPrice: 1, buyTs: now }];
  assert.strictEqual(lists([cheap], {}, own(1, 4)).volume[0].have, 4);
  assert.strictEqual(lists([cheap], {}, own(1, 5)).volume.length, 0);
  assert.strictEqual(lists([dear], {}, own(2, 1)).dips.length, 0);
});

t("beskedet på kortets sida följer listorna, men byter aldrig ut ett köp", () => {
  const no = { verdict: "AVSTA", reason: "x" }, ask = (c, opts) => M.adviceWithMethods(no, c, s, [], { ...calm, ...opts });
  const read = { pageVerdicts: lazyPage() };
  assert.deepStrictEqual([ask(cheap, read).verdict, ask(dear).verdict, ask(rare).verdict], ["KOP", "KOP", "BEVAKA"]);
  assert.match(ask(rare).reason, /Bid at most/);
  assert.strictEqual(ask(cheap, { ...read, m24: -5 }), no);
  const buy = { verdict: "KOP" };
  assert.strictEqual(M.adviceWithMethods(buy, cheap, s, [], { ...calm, ...read }), buy);
});

t("ett loggat köp får ligga ett dygn innan priset sänks", () => {
  const pos = h => ({ id: "a", eaId: 1, name: "Test", strategy: "pass", holdH: 24, qty: 1, buyPrice: 20000, targetSell: 22250, buyTs: now - h * 3600000 });
  const at = p => R.positionStatus(p, { ...cheap, price: 20250 }, [], "STABLE", now);
  assert.strictEqual(at(pos(13)).level, "HOLD");
  assert.deepStrictEqual([at(pos(25)).level, at(pos(25)).lowerTo], ["SELL", 20250]);
  const { holdH, ...usual } = pos(4);
  assert.strictEqual(at(usual).level, "WARNING");
});

console.log(`methods: ${n} tester OK`);
