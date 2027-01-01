// Listan "Bästa flippen nu" i panelerna på FUT.GG och FUTBIN: samma kort, priser och utseende på båda.
// R.topFlips i lib.js väljer korten, här ritas de bara.
(function (root) {
  "use strict";
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = root.FutEdge.fmt;
  const CSS = `
    h3{margin:0 0 8px;font-size:12px;color:#8b98a5;font-weight:600}
    .flip{display:block;color:#e6edf3;text-decoration:none;background:#121821;border:1px solid #1f2833;border-radius:12px;padding:10px 12px;margin-bottom:8px}
    .flip:hover,.flip:focus-visible{border-color:#22c55e}
    .flip .top{display:flex;justify-content:space-between;align-items:center;gap:8px;font-weight:700;font-size:14px}
    .flip .three{display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;margin:8px 0 6px}
    .flip small{display:block;color:#8b98a5;font-size:11px}
    .flip .three b{font-size:16px;font-variant-numeric:tabular-nums}
    .flip .p{font-size:12px;color:#8b98a5;font-variant-numeric:tabular-nums}
    .badge{font-weight:800;font-size:12px;padding:4px 8px;border-radius:7px;white-space:nowrap}`;
  const BUY = { KOP: ["BUY NOW", "#052e16", "#22c55e"], BEVAKA: ["SEARCH", "#facc15", "#2a2205"] };
  const perHour = n => String(+n.toFixed(1));
  // Samma gränser som i Lazy och Pass i dashboarden. unseen: texten när kortet inte är öppnat än.
  function soldHtml(sold, unseen) {
    if (sold == null) return `<div class="p">${esc(unseen)}</div>`;
    return sold >= 3 ? `<div class="p" style="color:#22c55e">✓ Sales checked: ${perHour(sold)} per hour at the list price</div>`
      : `<div class="p" style="color:${sold >= 1 ? "#eab308" : "#ef4444"}">Rarely sells at the list price: ${perHour(sold)} per hour</div>`;
  }
  function flipHtml(a, href, unseen) {
    const [label, color, back] = BUY[a.verdict];
    return `<a class="flip" href="${esc(href(a.c))}">
      <div class="top"><span>${esc(a.c.name)} ${esc(a.c.rating)}</span><span class="badge" style="color:${color};background:${back}">${label}</span></div>
      <div class="three"><div><small>Max buy</small><b style="color:#22c55e">${fmt(a.buyMax)}</b></div><div><small>List at</small><b>${fmt(a.sell)}</b></div><div><small>Profit</small><b>+${fmt(a.net)}</b></div></div>
      <div class="p">${esc(a.c.rarity)} · now ${fmt(a.price)}, normal ${fmt(a.c.med3)}</div>
      ${a.hits == null || a.verdict === "KOP" ? "" : `<div class="p">Hits: ${perHour(a.hits)} Buy Now sales per hour at ${fmt(a.buyMax)} or less</div>`}
      ${a.wait ? `<div class="p" style="color:#eab308">${esc(a.wait)}</div>` : ""}
      ${soldHtml(a.listSold, unseen)}</a>`;
  }
  // d: cards.json, eller { error }. href: länken till kortet på sidan du är på.
  function listHtml(d, flips, href, unseen) {
    if (d.error) return `<h3>Best flip now</h3><div class="err">${esc(d.error)}</div>`;
    return `<h3>Best flip now · data ${Math.round((Date.now() / 1000 - d.last_snapshot) / 60)} min old</h3>`
      + (flips.warning ? `<div class="p" style="color:#eab308;margin-bottom:8px">${esc(flips.warning)}</div>` : "")
      + (flips.paused ? `<div class="muted">Buy nothing now: ${esc(flips.paused)}.</div>`
      : flips.buys.map(a => flipHtml(a, href, unseen)).join("") + (flips.buys.length ? `<div class="muted">BUY NOW: the price is right at the moment. SEARCH: search at the price for a few minutes.</div>`
      : `<div class="muted">No good cards right now.${flips.dropped ? ` ${flips.dropped} removed after a check of the card pages you opened.` : ""} Check again in a while.</div>`));
  }
  root.RadarFlips = { esc, CSS, BUY, listHtml };
})(self);
