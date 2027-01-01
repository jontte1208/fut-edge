// Dina sidor: My Portfolio, Watchlist, Paper Trading, Popular och Settings. Resultaten räknas i lib.js. ctx = det gemensamma i dashboard.js.
(function (root) {
  "use strict";
  root.RadarMine = ctx => {
    const { S, R, UI, Store, $, esc, fmt, pct, signed, now, save, render, banners, help, who, px, tag, stat, panel, kpi, sigTag, regime, rowFor, nameOf, cardOf, currentPrice, STRAT, fetchData, stPrice } = ctx;
    const all = (q, fn) => document.querySelectorAll(q).forEach(fn);
    const HOUR = 3600000, ACT = '<th><span class="sr">Action</span></th>';
    const ext = (url, text) => `<a href="${esc(url)}" target="_blank" rel="noopener">${text}</a>`;
    const option = (v, text, cur) => `<option value="${esc(v)}"${String(cur) === String(v) ? " selected" : ""}>${esc(text)}</option>`;
    const tbl = (head, rows) => `<div class="tw"><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
    const count = n => `<span class="n">${fmt(n)}</span>`;
    const held = h => (h >= 48 ? `${(h / 24).toFixed(1)} days` : `${h.toFixed(1)} h`);
    const when = ts => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(ts);
    const minAgo = ts => Math.round((now() - ts) / 60000);

    // ---------------------------------------------------------- portfölj
    const CLOSED_ROWS = 100;
    function openTable(open) {
      const row = p => {
        const card = cardOf(p.eaId), c = currentPrice(p.eaId), u = c ? (c - R.tax(c) - p.buyPrice) * p.qty : null;
        const ps = R.positionStatus(p, card, S.data ? S.data.events : [], regime().state, now()) || { level: "HOLD", reasons: [] };
        return `<tr${card ? ` data-id="${card.id}"` : ""}>${who(card, p.name, `${esc(STRAT[p.strategy] || p.strategy || "")}${p.qty > 1 ? ` · ${p.qty} cards` : ""} · held ${held((now() - p.buyTs) / HOUR)}`, p.rating)}
          <td class="l full wrap">${ps.level === "SELL" ? tag("SELL", "sell") : ps.level === "WARNING" ? tag("CHECK", "warn") : tag("HOLD", "wait")}<small>${esc(UI.nums(ps.reasons.join(" · ")))}</small></td>
          <td>${fmt(p.buyPrice)}</td><td>${fmt(c)}</td><td>${px(p.targetSell, ps.level === "HOLD" ? "lst" : "")}</td><td>${u == null ? "–" : signed(u)}</td>
          <td class="act"><button class="btn buy" type="button" data-sold="${esc(p.id)}">Log sale</button><button class="ib" type="button" data-del="${esc(p.id)}" aria-label="Remove ${esc(p.name)}" data-tip="Remove the buy">${UI.icon("trash")}</button></td></tr>`;
      };
      return tbl(`<th class="l">Player</th><th class="l">Status</th><th>Bought for</th><th>Price now</th><th>Listed at</th><th>Unrealized</th>${ACT}`, open.map(row).join(""));
    }
    function closedTable(closed) {
      return tbl('<th class="l">Player</th><th>Bought for</th><th>Sold for</th><th>Net</th><th>ROI</th><th class="hide-m">Held</th><th class="hide-m">Sold</th>',
        closed.slice(0, CLOSED_ROWS).map(p => { const n = R.tradeNet(p), card = cardOf(p.eaId); return `<tr${card ? ` data-id="${card.id}"` : ""}>${who(card, p.name, `${esc(STRAT[p.strategy] || p.strategy || "")}${p.qty > 1 ? ` · ${p.qty} cards` : ""}`, p.rating)}
          <td>${fmt(p.buyPrice)}</td><td>${fmt(p.sellPrice)}</td><td>${signed(n)}</td><td>${(n / (p.buyPrice * p.qty) * 100).toFixed(1)}%</td><td class="hide-m">${held((p.sellTs - p.buyTs) / HOUR)}</td><td class="hide-m mut">${when(p.sellTs)}</td></tr>`; }).join(""))
        + (closed.length > CLOSED_ROWS ? `<p class="foot">The ${CLOSED_ROWS} latest of ${fmt(closed.length)}. Export to see all.</p>` : "");
    }
    function viewPortfolio() {
      const st = R.stats(S.positions, currentPrice, now()), open = S.positions.filter(p => !p.sellPrice), closed = S.positions.filter(p => p.sellPrice).sort((a, b) => b.sellTs - a.sellTs);
      const group = (title, list) => `<div><h3>${title}</h3>${(list || []).slice(0, 8).map(g => `<div class="kv"><span>${esc(STRAT[g.key] || g.key)}</span><span>${g.n} sold, ${Math.round(g.wins / g.n * 100)}% won, ${signed(g.net)}</span></div>`).join("")}</div>`;
      const strategies = [["safe", "Safe flip"], ["slow", "Slow flip"], ["rebound", "Rebound"], ["egen", "Custom"]].map(([v, t]) => option(v, t)).join("");
      return `<div class="stats">${stat("profit", "Realized profit", signed(st.realized), `${signed(st.week)} in the last 7 days`)}${stat("box", "Unrealized", signed(st.unrealized), "if you sold at the lowest price now")}
          ${stat("check", "Win rate", st.winRate != null ? st.winRate + "%" : "–", `${st.closed} sold`)}${stat("week", "Average ROI", st.avgRoi != null ? st.avgRoi + "%" : "–", "per trade, after tax")}</div>`
        + panel(`Open positions ${count(open.length)}`, "Cards you have bought but not sold", open.length ? openTable(open) : UI.empty("portfolio", "No open positions", "Press Bought on a card in a buy list, or add a buy below."))
        + `<div class="duo">${ctx.home.profitCard()}${panel("Add a buy", "For cards you bought without the radar", `<form class="in" id="m-form"><div class="form"><label>Player<input id="m-name" name="player" autocomplete="off"></label><label>Card id (optional)<input id="m-id" name="card" type="number" inputmode="numeric"></label>
          <label>Quantity<input id="m-q" name="qty" type="number" inputmode="numeric" min="1" value="1"></label><label>Buy price<input id="m-p" name="buy" type="number" inputmode="numeric" min="150" required></label><label>Strategy<select id="m-s" name="strategy">${strategies}</select></label>
          <button class="btn pri" id="m-ok" type="submit">Add buy</button></div></form>`)}</div>`
        + (st.closed ? panel("How your trading is going", "", `<div class="in"><div class="kpis">${kpi("Average hold time", st.avgHoldH != null ? held(st.avgHoldH) : "–")}${kpi("Profit per hour held", fmt(st.profitPerHour))}${kpi("Profit per million invested", fmt(st.perMillion))}${kpi("Biggest drop in profit", fmt(st.maxDrawdown))}</div>
          ${st.suggestions && st.suggestions.length ? `<ul class="why">${st.suggestions.map(s => `<li>${esc(s.replace(/^(The strategy )?(safe|slow|rebound|idea|pass|egen)\b/, (_, a, k) => (a || "") + STRAT[k]))}</li>`).join("")}</ul>` : ""}<div class="tri">${group("By strategy", st.byStrategy)}${group("By price range", st.byRange)}${group("By player", st.byPlayer)}</div></div>`) : "")
        + panel(`Closed trades ${count(closed.length)}`, "Everything is saved only in this browser. Export to move between computer and mobile", closed.length ? closedTable(closed) : UI.empty("inbox", "No sales logged yet", "Press Log sale when a card sells."),
          `<button class="btn sm" type="button" id="exp">${UI.icon("download")}Export</button><button class="btn sm" type="button" id="imp-open">${UI.icon("upload")}Import</button><input id="imp" type="file" accept="application/json" aria-label="Import file" hidden>`);
    }
    // Talen i en importerad fil ska vara tal.
    const NUMBERS = ["qty", "buyPrice", "targetSell", "sellPrice", "buyTs", "sellTs", "exitPrice", "rating", "holdH"];
    const cleanPosition = p => NUMBERS.reduce((out, k) => (out[k] == null ? out : { ...out, [k]: Number(out[k]) || null }), { ...p });
    async function importFile(file) {
      try {
        const j = JSON.parse(await file.text());
        if (!j || typeof j !== "object" || (j.positions && !Array.isArray(j.positions)) || (j.watchlist && !Array.isArray(j.watchlist))) throw new Error("it is not a backup from the radar");
        const n = (j.positions || []).length, ok = await UI.ask({ title: "Import this file?", text: `It has ${n} trades. Your ${S.positions.length} trades, watchlist and settings in this browser are replaced.`, ok: "Import", danger: true });
        if (!ok) return;
        if (j.positions) { S.positions = j.positions.map(cleanPosition); await save("positions", S.positions); }
        if (j.watchlist) { S.watchlist = j.watchlist; await save("watchlist", j.watchlist); }
        if (j.settings) { S.settings = R.withDefaults(j.settings); await save("settings", j.settings); }
        render(); UI.toast("Import done");
      } catch (e) { UI.toast(`Could not read the file: ${e.message}`, { kind: "err" }); }
    }
    function bindPortfolio() {
      ctx.home.bindProfit(); ctx.bindPositions();
      $("#m-form").onsubmit = async e => {
        e.preventDefault();
        const id = +$("#m-id").value || null, c = id ? cardOf(id) : null, price = +$("#m-p").value;
        if (!price) return $("#m-p").focus();
        if (!c && !$("#m-name").value.trim()) { $("#m-name").focus(); return UI.toast("Enter a player name or the id of a tracked card.", { kind: "err" }); }
        await ctx.addPosition({ id: "p" + now(), eaId: id, name: $("#m-name").value.trim() || (c ? nameOf(c) : "Unknown card"), ...(c ? { rating: c.rating } : {}), group: c ? c.group : null, strategy: $("#m-s").value, qty: Math.max(1, +$("#m-q").value || 1), buyPrice: price, buyTs: now() });
        render();
      };
      $("#exp").onclick = () => {
        const a = document.createElement("a"), url = URL.createObjectURL(new Blob([JSON.stringify({ positions: S.positions, watchlist: S.watchlist, settings: S.settings }, null, 1)], { type: "application/json" }));
        a.href = url; a.download = "fc27-radar-backup.json"; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      };
      const file = $("#imp");
      $("#imp-open").onclick = () => file.click();
      file.onchange = () => file.files[0] && importFile(file.files[0]);
    }

    // ---------------------------------------------------------- bevakning
    // Import från skärmdump: läses lokalt med Tesseract (OCR), inget skickas iväg.
    function shotRows(rows) {
      const line = (r, i) => {
        const c = r.pick, k = R.snipeCalc(c.price, c, { ...S.settings, bidSellMode: "markup" }), ch = c.ch || {}, inW = S.watchlist.some(w => String(w.eaId) === String(c.id));
        const warn = [r.rating && c.rating !== r.rating && `no ${r.rating}-rated version found, check the version`, c.in_packs && "in packs right now", ((ch["6h"] ?? 0) <= -5 || (ch["1h"] ?? 0) < -2) && "falling", (ch["1h"] ?? 0) >= 10 && "spiking"].filter(Boolean);
        return `<tr><td class="l"><input type="checkbox" data-shot="${i}" aria-label="Watch ${esc(nameOf(c))}"${r.on !== false && !inW ? " checked" : ""}${inW ? " disabled" : ""}></td>${who(c, nameOf(c), `found as “${esc(r.text)}”${r.rating ? ` (${esc(r.rating)})` : ""}`)}
          <td class="l full"><select data-ver="${i}" aria-label="Version">${r.versions.map(v => option(v.id, `${v.rating || ""} ${v.rarity || ""}, ${fmt(v.price)}`, c.id)).join("")}</select></td><td>${fmt(c.price)}</td><td>${px(k && k.maxSnipe, "buyp")}</td><td>${px(k && k.maxBid)}</td><td>${px(k && k.sell, "lst")}</td><td class="pos">${k ? fmt(k.net) : "–"}</td>
          <td class="l full wrap">${inW ? '<span class="mut">already watched</span>' : warn.length ? `<span class="warn">${esc(warn.join(" · "))}</span>` : '<span class="pos">OK</span>'}</td></tr>`;
      };
      return tbl('<th><span class="sr">Watch</span></th><th class="l">Player</th><th class="l">Version</th><th>Price now</th><th>Snipe ≤</th><th>Max bid</th><th>List at</th><th>Net</th><th class="l">Status</th>', rows.map(line).join(""))
        + '<div class="in pad"><button class="btn pri" type="button" id="shot-add">Watch selected</button> <span class="note">The target price is Snipe ≤.</span></div>';
    }
    function shotHtml() {
      const sub = "Paste an image with Ctrl+V. The names are read on your computer, nothing is sent";
      if (!Store.inExtension) return "";
      const st = S.shot || {}, body = st.busy ? `<div class="in note" role="status">${esc(st.busy)}</div>` : st.err ? `<div class="in neg" role="alert">${esc(st.err)}</div>` : !st.rows ? "" : st.rows.length ? shotRows(st.rows) : UI.empty("image", "No tracked players found in the image", "A clearer image or larger text helps.");
      return panel("Import from screenshot", sub, body, `<button class="btn sm" type="button" id="shot-open">${UI.icon("image")}Choose image</button><input type="file" id="shot-file" accept="image/*" aria-label="Screenshot" hidden>`);
    }
    let ocrLib = null;
    function loadOcr() {
      if (ocrLib) return ocrLib;
      ocrLib = new Promise((res, rej) => {
        const sc = document.createElement("script");
        sc.src = "vendor/tesseract.min.js";
        sc.onload = () => res(window.Tesseract);
        sc.onerror = () => { ocrLib = null; rej(new Error("Could not load the image reader (vendor/tesseract.min.js missing?).")); };
        document.head.appendChild(sc);
      });
      return ocrLib;
    }
    async function readShot(blob) {
      S.shot = { busy: "Reading the image… The first time takes a few seconds." }; render();
      try {
        const T = await loadOcr(), base = new URL("vendor/", location.href).href;
        let fail;
        const failed = new Promise((_, rej) => { fail = rej; setTimeout(() => rej(new Error("took too long")), 90000); });
        const w = await Promise.race([T.createWorker("eng", 1, { workerPath: base + "worker.min.js", corePath: base + "core", langPath: base + "lang",
          gzip: true, workerBlobURL: false, cacheMethod: "none", errorHandler: e => fail(new Error(String(e))) }), failed]);
        const r = await Promise.race([w.recognize(blob), failed]).finally(() => w.terminate());
        S.shot = { rows: R.findNamesInText(r.data.text, S.data ? S.data.cards : [], c => nameOf(c)), text: r.data.text };
      } catch (e) { S.shot = { err: "Could not read the image: " + (e.message || e) }; }
      render();
    }
    async function addShot() {
      const chosen = S.shot.rows.filter(r => r.on !== false && !S.watchlist.some(w => String(w.eaId) === String(r.pick.id)));
      const added = chosen.map(r => { const k = R.snipeCalc(r.pick.price, r.pick, { ...S.settings, bidSellMode: "markup" }); return { eaId: r.pick.id, name: `${nameOf(r.pick)} ${r.pick.rating || ""}`.trim(), target: k ? k.maxSnipe : null, added: now() }; });
      S.watchlist = [...S.watchlist, ...added.filter((a, i) => added.findIndex(b => b.eaId === a.eaId) === i)];
      await save("watchlist", S.watchlist);
      S.shot = null; render(); UI.toast(`${R.cardCount(added.length)} added to the watchlist`);
    }
    document.addEventListener("paste", e => {
      if (ctx.tab() !== "watch" || !Store.inExtension) return;
      const it = [...(e.clipboardData ? e.clipboardData.items : [])].find(x => x.type.startsWith("image/"));
      if (it) { e.preventDefault(); readShot(it.getAsFile()); }
    });
    function viewWatch() {
      const reg = regime(), rows = S.watchlist.map((w, i) => ({ w, i, c: cardOf(w.eaId) })), hits = rows.filter(x => x.c && x.w.target && x.c.price <= x.w.target).length;
      const line = ({ w, i, c }) => {
        const r = c ? rowFor(c, reg) : null, off = c && w.target ? (c.price - w.target) / w.target * 100 : null, label = c ? w.name.replace(new RegExp(` ${c.rating}$`), "") : w.name;
        return `<tr${c ? ` data-id="${c.id}"` : ""}>${who(c, label, c ? esc(c.rarity || "") : "no longer tracked")}<td class="l">${off == null ? tag("NO TARGET", "wait") : off <= 0 ? tag("AT TARGET", "buy") : tag("WAIT", "wait")}</td>
          <td${c ? ` data-price="${c.id}"` : ""}>${c ? fmt(c.price) : "–"}</td><td><input data-target="${i}" name="target-${i}" type="number" inputmode="numeric" aria-label="Target price for ${esc(w.name)}" value="${w.target || ""}" class="cell"></td>
          <td>${off == null ? "–" : off <= 0 ? '<span class="pos">reached</span>' : `${off.toFixed(1)}% above`}</td><td class="hide-m">${r ? stPrice(r.st, "max_buy", "buyp") : "–"}</td><td class="hide-m">${r ? stPrice(r.st, "sell", "lst") : "–"}</td><td class="l hide-m">${r ? sigTag(r.st.signal) : "–"}</td>
          <td class="act"><button class="btn" type="button" data-rm="${i}">Remove</button></td></tr>`;
      };
      return banners() + panel(`Watched cards ${count(rows.length)}`, rows.length ? `${hits ? `<b class="pos">${hits}</b> at or below your target. ` : ""}${Store.inExtension ? "You get a notification when a price reaches your target" : "Notifications are sent by the extension on the computer"}` : "",
        rows.length ? tbl(`<th class="l">Player</th><th class="l">Status</th><th>Price now</th><th>Your target</th><th>To target</th><th class="hide-m">Max buy</th><th class="hide-m">Sell</th><th class="l hide-m">Signal</th>${ACT}`, rows.map(line).join(""))
          : UI.empty("watch", "No watched cards yet", "Press the star on a card in All Cards, and it shows up here with a target price.", '<a class="btn" href="#radar">Open All Cards</a>')) + shotHtml();
    }
    function bindWatch() {
      const setList = async list => { S.watchlist = list; await save("watchlist", list); render(); };
      all("[data-target]", el => el.onchange = () => setList(S.watchlist.map((w, i) => (i === +el.dataset.target ? { ...w, target: +el.value || null } : w))));
      all("[data-rm]", el => el.onclick = async () => {
        const before = S.watchlist, gone = before[+el.dataset.rm];
        await setList(before.filter(w => w !== gone));
        UI.toast(`${gone.name} removed from the watchlist`, { label: "Undo", onAction: () => ctx.rewatch(gone, +el.dataset.rm) });
      });
      const f = $("#shot-file"), add = $("#shot-add");
      if (!f) return;
      $("#shot-open").onclick = () => f.click();
      f.onchange = () => f.files[0] && readShot(f.files[0]);
      const edit = (i, fields) => { S.shot = { ...S.shot, rows: S.shot.rows.map((r, j) => (j === i ? { ...r, ...fields } : r)) }; };
      all("[data-ver]", el => el.onchange = () => { const i = +el.dataset.ver, r = S.shot.rows[i]; edit(i, { pick: r.versions.find(v => String(v.id) === el.value) || r.pick }); render(); });
      all("[data-shot]", el => el.onchange = () => edit(+el.dataset.shot, { on: el.checked }));
      if (add) add.onclick = addShot;
    }

    // ---------------------------------------------------------- paper trading
    // Statusarna som insamlaren sparar i paper.json.
    const STATUS = { VINST: ["WIN", "buy"], "FÖRLUST": ["LOSS", "risk"], "UTGÅNGEN": ["EXPIRED", "wait"], "INGEN DATA": ["NO DATA", "wait"] };
    async function viewPaper() {
      if (!S.paper) { try { S.paper = await fetchData("paper.json"); } catch (e) { return `<div class="card">${UI.empty("stop", "Could not load the results", esc(e.message))}</div>`; } }
      if (S.bt === undefined) { try { S.bt = await fetchData("backtest.json"); } catch (e) { S.bt = null; } }
      const paper = S.paper || {}, s = paper.summary || {}, trades = (paper.trades || []).slice().reverse(), bt = S.bt, dt = ts => when(ts * 1000);
      const back = !bt ? UI.empty("paper", "No test has run yet", "It runs every 6 hours.") : bt.status === "not enough history" ? UI.empty("clock", "Too little history", `${bt.hours} h of at least ${bt.needed_hours} h. Results are shown when there is enough data.`)
        : `<div class="in"><div class="kpis">${kpi("Trades", bt.summary.total)}${kpi("Win rate", bt.summary.win_rate != null ? bt.summary.win_rate + "%" : "–")}${kpi("Average net", fmt(bt.summary.avg_net))}${kpi("Total net", signed(bt.summary.sum_net))}${kpi("Open at the end", bt.summary.open)}</div><ul class="why">${(bt.caveats || []).map(c => `<li>${esc(c)}</li>`).join("")}</ul></div>`;
      const row = x => { const [text, cls] = STATUS[x.status] || [x.status, "wait"], c = cardOf(x.id); return `<tr${c ? ` data-id="${c.id}"` : ""}>${who(c, x.name || "#" + x.id, `${STRAT[x.strategy] || ""} · ${dt(x.ts)}`)}<td class="l">${tag(esc(text), cls)}</td><td>${fmt(x.buy)}</td><td>${fmt(x.sell)}</td><td class="hide-m">${fmt(x.exit)}</td><td>${x.net != null ? signed(x.net) : "–"}</td></tr>`; };
      return `<div class="stats">${stat("bell", "Signals", fmt(s.total || 0), `${s.open || 0} open`)}${stat("check", "Win rate", s.win_rate != null ? s.win_rate + "%" : "–", `${fmt(s.closed || 0)} closed`)}${stat("profit", "Average net", s.avg_net != null ? signed(s.avg_net) : "–", s.avg_roi != null ? `${s.avg_roi}% ROI` : "")}${stat("coins", "Total net", s.sum_net != null ? signed(s.sum_net) : "–", s.median_hours != null ? `median time ${s.median_hours} h` : "")}</div>
        <section class="card"><p>No real coins. Every buy signal at or below max buy is logged automatically, then followed in the price data.</p>${help("paper", '<div class="note">WIN = the lowest price reached the sell price (your listing is not guaranteed to sell). LOSS = the exit level was reached first. EXPIRED = 72 h without a hit, valued at the latest price. Snipe signals are not included.</div>')}</section>
        <div class="duo">${panel("Backtest on own history", bt && bt.from ? `${dt(bt.from)} to ${dt(bt.to)}` : "", back)}${s.by_strategy ? panel("By strategy", "Closed signals", `<div class="in">${Object.entries(s.by_strategy).map(([key, v]) => `<div class="kv"><span>${STRAT[key] || esc(key)}</span><span>${v.n} closed, ${Math.round(v.wins / v.n * 100)}% won, ${signed(v.net)}</span></div>`).join("")}</div>`) : ""}</div>`
        + panel(`Signals ${count(trades.length)}`, trades.length > 100 ? "The 100 latest" : "", trades.length ? tbl('<th class="l">Player</th><th class="l">Result</th><th>Buy</th><th>Sell</th><th class="hide-m">Exit</th><th>Net</th>', trades.slice(0, 100).map(row).join("")) : UI.empty("paper", "No signals logged yet"));
    }

    // ---------------------------------------------------------- populärt
    function viewPopular() {
      const reg = regime(), p = S.pop, m = S.market, open = (url, text) => (Store.inExtension ? `<a class="btn" href="${url}" target="_blank" rel="noopener">${text} ${UI.icon("external")}</a>` : "");
      const from = Store.inExtension ? "Open the page once, and the extension reads it." : "FUTBIN is read by the Chrome extension on the computer. The mobile page does not have it.";
      const isOld = p && (now() - p.ts) / HOUR > S.settings.popularMaxAgeH;
      const row = it => { const c = cardOf(it.eaId), r = c ? rowFor(c, reg) : null; return `<tr${c ? ` data-id="${c.id}"` : ""}>${who(c, it.name, `#${it.rank} · ${esc(it.version || "")} · ${ext(it.url, "FUTBIN")}`, it.rating)}<td class="l">${r ? sigTag(r.st.signal) : `<span class="mut">${it.eaId ? "no history" : "not matched"}</span>`}</td>
        <td>${fmt(it.price)}</td><td>${c ? fmt(c.price) : "–"}</td><td>${r ? stPrice(r.st, "max_buy", "buyp") : "–"}</td><td>${r ? stPrice(r.st, "sell", "lst") : "–"}</td><td class="hide-m">${r ? fmt(r.st.net) : "–"}</td><td class="hide-m">${r ? r.st.score : "–"}</td></tr>`; };
      const mover = it => { const c = cardOf(it.eaId); return `<tr${c ? ` data-id="${c.id}"` : ""}>${who(c, it.name, ext(it.url, "FUTBIN"), it.rating)}<td>${fmt(it.price)}</td><td>${pct(it.pct)}</td><td class="l">${c ? sigTag(rowFor(c, reg).st.signal) : "–"}</td></tr>`; };
      const movers = (title, list) => panel(title, "FUTBIN Market", list && list.length ? tbl('<th class="l">Player</th><th>Price</th><th>Change</th><th class="l">Signal</th>', list.slice(0, 15).map(mover).join("")) : UI.empty("inbox", "Empty list"));
      return banners() + (m ? `<div class="kpis">${m.indices.map(i => kpi(esc(i.name), i.last, pct(i.change, 2))).join("")}</div>` : "")
        + panel("FUTBIN Popular", p ? `Read ${minAgo(p.ts)} min ago. Popularity is 20% of the score in All Cards` : "What others are buying", (isOld ? `<p class="foot warn">The list is more than ${S.settings.popularMaxAgeH} h old and is not used in the score. Open FUTBIN Popular again.</p>` : "")
          + (p ? tbl('<th class="l">Player</th><th class="l">Signal</th><th>FUTBIN price</th><th>Radar price</th><th>Max buy</th><th>Sell</th><th class="hide-m">Net</th><th class="hide-m">Score</th>', p.items.map(row).join("")) : UI.empty("popular", "The list is not loaded", from, open("https://www.futbin.com/27/popular", "Open FUTBIN Popular"))))
        + (m ? `<div class="duo">${movers("Top gainers", m.gainers)}${movers("Top losers", m.losers)}</div><p class="foot">FUTBIN Market read ${minAgo(m.ts)} min ago. The radar’s own market status is in Market Overview.</p>` : panel("FUTBIN Market", "FUTBIN’s own index, used in the market status", UI.empty("market", "The index is not loaded", from, open("https://www.futbin.com/market", "Open FUTBIN Market"))));
    }

    // ---------------------------------------------------------- inställningar
    const FORM = [
      ["Budget", "How many coins the radar plans with", [["budget", "Budget (coins)"], ["reservePct", "Reserve that is never invested (%)"], ["maxPlayerPct", "Max per player, BUY (%)"], ["maxPlayerPctStrong", "Max per player, STRONG BUY (%)"], ["maxTypePct", "Max per card type (%)"]]],
      ["Min profit", "Max buy, net and signal follow these right away", [["safeMinNet", "Safe flip: min net"], ["safeMinRoi", "Safe flip: min ROI (%)"], ["slowMinNet", "Slow flip: min net"], ["slowMinRoi", "Slow flip: min ROI (%)"], ["reboundMinNet", "Rebound: min net"], ["reboundMinRoi", "Rebound: min ROI (%)"], ["bidMinNet", "Buy lists: min net per card"]]],
      ["Bid list", "", [["bidMinPrice", "Min price"], ["bidMaxPrice", "Max price"], ["bidMinRoi", "Min ROI (%)"], ["bidMinLiq", "Min activity (0–1)"], ["bidMaxUnder", "Max % below today’s price"]]],
      ["Data", "", [["staleMinutes", "Data counts as old after (min)"], ["popularMaxAgeH", "FUTBIN Popular valid for (h)"], ["indexMaxAgeH", "FUTBIN index valid for (h)"]]],
    ];
    const BOOL = ["notify", "bidSkipTotw", "positionAlerts", "planAlerts", "ideaNotify"];
    const pick = (k, label, opts) => `<label>${label}<select data-s="${k}" name="${k}">${opts.map(([v, t]) => option(v, t, S.settings[k])).join("")}</select></label>`;
    const yesNo = (k, label) => `<label class="chk"><input type="checkbox" data-s="${k}" name="${k}"${S.settings[k] === false || (k !== "ideaNotify" && !S.settings[k]) ? "" : " checked"}>${label}</label>`;
    async function viewSettings() {
      const s = S.settings, number = ([k, l]) => `<label>${l}<input data-s="${k}" name="${k}" type="number" inputmode="decimal" autocomplete="off" step="any" value="${esc(s[k])}"></label>`;
      const part = ([title, sub, fields]) => panel(title, sub, `<div class="in"><div class="set">${fields.map(number).join("")}${title === "Bid list" ? pick("bidSellMode", "Sell price", [["median", "Where the card sells (24h median)"], ["markup", "Market price plus markup"]]) + yesNo("bidSkipTotw", "Skip cards that are in packs") : ""}</div></div>`,
        title === "Bid list" ? '<button class="btn sm" type="button" id="s-bidpreset" data-tip="5,000–65,000 coins, at least 1,000 net and 5% ROI, activity at least 0.5, at most 10% below the price, no cards in packs">Use recommended</button>' : "");
      const notif = panel("Notifications", Store.inExtension ? "Prices are checked every minute. At most 3 of each kind per 5 minutes" : "Only sent by the extension on the computer", `<div class="in"><div class="checks">${yesNo("notify", "Notifications on")}${yesNo("ideaNotify", "A card to buy")}${yesNo("positionAlerts", "Time to lower or sell a card")}${yesNo("planAlerts", "Reminders from the daily plan")}</div><div class="set">${pick("notifyMin", "Lowest signal", [["STRONG BUY", "STRONG BUY"], ["BUY", "BUY"]])}</div></div>`);
      let link = "";
      if (Store.inExtension) {
        const g = await chrome.storage.sync.get({ ghToken: "", repo: "jontte1208/fut-edge" });
        link = panel("Connection", "Works without a token. A token is only needed for Scan now, and is saved only in your Chrome", `<div class="in"><div class="set"><label>GitHub repo<input id="g-repo" name="repo" autocomplete="off" spellcheck="false" value="${esc(g.repo)}"></label><label>GitHub token (optional)<input id="g-token" name="gh-token" type="password" autocomplete="off" spellcheck="false" placeholder="Actions: Read and write…" value="${esc(g.ghToken)}"></label></div></div>`);
      }
      return `<form id="s-form">${part(FORM[0])}${part(FORM[1])}${notif}${part(FORM[2])}${part(FORM[3])}${link}<div class="savebar"><button class="btn pri" id="s-save" type="submit">Save settings</button><button class="btn" id="s-reset" type="button">Restore defaults</button></div></form>`;
    }
    function bindSettings() {
      $("#s-form").onsubmit = async e => {
        e.preventDefault();
        const fields = {};
        all("[data-s]", el => { const k = el.dataset.s; fields[k] = BOOL.includes(k) ? el.checked : k === "notifyMin" || k === "bidSellMode" ? el.value : +el.value; });
        S.settings = R.withDefaults({ ...S.settings, ...fields }); await save("settings", S.settings);
        if (Store.inExtension) await chrome.storage.sync.set({ repo: $("#g-repo").value.trim() || "jontte1208/fut-edge", ghToken: $("#g-token").value.trim() });
        UI.toast("Settings saved"); ctx.load(true);
      };
      $("#s-reset").onclick = async () => {
        if (!await UI.ask({ title: "Restore all settings?", text: "Budget, min profit, bid list and notifications go back to the defaults. Your trades are kept.", ok: "Restore", danger: true })) return;
        S.settings = R.withDefaults({}); await save("settings", {}); render(); UI.toast("Defaults restored");
      };
      $("#s-bidpreset").onclick = () => {
        all("[data-s]", el => { const v = R.BID_PRESET[el.dataset.s]; if (v === undefined) return; if (el.type === "checkbox") el.checked = v; else el.value = v; });
        UI.toast("Recommended values filled in. Press Save settings to use them.", { kind: "info" });
      };
    }
    return { pages: { portfolio: [viewPortfolio, bindPortfolio], watch: [viewWatch, bindWatch], paper: [viewPaper], popular: [viewPopular], settings: [viewSettings, bindSettings] } };
  };
})(typeof self !== "undefined" ? self : this);
