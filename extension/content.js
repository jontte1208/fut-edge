// FUT EDGE-panel på fut.gg. Läser bara det som redan visas på sidan du har öppen
// (Recent Sales och Live Auctions) och din egen FUT EDGE-data. Gör inga anrop mot FUT.GG.
(() => {
  const FE = self.FutEdge;
  const ACT = { KOP: ["KÖP", "#22c55e", "#052e16"], BEVAKA: ["BEVAKA", "#eab308", "#2a2205"],
    KOLLA_GRAF: ["KOLLA GRAF", "#38bdf8", "#082f49"], VANTA: ["VÄNTA", "#94a3b8", "#1e293b"],
    UNDVIK: ["UNDVIK", "#ef4444", "#2c0b0e"] };
  const fmt = n => n == null || Number.isNaN(n) ? "–" : Math.round(n).toLocaleString("sv-SE");
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // ---------- panel i shadow DOM (påverkar inte fut.gg:s stil)
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;z-index:2147483646;right:16px;bottom:16px";
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<style>
    *{box-sizing:border-box;font-family:-apple-system,Segoe UI,Roboto,sans-serif}
    .fab{width:52px;height:52px;border-radius:50%;border:1px solid #1f2833;background:#0b0f14;color:#22c55e;
      font-weight:800;cursor:pointer;box-shadow:0 6px 20px rgba(0,0,0,.5);font-size:14px}
    .panel{display:none;position:fixed;right:16px;bottom:80px;width:380px;max-height:78vh;overflow:auto;background:#0b0f14;
      color:#e6edf3;border:1px solid #1f2833;border-radius:14px;box-shadow:0 12px 40px rgba(0,0,0,.6);font-size:13px}
    .panel.open{display:block}
    .hd{display:flex;justify-content:space-between;align-items:center;padding:10px 12px;border-bottom:1px solid #1f2833;position:sticky;top:0;background:#0b0f14}
    .hd b{font-size:15px}.hd b span{color:#22c55e}
    .x{background:none;border:0;color:#8b98a5;font-size:18px;cursor:pointer}
    section{padding:10px 12px;border-bottom:1px solid #1f2833}
    h3{margin:0 0 8px;font-size:13px;color:#8b98a5;font-weight:600}
    .grid{display:grid;grid-template-columns:1fr 1fr;gap:3px 12px}
    .grid div{display:flex;justify-content:space-between;border-bottom:1px dashed #1f2833;padding:2px 0}
    .grid span:first-child{color:#8b98a5}.n{font-weight:700;font-variant-numeric:tabular-nums}
    .g{color:#22c55e}.badge{font-weight:800;font-size:11px;padding:3px 7px;border-radius:7px;white-space:nowrap}
    .warn{color:#eab308;font-size:12px;margin-top:6px}
    .muted{color:#8b98a5}
    .row{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid #121821}
    .row a{color:#e6edf3;text-decoration:none;font-weight:600}
    .row .p{font-size:12px;color:#8b98a5;font-variant-numeric:tabular-nums}
    .err{color:#fecaca}
  </style>
  <button class="fab" title="FUT EDGE">FE</button>
  <div class="panel"><div class="hd"><b>FUT <span>EDGE</span></b><button class="x">×</button></div>
    <section id="card" hidden></section><section id="cands"><h3>Kandidater</h3><div class="muted">Laddar…</div></section></div>`;
  document.documentElement.appendChild(host);
  const panel = root.querySelector(".panel");
  const toggle = (force) => { panel.classList.toggle("open", force); if (panel.classList.contains("open")) refresh(); };
  root.querySelector(".fab").onclick = () => toggle();
  root.querySelector(".x").onclick = () => toggle(false);
  chrome.runtime.onMessage.addListener(m => { if (m.type === "toggle") toggle(); });

  const badge = a => { const [t, c, b] = ACT[a] || [a, "#94a3b8", "#1e293b"]; return `<span class="badge" style="color:${c};background:${b}">${t}</span>`; };

  // ---------- läs fut.gg-sidan
  function section(title) {
    const h = [...document.querySelectorAll("h1,h2,h3,h4")].find(e => e.textContent.trim() === title);
    if (!h) return null;
    let box = h.parentElement;
    while (box && box.innerText.split("\n").filter(Boolean).length < 3 && box.parentElement) box = box.parentElement;
    return box;
  }
  function rowsOf(box) {
    const trs = [...box.querySelectorAll("tr")].map(tr => [...tr.children].map(td => td.innerText.trim()));
    if (trs.length) return trs;
    // ingen tabell: gruppera rader som börjar med en tidsangivelse
    const out = []; let cur = null;
    for (const line of box.innerText.split("\n").map(s => s.trim()).filter(Boolean)) {
      if (/ago|now|\bin \d+/i.test(line)) { cur = [line]; out.push(cur); } else if (cur) cur.push(line);
    }
    return out;
  }
  function readSales() {
    const box = section("Recent Sales"); if (!box) return null;
    const sales = [];
    for (const cells of rowsOf(box)) {
      const txt = cells.join(" | ");
      const ago = FE.parseAgo(cells.find(c => /ago|now/i.test(c)) || "");
      const type = /bid/i.test(txt) ? "Bid" : /buy/i.test(txt) ? "Buy Now" : null;
      const price = FE.parsePrice(cells[cells.length - 1]);
      if (ago != null && type && price) sales.push({ minutesAgo: ago, type, price });
    }
    return sales;
  }
  function readListings() {
    const box = section("Live Auctions"); if (!box) return [];
    return rowsOf(box).map(c => FE.parsePrice(c[c.length - 1])).filter(Boolean);
  }
  const itemId = () => (location.pathname.match(/\/players\/\d+-[^/]+\/27-(\d+)\//) || [])[1];

  // ---------- rendering
  let data = null;
  async function loadData() {
    const r = await chrome.runtime.sendMessage({ type: "getData" });
    if (r && r.data) data = r.data;
    return r;
  }

  function renderCard() {
    const el = root.querySelector("#card");
    const id = itemId();
    if (!id) { el.hidden = true; return; }
    el.hidden = false;
    const sales = readSales();
    const own = data && (data.candidates || []).find(c => String(c.id) === id);
    let html = `<h3>Detta kort: senaste försäljningar på sidan</h3>`;
    if (!sales || !sales.length) {
      html += `<div class="muted">Väntar på Recent Sales… Scrolla ned till Prices om inget händer.</div>`;
    } else {
      const a = FE.analyseSales(sales, readListings());
      html += a.sell ? `${a.action ? badge(a.action) + " " : ""}<span class="muted">${a.count} försäljningar, ${a.perHour}/h</span>
        <div class="grid" style="margin-top:8px">
          <div><span>Max köp</span><span class="n g">${fmt(a.buyMax)}</span></div>
          <div><span>Sälj</span><span class="n">${fmt(a.sell)}</span></div>
          <div><span>Snabbsälj</span><span class="n">${fmt(a.quickSell)}</span></div>
          <div><span>Lazy list</span><span class="n">${fmt(a.lazy)}</span></div>
          <div><span>Golv–tak</span><span class="n">${fmt(a.floor)}–${fmt(a.ceiling)}</span></div>
          <div><span>Break-even</span><span class="n">${fmt(a.breakEven)}</span></div>
          <div><span>Netto</span><span class="n g">+${fmt(a.net)}</span></div>
          <div><span>ROI</span><span class="n">${String(a.roi).replace(".", ",")} %</span></div>
          <div><span>Billigast listad</span><span class="n">${fmt(a.cheapestListing)}</span></div>
          <div><span>Listade under sälj</span><span class="n">${a.listingsUnderSell ?? "–"}</span></div>
        </div>` : "";
      html += a.warnings.map(w => `<div class="warn">! ${esc(w)}</div>`).join("");
      html += `<div class="muted" style="margin-top:6px">Kolla själv att grafen inte bara stigit innan fallet (spik).</div>`;
    }
    if (own) {
      html += `<h3 style="margin-top:12px">Egen ${fmt(own.history_hours)} h-historik</h3>${badge(own.action)}
        <div class="grid" style="margin-top:8px">
          <div><span>Max köp</span><span class="n g">${fmt(own.buy_max)}</span></div>
          <div><span>Sälj</span><span class="n">${fmt(own.sell)}</span></div>
          <div><span>6h</span><span class="n">${own.mom6h.toFixed(1).replace(".", ",")} %</span></div>
          <div><span>Netto</span><span class="n g">+${fmt(own.net)}</span></div></div>`;
    }
    el.innerHTML = html;
  }

  async function renderCands() {
    const el = root.querySelector("#cands");
    const r = await loadData();
    if (!data) { el.innerHTML = `<h3>Kandidater</h3><div class="err">${esc(r && r.error || "Ingen data")}</div>`; return; }
    const { budget } = await chrome.storage.sync.get({ budget: 0 });
    const max = budget ? budget / 5 : Infinity;
    const list = (data.candidates || []).filter(c => c.price <= max && !c.flags.includes("TOTW") && c.action !== "UNDVIK").slice(0, 20);
    const age = data.last_snapshot ? Math.round((Date.now() / 1000 - data.last_snapshot) / 60) : null;
    el.innerHTML = `<h3>Kandidater (6h-fall) · data ${age == null ? "saknas" : age + " min"} · historik ${fmt(data.history_hours)} h</h3>` +
      (list.length ? list.map(c => `<div class="row"><div><a href="${esc(c.url)}#prices">${esc(c.name)} ${esc(c.rating)}</a>
        <div class="p">${fmt(c.price)} · ${c.mom6h.toFixed(1).replace(".", ",")} % · köp ≤ ${fmt(c.buy_max)} · sälj ${fmt(c.sell)}</div></div>${badge(c.action)}</div>`).join("")
        : `<div class="muted">Inga kort matchar just nu.</div>`);
  }

  async function refresh() { await renderCands(); renderCard(); }

  // fut.gg byter sida utan omladdning: följ adressen och läs om när försäljningar laddats
  let lastPath = location.pathname;
  setInterval(() => {
    if (location.pathname !== lastPath) { lastPath = location.pathname; if (panel.classList.contains("open")) refresh(); }
    else if (panel.classList.contains("open") && itemId()) renderCard();
  }, 2000);
})();
