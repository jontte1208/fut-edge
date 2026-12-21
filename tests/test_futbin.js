// Tester för extension/futbin-parse.js med testsidor som efterliknar FUTBIN:s
// struktur (byggda från sidornas tillgänglighetsträd 2026-12-21). Det är inte
// FUTBIN:s riktiga HTML; riktig sida måste kontrolleras i Chrome.
const assert = require("assert");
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

console.log(`futbin: ${n} tester OK`);
