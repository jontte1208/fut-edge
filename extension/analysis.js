// FUT EDGE - samma regler som collector/analysis.py, för försäljningar på sidan.
// Inga nätverksanrop här: bara räkning på det som redan visas för dig.
(function (root) {
  const EA_TAX = 0.05;
  const BUY_DISCOUNT = 0.10;

  function priceStep(p) {
    if (p < 1000) return 50;
    if (p < 10000) return 100;
    if (p < 50000) return 250;
    if (p < 100000) return 500;
    return 1000;
  }
  function roundDown(p) {
    if (p <= 0) return 0;
    const s = priceStep(p);
    return Math.floor(p / s) * s;
  }
  function roundUp(p) {
    if (p <= 0) return 0;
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

  // sales: [{minutesAgo, type: "Buy Now"|"Bid", price}]
  // listings: [bin, ...] från Live Auctions
  function analyseSales(sales, listings) {
    const bin = sales.filter(s => /buy/i.test(s.type)).map(s => s.price);
    const all = sales.map(s => s.price);
    const use = bin.length >= 5 ? bin : all;
    const out = { count: sales.length, binCount: bin.length, warnings: [] };
    if (use.length < 5) {
      out.warnings.push("För få försäljningar för en säker bedömning.");
      if (!use.length) return out;
    }
    const span = Math.max(...sales.map(s => s.minutesAgo), 1);
    out.spanMinutes = span;
    out.perHour = Math.round(sales.length / (span / 60) * 10) / 10;
    out.floor = roundDown(percentile(use, 20));
    out.ceiling = roundDown(percentile(use, 80));
    out.median = roundDown(percentile(use, 50));
    out.sell = out.ceiling;
    out.buyMax = roundDown(out.sell * (1 - BUY_DISCOUNT));
    out.quickSell = Math.min(out.sell, Math.max(roundDown((out.median + out.ceiling) / 2), out.buyMax + priceStep(out.buyMax)));
    out.lazy = Math.max(out.sell, roundDown(percentile(use, 95)));
    out.breakEven = breakEven(out.buyMax);
    out.net = netAfterTax(out.sell) - out.buyMax;
    out.roi = out.buyMax ? Math.round(out.net / out.buyMax * 1000) / 10 : 0;
    const cheapListing = (listings || []).filter(p => p > 0);
    out.cheapestListing = cheapListing.length ? Math.min(...cheapListing) : null;
    out.listingsUnderSell = cheapListing.filter(p => p < out.sell).length;
    if (out.ceiling / out.floor < 1.06) out.warnings.push("Golv och tak ligger nära varandra: liten marginal.");
    if (out.perHour < 2) out.warnings.push("Säljer långsamt (under 2 försäljningar per timme).");
    if (out.cheapestListing != null) {
      out.action = out.cheapestListing <= out.buyMax ? "KOP"
        : out.cheapestListing <= out.buyMax * 1.05 ? "BEVAKA" : "VANTA";
    }
    return out;
  }

  // "1 minute ago", "2 hours ago", "just now", "1 min", "3h"
  function parseAgo(text) {
    const t = text.toLowerCase();
    if (/just now|now/.test(t)) return 0;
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
    if (m[3]) {
      const frac = m[2] ? Number("0." + m[2]) : 0;
      n = (n + frac) * (/k/i.test(m[3]) ? 1000 : 1000000);
    }
    return Math.round(n);
  }

  const api = { priceStep, roundDown, roundUp, tax, netAfterTax, breakEven, percentile, analyseSales, parseAgo, parsePrice };
  if (typeof module !== "undefined") module.exports = api; else root.FutEdge = api;
})(typeof self !== "undefined" ? self : this);
