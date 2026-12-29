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
const cardPage = (minutes, prices = [52000, 50000, 45000]) => `<div><h2>Lowest BIN</h2>\n<p>45,000</p>\n<p>45,250</p>\n<p>45,500</p></div><div><h2>Recent Sales</h2>\n<table>${Array.from({ length: 12 }, (_, i) =>
  `<tr><td>${i * minutes + 1} minutes ago</td><td>Buy Now</td><td>${prices[i % prices.length].toLocaleString("en-US")}</td></tr>`).join("\n")}</table></div>`;

// Öppnar listsidan, eller ett kort (body), och returnerar panelens lista, kortets besked och etiketten på varje kort.
async function listPage({ saved = {}, live = {}, regime = "STABLE", window: buyWindow = { buy_ok: true }, age = 0, file, body } = {}) {
  const tile = c => `<a href="/players/${c.id}-x/27-${c.id}/"><img></a>`;
  const dom = new JSDOM(`<body>${body || cards.map(tile).join("")}</body>`, { url: "https://www.fut.gg/players/" + (body ? "1-a/27-1/" : ""), runScripts: "outside-only" });
  const w = dom.window, data = { generated_at: sec - age, last_snapshot: sec - age, events: [], regime: { state: regime }, window: buyWindow, cards }, mem = structuredClone(saved);
  const answers = { getFile: file || { data }, getLive: live, getData: { data: { market: { window: buyWindow } } } };
  w.chrome = { runtime: { id: "x", onMessage: { addListener() {} }, sendMessage: m => (answers[m.type] === "aldrig" ? new Promise(() => {}) : Promise.resolve(structuredClone(answers[m.type]))) },
    storage: { sync: { get: async def => def }, local: { get: async def => structuredClone({ ...def, ...mem }), set: async o => { Object.assign(mem, o); } } } };
  Object.defineProperty(w.HTMLElement.prototype, "innerText", { get() { return this.textContent; } });   // saknas i jsdom
  w.setInterval = () => 0;
  w.setTimeout = (fn, ms, ...args) => setTimeout(fn, ms / 100, ...args);
  for (const f of ["lib.js", "analysis.js", "content.js"]) w.eval(read(f));
  await new Promise(done => setTimeout(done, 80));
  const root = [...w.document.documentElement.children].map(e => e.shadowRoot).find(Boolean);
  const rows = [...root.querySelectorAll(".flip")].map(e => e.textContent.replace(/\s+/g, " ").trim());
  const result = { verdict: root.querySelector("#card .v")?.textContent ?? null, open: root.querySelector(".panel").classList.contains("open"), rows, text: root.querySelector("#flips").textContent.replace(/\s+/g, " "),
    tags: [...w.document.querySelectorAll("a")].map(a => a.querySelector(".fe-tag")?.textContent.replace(/\s/g, " ") ?? null) };
  w.close();
  return result;
}

(async () => {
  const page = await listPage();
  assert.ok(page.open, "panelen öppnas direkt");
  assert.strictEqual(page.rows.length, 2);
  assert.match(page.rows[0], /^Köpbar 88KÖP NU Köp för högst45 000Lista på52 000Vinst\+4 400/);
  assert.match(page.rows[1], /^Vänta 88SÖK Köp för högst47 000/);
  assert.ok(page.rows.every(r => r.includes("Öppna kortet före köp")));
  assert.deepStrictEqual(page.tags, ["★ KÖP NU ≤ 45 000", "★ SÖK ≤ 47 000", null]);

  // Livepriset gäller före insamlingens: Köpbar har stigit
  const risen = await listPage({ live: { ts: now, prices: { 1: 50000 } } });
  assert.ok(!risen.rows.some(r => r.startsWith("Köpbar")), risen.text);
  assert.strictEqual(risen.tags[0], null);

  // Ett kort du öppnat visar att säljen är kollade, och försvinner när sidan avråder
  const record = { ts: now, salesTs: now, verdict: "KOP", buyMax: 45000, sell: 52000, price: 45000, sold: Array(24).fill(52000), bin: Array(24).fill(52000), soldHours: 2, sph: 12, ceiling: 52000 };
  assert.match((await listPage({ saved: { pageVerdicts: { 1: record } } })).rows[0], /Sälj kollade: 12 i timmen för listpriset/);
  assert.ok(!(await listPage({ saved: { pageVerdicts: { 1: { ...record, verdict: "AVSTA" } } } })).rows.some(r => r.startsWith("Köpbar")));

  // Säljs kortet sällan för listpriset visas det, och säljs det sällan alls försvinner det
  const seldom = (await listPage({ saved: { pageVerdicts: { 1: { ...record, bin: Array(24).fill(50000) } } } })).rows.find(r => r.startsWith("Köpbar"));
  assert.ok(/Säljs sällan för listpriset: 0 i timmen/.test(seldom) && !seldom.includes("✓"), seldom);
  assert.ok(!(await listPage({ saved: { pageVerdicts: { 1: { ...record, sph: 5 } } } })).rows.some(r => r.startsWith("Köpbar")));

  // Kortet du öppnat och listan under säger samma sak
  const agree = async (name, options, isBuy) => {
    const { verdict, rows } = await listPage(options);
    assert.deepStrictEqual([verdict === "BRA KÖP", rows.some(r => r.startsWith("Köpbar 88KÖP NU"))], [isBuy, isBuy], `${name}: ${verdict} | ${rows.join(" | ")}`);
  };
  await agree("vanligt läge", { body: cardPage(3) }, true);
  await agree("säljs 3 i timmen", { body: cardPage(20) }, false);
  await agree("orolig marknad", { body: cardPage(3), regime: "MARKET CRASH" }, false);
  await agree("gammal data", { body: cardPage(3), age: 7200 }, false);
  await agree("fredag före kl 19", { body: cardPage(3), window: { buy_ok: false, label: "Nytt innehåll kl 19" } }, false);

  assert.strictEqual((await listPage({ live: "aldrig" })).rows.length, 2);      // livepriserna svarar inte: insamlingens gäller
  assert.match((await listPage({ regime: "MARKET CRASH" })).text, /Köp inget nu: orolig marknad\./);
  assert.match((await listPage({ file: { error: "GitHub svarar inte" } })).text, /GitHub svarar inte/);
  console.log("futgg: panelen OK");
})().catch(e => { console.error(e); process.exit(1); });
