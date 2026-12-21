// FUT EDGE - beslutsmotor för tillägget. Samma regler som collector/analysis.py.
// Inga nätverksanrop: bara räkning på det som redan visas för dig på fut.gg.
// Trösklarna är startvärden från videons metod, inte bevisat optimala.
(function (root) {
  const EA_TAX = 0.05;
  const BUY_DISCOUNT = 0.10;        // videon 3:27: köp 10 % under säljmålet
  const FALLING_TREND = -8;         // % sista tredjedelen mot första
  const RISE_THEN_DROP = 12;        // % tak över grafens början = spik
  const NARROW = 1.06;              // tak/golv

  // ---------------------------------------------------------- priser
  function priceStep(p) {
    if (p < 1000) return 50;
    if (p < 10000) return 100;
    if (p < 50000) return 250;
    if (p < 100000) return 500;
    return 1000;
  }
  function roundDown(p) {
    if (!(p > 0)) return 0;
    const s = priceStep(p);
    return Math.floor(p / s) * s;
  }
  function roundUp(p) {
    if (!(p > 0)) return 0;
    const d = roundDown(p);
    return d >= p ? d : d + priceStep(d);
  }
  const tax = sale => Math.ceil(sale * EA_TAX);
  const netAfterTax = sale => sale - tax(sale);
  function breakEven(buy) {
    let p = roundUp(buy / (1 - EA_TAX));
    while (netAfterTax(p) < buy) p += priceStep(p);
    return p;
  }
  function percentile(values, q) {
    const s = [...values].sort((a, b) => a - b);
    if (!s.length) return NaN;
    if (s.length === 1) return s[0];
    const pos = (s.length - 1) * q / 100, lo = Math.floor(pos), hi = Math.ceil(pos);
    return s[lo] + (s[hi] - s[lo]) * (pos - lo);
  }
  const median = v => percentile(v, 50);

  function countTouches(prices, level, reset) {
    let n = 0, armed = true;
    for (const p of prices) {
      if (armed && p >= level) { n++; armed = false; }
      else if (!armed && p <= reset) armed = true;
    }
    return n;
  }

  // ---------------------------------------------------------- graf
  // prices: grafens punkter i tidsordning (äldst först)
  function analyseSeries(prices) {
    if (!prices || prices.length < 10) return null;
    const floor = percentile(prices, 20), ceiling = percentile(prices, 80), mid = median(prices);
    const third = Math.max(3, Math.floor(prices.length / 3));
    const first = prices.slice(0, third), last = prices.slice(-third);
    const trend = (median(last) / median(first) - 1) * 100;
    const touches = countTouches(prices, ceiling * 0.99, Math.min(mid, ceiling * 0.97));
    const early = prices.slice(0, Math.max(3, Math.floor(prices.length / 4)));
    const rise = (ceiling / median(early) - 1) * 100;
    return {
      floor, ceiling, median: mid, touches,
      trend: Math.round(trend * 10) / 10,
      falling: trend <= FALLING_TREND,
      spike: rise >= RISE_THEN_DROP && touches < 3,
      narrow: ceiling / floor < NARROW,
      lazyLevel: percentile(prices, 95),
      points: prices.length,
    };
  }

  // SVG-path "M x y L x y C ..." -> [{x,y}] (absoluta kommandon, slutpunkter)
  function parsePathPoints(d) {
    const tokens = String(d).match(/[MLHVCSQTAZmlhvcsqtaz]|-?\d*\.?\d+(?:e[-+]?\d+)?/g) || [];
    const pts = []; let cmd = null, i = 0, x = 0, y = 0;
    const num = () => Number(tokens[i++]);
    const size = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7 };
    while (i < tokens.length) {
      if (/[A-Za-z]/.test(tokens[i])) { cmd = tokens[i++]; if (/z/i.test(cmd)) continue; }
      const C = cmd && cmd.toUpperCase(), rel = cmd !== C, n = size[C];
      if (!n || i + n > tokens.length) break;
      const a = []; for (let k = 0; k < n; k++) a.push(num());
      if (C === "H") x = rel ? x + a[0] : a[0];
      else if (C === "V") y = rel ? y + a[0] : a[0];
      else { const nx = a[n - 2], ny = a[n - 1]; x = rel ? x + nx : nx; y = rel ? y + ny : ny; }
      pts.push({ x, y });
      if (C === "M") cmd = rel ? "l" : "L";
    }
    return pts;
  }

  // ticks: [{y, value}] i samma koordinater som punkterna -> pris per punkt
  function pointsToPrices(points, ticks) {
    const t = ticks.filter(k => Number.isFinite(k.y) && k.value > 0);
    if (t.length < 2 || points.length < 2) return null;
    const n = t.length, my = t.reduce((s, k) => s + k.y, 0) / n, mv = t.reduce((s, k) => s + k.value, 0) / n;
    let num = 0, den = 0;
    for (const k of t) { num += (k.y - my) * (k.value - mv); den += (k.y - my) ** 2; }
    if (!den) return null;
    const a = num / den, b = mv - a * my;
    if (a >= 0) return null;  // högre pris ska ligga högre upp (lägre y)
    return [...points].sort((p, q) => p.x - q.x).map(p => a * p.y + b).filter(v => v > 0);
  }

  // ---------------------------------------------------------- försäljningar
  function analyseSales(sales) {
    if (!sales || !sales.length) return null;
    const bin = sales.filter(s => /buy/i.test(s.type)).map(s => s.price);
    const use = bin.length >= 5 ? bin : sales.map(s => s.price);
    const span = Math.max(...sales.map(s => s.minutesAgo), 1);
    return {
      count: sales.length,
      perHour: Math.round(sales.length / (span / 60) * 10) / 10,
      floor: percentile(use, 20), ceiling: percentile(use, 80),
      median: median(use), lazyLevel: percentile(use, 95),
    };
  }

  function groupOf(rarity) {
    const r = String(rarity || "").toLowerCase();
    if (r.includes("icon")) return "Ikoner";
    if (r.includes("hero")) return "Heroes";
    if (r.includes("team of the week")) return "TOTW";
    return "Promokort";
  }

  // ---------------------------------------------------------- beslut
  // in: { current, graph, sales, listings[], rarity, addedDaysAgo, own, market }
  function verdict(inp) {
    const g = inp.graph, s = inp.sales, checks = [];
    const add = (status, label, text) => checks.push({ status, label, text });

    // säljmål: grafens tak, men aldrig över vad kortet faktiskt säljer för
    let ceiling = null, basis = null;
    if (g && s && s.count >= 5) { ceiling = Math.min(g.ceiling, s.ceiling); basis = "graf + försäljningar"; }
    else if (g) { ceiling = g.ceiling; basis = "graf"; }
    else if (s && s.count >= 5) { ceiling = s.ceiling; basis = "försäljningar"; }
    else if (inp.own && inp.own.sell) { ceiling = inp.own.sell; basis = "egen data"; }
    if (!ceiling) return { verdict: "OKAND", reason: "Hittar varken graf eller försäljningar på sidan än.", checks };

    const sell = roundDown(ceiling);
    const buyMax = roundDown(sell * (1 - BUY_DISCOUNT));
    const net = netAfterTax(sell) - buyMax;
    const roi = buyMax ? net / buyMax * 100 : 0;
    const mid = g ? g.median : s ? s.median : sell;
    const quick = Math.min(sell, Math.max(roundDown((mid + ceiling) / 2), buyMax + priceStep(buyMax)));
    const lazy = Math.max(sell, roundDown(Math.max(g ? g.lazyLevel : 0, s ? s.lazyLevel : 0)));
    const listings = (inp.listings || []).filter(p => p > 0);
    const cheapest = listings.length ? Math.min(...listings) : null;
    const current = inp.current || cheapest;
    const under = listings.filter(p => p < sell).length;

    // 1. mönster
    if (g) {
      if (g.falling) add("fail", "Trend", `Faller dag för dag (${g.trend} %). Fallande kniv.`);
      else if (g.spike) add("fail", "Spik", "Taket kommer från en uppgång som vänt. Inget återkommande tak.");
      else if (g.touches >= 2 && !g.narrow) add("pass", "Mönster", `Taket nått ${g.touches} gånger i grafen.`);
      else if (g.narrow) add("warn", "Mönster", "Golv och tak ligger nära varandra.");
      else add("warn", "Mönster", "Taket nått bara en gång. Svagt mönster.");
    } else add("warn", "Mönster", "Ingen graf avläst. Välj 3 Days i grafen.");

    // 2. läge
    if (current) {
      const gap = (current - buyMax) / buyMax * 100;
      if (current <= buyMax) add("pass", "Läge", `Pris ${fmt(current)} är under max köp.`);
      else if (gap <= 5) add("warn", "Läge", `Pris ${fmt(current)} är ${gap.toFixed(1)} % över max köp. Snipe eller bud.`);
      else add("fail", "Läge", `Pris ${fmt(current)} är ${gap.toFixed(0)} % över max köp.`);
    }

    // 3. marginal
    if (roi >= 5) add("pass", "Marginal", `+${fmt(net)} (${roi.toFixed(1)} %) efter skatt.`);
    else if (roi >= 3) add("warn", "Marginal", `Bara +${fmt(net)} (${roi.toFixed(1)} %).`);
    else add("fail", "Marginal", `För liten vinst (+${fmt(net)}).`);

    // 4. likviditet
    if (s) {
      if (s.perHour >= 4) add("pass", "Säljer", `${s.perHour} försäljningar/h.`);
      else if (s.perHour >= 2) add("warn", "Säljer", `${s.perHour} försäljningar/h. Kan ta tid.`);
      else add("fail", "Säljer", `${s.perHour} försäljningar/h. Risk att fastna.`);
    }

    // 5. konkurrens
    if (listings.length) {
      if (under <= 3) add("pass", "Konkurrens", `${under} listade under ditt säljpris.`);
      else if (under <= 8) add("warn", "Konkurrens", `${under} listade under ditt säljpris.`);
      else add("fail", "Konkurrens", `${under} listade under ditt säljpris.`);
    }

    // 6. korttyp
    if (/team of the week/i.test(inp.rarity || "")) add("fail", "Korttyp", "TOTW: videon undviker dessa.");
    else if (inp.addedDaysAgo != null && inp.addedDaysAgo < 4) add("warn", "Korttyp", `Släppt för ${Math.round(inp.addedDaysAgo)} dagar sedan. Kan vara i packs.`);

    // 7. marknaden: faller hela gruppen, eller släpps nytt innehåll snart?
    let timingWait = false;
    if (inp.market) {
      const grp = groupOf(inp.rarity), gm = (inp.market.groups || {})[grp], win = inp.market.window || {};
      const g24 = gm && gm["24h"], g6 = gm && gm["6h"];
      if ((g24 != null && g24 <= -5) || (g6 != null && g6 <= -4))
        add("fail", "Marknad", `${grp} faller (${String(g24 ?? g6).replace(".", ",")} %). Inget fyndläge.`);
      else if (win.buy_ok === false) { add("warn", "Marknad", win.label); timingWait = true; }
      else if (win.label) add("pass", "Marknad", win.label);
    }

    // 8. egen data
    if (inp.own) {
      if (inp.own.action === "UNDVIK" || (inp.own.flags || []).includes("EFTER_UPPGANG"))
        add("fail", "Egen data", "FUT EDGE-historiken varnar för kortet.");
      else if (inp.own.basis === "graf") add("pass", "Egen data", `Egen ${Math.round(inp.own.history_hours)} h-historik stödjer intervallet.`);
    }

    const fails = checks.filter(c => c.status === "fail");
    const hard = fails.find(c => ["Trend", "Spik", "Korttyp", "Egen data", "Marginal", "Marknad"].includes(c.label));
    const lage = checks.find(c => c.label === "Läge");
    let v, reason;
    if (hard) { v = "AVSTA"; reason = hard.text; }
    else if (fails.length > 1) { v = "AVSTA"; reason = fails.map(c => c.label.toLowerCase()).join(" och ") + " talar emot."; }
    else if (lage && lage.status === "pass" && !fails.length && !timingWait) { v = "KOP"; reason = `Köp under ${fmt(buyMax)}, lista på ${fmt(sell)}.`; }
    else if (!fails.length || (fails.length === 1 && fails[0].label === "Läge")) {
      v = "BEVAKA"; reason = `Bra kort, men vänta på pris under ${fmt(buyMax)}.`;
    } else { v = "AVSTA"; reason = fails[0].text; }

    return { verdict: v, reason, basis, checks, sell, buyMax, quick, lazy, net, roi: Math.round(roi * 10) / 10,
      breakEven: breakEven(buyMax), cheapest, under, current };
  }

  function fmt(n) { return n == null || Number.isNaN(n) ? "–" : Math.round(n).toLocaleString("sv-SE"); }

  // ---------------------------------------------------------- text från sidan
  function parseAgo(text) {
    const t = String(text).toLowerCase();
    if (/just now|^now$/.test(t.trim())) return 0;
    const m = t.match(/(\d+)\s*(s|sec|second|m|min|minute|h|hr|hour|d|day)s?\b/);
    if (!m) return null;
    const n = Number(m[1]), u = m[2];
    if (u.startsWith("s")) return n / 60;
    if (u.startsWith("m")) return n;
    if (u.startsWith("h")) return n * 60;
    return n * 1440;
  }
  function parsePrice(text) {
    const m = String(text).replace(/\s/g, "").match(/(\d{1,3}(?:[,.]\d{3})+|\d+)(?:\.(\d+))?([kKmM])?$/);
    if (!m) return null;
    let n = Number(m[1].replace(/[,.]/g, ""));
    if (m[3]) n = (n + (m[2] ? Number("0." + m[2]) : 0)) * (/k/i.test(m[3]) ? 1000 : 1000000);
    return Math.round(n);
  }

  const api = { priceStep, roundDown, roundUp, tax, netAfterTax, breakEven, percentile, countTouches,
    analyseSeries, parsePathPoints, pointsToPrices, analyseSales, verdict, groupOf, parseAgo, parsePrice, fmt };
  if (typeof module !== "undefined") module.exports = api; else root.FutEdge = api;
})(typeof self !== "undefined" ? self : this);
