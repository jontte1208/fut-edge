// Tester för extension/content.js: ritar panelen på en FUT.GG-lista i jsdom med påhittade kort.
const assert = require("assert"), fs = require("fs"), path = require("path");
let JSDOM;
try { ({ JSDOM } = require("jsdom")); } catch (e) { console.log("futgg: jsdom saknas, hoppar över (npm install)"); process.exit(0); }

const read = f => fs.readFileSync(path.join(__dirname, "../extension", f), "utf8");
const now = Date.now(), sec = Math.floor(now / 1000) - 60;
const base = { name: "Köpbar", rating: 88, rarity: "Rare", url: "https://www.fut.gg/players/1-a/27-1/", price: 45000, prev: 45000, age_min: 1, hours: 100, ch: {}, flags: [],
  low: 44000, high: 56000, p10: 45000, p50: 50000, med24: 50000, med3: 50000, p80: 53000, p90: 55000, peak3h: 52000, low24: 44000, low6: Array(15).fill(46000), n6: 60, vol: 3, liq: 0.7, liq3: 0.7, trend: 0, touches: 6 };
const cards = [base, { ...base, id: 2, name: "Vänta", price: 48000, prev: 48000, liq: 0.8 }, { ...base, id: 3, name: "Trög", liq: 0.2, liq3: 0.2 }].map((c, i) => ({ ...c, id: i + 1 }));

// Kortsidan för det första kortet: lägsta pris nu och ett sälj var minutes:e minut.
const cardPage = (minutes, prices = [52000, 50000, 45000], current = 45000) => `<div><h2>Lowest BIN</h2>\n${[0, 250, 500].map(more => `<p>${(current + more).toLocaleString("en-US")}</p>`).join("\n")}</div><div><h2>Recent Sales</h2>\n<table>${Array.from({ length: 12 }, (_, i) =>
  `<tr><td>${i * minutes + 1} minutes ago</td><td>Buy Now</td><td>${prices[i % prices.length].toLocaleString("en-US")}</td></tr>`).join("\n")}</table></div>`;

// Öppnar listsidan, eller ett kort (body), och returnerar panelens lista, kortets besked och etiketten på varje kort.
async function listPage({ saved = {}, live = {}, regime = "STABLE", m24 = null, window: buyWindow = { buy_ok: true }, age = 0, file, body, first, later = [] } = {}) {
  const tile = c => `<a href="/players/${c.id}-x/27-${c.id}/"><img></a>`;
  const dom = new JSDOM(`<body>${body || cards.map(tile).join("")}</body>`, { url: "https://www.fut.gg/players/" + (body ? "1-a/27-1/" : ""), runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window, data = { generated_at: sec - age, last_snapshot: sec - age, events: [], regime: { state: regime, m24 }, window: buyWindow, cards: cards.map((c, i) => (i ? c : { ...c, ...first })) }, mem = structuredClone(saved);
  const answers = { getFile: file || { data }, getLive: live, getData: { data: { market: { window: buyWindow } } } };
  const aged = a => (a.data && a.data.cards ? { data: { ...a.data, generated_at: a.data.generated_at + shift / 1000, last_snapshot: a.data.last_snapshot + shift / 1000 } } : a);
  w.chrome = { runtime: { id: "x", onMessage: { addListener() {} }, sendMessage: m => (answers[m.type] === "aldrig" ? new Promise(() => {}) : Promise.resolve(aged(structuredClone(answers[m.type])))) },
    storage: { sync: { get: async def => def }, local: { get: async def => structuredClone({ ...def, ...mem }), set: async o => { Object.assign(mem, o); } } } };
  Object.defineProperty(w.HTMLElement.prototype, "innerText", { get() { return this.textContent; } });   // saknas i jsdom
  let tick, shift = 0;
  w.setInterval = fn => { tick = fn; return 0; };
  w.Date.now = () => Date.now() + shift;
  w.setTimeout = (fn, ms, ...args) => setTimeout(fn, ms / 100, ...args);
  for (const f of ["lib.js", "methods.js", "analysis.js", "flips.js", "content.js"]) w.eval(read(f));
  await new Promise(done => setTimeout(done, 80));
  const root = [...w.document.documentElement.children].map(e => e.shadowRoot).find(Boolean);
  const rows = [...root.querySelectorAll(".flip")].map(e => e.textContent.replace(/\s+/g, " ").trim());
  root.querySelector("#all")?.click();
  const result = { verdict: root.querySelector("#card .v")?.textContent ?? null, card: root.querySelector("#card").textContent.replace(/\s+/g, " "), open: root.querySelector(".panel").classList.contains("open"), rows, mem, text: root.querySelector("#flips").textContent.replace(/\s+/g, " "),
    tags: [...w.document.querySelectorAll("a")].map(a => a.querySelector(".fe-tag")?.textContent.replace(/\s/g, " ") ?? null) };
  // Samma flik later minuter senare. body: sidan har bytt innehåll.
  for (const step of later) {
    shift = step.min * 60000;
    if (step.body) w.document.body.innerHTML = step.body;
    for (let i = 0; i < 2; i++) { tick(); await new Promise(done => setTimeout(done, 40)); }
    result.later = [...(result.later || []), { verdict: root.querySelector("#card .v")?.textContent ?? null, card: root.querySelector("#card").textContent, list: root.querySelector("#flips").textContent, salesAge: Math.round((Date.now() + shift - (mem.pageVerdicts?.[1]?.salesTs ?? 0)) / 60000) }];
  }
  w.close();
  return result;
}

(async () => {
  const page = await listPage();
  assert.ok(page.open, "panelen öppnas direkt");
  assert.strictEqual(page.rows.length, 2);
  assert.match(page.rows[0], /^Köpbar 88BUY NOW Max buy45,000List at52,000Profit\+4,400/);
  assert.match(page.rows[1], /^Vänta 88SEARCH Max buy46,000List at52,000/);
  assert.ok(page.rows.every(r => r.includes("Open the card before you buy")));
  assert.deepStrictEqual(page.tags, ["★ BUY NOW ≤ 45,000", "★ SEARCH ≤ 46,000", null]);

  // Livepriset gäller före insamlingens: Köpbar har stigit nästan till normalpriset, sedan över det
  const risen = await listPage({ live: { ts: now, prices: { 1: 49500 } } });
  assert.strictEqual(risen.tags[0], "★ SEARCH ≤ 47,250", risen.text);
  const above = await listPage({ live: { ts: now, prices: { 1: 51000 } } });
  assert.ok(!above.rows.some(r => r.startsWith("Köpbar")), above.text);
  assert.strictEqual(above.tags[0], null);

  // Ett kort du öppnat visar att säljen är kollade, och försvinner när sidan avråder
  const record = { ts: now, salesTs: now, verdict: "KOP", buyMax: 45000, sell: 52000, price: 45000, bin: Array(24).fill(52000), soldHours: 2, sph: 12, ceiling: 52000 };
  assert.match((await listPage({ saved: { pageVerdicts: { 1: record } } })).rows[0], /Sales checked: 12 per hour at the list price/);
  assert.ok(!(await listPage({ saved: { pageVerdicts: { 1: { ...record, verdict: "AVSTA" } } } })).rows.some(r => r.startsWith("Köpbar")));

  // Säljs kortet sällan för listpriset visas det, och säljs det sällan alls försvinner det
  const seldom = (await listPage({ saved: { pageVerdicts: { 1: { ...record, bin: Array(24).fill(50000) } } } })).rows.find(r => r.startsWith("Köpbar"));
  assert.ok(/Rarely sells at the list price: 0 per hour/.test(seldom) && !seldom.includes("✓"), seldom);
  assert.ok(!(await listPage({ saved: { pageVerdicts: { 1: { ...record, sph: 5 } } } })).rows.some(r => r.startsWith("Köpbar")));

  // Kortet du öppnat och listan under säger samma sak
  const agree = async (name, options, isBuy) => {
    const { verdict, rows } = await listPage(options);
    assert.deepStrictEqual([verdict === "GOOD BUY", rows.some(r => r.startsWith("Köpbar 88BUY NOW"))], [isBuy, isBuy], `${name}: ${verdict} | ${rows.join(" | ")}`);
  };
  await agree("vanligt läge", { body: cardPage(3) }, true);
  await agree("säljs 3 i timmen", { body: cardPage(20) }, false);
  await agree("orolig marknad", { body: cardPage(3), regime: "MARKET CRASH" }, false);
  await agree("gammal data", { body: cardPage(3), age: 7200 }, false);
  await agree("fredag före kl 19", { body: cardPage(3), window: { buy_ok: false, label: "New content at 19:00" } }, true);
  const friday = await listPage({ window: { buy_ok: false, label: "x" } });
  assert.ok(/New content releases at 19:00 Swedish time. Prices may fall then/.test(friday.text) && friday.rows.length === 2 && !/release/.test(page.text), friday.text);

  // Snipan du letat efter ligger ute, och prisfilen har redan läst in den
  const market = 100000, first = { price: market, prev: market, med3: market, med24: market, p50: market, p10: 92000, p80: 103000, p90: 108000, low: 90000, high: 112000, peak3h: 110000, low6: [] };
  const sold = [105000, 105000, 97500], hunt = await listPage({ first, body: cardPage(3, sold, market) }), found = await listPage({ first, body: cardPage(3, sold, 97500), live: { ts: now, prices: { 1: 97500 } } });
  assert.match(hunt.rows.join(), /Köpbar 88SEARCH Max buy97,500List at105,000/);
  assert.ok(/WAIT|WATCH/.test(hunt.verdict) && !hunt.card.includes("✗"), hunt.card);
  assert.strictEqual(found.verdict, "GOOD BUY", found.card);
  assert.match(found.card, /Snipe, market price 100,000: buy 2,500 below, list 5,000 above/);
  assert.match(found.rows.join(), /Köpbar 88BUY NOW Max buy97,500List at105,000/);
  assert.ok(!/Confidence/.test(found.card), found.card);              // betyget gäller dygnslägsta och 6 % under
  // Under 30 000: listningen ligger långt under normalpriset, men kortet bedöms på marknadspriset
  const small = { price: 18500, prev: 18500, med3: 19000, med24: 19000, p50: 19000, p10: 17500, p80: 19500, p90: 20500, low: 17000, high: 23500, peak3h: 23000, low6: [] };
  const cheap = await listPage({ first: small, body: cardPage(3, [23000, 23000, 16500], 16500), live: { ts: now, prices: { 1: 16500 } } });
  assert.deepStrictEqual([cheap.verdict, /Köpbar 88BUY NOW Max buy16,500List at23,000/.test(cheap.rows.join())], ["GOOD BUY", true], cheap.card);
  // Få sålda 2 000 under priset men fler på 6 % under: sidan och listan har samma gräns
  const tier = await listPage({ first: { price: 48000, prev: 48000, peak3h: 53000 }, body: cardPage(3, [53000, 47000, 53000], 48000) });
  assert.match(tier.card, /Max buy47,000 List at53,000/);
  assert.match(tier.rows.join(), /Köpbar 88SEARCH Max buy47,000List at53,000/);

  // Köpgränsen ligger för långt under priset för att ge träffar: sidan avråder som listan, men sjunker priset dit blir det ett köp
  const far = await listPage({ first: { price: 50500, prev: 50500 }, body: cardPage(3, [52000, 51000, 50500], 50500) });
  assert.deepStrictEqual([far.verdict, far.rows.some(r => r.startsWith("Köpbar")), far.mem.pageVerdicts[1].verdict], ["AVOID", false, "BEVAKA"], far.card);
  assert.match(far.card, /Not a buy: the price 50.500 is too far above the buy limit 47.000\./);
  assert.match(far.card, /Hits: 0 Buy Now sales\/h at 47.000 or less/);
  const fell = await listPage({ first: { price: 47000, prev: 47000 }, saved: { pageVerdicts: { 1: { ...far.mem.pageVerdicts[1], ts: now - 5 * 60000 } } } });
  assert.match(fell.rows.join(), /Köpbar 88BUY NOW/);

  // En flik som stått öppen: efter 30 minuter SÖK, efter 2 h gäller säljen inte alls, och samma sälj igen blir inte färska
  const salesTable = (prices, minutes) => `<div><h2>Lowest BIN</h2>\n<p>76,000</p>\n<p>76,500</p>\n<p>77,000</p></div><div><h2>Recent Sales</h2>\n<table>${prices.map((p, i) => `<tr><td>${Math.floor(i * minutes) + 1} minutes ago</td><td>Buy Now</td><td>${p.toLocaleString("en-US")}</td></tr>`).join("\n")}</table></div>`;
  const prices = Array.from({ length: 45 }, (_, i) => [79000, 75000, 83000, 80500, 84000][i % 5]), open = salesTable(prices, 0.6), other = salesTable(prices.map(p => p + 500), 0.6);
  const wide = { price: 76000, prev: 76000, med3: 79000, med24: 82000, p50: 81000, p10: 74000, p80: 84000, p90: 86000, peak3h: 84000, low: 70000, high: 90000, low24: 73000, lo24: 73000, low6: [], vol: 5 };
  const tab = await listPage({ first: wide, body: open, later: [{ min: 10 }, { min: 33 }, { min: 34, body: other }, { min: 35, body: open }, { min: 125 }] });
  assert.deepStrictEqual([tab.verdict, ...tab.later.map(x => x.verdict === "GOOD BUY")], ["GOOD BUY", true, false, true, false, false], JSON.stringify(tab.later));
  assert.ok(/older than 30 minutes/.test(tab.later[1].card) && /older than 30 minutes/.test(tab.later[1].list), tab.later[1].list);
  assert.strictEqual(tab.later[2].salesAge, 0);

  // Ett billigt kort med för liten vinst för Lazy: köp det billigaste och lista över de andra, på sidan och på etiketten, men inte när marknaden faller
  const many = { price: 20000, prev: 20000, med3: 21000, med24: 21000, p50: 21000, p10: 19750, p80: 22250, p90: 22500, low: 19500, high: 23000, peak3h: 22500, low6: [] };
  const outNow = "<div><h2>Live Auctions</h2>\n<table>" + [20000, 20250, 20500, 21000].map(p => `<tr><td>in 30 minutes</td><td>1,000</td><td>${p.toLocaleString("en-US")}</td></tr>`).join("\n") + "</table></div>";
  const manyBody = (every = 1, high = 23000) => cardPage(every, [high, 20500], 20000) + outNow, manyPage = m24 => listPage({ first: many, m24, body: manyBody(), later: [{ min: 2 }] });
  const calm = await manyPage(0), falls = await manyPage(-5);
  assert.deepStrictEqual([calm.verdict, calm.later[0].verdict, falls.verdict], ["GOOD BUY", "GOOD BUY", "AVOID"], calm.card);
  assert.notStrictEqual((await listPage({ first: many, m24: 0, body: manyBody(1, 22000) })).verdict, "GOOD BUY");      // inget säljs för listpriset
  assert.match(calm.card, /Buy the cheapest one, at most 20.500, and list above the others at 22.750\. \d+ sold around that price in \d+ min\./);
  assert.match(calm.card, /Max buy20.500 List at22.750 Profit after tax\+1.112/);
  assert.ok(!/you want at least|listed below your sell price|undefined|NaN/.test(calm.card), calm.card);
  // De billigaste har över en timme kvar: de räknas med. Och nya priser med för få sälj får inte låna säljen från förra besöket.
  const listed = rows => "<div><h2>Live Auctions</h2>\n<table>" + rows.map(([t, p]) => `<tr><td>in ${t}</td><td>1,000</td><td>${p.toLocaleString("en-US")}</td></tr>`).join("\n") + "</table></div>";
  const hours = await listPage({ first: many, m24: 0, body: cardPage(1, [23000, 20500], 20000) + listed([["1 hour", 20000], ["1 hour", 20250], ["2 hours", 20500], ["30 minutes", 21500], ["40 minutes", 21750], ["50 minutes", 22000]]) });
  assert.match(hours.card, /Max buy20.500 List at22.750/);
  const before = { ts: now - 25 * 60000, salesTs: now - 25 * 60000, sph: 60, bin: Array(12).fill(23000), soldHours: 0.2, ceiling: 23000, auctions: [], auctionsTs: now - 25 * 60000 };
  const quiet = outNow + "<div><h2>Recent Sales</h2>\n<table><tr><td>5 minutes ago</td><td>Buy Now</td><td>20,000</td></tr>\n<tr><td>50 minutes ago</td><td>Buy Now</td><td>20,000</td></tr></table></div>";
  assert.notStrictEqual((await listPage({ first: many, m24: 0, body: quiet, saved: { pageVerdicts: { 1: before } } })).verdict, "GOOD BUY");
  // Sidan har inte laddat graf eller sälj än: skälen från förra besöket gäller. Och ett oförändrat pris på en öppen sida går inte före radarns nyare.
  const warned = { ts: now - 300000, failsTs: now - 300000, verdict: "AVSTA", buyMax: 20000, sell: 21000, price: 20000, fails: ["Trend"] };
  assert.notStrictEqual((await listPage({ first: many, m24: 0, body: "<p></p>", saved: { pageVerdicts: { 1: warned } } })).verdict, "GOOD BUY");
  const moved = await listPage({ first: many, m24: 0, body: manyBody(), live: { ts: now + 9 * 60000, prices: { 1: 21000 } }, later: [{ min: 40 }] });
  assert.notStrictEqual(moved.later[0].verdict, "GOOD BUY", moved.later[0].card);      // läst för över en halvtimme sedan
  assert.strictEqual((await listPage({ first: many, m24: 0 })).tags[0], null);      // okollat billigt kort får ingen köpetikett

  // Budtips: bara auktioner med högst 5 minuter kvar, och tiden räknas ned på en öppen sida
  const auctions = ends => `${cardPage(3)}<div><h2>Live Auctions</h2>\n<table>${ends.map(e => `<tr><td>in ${e}</td><td>30,000</td><td>60,000</td></tr>`).join("\n")}</table></div>`;
  const bidText = t => t.replace(/\s/g, " ").match(/Bid tips.*/)[0], ending = await listPage({ body: auctions(["37 minutes", "2 minutes", "40 seconds", "1 hour"]), later: [{ min: 2 }] });
  // Dashboarden får sluttiderna. "in 1 hour" är för grovt att bjuda på men går att köpa, och en slutad auktion behåller sin tid.
  const left = mem => [...mem.pageVerdicts[1].auctions].filter(a => !a.rough).map(a => [Math.ceil((a.ends - now) / 60000), a.start, a.bin]);
  assert.deepStrictEqual(left((await listPage({ body: auctions(["1 hour", "37 minutes", "20 minutes"]) })).mem).map(([m, ...x]) => [m >= 38 ? 37 : m >= 21 ? 20 : m, ...x]), [[37, 30000, 60000], [20, 30000, 60000]]);
  assert.strictEqual(left(ending.mem).filter(([m]) => m > 1).length, 2);      // den med 40 sekunder kvar är slut två minuter senare
  // En flik som står öppen räknas inte som nyläst, och ersätter inte auktioner som lästs senare i en annan flik
  const stay = await listPage({ body: auctions(["1 minute", "20 minutes"]), later: [{ min: 3 }] }), kept = stay.mem.pageVerdicts[1];
  assert.ok(kept.auctions.filter(a => a.ends > now + 3 * 60000).length === 1 && kept.auctions.length === 2 && kept.auctionsTs - now < 60000, JSON.stringify(kept));
  const newer = { auctions: [{ ends: now + 9e5, start: 1, bin: 2 }], auctionsTs: now + 9e5 };
  assert.deepStrictEqual(JSON.parse(JSON.stringify((await listPage({ body: auctions(["20 minutes"]), saved: { pageVerdicts: { 1: newer } } })).mem.pageVerdicts[1].auctions)), newer.auctions);
  assert.strictEqual((await listPage({ body: cardPage(3) })).mem.pageVerdicts[1].auctions.length, 0);      // sidan visar inga auktioner: kortet är ändå läst
  assert.match(bidText(ending.card), /2 auction\(s\) end within 5 min .*The next one ends in under 1 min/);
  assert.match(bidText(ending.later[0].card), /1 auction\(s\) end within 5 min/);
  const long = bidText((await listPage({ body: auctions(["37 minutes", "6 minutes"]) })).card);
  assert.ok(/No auction below max buy ends within 5 minutes/.test(long) && !/37|30,000/.test(long), long);

  // Maldini 94 den 31 dec 2026, avläst på FUT.GG: alla tre buden vann för mer än gränsen, så sidan avråder. Vinner ett för gränsen gäller budet.
  const maldini = { price: 1650000, prev: 1650000, med3: 1690000, med24: 1700000, peak3h: 1745000, liq: 0.47, trend: 6, vol: 1.62, p50: 1649000, p10: 1580000, p80: 1710000, p90: 1745000, low: 1455000, high: 1819000, low6: [] };
  const maldiniSales = [[4, 1650], [11, 1665], [15, 1650], [21, 1656], [60, 1630], [60, 1669, 1], [60, 1700], [60, 1690], [120, 1608], [120, 1670], [120, 1714], [120, 1749], [120, 1720], [120, 1687, 1], [120, 1690], [180, 1729], [180, 1674], [180, 1699], [180, 1618], [180, 1690], [180, 1731], [240, 1686], [240, 1711], [240, 1707], [240, 1530], [300, 1726], [300, 1687, 1], [420, 498]];
  const bidPage = low => listPage({ first: maldini, m24: 0, saved: { settings: { budget: 8000000 } }, later: [{ min: 2 }], body: `<div><h2>Lowest BIN</h2>\n<p>1,648,000</p>\n<p>1,665,000</p>\n<p>1,670,000</p></div><div><h2>Recent Sales</h2>\n<table>${maldiniSales.map(([m, p, bid], i) => `<tr><td>${m} minutes ago</td><td>${bid ? "Bid" : "Buy Now"}</td><td>${(low && i === 5 ? low : p * 1000).toLocaleString("en-US")}</td></tr>`).join("\n")}</table></div>` });
  const [lost, won] = [await bidPage(), await bidPage(1500000)];
  assert.deepStrictEqual([[...lost.mem.pageVerdicts[1].bids], lost.verdict, lost.later[0].verdict], [[1669000, 1687000, 1687000], "AVOID", "AVOID"], lost.card);
  // Få sälj räcker när tre bud vunnit, men bud äldre än ett dygn räknas inte, och inte holokortets
  const rows = (list, pageVerdicts = {}) => listPage({ first: maldini, m24: 0, later: [{ min: 2 }], saved: { settings: { budget: 8000000 }, pageVerdicts }, body: `<div><h2>Recent Sales</h2>\n<table>${list.map(([ago, p, bid]) => `<tr><td>${ago} ago</td><td>${bid ? "Bid" : "Buy Now"}</td><td>${(p * 1000).toLocaleString("en-US")}</td></tr>`).join("\n")}</table></div>` });
  const three = [["1 hour", 1669, 1], ["2 hours", 1687, 1], ["5 hours", 1687, 1], ["6 hours", 1690]], few = await rows(three), old = await rows([["10 minutes", 1650], ["3 days", 1800, 1], ["3 days", 1810, 1], ["4 days", 1820, 1]]);
  assert.deepStrictEqual([few, old].map(x => [[...x.mem.pageVerdicts[1].bids], /Bid at most/.test(x.card)]), [[[1669000, 1687000, 1687000], false], [[], true]], few.card + old.card);
  const again = await rows(three, { 1: { ts: now - 72 * 3600000, failsTs: now - 72 * 3600000, fails: [], verdict: "AVSTA" } });      // ett gammalt sparat besked tar inte med sig buden
  assert.ok(again.mem.pageVerdicts[1].bids.length === 3 && !/Bid at most/.test(again.later[0].card), again.later[0].card);
  assert.match(won.card, /Do not use Buy Now\. Bid at most 1.5\d\d.000 on auctions/);

  assert.strictEqual((await listPage({ live: "aldrig" })).rows.length, 2);      // livepriserna svarar inte: insamlingens gäller
  assert.match((await listPage({ regime: "MARKET CRASH" })).text, /Buy nothing now: unsettled market\./);
  assert.match((await listPage({ file: { error: "GitHub svarar inte" } })).text, /GitHub svarar inte/);
  console.log("futgg: panelen OK");
})().catch(e => { console.error(e); process.exit(1); });
