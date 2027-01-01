// Tester för extension/dashboard.js: ritar Radar-fliken i jsdom med mobilsidans lagring och ett påhittat kort.
const assert = require("assert"), fs = require("fs"), path = require("path");
let JSDOM;
try { ({ JSDOM } = require("jsdom")); } catch (e) { console.log("dashboard: jsdom saknas, hoppar över (npm install)"); process.exit(0); }

const read = f => fs.readFileSync(path.join(__dirname, "../extension", f), "utf8");
const MIN = 60000, now = Date.now();
// Samma filer och ordning som sidan laddar.
const FILES = [...read("dashboard.html").matchAll(/<script src="([^"]+)"/g)].map(m => m[1]);
const OPEN = w => { w.scrollTo = () => {}; w.CSS = { escape: v => String(v).replace(/["\\]/g, "\\$&") }; };
// Svarar på rutan som frågar vad kortet kostade eller såldes för.
const answer = async (w, value) => {
  const form = w.document.querySelector("dialog.ask form");
  assert.ok(form, "rutan ska öppnas");
  if (value != null) form.querySelector("input").value = value;
  form.dispatchEvent(new w.Event("submit", { cancelable: true })); await new Promise(done => setTimeout(done, 20));
};
const strategy = { key: "slow", valid: true, reasons: [], market: 50000, max_buy: 48000, rec_buy: 48000, snipe: 48000, sell: 53000, quick_sell: 53000,
  slow_sell: 54000, buy_now: false, break_even: 50600, net: 2350, roi: 4.9, score: 60, signal: "WATCH", caps: [], components: {}, note: null };
const card = { id: 1, name: "Test", rating: 88, rarity: "Rare", group: "Gold", price: 50000, age_min: 2, hours: 100, ch: {}, low: 47000, high: 55000,
  p10: 48000, p50: 50000, p80: 53000, p90: 54000, med24: 50000, vol: 3, liq: 0.6, trend: 0, touches: 5, flags: [], reliability: 100, rel_label: "HIGH", spark: [], strategies: [strategy] };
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
  OPEN(w);
  for (const f of FILES) w.eval(read(f));
  await new Promise(done => setTimeout(done, 50));
  const row = w.document.querySelector('tr[data-id="1"]');
  assert.ok(row, "kortet ska synas i Radar-fliken");
  const rowText = row.textContent;
  row.click();
  const details = w.document.querySelector("#drawer").textContent;
  w.close();
  return { rowText, details };
}

// Texten i en flik med de här korten.
async function tab(hash, cards, m24, extra = {}) {
  const dom = new JSDOM(read("dashboard.html").replace(/<script[^>]*><\/script>/g, ""), { url: "https://x.test/#" + hash, runScripts: "outside-only" }), w = dom.window; OPEN(w);
  w.fetch = async () => ({ ok: true, status: 200, json: async () => structuredClone({ ...data, regime: { state: "STABLE", m24 }, cards, ...extra }) });
  w.setInterval = () => 0;
  for (const f of FILES) w.eval(read(f));
  await new Promise(done => setTimeout(done, 50));
  const text = w.document.querySelector("#main").textContent.replace(/\s+/g, " ");
  w.close();
  return text;
}

// Startsidan och menyn: okänd adress går till Home, varje sida i menyn finns och hör till rätt område.
async function menu(positions, extra = {}) {
  const dom = new JSDOM(read("dashboard.html").replace(/<script[^>]*><\/script>/g, ""), { url: "https://x.test/", runScripts: "outside-only" }), w = dom.window;
  w.localStorage.setItem("radar:positions", JSON.stringify(positions));
  w.fetch = async url => /backtest/.test(url) ? { ok: false, status: 404 } : /paper/.test(url) ? { ok: true, status: 200, json: async () => ({ trades: [] }) } : ({ ok: true, status: 200, json: async () => structuredClone({ ...data, cards: [{ ...card, strategies: ["slow", "safe", "rebound"].map(key => ({ ...strategy, key })) }], regime: { state: "STABLE", m24: 0 }, ...extra }) });
  w.setInterval = () => 0;
  OPEN(w);
  for (const f of FILES) w.eval(read(f));
  await new Promise(done => setTimeout(done, 50));
  const text = s => w.document.querySelector(s).textContent.replace(/\s+/g, " ").trim(), home = text("#main"), pages = [];
  for (const href of [...w.document.querySelectorAll("#nav a")].map(a => a.getAttribute("href"))) {
    w.location.hash = href; await new Promise(done => setTimeout(done, 20));
    pages.push([w.document.querySelector("#nav a.on").getAttribute("href") === href, text("#title"), text("#tabbar a.on")]);
  }
  w.location.hash = "#pass"; await new Promise(done => setTimeout(done, 20));
  const box = () => w.document.querySelector('[data-help="pass"]');
  box().open = true; await new Promise(done => setTimeout(done, 20));
  w.location.hash = "#lazy"; await new Promise(done => setTimeout(done, 20)); w.location.hash = "#pass"; await new Promise(done => setTimeout(done, 20));
  const stillOpen = box().open;
  w.close();
  return { home, pages, stillOpen };
}

// Trycker på Kolla alla under Dyra kort i tillägget. bids = vunna bud som sidan sparar per kort, saknas kortet går det inte att läsa.
// Trycker presses gånger. typing: skriver en ny budget under Inställningar medan korten läses.
async function checkAll(cards, bids, { stop, presses = 1, typing, auctions = {}, saved = {}, after } = {}) {
  const dom = new JSDOM(read("dashboard.html").replace(/<script[^>]*><\/script>/g, ""), { url: "https://x.test/#big", runScripts: "outside-only" }), w = dom.window; OPEN(w);
  const mem = structuredClone(saved), timers = {}, open = new Set(), opened = [], changed = [];
  let most = 0, shift = 0;
  const set = async o => { Object.assign(mem, structuredClone(o)); changed.forEach(fn => fn({}, "local")); };
  w.chrome = {
    storage: { local: { get: async def => structuredClone({ ...def, ...mem }), set }, sync: { get: async def => def }, onChanged: { addListener: fn => changed.push(fn) } },
    runtime: { sendMessage: async m => (m.type === "getFile" ? { data: structuredClone({ ...data, regime: { state: "STABLE", m24: 0 }, cards }) } : { error: "x" }) },
    tabs: {
      create: async o => {
        const tab = opened.push({ ...o }), id = Number(o.url.match(/27-(\d+)/)[1]);
        open.add(tab); most = Math.max(most, open.size);
        if (stop) w.document.querySelector("#check-stop").click();
        else if (bids[id]) set({ pageVerdicts: { ...mem.pageVerdicts, [id]: { bids: bids[id], bidsTs: w.Date.now(), auctions: (auctions[id] || []).map(([min, start]) => ({ ends: w.Date.now() + min * 60000, start, bin: 1300000 })), auctionsTs: w.Date.now() } } });
        return { id: tab };
      },
      remove: async tab => { open.delete(tab); },
    },
  };
  w.setInterval = (fn, ms) => { timers[ms] = fn; return 0; };
  w.Date.now = () => Date.now() + shift;
  w.setTimeout = (fn, ms) => setTimeout(() => { shift += ms; fn(); }, 0);
  for (const f of FILES) w.eval(read(f));
  await new Promise(done => setTimeout(done, 50));
  const main = () => w.document.querySelector("#main").textContent.replace(/\s+/g, " ");
  const press = () => w.document.querySelector('[data-check="bids"]').click(), idle = async () => { for (let i = 0; i < 300 && w.document.querySelector("#check-stop"); i++) await new Promise(done => setTimeout(done, 10)); };
  let budget = null;
  for (let i = 0; i < presses; i++) {
    press();
    await new Promise(done => setTimeout(done, 5));
    if (!typing) { await idle(); continue; }
    w.location.hash = "#settings";
    await new Promise(done => setTimeout(done, 20));
    const field = w.document.querySelector('[data-s="budget"]');
    field.focus(); field.value = "777";
    for (let j = 0; j < 300 && opened.length < cards.length; j++) await new Promise(done => setTimeout(done, 10));
    await new Promise(done => setTimeout(done, 100));
    budget = w.document.querySelector('[data-s="budget"]').value;
  }
  const wait = async min => { shift += min * 60000; await timers[20000](); }, extra = after && await after({ w, main, press, idle, wait, opened, mem });
  const result = { extra, opened, most, left: open.size, text: main(), budget };
  w.close();
  return result;
}

// Fliken Dyra kort i tillägget efter varje ny prisfil. files = [sekunder sedan filen skrevs, priser].
async function liveTab(cards, files) {
  const dom = new JSDOM(read("dashboard.html").replace(/<script[^>]*><\/script>/g, ""), { url: "https://x.test/#big", runScripts: "outside-only" }), w = dom.window; OPEN(w);
  const timers = {}, texts = [], settle = () => new Promise(done => setTimeout(done, 50));
  let n = 0;
  w.chrome = {
    storage: { local: { get: async def => def, set: async () => {} }, sync: { get: async def => def }, onChanged: { addListener() {} } },
    runtime: { sendMessage: async m => (m.type === "getFile" ? { data: structuredClone({ ...data, regime: { state: "STABLE", m24: 0 }, cards }) } : m.type === "getLive" ? { ts: now - files[n][0] * 1000, prices: files[n][1] } : { error: "x" }) },
  };
  w.setInterval = (fn, ms) => { timers[ms] = fn; return 0; };
  for (const f of FILES) w.eval(read(f));
  for (; n < files.length; n++) {
    if (n) timers[60000]();
    await settle();
    texts.push(w.document.querySelector("#main").textContent.replace(/\s+/g, " "));
  }
  texts.scanner = w.document.querySelector("#scanner").textContent;
  w.close();
  return texts;
}

(async () => {
  const sales = { ts: now - MIN, salesTs: now - MIN, sph: 4, salesMedian: 50000, salesCount: 12 };
  const onlySales = await radarTab(sales);
  assert.ok(!/undefined|FUT\.GG:/.test(onlySales.rowText), onlySales.rowText);
  assert.ok(!/undefined/.test(onlySales.details), onlySales.details);
  assert.ok(onlySales.details.includes("open the card on FUT.GG to read the graph"));

  const withVerdict = await radarTab({ ...sales, verdict: "KOP", buyMax: 48000, sell: 53000, basis: "graph + sales", reason: "" });
  for (const text of Object.values(withVerdict)) assert.match(text, /FUT\.GG: GOOD BUY ≤ 48,000 → 53,000 \(1 min\)/);
  // Metoderna i methods.js: billiga kort i fliken Lazy, dippar och bud i fliken Dyra kort
  const live = o => ({ ...card, peak3h: o.med24, prev: o.price, med3: o.med24, flags: [], ...o });
  const cards = [live({ id: 1, name: "Billig", price: 20000, med24: 22500 }), live({ id: 2, name: "Dippad", price: 400000, med3: 402000, med24: 430000 }), live({ id: 3, name: "Budkort", price: 1200000, med24: 1250000 })];
  const lazy = await tab("lazy", cards, 0), big = await tab("big", cards, 0), stopped = await tab("big", cards, -5);
  assert.ok(/Many cheap cards 0 cards/.test(lazy) && !/Billig /.test(lazy), "okollade kort är inga köpförslag");
  assert.match(lazy, /Only checked by the extension on the computer/);
  // Snabbkollen: dippen visas som köp först när priset står i två olika prisfiler, samma fil två gånger räcker inte
  const fell = live({ id: 2, name: "Dippad", price: 430000, med3: 402000, med24: 430000 }), low = { 2: 400000 };
  const dips = (await liveTab([fell], [[100, { 2: 430000 }], [60, low], [60, low], [0, low]])).map(text => Number(text.match(/Expensive dips (\d+) cards?/)[1]));
  assert.deepStrictEqual(dips, [0, 0, 0, 1]);
  // Rutan i menyn visar prisfilens ålder när priserna är live, annars skanningens (2 min i testet)
  assert.match((await liveTab([fell], [[60, low]])).scanner, /^Live prices1 min ago/);
  assert.match((await liveTab([fell], [[600, low]])).scanner, /^Scanner connected2 min ago/);
  assert.match(big, /Expensive dips 1 card.*Dippad.*Bids on expensive cards 1 card.*Budkort/);
  assert.match(big, /Budkort .*1,200,000bid \d+% below/);
  assert.ok(!/Dippad|Budkort/.test(stopped) && /The market has fallen in the last 24h/.test(stopped), stopped);
  // Ett släpp är bara en varning överst, listorna är kvar
  const soon = { events: [{ at: new Date(now + 5 * 60 * MIN).toISOString(), label: "Running Riot" }], window: { buy_ok: false, label: "x" } };
  for (const hash of ["big", "lazy", "pass"]) assert.match(await tab(hash, cards, 0, soon), /Running Riot releases in 5 h. Prices may fall then/);
  assert.match(await tab("big", cards, 0, soon), /Expensive dips 1 card.*Bids on expensive cards 1 card/);
  assert.ok(!/releases/.test(big), big);
  for (const text of [lazy, big, stopped]) assert.ok(!/undefined|NaN/.test(text), text);
  assert.ok(!/Check all/.test(lazy + big), "mobilsidan kan inte öppna och läsa kort");

  // Kolla alla: öppnar ett kort i taget i bakgrunden, stänger fliken, och listan följer det som lästes
  const url = id => `https://www.fut.gg/players/1-x/27-${id}/`, dear = id => live({ id, name: "Bud " + id, price: 1200000, med24: 1250000, url: url(id) });
  const all = await checkAll([dear(1), dear(2), dear(3)], { 1: [1190000, 1195000, 1198000], 2: [1000000, 1190000, 1195000] });
  assert.deepStrictEqual(all.opened, [1, 2, 3].map(id => ({ url: url(id) + "#kolla", active: false })));
  assert.deepStrictEqual([all.most, all.left], [1, 0]);      // aldrig två flikar samtidigt, och ingen kvar
  assert.ok(!/Bud 1 /.test(all.text) && /Bud 2 .*1 of 3 won bids were below the limit.*Bud 3 .*Not checked/.test(all.text), all.text);
  assert.match(all.text, /Check all \(1\) ?2 cards read, 1 could not be read\./);
  assert.match(all.text, /No auction you can win ends within 5 minutes\./);
  // Auktioner att bjuda på: högst fem minuter kvar, startbud under gränsen och bud som vunnit för gränsen
  const active = await checkAll([dear(1), dear(2)], { 1: [1190000, 1195000, 1198000], 2: [1000000, 1190000] }, { auctions: { 1: [[3, 1050000]], 2: [[30, 1080000], [4, 1100000], [3, 1250000]] } });
  assert.match(active.text, /Auctions to bid on now 1(?!\d).*Bud 2 .*1 of 2 won bids were below the limit.*about 4 min1,100,000.*Next: Bud 2 in about 30 min/);
  assert.ok(!/1.050.000|1.080.000|1.250.000|undefined|NaN/.test(active.text), active.text);
  // Tiden räknas ned, Köpt sparar rätt kort, och efter tio minuter kan korten läsas om
  await checkAll([dear(1), dear(2)], { 1: [1000000], 2: [1000000] }, { auctions: { 2: [[4, 1100000]] }, after: async ({ w, main, press, idle, wait, opened, mem }) => {
    assert.match(main(), /Bud 2 .*about 4 min1,100,000/);
    await wait(2);
    assert.match(main(), /Bud 2 .*about 2 min1,100,000/);
    w.document.querySelector('[data-abuy="0"]').click(); await answer(w);
    assert.deepStrictEqual(mem.positions.map(p => p.eaId), [2]);
    assert.ok(!w.document.querySelector('[data-check="bids"]'));
    await wait(11);
    w.location.hash = "#lazy"; await new Promise(done => setTimeout(done, 20)); w.location.hash = "#big"; await new Promise(done => setTimeout(done, 20));
    assert.match(main(), /Check all \(1\)/);
    press(); await new Promise(done => setTimeout(done, 5)); await idle();
    assert.strictEqual(opened.length, 3);
  } });
  // Uppdatera vid auktionerna läser bara om korten där bud har vunnit för gränsen, även när de nyss lästes
  const fresh = {}, updated = await checkAll([dear(1), dear(2), dear(3)], { 1: [1190000, 1195000], 2: [1000000], 3: [1190000] }, { auctions: fresh, after: async ({ w, main, idle, opened }) => {
    const button = () => w.document.querySelector('[data-check="bidNow"]');
    assert.match(main(), /Auctions to bid on now 0.*Refresh \(1\).*No auction you can win/);
    fresh[2] = [[3, 1100000]];
    button().click(); await new Promise(done => setTimeout(done, 5));
    await idle();
    assert.deepStrictEqual(opened.slice(3).map(o => o.url), [url(2) + "#kolla"]);
    assert.match(main(), /Auctions to bid on now 1.*Refresh \(1\) ?1 card read\..*Bud 2 .*about 3 min1,100,000/);
  } });
  assert.deepStrictEqual([updated.most, updated.left], [1, 0]);
  const unread = await checkAll([dear(1)], {}, { presses: 0 });      // inget känt kort att bjuda på: bara Kolla alla
  assert.ok(/Press Check all in the bid lists below/.test(unread.text) && /Bids on expensive cards 1 card.*Check all \(1\)/.test(unread.text) && !/Refresh \(/.test(unread.text), unread.text);
  // Ikoner vid dygnets botten: egen Kolla alla, syns bland auktionerna, och Köpt sparar rätt kort med budgränsen
  const icon = id => live({ id, name: "Ikon " + id, group: "Icons", price: 130000, med3: 132000, med24: 140000, peak3h: 150000, lo24: 131000, hi24: 152000, url: url(id) });
  await checkAll([dear(1), icon(4), icon(5)], { 4: [120000, 129000], 5: [121000] }, { presses: 0, auctions: { 4: [[3, 100000]] }, after: async ({ w, main, idle, mem, opened }) => {
    assert.match(main(), /Icons at the 24h low 2 cards.*Check all \(2\).*Ikon 4 .*Not checked.*130,000bid 5% below.*Bids on expensive cards 1 card/);
    w.document.querySelector('[data-check="icons"]').click(); await new Promise(done => setTimeout(done, 5)); await idle();
    assert.deepStrictEqual(opened.map(o => o.url), [4, 5].map(id => url(id) + "#kolla"));
    assert.match(main(), /Auctions to bid on now 1.*Refresh \(2\).*Ikon 4 .*1 of 2 won bids were below the limit.*about 3 min100,000/);
    assert.ok(!/undefined|NaN/.test(main()), main());
    w.document.querySelector('[data-ibuy="1"]').click(); await answer(w);
    assert.deepStrictEqual(mem.positions.map(p => [p.eaId, p.buyPrice, p.targetSell, p.holdH]), [[5, 123000, 147000, 24]]);
  } });
  // Många billiga kort: bara lästa kort som säljs ofta nog över lägsta priset visas, Kolla alla läser de andra, och Köpt sparar rätt kort
  const small = id => live({ id, name: "Billig " + id, price: 20000, med24: 22500, url: url(id) }), often = { ts: now, salesTs: now, sph: 30, bin: Array(30).fill(23000), soldHours: 1, ceiling: 23000, auctionsTs: now, auctions: [20000, 20250, 20500].map(bin => ({ ends: now + 9e5, start: 1000, bin })) };
  await checkAll([small(1), small(2)], {}, { presses: 0, saved: { pageVerdicts: { 2: often } }, after: async ({ w, main, mem, opened }) => {
    const lazyTab = async () => { w.location.hash = "#big"; await new Promise(done => setTimeout(done, 20)); w.location.hash = "#lazy"; await new Promise(done => setTimeout(done, 20)); };
    await lazyTab();
    assert.match(main(), /Many cheap cards 1 card.*Check all \(1\).*Billig 2 .*read \d+ min ago.*BUY NOW20,000 ?20,500 ?22,75030 sold in 60 min/);
    assert.ok(!/Billig 1 /.test(main()), main());
    w.document.querySelector('[data-vbuy="0"]').click(); await answer(w);
    assert.deepStrictEqual(mem.positions.map(p => [p.eaId, p.buyPrice, p.targetSell]), [[2, 20000, 22750]]);
    const past = w.Date.now() - 11 * 60000;
    mem.pageVerdicts = { 1: { bids: [], bidsTs: w.Date.now(), auctions: [], auctionsTs: w.Date.now() }, 2: { ...often, salesTs: past, auctionsTs: past } };      // visas än, men går att läsa om efter tio minuter
    await w.chrome.storage.local.set({}); await lazyTab();
    assert.match(main(), /Many cheap cards 1 card.*Check all \(1\).*Billig 2 /);
    mem.pageVerdicts = Object.fromEntries([1, 2].map(id => [id, { bids: [], bidsTs: w.Date.now(), auctions: [], auctionsTs: w.Date.now() }]));      // läst, men sidan hade för få sälj: be inte om samma tryck igen
    await w.chrome.storage.local.set({}); await lazyTab();
    assert.ok(/No cheap card sells often enough above the lowest price right now/.test(main()) && !/Press Check all|Billig 1 /.test(main()), main());
    mem.pageVerdicts = { 2: { ...often, auctionsTs: w.Date.now(), auctions: often.auctions.map(a => ({ ...a, ends: 1 })) } };      // nyss läst, men auktionerna har slutat: går att läsa om
    await w.chrome.storage.local.set({}); await lazyTab();
    assert.match(main(), /Check all \(2\)/);
    assert.strictEqual(opened.length, 0);
  } });
  // Bara budkort räknas som lästa, och Kolla alla nämns bara när knappen finns
  const other = { auctions: [], auctionsTs: now, bids: [], bidsTs: now }, see = o => checkAll([dear(1)], {}, { presses: 0, ...o });
  assert.match((await see({ saved: { pageVerdicts: { 77: other } } })).text, /now 0.*Press Check all in the bid lists below.*Check all \(1\)/);
  assert.match((await see({ saved: { pageVerdicts: { 1: { bids: [1190000, 1195000, 1198000], bidsTs: now, auctions: [], auctionsTs: now - 20 * MIN } } } })).text, /now 0.*No card to bid on right now/);
  assert.ok(!/Auctions to bid/.test(big), "mobilsidan läser inga auktioner");
  const blocked = await checkAll([1, 2, 3, 4, 5].map(dear), {});
  assert.ok(blocked.opened.length === 3 && /FUT\.GG is not responding as expected/.test(blocked.text), blocked.text);
  const halted = await checkAll([1, 2, 3].map(dear), { 1: [1000000], 2: [1000000], 3: [1000000] }, { stop: true });
  assert.deepStrictEqual([halted.opened.length, halted.left, /0 cards read\./.test(halted.text)], [1, 0, true], halted.text);
  const again = await checkAll([1, 2, 3, 4, 5].map(dear), { 4: [1000000], 5: [1000000] }, { presses: 2 });
  assert.deepStrictEqual(again.opened.slice(0, 5).map(o => Number(o.url.match(/27-(\d+)/)[1])), [1, 2, 3, 4, 5]);      // tre oläsbara överst stoppar inte resten
  assert.strictEqual((await checkAll([1, 2, 3].map(dear), { 1: [1000000], 2: [1000000], 3: [1000000] }, { typing: true })).budget, "777");
  // Startsidan: kortet som ska sänkas står överst, och alla 16 sidor går att öppna
  const held = { id: "p1", eaId: 1, name: "Test", rating: 88, qty: 1, buyPrice: 49000, targetSell: 56000, buyTs: now - 5 * 60 * MIN, strategy: "pass" };
  const start = await menu([held]);
  assert.match(start.home, /OK to buy.*Available coins.*Trading opportunities.*Your cards need attention 1.*Test 88.?LOWER ?56,000[\d,]+.*Profit/);
  assert.ok(start.pages.length === 16 && start.pages.every(p => p[0]), JSON.stringify(start.pages));
  assert.deepStrictEqual([...new Set(start.pages.map(p => p[2]))], ["Overview", "Trading", "Market", "Portfolio", "Settings"]);
  assert.strictEqual(start.stillOpen, true, "en öppnad förklaring är öppen när sidan ritas om");
  assert.match((await menu([], { regime: { state: "MARKET CRASH" } })).home, /Do not buy right now.*Buying is paused/);
  assert.match((await menu([], soon)).home, /Buy fewer cards now/);
  // Kortets sida: samma status och priser som raden i listan, även när strategin säger något annat
  const panel = w => { const d = w.document.querySelector("#drawer"); return { tag: d.querySelector("#d-close").previousElementSibling.textContent, big: [...d.querySelectorAll(".big > div")].map(x => x.lastChild.textContent), text: d.textContent.replace(/\s+/g, " ") }; };
  const row = (w, q) => { const tr = w.document.querySelector(q), px = k => tr.querySelector(k).textContent; return { tr, tag: tr.querySelector(".tag") && tr.querySelector(".tag").textContent, buy: px(".buyp"), sell: px(".lst") }; };
  const go = async (w, hash) => { w.location.hash = hash; await new Promise(done => setTimeout(done, 20)); };
  const dip = live({ id: 2, name: "Dippad", price: 400000, med3: 402000, med24: 430000, strategies: [{ ...strategy, max_buy: 390000, sell: 420000, signal: "AVOID", valid: false }] });
  await checkAll([dip, dear(1)], {}, { presses: 0, saved: { filters: { minSig: "AVOID", afford: false } }, after: async ({ w, mem }) => {
    const list = row(w, '[data-list="dbuy"] tr[data-id="2"]');
    list.tr.click();
    const card = panel(w);
    assert.deepStrictEqual([card.tag, ...card.big.slice(0, 2)], [list.tag, list.buy, list.sell]);
    assert.match(card.text, /Status and prices from Expensive Cards.*All Cards score: AVOID/);
    w.document.querySelector("#d-log").click(); await answer(w);      // Log buy sparar listans pris och uppföljning
    assert.deepStrictEqual(mem.positions.map(p => [p.eaId, p.targetSell, p.strategy, p.holdH]), [[2, Number(list.sell.replace(/,/g, "")), "pass", 24]]);
    row(w, '[data-list="bbuy"] tr[data-id="1"]').tr.click();
    assert.ok(panel(w).tag === "BID" && /Max bid/.test(panel(w).text), panel(w).text);
    await go(w, "#radar");      // All Cards visar strategins siffror och nämner köplistan
    w.document.querySelector('tr[data-id="1"]').click();
    assert.match(panel(w).text, /Also in Expensive Cards BID/);
  } });
  // Watch i kortets sida sparar gränsen som visas, och listor utan Bought loggar flera kort på en gång
  const gold = [1, 2, 3, 4, 5, 6].map(id => live({ id, name: "Fodder " + id, rating: 85, price: 2000, med24: 2100, p10: 1950, p80: 2800, url: url(id) }));
  await checkAll([dip, ...gold.map(c => ({ ...c, id: c.id + 10 }))], {}, { presses: 0, after: async ({ w, mem }) => {
    const list = row(w, '[data-list="dbuy"] tr[data-id="2"]');
    list.tr.click(); w.document.querySelector("#drawer [data-star]").click(); await new Promise(done => setTimeout(done, 20));
    assert.deepStrictEqual(mem.watchlist.map(x => x.target), [Number(list.buy.replace(/,/g, ""))]);
    await go(w, "#fodder");
    const tr = w.document.querySelector('[data-list="fodder85"]');
    assert.ok(tr, w.document.querySelector("#main").textContent);
    tr.querySelector("a.pn").click();
    assert.match(panel(w).text, /Status and prices from Fodder, rating 85/);
    w.document.querySelector("#d-log").click(); w.document.querySelector("#lg-q").value = "10";
    w.document.querySelector("#lg").dispatchEvent(new w.Event("submit", { cancelable: true })); await new Promise(done => setTimeout(done, 20));
    assert.deepStrictEqual(mem.positions.map(p => [p.qty, p.targetSell, p.strategy]), [[10, Number(tr.querySelector(".lst").textContent.replace(/,/g, "")), "idea"]]);
  } });
  // Kortet försvinner ur listan medan det är öppet
  await checkAll([dip], {}, { presses: 0, after: async ({ w, mem }) => {
    row(w, '[data-list="dbuy"] tr[data-id="2"]').tr.click();
    await w.chrome.storage.local.set({ settings: { ...mem.settings, budget: 400000 } }); await new Promise(done => setTimeout(done, 30));
    assert.ok(!w.document.querySelector('[data-list="dbuy"]') && /no longer in Expensive Cards/.test(panel(w).text), panel(w).text);
  } });
  // FUTBIN är valfritt: ingen sida ber dig öppna FUTBIN, och filtret Popular only finns bara när en färsk lista är inläst
  const ASKS = /(?<!Optional: )(?<!If you )open (the )?FUTBIN/i, popular = ageH => ({ ts: Date.now() - ageH * 60 * MIN, items: [{ eaId: 99, name: "Other", rank: 1, url: "u", price: 50000 }] });
  for (const [ageH, hasList] of [[null, false], [30, false], [1, true]]) {
    const saved = { filters: { minSig: "AVOID", afford: false, popular: true, bidPop: true }, ...(ageH === null ? {} : { futbinPopular: popular(ageH) }) };
    await checkAll([dip], {}, { presses: 0, saved, after: async ({ w, main }) => {
      const go = async hash => { w.location.hash = "#" + hash; await new Promise(done => setTimeout(done, 20)); return main(); };
      for (const hash of ["home", "pass", "ideas", "lazy", "big", "bids", "popular", "market", "radar", "settings"]) assert.doesNotMatch(await go(hash), ASKS, hash);
      assert.strictEqual(/Top 10 trending/.test(await go("bids")), hasList);
      assert.strictEqual(!!w.document.querySelector("#bid-pop"), hasList);
      await go("radar");
      assert.deepStrictEqual([!!w.document.querySelector("#f-popular"), !!w.document.querySelector('tr[data-id]')], [hasList, !hasList]);
    } });
  }

  console.log("dashboard: 9 tester OK");
})().catch(e => { console.error(e); process.exit(1); });
