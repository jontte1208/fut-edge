// Tester för extension/futbin-parse.js med testsidor som efterliknar FUTBIN:s
// struktur (byggda från sidornas tillgänglighetsträd 2026-12-21). Det är inte
// FUTBIN:s riktiga HTML; riktig sida måste kontrolleras i Chrome.
const assert = require("assert"), fs = require("fs"), path = require("path");
let JSDOM;
try { ({ JSDOM } = require("jsdom")); } catch (e) { console.log("futbin: jsdom saknas, hoppar över (npm install)"); process.exit(0); }
global.self = global;
global.Radar = require("../extension/lib.js");
const P = require("../extension/futbin-parse.js");

const img = id => `<img src="https://cdn2.futbin.com/https%3A%2F%2Fcdn3.futbin.com%2Fcontent%2Ffifa27%2Fimg%2Fplayers%2F${id}.png?fm=png&w=200">`;
const frame = v => `<img src="https://cdn3.futbin.com/content/fifa27/img/cards/hd/35_${v}.png">`;
const tile = (fid, slug, price, score, full, rating, pic, votes, v = "winter_wildcards_icon") => `
  <div><a href="/27/player/${fid}/${slug}"><div><div>${price}<img alt="Coin"></div><div>${score}<img alt="Item Score"></div></div>
    <div><div title="${full}"><div><div>${rating}</div><div>CAM</div></div>${frame(v)}${img(pic)}<div><div>${full.split(" ").pop()}</div></div></div></div></a>
  <div><i></i><span>${votes}</span></div></div>`;

let n = 0;
const t = (name, fn) => { fn(); n++; };

t("sidtyp", () => {
  assert.strictEqual(P.pageType("/27/popular"), "popular");
  assert.strictEqual(P.pageType("/popular"), "popular");
  assert.strictEqual(P.pageType("/market"), "market");
  assert.strictEqual(P.pageType("/27/market/86"), "market");
  assert.strictEqual(P.pageType("/27/player/25236/maradona"), "player");
  assert.strictEqual(P.pageType("/27/players"), null);
});

t("Popular: rang, pris, namn, betyg, exakt kort-id, version, röster", () => {
  const html = `<main><h1>EA FC 27 Popular Players</h1><main>
    <a href="/27/popular/evolutions">Popular Evolution Players</a>
    ${tile(25193, "iniesta-lujan", "801K", "50K", "Andrés Iniesta Luján", "93", "p100853300", "397")}
    ${tile(25236, "maradona", "340K", "11K", "Diego Maradona", "87", "p100853338", "358")}
    ${tile(684, "alvaro-fernandez-carreras", "2.3K", "280", "Álvaro Fernández Carreras", "81", "254712", "201", "gold_rare")}
    ${tile(25236, "maradona", "340K", "11K", "Diego Maradona", "87", "p100853338", "1")}
  </main></main>`;
  const dom = new JSDOM(html, { url: "https://www.futbin.com/27/popular" });
  const items = P.readPopular(dom.window.document, "https://www.futbin.com");
  assert.strictEqual(items.length, 3); // dubbletten räknas bara en gång
  const m = items[1];
  assert.strictEqual(m.rank, 2);
  assert.strictEqual(m.name, "Diego Maradona");
  assert.strictEqual(m.rating, 87);
  assert.strictEqual(m.price, 340000);
  assert.strictEqual(m.eaId, 100853338);
  assert.strictEqual(m.votes, 358);
  assert.strictEqual(m.version, "winter wildcards icon");
  assert.strictEqual(m.url, "https://www.futbin.com/27/player/25236/maradona");
  assert.strictEqual(items[2].eaId, 254712);
  assert.strictEqual(items[2].price, 2300);
});

t("Popular: namn ur adressen när kortet saknar namnattribut", () => {
  assert.strictEqual(P.nameFromSlug("/27/player/25236/diego-maradona"), "Diego Maradona");
  const html = `<main><main><a href="/27/player/777/virgil-van-dijk"><div>145K</div>${img("p50579480")}<div>90</div></a></main></main>`;
  const dom = new JSDOM(html, { url: "https://www.futbin.com/27/popular" });
  assert.strictEqual(P.readPopular(dom.window.document, "https://www.futbin.com")[0].name, "Virgil Van Dijk");
});

t("Spelarsida: pris, lägsta BIN, trend, intervall, ålder, plattform, version, kort-id", () => {
  const html = `<title>Maradona Icon EA FC 27 - 87 - Rating and Price | FUTBIN</title>
  <main><h1>MARADONA - Icon EA FC 27 Prices and Rating</h1>
  <div><div title="Diego Maradona">${frame("winter_wildcards_icon")}${img("p100853338")}<div>87</div></div></div>
  <div><button aria-label="Platform Button"><img alt="ps"><img alt="xbox"></button>
    <div><div>Trend:</div><div>3.98% (+13K)<i></i></div><div>(-300)</div></div>
    <div><div>340,000<img alt="Coin"></div><div><div>340,000</div><div>341,000</div><div>343,000</div><div>343,000</div></div></div>
    <div><div>Price Updated: 45 secs ago</div><hr><div><div>Price Range:</div><div>66,500 - 758,000</div></div></div></div>
  <a href="/27/players?version=winter_wildcards_icon">Winter Wildcards Icon</a>
  <a href="/27/player/25189/maradona">${img("p50522370")}96</a></main>`;
  const dom = new JSDOM(html, { url: "https://www.futbin.com/27/player/25236/maradona" });
  const p = P.readPlayer(dom.window.document, dom.window.location);
  assert.strictEqual(p.futbinId, 25236);
  assert.strictEqual(p.eaId, 100853338);
  assert.strictEqual(p.price, 340000);
  assert.deepStrictEqual(p.lowest, [340000, 341000, 343000, 343000]);
  assert.strictEqual(p.trendPct, 3.98);
  assert.deepStrictEqual(p.range, [66500, 758000]);
  assert.strictEqual(p.updatedMin, 0);
  assert.strictEqual(p.platform, "console");
  assert.strictEqual(p.version, "Winter Wildcards Icon");
  assert.strictEqual(p.rating, 87);
  assert.strictEqual(p.name, "Maradona");
});

t("Spelarsida: namn utan bindestreck, konsol trots dold meny med PC", () => {
  const html = `<main><h1>RAPHINHA EA FC 27 Prices and Rating</h1><div title="Raphael Dias Belloli">${img("231943")}</div>
    <button aria-label="Platform Button"><img alt="ps"><img alt="xbox"><ul><li><img alt="pc"></li></ul></button></main>`;
  const dom = new JSDOM(html, { url: "https://www.futbin.com/27/player/546/raphael-dias-belloli" });
  const p = P.readPlayer(dom.window.document, dom.window.location);
  assert.strictEqual(p.name, "Raphinha");
  assert.strictEqual(p.platform, "console");
  assert.strictEqual(p.eaId, 231943);
});

t("Spelarsida på PC varnas", () => {
  const html = `<main><div title="X">${img("p1234567")}</div><button aria-label="Platform Button"><img alt="pc"></button></main>`;
  const dom = new JSDOM(html, { url: "https://www.futbin.com/27/player/1/x" });
  assert.strictEqual(P.readPlayer(dom.window.document, dom.window.location).platform, "pc");
});

t("Market: index med tecken, vinnare och förlorare", () => {
  const html = `<div><a href="/27/market">Market</a><span>Index 100</span></div><h1>Index 100</h1>
  <div><div>Switch view</div><div>Live</div><div>Daily</div><div><div><i></i>57.09</div><div>-1.87%</div></div><div>Open: 58.18</div></div>
  <table><tr><th>Name</th><th>Last</th><th>Change %</th></tr>
    <tr><td><a href="/27/market">Index 100</a></td><td>57.09</td><td><span class="text-red"><i class="down"></i>1.87%</span></td></tr>
    <tr><td><a href="/27/market/86">Index 86</a></td><td>26.80</td><td><span class="text-red"><i class="down"></i>9.18%</span></td></tr>
    <tr><td><a href="/27/market/81">Index 81</a></td><td>154.11</td><td><span class="text-green"><i class="up"></i>2.97%</span></td></tr></table>
  <div><div><div>Top Gainers</div><hr><div>
    <a href="/27/player/21560/roberto-carlos">${img("p50544000")}<div>1.73M</div><div title="Roberto Carlos"><div>90</div></div><div>86.86%</div></a></div></div>
   <div><div>Top Losers</div><hr><div>
    <a href="/27/player/111/x">${img("p50511111")}<div>20K</div><div title="Loser Guy"><div>84</div></div><div>12.5%</div></a></div></div></div>`;
  const dom = new JSDOM(html, { url: "https://www.futbin.com/market" });
  const m = P.readMarket(dom.window.document, "https://www.futbin.com");
  assert.strictEqual(m.indices.length, 3);
  assert.deepStrictEqual(m.indices[0], { name: "Index 100", last: 57.09, change: -1.87 });
  assert.strictEqual(m.indices[1].change, -9.18);
  assert.strictEqual(m.indices[2].change, 2.97);
  assert.strictEqual(m.gainers.length, 1);
  assert.strictEqual(m.gainers[0].eaId, 50544000);
  assert.strictEqual(m.gainers[0].pct, 86.86);
  assert.strictEqual(m.gainers[0].price, 1730000);
  assert.strictEqual(m.losers[0].pct, -12.5);
});

// Listorna på futbin.com/market 2026-12-29: ett block per tidsspann, och i varje lista ett block för konsol och ett för PC.
const mover = (fid, name, price, pct, pic, holo = false) => `<a href="/27/player/${fid}/${name.toLowerCase()}" class="market-player-card column align-center relative">
  <div class="platform-price-wrapper-small market-price-wrapper"><span class="price-segment">${price}<img alt="Coin"></span><span class="item-score-segment">225<img alt="Item Score"></span></div>
  <div class="player-hover-container-wrapper" title="" data-player-hover-location="/27/playerhover/${fid}"><div class="playercard-27 playercard-s card-list-item${holo ? " playercard-27-holo" : ""}" title="${name} Fullname">${frame("base_icon")}<img alt="${name}" src="https://cdn3.futbin.com/content/fifa27/img/players/${pic}.png?fm=png">
    <div class="playercard-s-27-rating">87</div><div class="playercard-s-27-name">${name}</div></div></div>
  <div class="market-player-change xxs-row align-center day-change-negative day-change-percentage"><i class="day-change-caret"></i> ${pct}%</div></a>`;
const movers = (label, ps, pc) => `<div class="market-${label === "Top Losers" ? "losers" : "gain"} xs-column"><div class="m-font">${label}</div><hr>
  <div class="market-top-row platform-ps-only">${ps}</div><div class="market-top-row platform-pc-only">${pc}</div></div>`;
const span = (hours, gainers, losers, pc) => `<div class="market-players-wrapper market-${hours}-hours">${movers("Top Gainers", gainers, pc)}${movers("Top Losers", losers, pc)}</div>`;
const marketPage = (day, last4h) => `<table><tr><td>Index 100</td><td>52.90</td><td><span class="text-red"><i class="down"></i>2.33%</span></td></tr></table>
  <div class="market-movers">${span(24, mover(9, "Upp", "43K", "18.2", "p50590753"), day, mover(8, "Pc", "1K", "50", "p111"))}${span(4, "", last4h, mover(8, "Pc", "1K", "50", "p111"))}</div>`;

t("Market: Top Losers för 24 och 4 timmar, bara konsol", () => {
  const read = html => P.readMarket(new JSDOM(html, { url: "https://www.futbin.com/market" }).window.document, "https://www.futbin.com");
  const m = read(marketPage(Array.from({ length: 50 }, (_, i) => mover(100 + i, "K" + i, "20K", "12.5", 1000 + i)).join(""), mover(200, "Sen", "155K", "12.91", "p84026681")));
  assert.deepStrictEqual([m.losers.length, m.losers4h.length, m.gainers.length], [50, 1, 1]);                     // alla 50, och inget från PC-blocken
  assert.deepStrictEqual([m.losers4h[0].eaId, m.losers4h[0].pct, m.losers4h[0].price, m.losers4h[0].rating, m.losers4h[0].name], [84026681, -12.91, 155000, 87, "Sen"]);
  assert.ok(![...m.losers, ...m.losers4h, ...m.gainers].some(x => x.eaId === 111));
  assert.deepStrictEqual(read("<main></main>"), { indices: [], gainers: [], losers: [], losers4h: [] });
});

t("Bara konsolpriser läses, även när PC-priset står först", () => {
  const both = (ps, pc) => `<div class="platform-price-wrapper-small platform-pc-only"><span>${pc}</span></div><div class="platform-price-wrapper-small platform-ps-only"><span>${ps}</span></div>`;
  const popular = new JSDOM(`<main><main><a href="/27/player/1/x">${both("73K", "70.5K")}${img("p5")}</a></main></main>`).window.document;
  assert.strictEqual(P.readPopular(popular, "https://www.futbin.com")[0].price, 73000);
  const box = (cls, price) => `<div class="price-box ${cls}"><div>Trend: 1%</div><div>${price}</div><div>Price Updated: 2 mins ago</div><div>Price Range: 1,000 - 9,000</div></div>`;
  const { document, location } = new JSDOM(`<main><h1>X EA FC 27</h1>${box("platform-pc-only", "100,000")}${box("platform-ps-only", "119,000")}</main>`, { url: "https://www.futbin.com/27/player/24863/vidic" }).window;
  assert.deepStrictEqual([P.readPlayer(document, location).price, P.readPlayer(document, location).lowest], [119000, []]);
});

// Radernas och kortets struktur är kopierad från futbin.com 2026-12-29.
const saleRow = (time, listed, sold, type) => `<tr><td><div class="xxs-row"><i></i><span class="sales-date-time">${time}</span></div></td>
  <td>${listed}</td><td>${sold}</td><td>0</td><td>0</td><td class="text-center">${type ? `<div class="inline-popup"><i></i><div class="inline-popup-content">${type}</div></div>` : ""}</td></tr>`;
const salesTable = (cls, rows) => `<div class="auctions-table-box ${cls}"><table class="auctions-table"><tr><th>Date</th><th>Listed for</th><th>Sold for</th><th>EA Tax</th><th>Net Price</th><th>Type</th></tr>${rows}</table></div>`;
const bigCard = (holo, pic) => `<div class="playercard-27 playercard-l playercard-27-signature${holo ? " playercard-27-holo" : ""}">${frame("base_icon")}${img(pic)}</div>`;

t("Sälj: sålda och osålda på konsol, tider i UTC, PC-tabellen läses inte", () => {
  const now = Date.UTC(2027, 0, 1, 0, 10);
  const html = `<main>${salesTable("platform-ps-only", saleRow("Jan 1, 12:08 AM", "242,000", "242,000", "Buy Now") + saleRow("Dec 31, 11:40 PM", "276,000", "0", "") + saleRow("Dec 31, 11:10 PM", "692,000", "250,000", "Bid") + saleRow("Jan 1, 1:08 AM", "242,000", "242,000", "Buy Now"))}
    ${salesTable("platform-pc-only", saleRow("Jan 1, 12:08 AM", "218,000", "218,000", "Buy Now"))}</main>`;
  const dom = new JSDOM(html, { url: "https://www.futbin.com/27/player/25388/ribery/market" });
  assert.deepStrictEqual(P.readSales(dom.window.document, now), [
    { minutesAgo: 2, listed: 242000, price: 242000, type: "Buy Now" },
    { minutesAgo: 30, listed: 276000, price: null, type: null },
    { minutesAgo: 60, listed: 692000, price: 250000, type: "Bid" }]);      // sista raden ligger i framtiden och räknas inte
});

t("Holo: samma bild som originalet men får aldrig originalets kort-id", () => {
  const page = (holo, search = "?platform=ps") => {
    const dom = new JSDOM(`<div><h1>Riise Sales</h1>${bigCard(holo, "84415")}</div>`, { url: "https://www.futbin.com/27/sales/22663/hege-riise" + search });
    return P.readSalesPage(dom.window.document, dom.window.location);
  };
  assert.strictEqual(P.pageType("/27/sales/22663/hege-riise"), "sales");
  assert.deepStrictEqual(page(false), { futbinId: 22663, holo: false, name: "Riise", platform: "console", eaId: 84415 });
  assert.deepStrictEqual([page(true).holo, page(true).eaId, page(false, "?platform=pc").platform], [true, null, "pc"]);
  const player = holo => {
    const dom = new JSDOM(`<main><h1>RIISE - Icon EA FC 27 Prices and Rating</h1><div title="Hege Riise">${bigCard(holo, "84415")}</div>
      <a class="player-rating-card playercard-hover-border player-rating-card-holo">90</a></main>`, { url: "https://www.futbin.com/27/player/22663/hege-riise" });
    return P.readPlayer(dom.window.document, dom.window.location).eaId;
  };
  assert.deepStrictEqual([player(true), player(false)], [null, 84415]);       // länken till holo-versionen räknas inte
  const tiles = `<main><main>${[true, false].map((h, i) => `<a href="/27/player/${i + 1}/x"><div>98K</div>${bigCard(h, "84415")}</a>`).join("")}</main></main>`;
  const items = P.readPopular(new JSDOM(tiles).window.document, "https://www.futbin.com");
  assert.deepStrictEqual(items.map(x => [x.eaId, x.holo]), [[null, true], [84415, false]]);
  const top = Radar.topTrending({ ts: Date.now(), items }, [], Radar.withDefaults({}), Date.now()).rows;
  assert.deepStrictEqual(top.map(r => [r.ok, /holografisk/.test(r.why.join())]), [[false, true], [true, false]]);    // holo är aldrig grönt läge
});

const playerPage = (price, updated = "9 mins") => `<main><h1>TEST EA FC 27 Prices and Rating</h1><div title="Test">${img("p100853338")}<div>87</div></div>
    <button aria-label="Platform Button"><img alt="ps"></button><div><div>Trend: 1%</div><div>${price.toLocaleString("en-US")}<img alt="Coin"></div><div>Price Updated: ${updated} ago</div></div></main>`;
// Panelen på en FUTBIN-sida, med ett påhittat kort i radarns data. Returnerar panelens text och priserna som går att kopiera.
async function panel(card, { live = {}, page = "/27/player/25236/test", body: html = playerPage(card.price), others = [], saved = {}, file } = {}) {
  const w = new JSDOM(html, { url: "https://www.futbin.com" + page, runScripts: "outside-only" }).window, mem = structuredClone(saved);
  const data = { generated_at: Date.now() / 1000 - 60, last_snapshot: Date.now() / 1000 - 60, regime: { state: "STABLE" }, events: [], texts: [], cards: [card, ...others] };
  w.chrome = { runtime: { id: "x", onMessage: { addListener() {} }, sendMessage: async m => ({ getFile: file || { data }, getLive: live })[m.type] },
    storage: { local: { get: async def => ({ ...def, ...Object.fromEntries(Object.keys(def).filter(k => k in mem).map(k => [k, mem[k]])) }), set: async o => { Object.assign(mem, o); } } } };
  Object.defineProperty(w.navigator, "locks", { value: { request: async (name, fn) => fn() } });
  w.setInterval = () => 0;
  for (const f of ["lib", "methods", "store", "analysis", "flips", "futbin-parse", "futbin"]) w.eval(fs.readFileSync(path.join(__dirname, "../extension", f + ".js"), "utf8"));
  const root = [...w.document.documentElement.children].find(e => e.shadowRoot).shadowRoot;
  root.querySelector(".fab").click();
  await new Promise(done => setTimeout(done, 50));
  const body = root.getElementById("body"), flips = root.getElementById("flips"), plain = e => e.textContent.replace(/\s+/g, " ").trim();
  const shown = { text: plain(body), prices: [...body.querySelectorAll("[data-c]")].map(e => +e.dataset.c), rows: [...body.querySelectorAll(".row")].map(plain),
    list: plain(flips), flips: [...flips.querySelectorAll(".flip")].map(e => [plain(e), e.getAttribute("href")]), listFirst: flips.nextElementSibling === body, mem };
  w.close();
  return shown;
}

(async () => {
  const card = { id: 100853338, name: "Test", rating: 87, rarity: "Rare", hours: 100, flags: [], ch: { "1h": -3, "6h": -4 }, price: 45000, prev: 45000, liq: 0.8, liq3: 0.9, vol: 5, trend: 0,
    touches: 2, low: 44000, p10: 46000, p50: 50000, p80: 52000, p90: 54000, med24: 50000, med3: 50000, lo24: 46000, hi24: 54000, peak3h: 53000, low6: Array(15).fill(46000), n6: 60 };
  const verdicts = text => text.match(/BRA KÖP|BEVAKA|AVSTÅ/g);
  const buy = await panel(card);
  assert.deepStrictEqual([verdicts(buy.text), buy.prices], [["BRA KÖP"], [45000, 52000]], buy.text);
  const wait = await panel({ ...card, price: 48000, prev: 48000 });
  assert.deepStrictEqual([verdicts(wait.text), wait.prices], [["BEVAKA"], [46000, 53000]], wait.text);
  const avoid = await panel({ ...card, price: 52000, prev: 52000 });
  assert.deepStrictEqual([verdicts(avoid.text), avoid.prices], [["AVSTÅ"], []], avoid.text);                  // inga köppriser när beskedet är AVSTÅ
  const unknown = await panel({ ...card, id: 5 });
  assert.deepStrictEqual([verdicts(unknown.text), unknown.prices], [null, []], unknown.text);
  // Det nyaste priset gäller: livepriset från FUT.GG, eller sidans eget när prisfilen är äldre
  const live = (price, minutes) => ({ live: { ts: Date.now() - minutes * 60000, prices: { 100853338: price } } });
  const risen = await panel(card, live(51000, 0));
  assert.deepStrictEqual([verdicts(risen.text), risen.prices], [["AVSTÅ"], []], risen.text);
  const oldFile = await panel(card, { ...live(45250, 0.5), body: playerPage(51000, "1 secs") });
  assert.deepStrictEqual([verdicts(oldFile.text), /Pris nu51.000/.test(oldFile.text)], [["AVSTÅ"], true], oldFile.text);
  const popular = await panel(card, { page: "/27/popular", body: `<main><main>${tile(25236, "test", "45K", "1K", "Test", "87", "p100853338", "9")}</main></main>` });
  assert.match(popular.text, /#1 Test 87≤ 45.000 BRA KÖP/);
  const time = m => {
    const t = new Date(Date.now() - m * 60000), h = t.getUTCHours(), month = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")[t.getUTCMonth()];
    return `${month} ${t.getUTCDate()}, ${h % 12 || 12}:${String(t.getUTCMinutes()).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
  };
  const table = count => salesTable("platform-ps-only", Array.from({ length: count }, (_, i) => saleRow(time(i * 3 + 1), "50,000", "50,000", "Buy Now")).join(""));
  const sales = await panel(card, { page: "/27/sales/25236/test", body: `<h1>Test Sales</h1>${img("p100853338")}${table(20)}` });
  assert.deepStrictEqual([verdicts(sales.text), sales.prices[1], /Sålda för listpriset/.test(sales.text)], [["BRA KÖP"], 50000, true], sales.text);
  const few = await panel(card, { page: "/27/player/25236/test/market", body: playerPage(45000) + table(3) });
  assert.ok(/För få auktioner senaste 3 timmarna/.test(few.text) && !/Öppna fliken Market/.test(few.text), few.text);
  // Bästa flippen nu: samma lista på alla sidor. Kortet du tittar på kommer först på dess egen sida, annars listan.
  const other = { ...card, id: 700, name: "Andra", rating: 90, price: 48000, prev: 48000, liq: 0.7 };
  const front = await panel(card, { page: "/", body: "<main></main>", others: [other], saved: { futbinIds: { 700: { url: "u", futbinId: 24863 } } } });
  assert.deepStrictEqual([front.text, front.listFirst, buy.listFirst, popular.listFirst], ["", true, false, true]);
  assert.match(front.flips[0][0], /^Test 87KÖP NU Köp för högst45.000Lista på52.000Vinst\+4.400/);
  assert.match(front.flips[1][0], /^Andra 90SÖK Köp för högst46.000Lista på53.000Vinst\+4.350 Rare · nu 48.000, normalt 50.000 Öppna kortet före köp, så kollas senaste sälj$/);
  assert.deepStrictEqual(front.flips.map(f => f[1]), ["https://www.futbin.com/players?search=Test", "https://www.futbin.com/27/sales/24863/-?platform=ps"]);
  assert.match((await panel(card, { page: "/", file: { error: "GitHub svarar inte" } })).list, /GitHub svarar inte/);
  // Det sidan just läste räknas med i listan: 20 Köp nu-sälj för 46 000 på en timme
  const seen = await panel({ ...card, price: 48000, prev: 48000 }, { page: "/27/sales/25236/test", body: `<h1>Test Sales</h1>${img("p100853338")}${salesTable("platform-ps-only", Array.from({ length: 40 }, (_, i) => saleRow(time(i * 1.5 + 1), i % 2 ? "46,000" : "53,000", i % 2 ? "46,000" : "53,000", "Buy Now")).join(""))}` });
  assert.ok(/Träffar: \d+(,\d)? Köp nu-sälj i timmen för 47.500 eller mindre/.test(seen.list) && /Köp nu-sälj för köpgränsen/.test(seen.text), seen.list + seen.text);

  // Market: ett besked per kort i Top Losers, köpbara först. Kort i båda tidsspannen får en rad, och holo och okända får inget pris.
  const losers = await panel(card, { page: "/market", others: [other, { ...other, id: 800, name: "Rasar", ch: { "1h": -9, "6h": -20 } }],
    body: marketPage(mover(1, "Rasar", "48K", "30.54", 800) + mover(2, "Okänd", "9M", "39.16", 999) + mover(3, "Holo", "98K", "14", 700, true) + mover(4, "Andra", "48K", "13.5", 700), mover(4, "Andra", "48K", "9.98", 700) + mover(5, "Test", "45K", "8.1", 100853338)) });
  assert.deepStrictEqual(losers.rows.map(r => r.replace(/\s/g, " ")), [
    "Test 87−8,1 % på 4 h. Nu 45 000. Köp för 45 000 eller mindre och lista direkt.≤ 45 000 BRA KÖP",
    "Andra 87−13,5 % på 24 h, −9,98 % på 4 h. Nu 48 000. Snipa: sök på 46 000 eller mindre, 2 000 under priset nu.≤ 46 000 BEVAKA",
    "Rasar 87−30,54 % på 24 h. Nu 48 000. Inget köpläge: rasar.AVSTÅ",
    "Okänd 87−39,16 % på 24 h. Finns inte i din prishistorik.INGEN DATA",
    "Holo 87−14 % på 24 h. Holo-versionen har eget pris.INGEN DATA"]);
  assert.match(losers.text, /Top Losers · 5 kort, konsol/);
  assert.deepStrictEqual([losers.listFirst, losers.flips.length, losers.mem.futbinMarket.losers.length, losers.mem.futbinIds[700].futbinId], [true, 2, 4, 4]);
  for (const { text, list } of [front, seen, losers]) assert.ok(!/undefined|NaN|null|Kunde inte|Laddar/.test(text + list), text + list);
  for (const { text } of [buy, wait, avoid, unknown, risen, oldFile, popular, sales, few]) assert.ok(!/undefined|NaN|AVOID|Snipe|Kunde inte/.test(text), text);
  console.log(`futbin: ${n} tester och panelen OK`);
})().catch(e => { console.error(e); process.exit(1); });
