// FUT EDGE - beslutsmotor för tillägget. Samma regler som collector/analysis.py,
// utom för kort som säljs ofta: där sätts priserna efter försäljningarna (liquidPrices).
// Inga nätverksanrop: bara räkning på det som redan visas för dig på fut.gg.
// Trösklarna är startvärden från videons metod, inte bevisat optimala.
(function (root) {
  const EA_TAX = 0.05;
  const BUY_DISCOUNT = 0.10;        // videon 3:27: köp 10 % under säljmålet
  const FALLING_TREND = -8;         // % sista tredjedelen mot första
  const RISE_THEN_DROP = 12;        // % tak över grafens början = spik
  const NARROW = 1.06;              // tak/golv

  // Kort som säljs ofta. Testat på 22–27 dec 2026 (timdata): ungefär samma resultat som 10 %-regeln
  // över hela veckan (−0,5 % mot −0,8 % per köp), något fler köp gick igenom (26 % mot 23 %).
  const LIQUID_MIN_SALES = 20;      // minsta antal Köp nu-sälj för att lita på fördelningen
  const LIQUID_PER_HOUR = 15;       // Köp nu-sälj per timme
  const SALES_PER_HOUR = 3;         // så många sälj/h ska finnas på säljpriset eller högre
  const GOOD_SUPPLY_PER_HOUR = 10;  // sälj/h på max köp eller lägre som ger rimlig träffchans
  const SELL_PCT_MIN = 80, SELL_PCT_MAX = 90;
  const MAX_ABOVE_MEDIAN = 1.08;    // skydd mot enstaka överbetalda kort
  const LIQUID_MIN_ROI = 0.05;
  const QUEUE_OK_MIN = 15, QUEUE_WARN_MIN = 60;  // minuter att sälja slut på de billigare listningarna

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
  const MIN_SALE_SHARE = 0.5;
  // minutes: hur lång tid sidan täcker, när det är känt. Annars räknas det från det äldsta sälj som visas.
  const BIDS_MAX_MIN = 24 * 60;      // äldre vunna bud säger inget om priset nu
  function analyseSales(all, minutes) {
    if (!all || !all.length) return null;
    // Enstaka sälj långt under de andra (12 250 på ett kort för 62 000) är inga riktiga marknadspriser.
    const typical = median(all.map(s => s.price));
    const sales = all.filter(s => s.price > typical * MIN_SALE_SHARE).sort((a, b) => a.minutesAgo - b.minutesAgo);   // senaste först
    const bin = sales.filter(s => /buy/i.test(s.type)).map(s => s.price);
    const use = bin.length >= 5 ? bin : sales.map(s => s.price);
    const hours = Math.max(minutes ?? Math.max(...sales.map(s => s.minutesAgo)), 1) / 60;
    return {
      count: sales.length,
      perHour: Math.round(sales.length / hours * 10) / 10,
      bids: sales.filter(s => /bid/i.test(s.type) && s.minutesAgo <= BIDS_MAX_MIN).map(s => s.price),
      hours, bin, binPerHour: bin.length / hours, prices: sales.map(s => s.price),
      floor: percentile(use, 20), ceiling: percentile(use, 80),
      median: median(use), lazyLevel: percentile(use, 95),
    };
  }

  function groupOf(rarity) {
    const r = String(rarity || "").toLowerCase();
    if (r.includes("icon")) return "Icons";
    if (r.includes("hero")) return "Heroes";
    if (r.includes("team of the week")) return "TOTW";
    return "Promo cards";
  }

  // Säljpris och max köp för kort som säljs ofta: sälj så högt som efterfrågan räcker till och
  // köp så att minst 5 % blir kvar efter skatt. null = för få sälj, använd 10 %-regeln.
  function liquidPrices(g, s) {
    if (!s || s.bin.length < LIQUID_MIN_SALES || s.binPerHour < LIQUID_PER_HOUR) return null;
    const pct = Math.min(SELL_PCT_MAX, Math.max(SELL_PCT_MIN, 100 * (1 - SALES_PER_HOUR / s.binPerHour)));
    const ceiling = Math.min(percentile(s.bin, pct), s.median * MAX_ABOVE_MEDIAN, g ? g.lazyLevel : Infinity);
    const buyMax = roundDown(Math.min(netAfterTax(roundDown(ceiling)) / (1 + LIQUID_MIN_ROI), percentile(s.bin, 10)));
    return { ceiling, buyMax };
  }

  // ---------------------------------------------------------- beslut
  const TIER_TEXT = { low: "bought at the 24h low", under: "bought at least 6% below the normal price", lazy: "same prices as in Lazy" };
  // in: { current, graph, sales, listings[], rarity, addedDaysAgo, own, market, radar, minNet }
  // radar: { risk, conf, points, tier, touches, plan, futbinCap } från radarns prishistorik (ideaFor och tierPlan i lib.js)
  function verdict(inp) {
    const g = inp.graph, s = inp.sales, checks = [];
    const add = (status, label, text) => checks.push({ status, label, text });

    // säljmål: grafens tak, men aldrig över vad kortet faktiskt säljer för
    let ceiling = null, basis = null;
    const liquid = liquidPrices(g, s), plan = inp.radar ? inp.radar.plan : null;
    if (plan) { ceiling = plan.sell; basis = `${g ? "graph + " : ""}${plan.sales ? "real sales" : `normal price + ${plan.capped ? "sales" : "today’s prices"}`}`; }
    else if (liquid) { ceiling = liquid.ceiling; basis = g ? "graph + sales" : "sales"; }
    else if (g && s && s.count >= 5) { ceiling = Math.min(g.ceiling, s.ceiling); basis = "graph + sales"; }
    else if (g) { ceiling = g.ceiling; basis = "graph"; }
    else if (s && s.count >= 5) { ceiling = s.ceiling; basis = "sales"; }
    else if (inp.own && inp.own.sell) { ceiling = inp.own.sell; basis = "own data"; }
    if (!ceiling) return { verdict: "OKAND", reason: "No graph or sales found on the page yet.", checks };

    const sell = roundDown(ceiling);
    const buyMax = plan ? plan.buyMax : liquid ? liquid.buyMax : roundDown(sell * (1 - BUY_DISCOUNT));
    const net = netAfterTax(sell) - buyMax;
    const roi = buyMax ? net / buyMax * 100 : 0;
    const supply = s ? s.bin.filter(p => p <= buyMax).length / s.hours : null;   // bud går inte att få med en Köp nu-sökning
    const mid = plan ? plan.market : liquid ? s.median : g ? g.median : s ? s.median : sell;
    const quick = Math.min(sell, Math.max(roundDown((mid + ceiling) / 2), buyMax + priceStep(buyMax)));
    const lazy = Math.max(sell, roundDown(Math.max(g ? g.lazyLevel : 0, s ? s.lazyLevel : 0)));
    const listings = (inp.listings || []).filter(p => p > 0);
    const cheapest = listings.length ? Math.min(...listings) : null;
    const current = inp.current || cheapest;
    const under = listings.filter(p => p < sell).length;

    // 1. mönster
    if (g) {
      if (g.falling) add("fail", "Trend", `Falling day after day (${g.trend}%). Falling knife.`);
      else if (g.spike) add("fail", "Spike", "The ceiling comes from a rise that has turned. Not a recurring ceiling.");
      else if (g.touches >= 2 && !g.narrow) add("pass", "Pattern", `Ceiling reached ${g.touches} times in the graph.`);
      else if (g.narrow) add("warn", "Pattern", "Floor and ceiling are close together.");
      else add("warn", "Pattern", "Ceiling reached only once. Weak pattern.");
    } else if (inp.radar && inp.radar.touches >= 2) add("pass", "Pattern", `Ceiling reached ${inp.radar.touches} times in 3 days (radar history).`);
    else add("warn", "Pattern", "No graph read. Choose 3 Days in the graph.");

    // 2. läge
    if (current) {
      const gap = (current - buyMax) / buyMax * 100;
      if (current <= buyMax) add("pass", "Entry", `Price ${fmt(current)} is below max buy.`);
      else if (gap <= 5 || (plan && plan.tier === "snipe")) add("warn", "Entry", `Price ${fmt(current)} is ${gap.toFixed(1)}% above max buy. Snipe or bid.`);
      else add("fail", "Entry", `Price ${fmt(current)} is ${gap.toFixed(0)}% above max buy.`);
    }

    // 3. marginal
    if (net < (inp.minNet || 0)) add("fail", "Margin", `Profit too small: +${fmt(net)} after tax, you want at least ${fmt(inp.minNet)}.`);
    else if (roi >= 5) add("pass", "Margin", `+${fmt(net)} (${roi.toFixed(1)}%) after tax.`);
    else if (roi >= 3 || plan) add("warn", "Margin", `Only +${fmt(net)} (${roi.toFixed(1)}%).`);
    else add("fail", "Margin", `Profit too small (+${fmt(net)}).`);

    // 4. likviditet
    if (s) {
      if (s.perHour >= 4) add("pass", "Sales", `${s.perHour} sales/h.`);
      else if (s.perHour >= 2) add("warn", "Sales", `${s.perHour} sales/h. May take time.`);
      else add("fail", "Sales", `${s.perHour} sales/h. Risk of getting stuck with it.`);
    }

    // FUTBIN visar även osålda kort (futbinCap = högsta nivån kortet säljs på, 0 = säljs inte, saknas när du inte öppnat det där)
    const futbinCap = (inp.radar && inp.radar.futbinCap) ?? Infinity;
    if (sell > futbinCap) add("fail", "FUTBIN", futbinCap ? `Only sells up to ${fmt(roundDown(futbinCap))} on FUTBIN.` : "Sells too rarely on FUTBIN.");

    // tillgång: hur ofta kortet faktiskt säljs för max köp eller mindre
    if (s && s.count >= 5) {
      const perHour = supply;
      if (!perHour) add("warn", "Supply", `None of the last ${s.count} sales were Buy Now at ${fmt(buyMax)} or lower.`);
      else add(perHour >= GOOD_SUPPLY_PER_HOUR ? "pass" : "warn", "Supply", `About ${Math.max(1, Math.round(perHour))} Buy Now sales/h at ${fmt(buyMax)} or lower.`);
    }

    // 5. konkurrens
    if (listings.length && liquid) {
      const queueMin = Math.round(under / s.binPerHour * 60);
      add(queueMin <= QUEUE_OK_MIN ? "pass" : queueMin <= QUEUE_WARN_MIN ? "warn" : "fail", "Competition",
        under ? `${under} listed below your sell price (sold in about ${queueMin} min).` : "None listed below your sell price.");
    } else if (listings.length) {
      if (under <= 3) add("pass", "Competition", `${under} listed below your sell price.`);
      else if (under <= 8) add("warn", "Competition", `${under} listed below your sell price.`);
      else add("fail", "Competition", `${under} listed below your sell price.`);
    }

    // 6. korttyp
    // TOTW som radarn bedömer som säkra gav +2,3 % per köp (22–28 dec 2026), så de stoppas bara utan radardata.
    const safeByRadar = inp.radar && (inp.radar.conf || (plan && /^(lazy|snipe)$/.test(plan.tier))) && !inp.radar.risk;
    if (/team of the week/i.test(inp.rarity || "") && !safeByRadar) add("fail", "Card type", "TOTW: the video avoids these.");
    else if (inp.addedDaysAgo != null && inp.addedDaysAgo < 4) add("warn", "Card type", `Days since release: ${Math.round(inp.addedDaysAgo)}. May be in packs.`);

    // 7. marknaden: faller hela gruppen, eller släpps nytt innehåll snart?
    if (inp.market) {
      const grp = groupOf(inp.rarity), gm = (inp.market.groups || {})[grp], win = inp.market.window || {};
      const g24 = gm && gm["24h"], g6 = gm && gm["6h"];
      if ((g24 != null && g24 <= -5) || (g6 != null && g6 <= -4))
        add("fail", "Market", `${grp} are falling (${String(g24 ?? g6)}%). Not a bargain.`);
      else if (win.buy_ok === false) add("warn", "Market", win.label);
      else if (win.label) add("pass", "Market", win.label);
    }

    // 8. egen data
    if (inp.own) {
      if (inp.own.action === "UNDVIK" || (inp.own.flags || []).includes("EFTER_UPPGANG"))
        add("fail", "Own data", "The FUT EDGE history warns about this card.");
      else if (inp.own.basis === "graph") add("pass", "Own data", `Own ${Math.round(inp.own.history_hours)} h of history supports the range.`);
    }

    // 9. säkerhet enligt radarns prishistorik
    const risk = inp.radar ? inp.radar.risk : null;
    if (risk) add("warn", "Confidence", `Radar warning: ${risk}.`);
    else if (inp.radar && inp.radar.conf) add("pass", "Confidence", `${inp.radar.conf} (${TIER_TEXT[inp.radar.tier] || `${inp.radar.points} of 6`}).`);

    const fails = checks.filter(c => c.status === "fail");
    const hard = fails.find(c => ["Trend", "Spike", "Card type", "Own data", "Margin", "Market", "FUTBIN"].includes(c.label));
    const lage = checks.find(c => c.label === "Entry");
    let v, reason;
    if (hard) { v = "AVSTA"; reason = hard.text; }
    else if (fails.length > 1) { v = "AVSTA"; reason = fails.map(c => c.label.toLowerCase()).join(" and ") + " count against it."; }
    else if (lage && lage.status === "pass" && !fails.length && risk) { v = "BEVAKA"; reason = `The price is right, but the card is uncertain: ${risk}.`; }
    else if (lage && lage.status === "pass" && !fails.length) { v = "KOP"; reason = `Buy for at most ${fmt(buyMax)}, list at ${fmt(sell)}.`; }
    else if (!fails.length || (fails.length === 1 && fails[0].label === "Entry")) {
      v = "BEVAKA"; reason = `Good card, but wait for a price below ${fmt(buyMax)}.`;
    } else { v = "AVSTA"; reason = fails[0].text; }

    return { verdict: v, reason, basis, checks, sell, buyMax, quick, lazy, net, roi: Math.round(roi * 10) / 10,
      plan, breakEven: breakEven(buyMax), cheapest, under, current };
  }

  function fmt(n) { return n == null || Number.isNaN(n) ? "–" : Math.round(n).toLocaleString("en-US"); }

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
