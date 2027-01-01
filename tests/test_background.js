// Tester för livepriserna i extension/background.js med låtsade svar från FUT.GG.
const assert = require("assert"), fs = require("fs"), path = require("path"), vm = require("vm");
const read = f => fs.readFileSync(path.join(__dirname, "../extension", f), "utf8");
const MIN = 60000, now = Date.now(), written = Math.floor((now - 6 * MIN) / 1000) * 1000;

// Startar ett nytt bakgrundsskript och frågar efter livepriserna. fail = adresser som svarar med fel första gången.
async function start(fail = []) {
  const files = { "manifest.json": { "player-prices-ps5": "a", "player-prices-ps5-dyn": "b" }, "player-prices-ps5.v1.a.json": { id0: 1, d: [1], s: [0, 0], p: [45000, 30000] },
    "player-prices-ps5.v1.c.json": { id0: 1, d: [1], s: [0, 1], p: [44000, 30000] } };
  const calls = [], listeners = [], event = { addListener() {} };
  const fetch = async (url, { cache }) => {
    const name = url.split("/").pop(), ok = !(fail.includes(name) && cache !== "reload");
    if (url.startsWith("https://r2.fut.gg/")) calls.push(`${name} ${cache}`);
    return { ok, status: ok ? 200 : 404, json: async () => files[name], headers: { get: () => new Date(written).toUTCString() } };
  };
  const chrome = { runtime: { id: "x", onMessage: { addListener: f => listeners.push(f) }, onInstalled: event, onStartup: event, getURL: x => "chrome-extension://x/" + x, getManifest: () => ({ version: "1" }) },
    action: { onClicked: event }, notifications: { onClicked: event }, tabs: {}, storage: { local: { get: async def => def, set: async () => {} }, sync: { get: async def => def } },
    alarms: { create() {}, get() {}, onAlarm: event } };
  const context = vm.createContext({ chrome, fetch, console, setTimeout, clearTimeout, URL, Date });
  context.self = context;
  context.importScripts = (...names) => names.forEach(f => vm.runInContext(read(f), context));
  vm.runInContext(read("background.js"), context);
  return { context, listeners, calls, files };
}
async function getLive(fail) {
  const { listeners, calls } = await start(fail);
  const reply = await new Promise(done => listeners.forEach(f => f({ type: "getLive", ids: [1, 2] }, {}, done)));
  return { reply: JSON.parse(JSON.stringify(reply)), calls };
}

(async () => {
  const { reply, calls } = await getLive();
  assert.deepStrictEqual(reply.prices, { 1: 45000, 2: 30000 });      // huvudfilen, aldrig den äldre dyn-filen
  assert.strictEqual(reply.ts, written);        // filens ålder, även när bakgrundsskriptet just startat
  assert.deepStrictEqual(calls, ["manifest.json no-store", "player-prices-ps5.v1.a.json force-cache"]);

  // En ny fil hämtas vid nästa kontroll, men manifestet läses inte igen direkt
  const run = await start(), ask = async () => JSON.parse(JSON.stringify(await run.context.getLive([1, 2]))).prices;
  assert.deepStrictEqual(await ask(), { 1: 45000, 2: 30000 });
  run.files["manifest.json"] = { "player-prices-ps5": "c" };
  assert.deepStrictEqual(await ask(), { 1: 45000, 2: 30000 });
  vm.runInContext("LIVE_CHECK -= 60000", run.context);
  assert.deepStrictEqual(await ask(), { 1: 44000 });

  const retried = await getLive(["player-prices-ps5.v1.a.json"]);   // ett sparat fel hämtas om
  assert.deepStrictEqual(retried.reply.prices, { 1: 45000, 2: 30000 });
  // Notiserna om köp kommer även nära ett släpp, med en varning
  const card = { id: 1, name: "Kort", price: 25500, hours: 100, flags: [], ch: {}, liq3: 0.6, liq: 0.5, vol: 3, trend: 0, touches: 8, p10: 26000, low: 25500, med24: 28500, p50: 28500, p80: 30000, p90: 30600, high: 31000, strategies: [], reliability: 80 };
  // Dagsplanens notis räknas inte: den kommer vissa klockslag, och då föll testet och stoppade insamlingen
  const isPlan = id => id.startsWith("plan:");
  const messages = async window => {
    const { context } = await start(), sent = [], sec = Date.now() / 1000;
    Object.assign(context, { getFile: async () => ({ cards: [card], texts: [], regime: { state: "STABLE" }, events: [], window, last_snapshot: sec, generated_at: sec }), notify: (id, o) => { if (!isPlan(id)) sent.push(o.message); } });
    context.Radar.bestFor = () => ({ best: { key: "safe", signal: "BUY", score: 80, buy_now: true, max_buy: 25500, sell: 30000, net: 3000, roi: 10 } });
    await context.checkSignals();
    return sent;
  };
  const near = await messages({ buy_ok: false }), calm = await messages({ buy_ok: true });
  assert.ok(near.length === 2 && near.every(m => /Note: release soon/.test(m)), near.join("\n"));
  assert.ok(calm.length === 2 && !calm.some(m => /release/.test(m)), calm.join("\n"));

  // Varje minut: ett pris måste stå i två prisfiler innan köpförslaget ger en notis, och högst tre kommer på 5 minuter
  const popular = { ...card, liq: 0.8, liq3: 0.9, p10: 46000, low: 44000, med24: 50000, p50: 50000, p80: 52000, p90: 54000, med3: 50000, lo24: 46000, hi24: 54000, peak3h: 53000 };
  const minute = async (radarPrice, files, count = 1) => {
    const { context } = await start(), sent = [], sec = Date.now() / 1000, session = {}, local = {};
    const cards = Array.from({ length: count }, (_, i) => ({ ...popular, id: i + 1, price: radarPrice, prev: radarPrice }));
    context.chrome.storage.session = { get: async def => ({ ...def, ...session }), set: async o => { Object.assign(session, o); } };
    context.chrome.storage.local = { get: async def => structuredClone({ ...def, ...local }), set: async o => { Object.assign(local, structuredClone(o)); } };
    context.chrome.notifications.create = (id, o) => { if (!isPlan(id)) sent.push(o.title); };
    context.Radar.bestFor = () => ({ best: { signal: "AVOID" } });
    context.getFile = async () => ({ cards: structuredClone(cards), texts: [], regime: { state: "STABLE" }, events: [], window: { buy_ok: true }, last_snapshot: sec, generated_at: sec - 600 });
    const perRun = [];
    for (const [ago, price] of files) {
      context.getLive = async ids => ({ ts: Date.now() - ago * 1000, prices: Object.fromEntries(ids.map(id => [id, price])) });
      const before = sent.length;
      await context.checkSignals();
      perRun.push(sent.length - before);
    }
    return perRun;
  };
  assert.deepStrictEqual(await minute(50000, [[180, 50000], [120, 45000], [60, 45000]]), [0, 0, 1]);
  assert.deepStrictEqual(await minute(50000, [[180, 50000], [120, 45000], [60, 50000]]), [0, 0, 0]);   // försvann efter en fil
  assert.deepStrictEqual(await minute(45000, [[120, 45000], [60, 45000]], 5), [3, 0]);
  console.log("background: livepriser och notiser OK");
})().catch(e => { console.error(e); process.exit(1); });
