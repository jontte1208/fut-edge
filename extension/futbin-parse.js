// Läser FUTBIN-sidor som du själv har öppnat (bara synligt innehåll).
// Fristående från panelen så att det kan testas med Node + jsdom.
(function (root) {
  "use strict";
  const R = root.Radar || (typeof require !== "undefined" ? require("./lib.js") : null);

  // Sidorna har både konsol- och PC-priser, och döljer den plattform du inte valt. Bara konsol läses, oavsett vad som visas.
  const isPc = el => !!el.closest(".platform-pc-only");
  // Varje textnod blir en rad. Fungerar likadant i Chrome och i tester (jsdom),
  // och påverkas inte av hur sidan radbryter.
  function textLines(el) {
    const out = [];
    if (!el) return out;
    const doc = el.ownerDocument || el;
    const w = doc.createTreeWalker(el, 4 /* NodeFilter.SHOW_TEXT */);
    let n;
    while ((n = w.nextNode())) {
      const p = n.parentElement;
      if (p && (/^(SCRIPT|STYLE|NOSCRIPT)$/.test(p.tagName) || isPc(p))) continue;
      const t = n.nodeValue.replace(/\s+/g, " ").trim();
      if (t) out.push(t);
    }
    return out;
  }
  const txt = el => textLines(el).join("\n");
  // ---------------------------------------------------------- sidtyp
  const pageType = p => {
    if (/^\/(\d{2}\/)?popular\/?$/.test(p)) return "popular";
    if (/^\/(\d{2}\/)?market(\/[^/]*)?\/?$/.test(p)) return "market";
    if (/^\/\d{2}\/player\/\d+/.test(p)) return "player";
    if (/^\/\d{2}\/sales\/\d+/.test(p)) return "sales";
    return null;
  };
  const futbinIdOf = href => Number((String(href).match(/\/(?:player|sales)\/(\d+)/) || [])[1]) || null;

  // ---------------------------------------------------------- läsare
  function imgsOf(el) {
    return [...el.querySelectorAll("img")].map(i => i.currentSrc || i.getAttribute("src") || i.getAttribute("data-src") || "");
  }
  function versionFromImgs(srcs) {
    for (let s of srcs) {
      try { s = decodeURIComponent(s); } catch (e) { /* */ }
      const m = s.match(/\/cards\/(?:hd\/)?(?:\d+_)?([a-z0-9_]+)\.png/i);
      if (m) return m[1].replace(/_/g, " ");
    }
    return null;
  }

  // Holo-versionen har samma bild, och därmed samma kort-id, som originalet men ett helt annat pris.
  // Kortet känns igen på klassen "playercard-27-holo". Bara det första kortet i el räknas.
  function isHolo(el) {
    const card = [...el.querySelectorAll('[class*="playercard-"]')].find(e => [...e.classList].some(k => /^playercard-\d+$/.test(k)));
    return !!card && [...card.classList].some(k => /^playercard-\d+-holo$/.test(k));
  }

  function readTile(a, origin) {
    const lines = textLines(a);
    const price = lines.length && /^\d[\d.,]*\s*[KkMm]?$/.test(lines[0]) ? R.parseCoins(lines[0]) : null;
    const titled = a.querySelector("[title]");
    const alt = [...a.querySelectorAll("img[alt]")].map(i => i.getAttribute("alt")).find(t => t && !/^(coin|item score|nation|league|club)$/i.test(t));
    const name = (titled && titled.getAttribute("title")) || alt || nameFromSlug(a.getAttribute("href"));
    let rating = null;
    if (titled) {
      const r = textLines(titled).find(s => /^\d{2}$/.test(s));
      rating = r ? Number(r) : null;
    }
    const srcs = imgsOf(a);
    const holo = isHolo(a), eaId = holo ? null : srcs.map(R.eaIdFromImg).find(Boolean) || null;
    const pct = (txt(a).match(/(-?\d+(?:\.\d+)?)%/) || [])[1];
    return { futbinId: futbinIdOf(a.getAttribute("href")), url: new URL(a.getAttribute("href"), origin).href,
      name, rating, price, eaId, holo, version: versionFromImgs(srcs), pct: pct != null ? Number(pct) : null };
  }

  // "/27/player/25236/diego-maradona" -> "Diego Maradona"
  function nameFromSlug(href) {
    const m = String(href || "").match(/\/player\/\d+\/([^/?#]+)/);
    return m ? decodeURIComponent(m[1]).split("-").map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(" ") : null;
  }

  const playerLinks = scope => [...scope.querySelectorAll('a[href*="/player/"]')].filter(a => futbinIdOf(a.getAttribute("href")));

  function readPopular(document, origin) {
    const main = document.querySelector("main main") || document.querySelector("main") || document.body;
    const seen = new Set(), items = [];
    for (const a of playerLinks(main)) {
      const t = readTile(a, origin);
      if (!t.futbinId || seen.has(t.futbinId) || !t.price) continue;
      seen.add(t.futbinId);
      const tile = a.parentElement;
      const extra = tile ? [...tile.childNodes].filter(n => n !== a).map(n => n.textContent).join(" ") : "";
      const votes = Number((extra.match(/(\d[\d,]*)/) || [])[1]?.replace(/,/g, "")) || null;
      items.push(Object.assign(t, { rank: items.length + 1, votes }));
    }
    return items;
  }

  function signFrom(el, document) {
    const html = (el.innerHTML || "").toLowerCase();
    if (/down|red|neg|minus|decrease/.test(html)) return -1;
    if (/up|green|pos|increase/.test(html)) return 1;
    const view = document.defaultView;
    const m = view && view.getComputedStyle ? (view.getComputedStyle(el.querySelector("*") || el).color || "").match(/\d+/g) : null;
    if (m) { const [r, g] = m.map(Number); if (r > g + 40) return -1; if (g > r + 40) return 1; }
    return 1;
  }

  function readMarket(document, origin) {
    const indices = [];
    for (const tr of document.querySelectorAll("table tr")) {
      const td = tr.querySelectorAll("td");
      if (td.length < 3) continue;
      const name = txt(td[0]).replace(/\n/g, " ").trim();
      if (!/^Index/i.test(name)) continue;
      const last = parseFloat(txt(td[1]).replace(",", "."));
      const ch = parseFloat(txt(td[2]).replace(/[^\d.]/g, ""));
      if (!Number.isNaN(last) && !Number.isNaN(ch)) indices.push({ name, last, change: +(signFrom(td[2], document) * ch).toFixed(2) });
    }
    // Rubriksiffran för Index 100 har tecken i texten (t.ex. "-1.87%")
    const head = txt(document.body).match(/Index 100[\s\S]{0,200}?(-?\d+\.\d+)\s*\n\s*([+-]?\d+\.\d+)%/);
    const i100 = indices.find(x => x.name === "Index 100");
    if (head && i100) i100.change = Number(head[2]);
    // Rubrikerna finns två gånger, för 24 och 4 timmar, och varje lista har ett block för konsol och ett för PC. Bara konsol läses.
    const listUnder = (label, recent) => {
      const h = [...document.querySelectorAll("div,span,h2,h3,h4")].find(e => e.childElementCount === 0 && e.textContent.trim() === label && !!e.closest(".market-4-hours") === recent);
      if (!h) return [];
      let box = h.parentElement;
      for (let i = 0; i < 3 && box && playerLinks(box).length === 0; i++) box = box.parentElement;
      return box ? playerLinks(box).filter(a => !isPc(a)).map(a => readTile(a, origin)) : [];
    };
    const falls = list => list.map(t => ({ ...t, pct: t.pct != null ? -Math.abs(t.pct) : null }));
    return { indices, gainers: listUnder("Top Gainers", false), losers: falls(listUnder("Top Losers", false)), losers4h: falls(listUnder("Top Losers", true)) };
  }

  function readPlayer(document, location) {
    const out = { futbinId: futbinIdOf(location.pathname), url: location.href.split("#")[0] };
    const leaf = [...document.querySelectorAll("div,span")].find(e => e.childElementCount === 0 && /^Price Updated/i.test(e.textContent.trim()) && !isPc(e));
    let box = leaf;
    while (box && !/Trend:/.test(txt(box))) box = box.parentElement;
    const text = box ? txt(box) : "";
    // Bara rader som är rena tal (priser). Trendraden "(-300)" och procent räknas inte.
    const nums = textLines(box).filter(l => /^\d{1,3}(?:,\d{3})+$|^\d{3,7}$/.test(l)).map(l => Number(l.replace(/,/g, "")));
    out.price = nums[0] || null;
    out.lowest = nums.slice(1, 5);
    const tr = text.match(/Trend:\s*(-?[\d.]+)%\s*\(([-+]?[\d.,]+[KM]?)\)/i);
    out.trendPct = tr ? Number(tr[1]) : null;
    const rg = (box && box.parentElement ? txt(box.parentElement) : text).match(/Price Range:\s*([\d,]+)\s*-\s*([\d,]+)/i);
    out.range = rg ? [Number(rg[1].replace(/,/g, "")), Number(rg[2].replace(/,/g, ""))] : null;
    out.updatedMin = R.parseAgoMin((text.match(/Price Updated:\s*([^\n]+)/i) || [])[1]);
    // Plattformsknappen kan innehålla en dold meny med alla plattformar: titta
    // bara på synliga bilder när det går, och konsol vinner om den syns.
    const imgsP = [...document.querySelectorAll('[aria-label="Platform Button"] img')];
    const vis = imgsP.filter(i => i.getClientRects && i.getClientRects().length);
    const alts = (vis.length ? vis : imgsP).map(i => (i.alt || i.getAttribute("src") || "").toLowerCase());
    const isConsole = alts.some(a => /\bps\b|ps[45]|playstation|xbox/.test(a));
    out.platform = isConsole ? "console" : alts.some(a => /\bpc\b/.test(a)) ? "pc" : null;
    const v = document.querySelector('a[href*="players?version="]');
    out.version = v ? txt(v).replace(/\n/g, " ").trim() : null;
    out.rating = Number(((document.title || "").match(/ - (\d{2}) - /) || [])[1]) || null;
    // "RAPHINHA EA FC 27 Prices and Rating" / "MARADONA - Icon EA FC 27 Prices and Rating"
    const h1 = txt(document.querySelector("h1")).replace(/\n/g, " ");
    const nm = h1.split(" - ")[0].replace(/\s+EA\s*FC\s*\d+.*$/i, "").replace(/\s+Prices.*$/i, "").trim();
    out.name = nm ? nm.toLowerCase().replace(/(^|[\s-])\p{L}/gu, m => m.toUpperCase()) : null;
    const mainCard = document.querySelector("main [title] img") ? document.querySelector("main [title]") : document.querySelector("main");
    out.holo = isHolo(document);
    out.eaId = out.holo ? null : imgsOf(mainCard || document).map(R.eaIdFromImg).find(Boolean) || null;
    return out;
  }

  // ---------------------------------------------------------- försäljningar (fliken Market och sidan Sales)
  // "Dec 29, 1:28 AM" är i UTC och saknar år.
  const DAY_MS = 86400000, MAX_CLOCK_SKEW_MIN = 5;
  function saleTime(text, now) {
    const m = String(text).trim().match(/^([A-Z][a-z]{2} \d{1,2}), (\d{1,2}:\d{2} [AP]M)$/);
    if (!m) return null;
    const at = year => Date.parse(`${m[1]} ${year} ${m[2]} UTC`), year = new Date(now).getUTCFullYear();
    const ts = at(year) > now + DAY_MS ? at(year - 1) : at(year);
    return Number.isFinite(ts) ? ts : null;
  }
  // Avslutade auktioner på konsol, nyast först: { minutesAgo, listed, price, type }. price är null när kortet inte såldes.
  function readSales(document, now) {
    const coins = td => Number(td.textContent.replace(/\D/g, "")) || null;
    return [...document.querySelectorAll("table.auctions-table tr")].filter(tr => !isPc(tr)).map(tr => {
      const td = tr.querySelectorAll("td");
      const ts = td.length >= 6 ? saleTime(td[0].textContent, now) : null, listed = ts && coins(td[1]);
      if (!listed) return null;
      const price = coins(td[2]);
      return { minutesAgo: Math.max(0, Math.round((now - ts) / 60000)), ahead: (ts - now) / 60000, listed, price, type: price ? txt(td[5]) : null };
    }).filter(r => r && r.ahead <= MAX_CLOCK_SKEW_MIN).map(({ ahead, ...r }) => r);
  }
  // Sidan Sales har ingen prisruta, bara kortet och försäljningarna.
  function readSalesPage(document, location) {
    const holo = isHolo(document);
    return { futbinId: futbinIdOf(location.pathname), holo, name: txt(document.querySelector("h1")).replace(/\s+Sales$/i, ""),
      platform: /platform=pc/.test(location.search) ? "pc" : "console",
      eaId: holo ? null : imgsOf(document).map(R.eaIdFromImg).find(Boolean) || null };
  }

  const api = { textLines, nameFromSlug, pageType, readTile, readPopular, readMarket, readPlayer, readSales, readSalesPage, versionFromImgs };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.FutbinParse = api;
})(typeof self !== "undefined" ? self : this);
