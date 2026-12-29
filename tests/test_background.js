// Tester för livepriserna i extension/background.js med låtsade svar från FUT.GG.
const assert = require("assert"), fs = require("fs"), path = require("path"), vm = require("vm");
const read = f => fs.readFileSync(path.join(__dirname, "../extension", f), "utf8");
const MIN = 60000, now = Date.now(), written = Math.floor((now - 6 * MIN) / 1000) * 1000;

// Startar ett nytt bakgrundsskript och frågar efter livepriserna. fail = adresser som svarar med fel första gången.
async function getLive(fail = []) {
  const files = { "manifest.json": { "player-prices-ps5": "a", "player-prices-ps5-dyn": "b" }, "player-prices-ps5.v1.a.json": { id0: 1, d: [1], s: [0, 0], p: [45000, 30000] },
    "player-prices-ps5-dyn.v1.b.json": { s: [0, 1], p: [46000, 0] } };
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
  const reply = await new Promise(done => listeners.forEach(f => f({ type: "getLive", ids: [1, 2] }, {}, done)));
  return { reply: JSON.parse(JSON.stringify(reply)), calls };
}

(async () => {
  const { reply, calls } = await getLive();
  assert.deepStrictEqual(reply.prices, { 1: 46000, 2: 30000 });
  assert.strictEqual(reply.ts, written);        // filens ålder, även när bakgrundsskriptet just startat
  assert.deepStrictEqual(calls, ["manifest.json no-store", "player-prices-ps5.v1.a.json force-cache", "player-prices-ps5-dyn.v1.b.json force-cache"]);

  const retried = await getLive(["player-prices-ps5.v1.a.json", "player-prices-ps5-dyn.v1.b.json"]);   // ett sparat fel hämtas om
  assert.deepStrictEqual(retried.reply.prices, { 1: 46000, 2: 30000 });
  console.log("background: livepriser OK");
})().catch(e => { console.error(e); process.exit(1); });
