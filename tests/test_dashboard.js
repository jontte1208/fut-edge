// Tester för extension/dashboard.js: ritar Radar-fliken i jsdom med mobilsidans lagring och ett påhittat kort.
const assert = require("assert"), fs = require("fs"), path = require("path");
let JSDOM;
try { ({ JSDOM } = require("jsdom")); } catch (e) { console.log("dashboard: jsdom saknas, hoppar över (npm install)"); process.exit(0); }

const read = f => fs.readFileSync(path.join(__dirname, "../extension", f), "utf8");
const MIN = 60000, now = Date.now();
const strategy = { key: "slow", valid: true, reasons: [], market: 50000, max_buy: 48000, rec_buy: 48000, snipe: 48000, sell: 53000, quick_sell: 53000,
  slow_sell: 54000, buy_now: false, break_even: 50600, net: 2350, roi: 4.9, score: 60, signal: "WATCH", caps: [], components: {}, note: null };
const card = { id: 1, name: "Test", rating: 88, rarity: "Rare", group: "Guld", price: 50000, age_min: 2, hours: 100, ch: {}, low: 47000, high: 55000,
  p10: 48000, p50: 50000, p80: 53000, p90: 54000, med24: 50000, vol: 3, liq: 0.6, trend: 0, touches: 5, flags: [], reliability: 100, rel_label: "HÖG", spark: [], strategies: [strategy] };
const data = { generated_at: Math.floor(now / 1000) - 120, last_snapshot: Math.floor(now / 1000) - 120, history_hours: 190, texts: [], events: [], groups: {},
  regime: { state: "STABLE" }, window: { buy_ok: true }, cards: [card] };

// Öppnar Radar-fliken med det sparade beskedet från FUT.GG och returnerar raden och kortets detaljer som text.
async function radarTab(record) {
  const dom = new JSDOM(read("dashboard.html").replace(/<script[^>]*><\/script>/g, ""), { url: "https://x.test/#radar", runScripts: "outside-only" });
  const w = dom.window;
  w.localStorage.setItem("radar:pageVerdicts", JSON.stringify({ 1: record }));
  w.localStorage.setItem("radar:filters", JSON.stringify({ minSig: "AVOID", afford: false }));
  w.fetch = async () => ({ ok: true, status: 200, json: async () => structuredClone(data) });
  w.setInterval = () => 0;
  w.scrollTo = () => {};
  for (const f of ["lib.js", "store.js", "dashboard.js"]) w.eval(read(f));
  await new Promise(done => setTimeout(done, 50));
  const row = w.document.querySelector('tr[data-id="1"]');
  assert.ok(row, "kortet ska synas i Radar-fliken");
  const rowText = row.textContent;
  row.click();
  const details = w.document.querySelector("#main").textContent;
  w.close();
  return { rowText, details };
}

(async () => {
  const sales = { ts: now - MIN, salesTs: now - MIN, sph: 4, salesMedian: 50000, salesCount: 12 };
  const onlySales = await radarTab(sales);
  assert.ok(!/undefined|FUT\.GG:/.test(onlySales.rowText), onlySales.rowText);
  assert.ok(!/undefined/.test(onlySales.details), onlySales.details);
  assert.ok(onlySales.details.includes("öppna kortet på FUT.GG så läses grafen"));

  const withVerdict = await radarTab({ ...sales, verdict: "KOP", buyMax: 48000, sell: 53000, basis: "graf + försäljningar", reason: "" });
  for (const text of Object.values(withVerdict)) assert.match(text, /FUT\.GG: BRA KÖP ≤ 48\s000 → 53\s000 \(1 min\)/);
  console.log("dashboard: 2 tester OK");
})().catch(e => { console.error(e); process.exit(1); });
