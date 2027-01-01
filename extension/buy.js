// Köpsidorna: Trading Session, Buy Ideas, Lazy Trading, Expensive Cards, Snipe Filters, Fodder och Bid List.
// Listorna och priserna kommer från lib.js och methods.js. ctx = det gemensamma i dashboard.js.
(function (root) {
  "use strict";
  root.RadarBuy = ctx => {
    const { S, R, M, UI, Store, $, esc, fmt, pct, signed, now, save, render, renderCalm, banners, help, who, px, tag, stat, statusTag, panel, kpi, regime, stale, nameOf, rar, popName, fbSalesUrl, pages, cardOf, ideaOpts, PASS_PAUSED, METHOD_PAUSED } = ctx;
    const all = (q, fn) => document.querySelectorAll(q).forEach(fn);
    const ext = (url, text) => `<a href="${esc(url)}" target="_blank" rel="noopener">${text}</a>`;
    const cardLink = c => (c.url ? ` · ${ext(c.url, "FUT.GG")}` : "");
    const setF = fields => { S.f = { ...S.f, ...fields }; save("filters", S.f); render(); };
    const setS = async fields => { S.settings = { ...S.settings, ...fields }; await save("settings", S.settings); render(); };
    const tbl = (head, rows, cls = "") => `<div class="tw ${cls}"><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
    // En köptabell med samma rader till kortets sida, se showRows i dashboard.js.
    const listed = (list, from, rows, html) => { ctx.showRows(list, rows.map(r => ({ notes: buyNotes(r), ...r, from }))); return html.replace('<div class="tw', `<div data-list="${list}" class="tw`); };
    const ACT = '<th><span class="sr">Action</span></th>';
    const paused = text => UI.empty("stop", "Buying is paused", esc(text));
    const nothing = (title = "No card fits right now", text = "The list updates every minute.") => UI.empty("inbox", title, text);
    const count = n => `<span class="n">${R.cardCount(n)}</span>`;
    const option = (v, text, cur) => `<option value="${esc(v)}"${String(cur) === String(v) ? " selected" : ""}>${esc(text)}</option>`;
    const hoursText = h => { const m = Math.round(h * 60); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`; };

    // ---------------------------------------------------------- köplistan i Session, Lazy och Expensive
    // Hur ofta kortet faktiskt säljs för listpriset eller mer. Bara när du öppnat kortet på FUTBIN eller FUT.GG.
    // Ett billigt kort visar antal och tid: sidan täcker ofta bara någon minut, så ett tal per timme lovar för mycket.
    const soldNote = r => (r.soldCount ? `<small class="pos">${r.soldCount} sold in ${M.soldTime(r.soldMin)}</small>` : r.listSold === null ? (Store.inExtension ? "<small>open FUTBIN</small>" : "")
      : `<small class="${r.listSold >= 3 ? "pos" : r.listSold >= 1 ? "" : "neg"}">${Math.round(r.listSold)} sold/h</small>${r.listShare === null ? "" : `<small>${Math.round(r.listShare * 100)}% sold</small>`}`);
    // När priserna på ett billigt kort lästes: de billigaste byts hela tiden.
    const readNote = r => (r.readTs ? ` · read ${Math.max(0, Math.round((now() - r.readTs) / 60000))} min ago` : "");
    const links = r => `${cardLink(r.c)} · ${ext(fbSalesUrl(r.c), "FUTBIN")}`;
    // Hur ofta bud har vunnit för gränsen eller mindre, enligt kortets sida på FUT.GG.
    const wonNote = w => (!w ? (Store.inExtension ? '<br><span class="warn">Not checked: open the card on FUT.GG before you bid</span>' : "") : w.under ? `<br><span class="pos">${w.under} of ${w.count} won bids were below the limit</span>` : `<br>${w.count ? `${w.count} won bids, none below the limit` : "No won bids on the page"}`);
    const bought = (attr, i) => `<td class="act"><button class="btn buy" type="button" data-${attr}="${i}">Bought</button></td>`;
    const buyNotes = r => why(r) + (r.tier === "icon" || r.tier === "bid" ? wonNote(r.won) : "");
    const why = r => (r.risk ? `<br><span class="warn">Uncertain: ${esc(r.risk)}</span>` : !r.buyNow && r.wait ? `<br>${esc(r.wait)}` : "");
    // Netto räknas på Buy ≤, och på snipepriset på raden under.
    const buyTable = (rows, attr, from) => listed(attr, from, rows.map(r => ({ ...r, net: R.netProfit(r.buyMax, r.sell) })), tbl(`<th class="l">Player</th><th class="l">Status</th><th>Price now</th><th>Buy ≤</th><th>List at</th><th>Net</th><th class="hide-t">Buy – now – list</th>${ACT}`,
      rows.map((r, i) => `<tr data-id="${r.c.id}">${who(r.c, r.name, `${esc(r.c.rarity || "")}${readNote(r)}${r.have ? ` · you have ${r.have}` : ""}${links(r)}${why(r)}`)}<td class="l">${statusTag(r)}</td><td data-price="${r.c.id}">${fmt(r.m)}</td>
        <td>${px(r.buyMax, "buyp")}${r.snipe ? `<small>snipe ${fmt(r.snipe)}</small>` : ""}</td><td>${px(r.sell, "lst")}${soldNote(r)}</td><td class="pos">${fmt(R.netProfit(r.buyMax, r.sell))}${r.snipe ? `<small>${fmt(R.netProfit(r.snipe, r.sell))} at snipe</small>` : ""}</td>
        <td class="hide-t">${UI.ladder({ lo: r.c.lo24, hi: r.c.hi24, buy: r.buyMax, price: r.m, sell: r.sell })}</td>${bought(attr, i)}</tr>`).join("")));
    const bindBuy = (attr, rows) => all(`[data-${attr}]`, el => el.onclick = async () => { if (await logBuy(rows()[el.getAttribute(`data-${attr}`)])) render(); });

    // Priset att föreslå, och hur köpet följs: kort i de två stegen i Trading Session, övriga i My Portfolio med en gräns 5 % under.
    const payFor = r => (r.buyNow ? Math.min(r.m, r.buyMax) : r.buyMax);
    const followAs = (r, price) => (r.tier ? { strategy: "pass", ...(r.holdH ? { holdH: r.holdH } : {}) } : { strategy: "idea", exitPrice: R.roundDown ? R.roundDown(price * 0.95) : Math.floor(price * 0.95 / 100) * 100 });
    // Loggar ett köp. Kort i de två stegen följs i Trading Session, övriga i My Portfolio.
    async function logBuy(r) {
      const answer = await UI.ask({ title: `What did you pay for ${r.name}?`, label: "Price per card", value: String(payFor(r)), ok: "Log buy",
        text: `List it at <b class="lst">${fmt(r.sell)}</b>. The card is followed in ${r.tier ? "Trading Session" : "My Portfolio"} until it is sold.`,
        check: v => { const price = R.parseCoins(v); return !price || price < r.buyMax / 2 ? "Enter the full price, for example 54500." : ""; } });
      if (answer == null) return false;
      const price = R.parseCoins(answer), base = { id: "p" + now(), eaId: r.c.id, name: r.name, rating: r.c.rating, group: r.c.group, qty: 1, buyPrice: price, targetSell: r.sell, buyTs: now() };
      await ctx.addPosition({ ...base, ...followAs(r, price) });
      return true;
    }

    // ---------------------------------------------------------- session
    function viewPass() {
      const v = R.passView(S.data.cards, S.settings, S.positions, { ...ideaOpts(), stale: stale() });
      const lower = v.open.filter(o => o.lowerTo), out = v.open.filter(o => !o.lowerTo), tied = v.open.reduce((sum, o) => sum + o.p.buyPrice * o.p.qty, 0), ready = v.buys.filter(r => r.buyNow).length;
      S.passBuys = v.buys; S.passOpen = v.open;
      const buys = v.paused ? paused(PASS_PAUSED[v.paused]) : !v.buys.length ? nothing("No card is close to its max buy right now") : buyTable(v.buys, "pbuy", "Trading Session");
      return banners() + `<div class="stats">${stat("tag", "Listed for sale", v.open.length, `bought for ${fmt(tied)}`)}${stat("alert", "Lower the price", lower.length, lower.length ? "see the list below" : "nothing to change")}
          ${stat("check", "Sold, last 12 h", v.sold, "in this session")}${stat("profit", "Profit, last 12 h", signed(v.net), "after tax")}</div>`
        + (lower.length ? ctx.home.actionCard({ lower, rest: [] }, "Lower the price") : "")
        + panel(`Cards to buy ${count(v.buys.length)}`, `${ready ? `<b class="pos">${ready}</b> at or below the limit now. ` : ""}Search with <b class="pos">Buy ≤</b> as max Buy Now, then list right away at <b class="lst">List at</b>`, buys
          + help("pass", `<div class="note">Cards at 10–200k that sell often, at least ${fmt(S.settings.bidMinNet)} net. Cards you can buy now are at the top. Then cards to snipe: buy 2,000–3,000 below the price now and list 2,000–5,000 above it, at a price the card has often reached in the last 24h. Where that does not work, the 24h low or 6% below the normal price is used. ${Store.inExtension ? "Open the FUTBIN link before you buy: the list price is then checked against real sales, and cards that sell too rarely are removed. " : ""}After you buy 3 of the same card, it leaves the list until you have sold.</div><div class="note">Leave the card listed. Only lower the price when it shows up under Lower the price.</div>`))
        + (out.length ? panel(`Listed for sale ${count(out.length)}`, "Leave these. The time shows when the price should be checked", tbl(`<th class="l">Player</th><th>Bought for</th><th>Listed at</th><th>Net when sold</th><th>Lower in</th>${ACT}`,
          out.map(o => `<tr${o.p.eaId ? ` data-id="${o.p.eaId}"` : ""}>${who(cardOf(o.p.eaId), o.p.name, "", o.p.rating)}<td>${fmt(o.p.buyPrice)}</td><td>${px(o.p.targetSell, "lst")}</td><td>${signed(R.netProfit(o.p.buyPrice, o.p.targetSell))}</td>
            <td>${o.hoursLeft > 0 ? hoursText(o.hoursLeft) : '<span class="mut">price is right</span>'}</td><td class="act"><button class="btn" type="button" data-psold="${esc(o.p.id)}">Sold for ${fmt(o.p.targetSell)}</button></td></tr>`).join(""))) : "");
    }
    function bindPass() { bindBuy("pbuy", () => S.passBuys); ctx.bindPositions(); }

    // ---------------------------------------------------------- köpförslag
    const tone = (v, good, bad) => (v >= good ? "pos" : v < bad ? "neg" : "mut");
    function ideaHits(r) {
      const dip = r.dip == null ? '<span class="mut">–</span>' : `<span class="${r.dip >= 0.05 ? "pos" : r.dip ? "" : "mut"}">${r.dip >= 0.2 ? "over 20" : Math.round(r.dip * 100)}%</span>`;
      return dip + (r.hits == null ? "" : `<small class="${tone(r.hits, 10, 3)}">${r.hits} sold/h</small>`);
    }
    const ideaSort = () => (S.f.ideaSort === "hits" ? "hits" : "safe");
    const ideaRows = () => R.buyIdeas(S.data.cards, S.settings, { ...ideaOpts(), limit: 40, sort: ideaSort(), planOnly: !!S.f.ideaPlan });
    const asIdea = r => ({ ...r, from: "Buy Ideas", bid: r.maxBid, notes: `<br>${esc(r.why.join(" · "))}` });
    const ideaRow = id => { const r = ideaRows().find(x => x.c.id === id); return r ? asIdea(r) : null; };
    function viewIdeas() {
      const sort = ideaSort(), min = S.settings.ideaMinRoi ?? 4;
      const rows = S.ideaRows = ideaRows(), ready = rows.filter(r => r.buyNow).length;
      const tools = `<div class="form"><label>Sort by<select id="id-sort" name="sort">${option("safe", "24h low first", sort)}${option("hits", "Most hits first", sort)}</select></label>
        <label>Price<select id="id-plan" name="plan">${option("", "All prices", S.f.ideaPlan ? "1" : "")}${option("1", "30–200k: 24h low and 6% below", S.f.ideaPlan ? "1" : "")}</select></label>
        <label>Min profit<select id="id-roi" name="roi">${[2, 3, 4, 5, 6].map(v => option(v, `${v}%${v < 4 ? ", easier to get" : v > 4 ? ", harder to get" : ""}`, min)).join("")}</select></label></div>`;
      const table = () => listed("ilog", "Buy Ideas", rows.map(asIdea), tbl(`<th class="l">Player</th><th class="l">Status</th><th>Price now</th><th>Buy ≤</th><th>Max bid</th><th>List at</th><th>Net</th><th class="hide-t">Hits</th><th class="hide-t">Confidence</th><th class="hide-w">${ctx.trendLabel()}</th>${ACT}`,
        rows.map((r, i) => `<tr data-id="${r.c.id}">${who(r.c, r.name, `${esc(rar(r.c))}${r.popular ? ' · <span class="warn">popular</span>' : ""}${cardLink(r.c)}<div class="only-t">hits ${r.dip == null ? "–" : Math.round(r.dip * 100) + "%"}${r.hits == null ? "" : `, ${r.hits} sold/h`}, confidence ${r.conf} (${{ low: "24h low", under: "6% below" }[r.tier] || r.points + "/6"})</div><div class="reason" tabindex="0" data-tip="${esc(r.why.join(" · "))}">${esc(r.why.join(" · "))}</div>`)}
          <td class="l">${statusTag(r)}</td><td data-price="${r.c.id}">${fmt(r.m)}<small class="${r.gap <= 2 ? "pos" : ""}">${r.src}</small>${r.gap ? `<small>max buy ${r.gap}% below</small>` : ""}</td>
          <td>${px(r.buyMax, "buyp")}</td><td>${px(r.maxBid)}<small>net ${fmt(r.netBid)}</small></td><td>${px(r.sell, "lst")}</td><td class="pos">${fmt(r.net)}<small>${r.roi}%</small></td><td class="hide-t">${ideaHits(r)}</td>
          <td class="hide-t"><span class="r-${{ HIGH: "LOW", MEDIUM: "MEDIUM" }[r.conf] || "HIGH"}">${r.conf}</span><small>${{ low: "24h low", under: "6% below" }[r.tier] || r.points + "/6"}</small></td>
          <td class="hide-w">${UI.levels(r.c.spark, r.buyMax, r.sell)}</td>${bought("ilog", i)}</tr>`).join("")));
      return banners() + panel(`Buy ideas ${count(rows.length)}`, ready ? `<b class="pos">${ready}</b> can be bought right away` : "None at the max price this minute. Snipe or bid on them", (rows.length ? table() : nothing("No cards are at a good buy price right now"))
        + help("ideas", `<div class="note"><b>Cards at their 24h low first</b>, then cards at least 6% below the normal price as a backup, with the biggest discount at the top and at least ${fmt(S.settings.bidMinNet)} profit after tax per card. After that, other safe cards. The radar reads each card’s own price graph and removes cards that are crashing, spiking, choppy or in packs.</div>
          <div class="note"><b>How to actually get the cards:</b> Cards listed below the lowest price are usually bought by bots within seconds, so Buy Now snipes at 4–8% below are rare by hand. <b>Bids work better:</b> search for the player, set <i>Max Bid Price</i> = Max bid, and bid on auctions that end within about 10 min. Bid on 5–10 cards at the same time, and you will win a few.</div>
          <div class="note"><b>More hits when you search:</b> choose <i>Most hits first</i>. <b>Hits</b> shows how often the lowest price reached your max buy in the last 6 hours. Skip cards at 0%. Open the FUT.GG link before you search for a card for long: it then also shows how many sold per hour at your max buy or less, and 10/h or more is good.</div>`)
        + help("ideas2", `<div class="note"><b>Cards at 30–200k that sell often:</b> <b>24h low</b> = the price is at its lowest level of the last 24h. List at the normal price (median of the last 3 h). <b>6% below</b> is the backup when nothing is at its 24h low. List at a level the card reached in at least 7 of 10 three-hour periods in the last 24h. Both are paused when the market is volatile or crashing, and from 24 hours before a known release until 6 hours after. Buy fast: waiting 10 minutes took almost half the profit in the test. Session, FUT.GG and FUTBIN instead show 2,000–3,000 below the price now when possible. Other cards follow the min profit.</div>
          <div class="note"><b>Not sold in 3 hours?</b> Lower to the lowest price, but not below your break-even price. In the test, about 6 of 10 cards had sold by then (7 of 10 at the 24h low). Selling at a loss after exactly 3 hours ate up all the profit. Press Bought when you buy, and you get a reminder.</div>
          <div class="note">Confidence: 0–6 points for a moderate swing, smooth graph, regular sales, stable trend, many earlier peaks and a price of 10–20k. HIGH = 5–6, MEDIUM = 4, LOW = 0–3 or less than 24 h of graph. 24h low counts as HIGH and 6% below as MEDIUM. <b>Open the FUT.GG link</b> on a card: the extension then reads FUT.GG’s 3-day graph and raises the confidence one step if it confirms, or lowers it if it advises against. The radar’s own graph: ${S.data.history_hours} h.</div>`, "Prices, selling and confidence"), tools);
    }
    function bindIdeas() {
      $("#id-sort").onchange = e => setF({ ideaSort: e.target.value });
      $("#id-plan").onchange = e => setF({ ideaPlan: !!e.target.value });
      $("#id-roi").onchange = e => setS({ ideaMinRoi: +e.target.value });
      bindBuy("ilog", () => S.ideaRows);
    }

    // ---------------------------------------------------------- lazy och dyra kort
    // Kolla alla: läser korten i listan som inte är kollade, se checkcards.js. key = listan i methods.js.
    // bidNow är Uppdatera vid auktionerna: läser om budkorten där bud har vunnit för gränsen, även om de nyss lästes.
    // Auktionerna byts hela tiden, så korten läses om efter AUCTIONS_MS.
    const AUCTIONS_MS = 10 * 60000;
    const isOld = (r, key) => now() - ((S.pageVerdicts[r.c.id] || {})[key] ?? 0) > AUCTIONS_MS;
    const UNCHECKED = { volume: r => r.sold == null || isOld(r, "auctionsTs"), bids: r => !r.won || isOld(r, "auctionsTs"), icons: r => !r.won || isOld(r, "auctionsTs"), bidNow: r => !!r.won && r.won.under > 0 };
    const checkRows = (key, lists) => (key === "bidNow" ? [...lists.icons, ...lists.bids] : lists[key]).filter(UNCHECKED[key]);
    const methodLists = () => M.lists(S.data.cards, S.settings, S.positions, { ...ideaOpts(), stale: stale() });
    function checkHtml(key, lists) {
      if (!Store.inExtension) return "";
      const run = S.check, left = checkRows(key, lists).length, mine = run && run.key === key;
      if (run && run.on) return mine ? `<span class="note">Reading ${esc(run.name)} (card ${run.n}). Keep the tab open.</span><button class="btn sm" type="button" id="check-stop">Stop</button>` : "";
      return (left ? `<button class="btn sm" type="button" data-check="${key}">${key === "bidNow" ? "Refresh" : "Check all"} (${left})</button>` : "") + (mine && run.text ? ` <span class="note" role="status">${esc(run.text)}</span>` : "");
    }
    async function checkCards(key) {
      if (S.check && S.check.on) return;
      // Kort som lästes förra gången men ändå inte är kollade (inga eller för få sälj) tas sist, så att de inte stoppar de andra.
      const before = S.checkedBefore || new Set();
      S.check = { key, on: true, name: "", n: 0 };
      const next = async tried => {
        S.pageVerdicts = await Store.get("pageVerdicts", {});
        const left = checkRows(key, methodLists()).filter(r => !tried.has(r.c.id)), row = left.find(r => !before.has(r.c.id)) || left[0];
        return row && row.c;
      };
      const onStep = (c, n) => { S.check = { ...S.check, name: nameOf(c), n }; S.checkedBefore = new Set([...(S.checkedBefore || []), c.id]); renderCalm(); };
      let text;
      try {
        const { read, failed, blocked } = await root.RadarCheck.checkAll({ next, onStep, stopped: () => !!S.check.stop });
        text = `${R.cardCount(read)} read${failed ? `, ${failed} could not be read` : ""}.${blocked ? " FUT.GG is not responding as expected. Open a card yourself and see if the site works." : ""}`;
      } catch (e) { text = `Could not read the cards: ${e.message}`; }
      S.check = { key, on: false, text };
      renderCalm();
    }
    function bindCheck() {
      all("[data-check]", el => el.onclick = () => checkCards(el.dataset.check));
      const stop = $("#check-stop");
      if (stop) stop.onclick = () => { S.check = { ...S.check, stop: true }; };
    }
    function viewLazy() {
      const lazy = R.lazyList(S.data.cards, S.settings, S.positions, { ...ideaOpts(), stale: stale() }), many = methodLists();
      S.lazyBuys = lazy.buys; S.volumeBuys = many.volume.filter(r => r.sold != null);      // okollade kort är inga köpförslag, se volumeIdea
      const noneText = !Store.inExtension ? "Only checked by the extension on the computer." : S.check && S.check.on ? "Wait while the cards are being read." : many.volume.some(UNCHECKED.volume) ? "Press Check all to read what is listed and selling right now. It takes up to three minutes." : "No cheap card sells often enough above the lowest price right now.";
      return banners() + panel(`Buy right away, then snipe more ${count(lazy.buys.length)}`, 'Buy the cheapest one listed, at most <b class="pos">Buy ≤</b>, and list it at <b class="lst">List at</b>. Want more copies? Search with the snipe price', (lazy.paused ? paused(PASS_PAUSED[lazy.paused]) : !lazy.buys.length ? nothing("No card is cheap enough right now") : buyTable(lazy.buys, "lbuy", "Lazy Trading"))
          + help("lazy", `<div class="note">Cards from 10,000 that sell often, are below their normal price and give at least ${fmt(S.settings.bidMinNet)} net. Biggest discount first, so start from the top. Buy ≤ follows the market price. Press Bought, and Trading Session tells you when to lower the price.</div>${Store.inExtension ? '<div class="note"><b>Open the FUTBIN link before you buy</b> (the Market or Sales tab): the list price is then checked against real sales from the last 3 hours, and the card disappears if it does not sell that high. <b>Sold/h</b> is how many sell for the list price or more, <b>% sold</b> is the share of auctions at that level that sell. FUT.GG also works, but does not show unsold cards.</div>' : ""}`))
        + panel(`Many cheap cards ${count(S.volumeBuys.length)}`, "Small profit per card, several copies. Some buyers do not look for the cheapest one", (many.paused ? paused(METHOD_PAUSED[many.paused]) : S.volumeBuys.length ? buyTable(S.volumeBuys, "vbuy", "Lazy Trading") : nothing("No cheap cards to show", noneText))
          + help("volume", `<div class="note">Buy the cheapest one listed, at most Buy ≤, and list it at the List at price, about ${Math.round((M.VOLUME.over - 1) * 100)}% above. Most sales first: <b>sold</b> is Buy Now sales around the list price during the time FUT.GG shows. FUT.GG does not show how many go unsold, and some of the sales may have had a chemistry style. So start with a couple of each, at most ${M.VOLUME.copies} of the same card. Relist unsold cards for up to ${M.HOLD_H} hours.${Store.inExtension ? " If the price has risen above Buy ≤, take the next card or press Check all again." : ""}</div>`), many.paused ? "" : checkHtml("volume", many));
    }
    function bindLazy() { bindCheck(); bindBuy("vbuy", () => S.volumeBuys); bindBuy("lbuy", () => S.lazyBuys); }

    const endsText = ms => (ms < 90000 ? "under 2 min" : `about ${Math.round(ms / 60000)} min`);
    function auctionsHtml({ auctions, nextAuction: next, bidIds, bids, icons }) {
      const isRead = bidIds.some(id => now() - ((S.pageVerdicts[id] || {}).auctionsTs ?? 0) < AUCTIONS_MS);
      const ask = S.check && S.check.on ? "Wait while the cards are being read." : [...icons, ...bids].some(UNCHECKED.bidNow) ? "Press Refresh to read the auctions running right now." : [...icons, ...bids].some(UNCHECKED.bids) ? "Press Check all in the bid lists below to find the cards where bids can win." : "No card to bid on right now.";
      const later = next ? `<p class="foot">Next: <b>${esc(next.name)}</b> in ${endsText(next.auction.ends - now())}. It shows here when ${M.BID.endsMin} minutes are left.</p>` : "";
      if (!auctions.length) return UI.empty("clock", "No auction right now", isRead || next ? `No auction you can win ends within ${M.BID.endsMin} minutes.` : ask) + later;
      return listed("abuy", "Expensive Cards", auctions, tbl(`<th class="l">Player</th><th>Ends in</th><th>Start bid</th><th>Max bid</th><th>Buy Now</th><th>List at</th>${ACT}`,
        auctions.map((r, i) => `<tr data-id="${r.c.id}">${who(r.c, r.name, `${esc(r.c.rarity || "")}${cardLink(r.c)}${wonNote(r.won)}`)}<td><b class="warn">${endsText(r.auction.ends - now())}</b></td><td>${fmt(r.auction.start)}</td><td>${px(r.buyMax, "buyp")}</td><td>${fmt(r.auction.bin)}</td><td>${px(r.sell, "lst")}</td>${bought("abuy", i)}</tr>`).join(""))) + later;
    }
    function viewBig() {
      const lists = methodLists(), { paused: off, dips, bids, icons, auctions, nextAuction } = lists;
      Object.assign(S, { dipBuys: dips, bidBuys: bids, iconBuys: icons, auctionBuys: auctions, nextAuction });
      const stop = () => paused(METHOD_PAUSED[off]);
      const bidTable = (rows, attr) => listed(attr, "Expensive Cards", rows, tbl(`<th class="l">Player</th><th>Price now</th><th>Max bid</th><th>List at</th><th>Net</th><th class="hide-t">Bid – now – list</th>${ACT}`,
        rows.map((r, i) => `<tr data-id="${r.c.id}">${who(r.c, r.name, `${esc(r.c.rarity || "")}${links(r)}${wonNote(r.won)}`)}<td data-price="${r.c.id}">${fmt(r.m)}<small>bid ${Math.round(r.under * 100)}% below</small></td>
          <td>${px(r.buyMax, "buyp")}</td><td>${px(r.sell, "lst")}${soldNote(r)}</td><td class="pos">${fmt(r.net)}</td><td class="hide-t">${UI.ladder({ lo: r.c.lo24, hi: r.c.hi24, buy: r.buyMax, price: r.m, sell: r.sell })}</td>${bought(attr, i)}</tr>`).join("")));
      const bidPanel = (title, sub, key, rows, attr, text) => panel(`${title} ${count(rows.length)}`, sub, (off ? stop() : rows.length ? bidTable(rows, attr) : nothing()) + text, off ? "" : checkHtml(key, lists));
      return banners() + panel(`Expensive dips ${count(dips.length)}`, `Cards from ${fmt(M.DIP.min)} that are at least ${M.DIP.under * 100}% below their 24h normal price`, (off ? stop() : dips.length ? buyTable(dips, "dbuy", "Expensive Cards") : nothing())
          + help("dips", `<div class="note">Cards that have dipped without falling in the longer term. Buy one, list it at the normal price and leave it listed for up to ${M.HOLD_H} hours. The ceiling is ${fmt(M.dipMaxPrice(S.settings))}: one card may take at most ${M.DIP.budgetShare * 100}% of the budget in Settings.</div>`))
        + (Store.inExtension && !off ? panel(`Auctions to bid on now <span class="n">${auctions.length}</span>`, "Bid in the last minute and stop at the limit", auctionsHtml(lists)
          + help("auctions", `<div class="note">Auctions that end within ${M.BID.endsMin} minutes, start at <b class="pos">Max bid</b> or less and are for cards where bids have won at that price. FUT.GG only shows the start bid, so someone may already have bid more or bought the card. <b>Refresh</b> only re-reads the cards where bids have won at the limit.</div>`), checkHtml("bidNow", lists)) : "")
        + bidPanel("Icons at the 24h low", "Bid, do not buy right away. Takes up to a day to sell", "icons", icons, "ibuy", help("icons", `<div class="note">Icons priced ${fmt(M.ICON.min)}–${fmt(M.ICON.max)} that are at their 24h low and swing at least ${Math.round((M.ICON.swing - 1) * 100)}%. <b class="pos">Max bid</b> is about ${M.ICON.under * 100}% below the current price. <b class="lst">List at</b> is just below the 24h high. Leave the card listed for up to ${M.HOLD_H} hours. This is not for quick sessions: the price rarely has time to turn within a few hours. Tested on one single week (Christmas 2026), so start with one or two cards.</div>`))
        + bidPanel("Bids on expensive cards", "Bid near the end and never go above the limit. Most bids lose, that is normal", "bids", bids, "bbuy", help("bigbids", `<div class="note">Cards from ${fmt(M.BID.min)}. Find the card’s auctions in the game. At <b class="pos">Max bid</b> the card gives about ${M.BID.roi * 100}% profit after tax at the current price. ${Store.inExtension ? `Press <b>Check all</b> or open the card on FUT.GG first: won bids are then counted, and the card disappears if at least ${M.BID.minWon} have won and all went for more than the limit.` : "Whether bids usually win at the limit is only checked by the extension on the computer."} The ceiling is ${fmt(M.bidMaxPrice(S.settings))}: the budget minus the reserve in Settings.</div>`));
    }
    function bindBig() { bindCheck(); bindBuy("dbuy", () => S.dipBuys); bindBuy("abuy", () => S.auctionBuys); bindBuy("ibuy", () => S.iconBuys); bindBuy("bbuy", () => S.bidBuys); }

    // ---------------------------------------------------------- fodder
    function viewFodder() {
      const SIG = { BUY: "buy", SELL: "sell", WAIT: "wait", FLAT: "wait" };
      const board = R.fodderBoard(S.data.cards, S.settings);
      board.filter(r => !r.none).forEach(r => ctx.showRows(`fodder${r.rating}`, r.cards.map(c => ({ c, name: nameOf(c), m: c.price, buyMax: r.buy, sell: r.sell, net: r.net, from: `Fodder, rating ${r.rating}`, status: tag(r.signal, SIG[r.signal] || "wait"), notes: `<br>${esc(r.why)}`, noButton: true }))));
      const rows = board.map(r => (r.none ? `<tr><td class="l"><b>${r.rating}</b></td><td colspan="8" class="l mut">Not enough data yet (cards with a graph: ${r.cards.length})</td></tr>`
        : `<tr data-list="fodder${r.rating}"><td class="l"><b class="rat">${r.rating}</b></td><td class="l">${tag(r.signal, SIG[r.signal] || "wait")}<small>${esc(r.why)}</small></td><td>${fmt(r.now)}</td><td>${px(r.buy, "buyp")}</td><td>${px(r.sell, "lst")}</td>
        <td>${signed(r.net)}</td><td>${signed(r.net * 10)}</td><td class="hide-m">${pct(r.ch6)}</td><td class="l full wrap">${r.cards.map(c => `<a class="pn" href="#card=${c.id}">${esc(nameOf(c))}</a> <span class="mut">${fmt(c.price)}</span>`).join(" · ")}</td></tr>`)).join("");
      return banners() + panel("Floor price by rating", "Buy several of the cheapest cards when a rating says BUY, sell when it says SELL", tbl('<th class="l">Rating</th><th class="l">Signal</th><th>Floor now</th><th>Buy ≤</th><th>Sell at</th><th>Net per card</th><th>Net for 10</th><th class="hide-m">6h</th><th class="l">Cheapest right now</th>', rows)
        + help("fodder", `<div class="note">The floor price for each rating (the cheapest gold cards) swings during the day: <b>pack releases at 19:00 Swedish time</b> and Thursday’s Rivals rewards push it down, <b>new SBCs</b> and weekend demand push it up. A trade usually takes less than a day.</div>
          <div class="note">Try to buy with bids (many at the same time) and sell with 1 h listings in the evening. Net is after 5% tax per card. The radar tracks gold cards rated 83+ from 500 coins.</div>`));
    }

    // ---------------------------------------------------------- snipefilter
    const filterPrice = k => /Buy Now/.test(k);
    function filterCard(f, label) {
      const max = f.fields.find(([k]) => filterPrice(k) && /Max/.test(k))[1], list = `filter${label}`;
      const txt = f.fields.map(([k, v]) => `${k}: ${v}`).join(" · "), name = f.fields.filter(x => !filterPrice(x[0])).map(x => x[1]).join(", ");
      return panel(`<span class="mut">${label}</span> ${esc(name)}`, `${f.hits.length} targets, avg ${fmt(f.avgNet)} net. ${f.unknown ? `${f.unknown} unknown cards can also show up` : "No unknown cards in the range"}`,
        `<div class="in"><div class="kpis fields">${f.fields.map(([k, v]) => `<div class="kpi"><small>${esc(k)}</small>${typeof v === "number" ? px(v, filterPrice(k) && /Max/.test(k) ? "buyp" : "") : `<b>${esc(v)}</b>`}</div>`).join("")}</div></div>`
        + listed(list, `Snipe Filters, ${label}`, f.hits.map(h => ({ c: h.x.c, name: nameOf(h.x.c), m: h.x.m, buyMax: max, sell: h.x.sell, net: h.net, noButton: true })), tbl('<th class="l">Buy only if you see</th><th>Normal price</th><th>Below normal</th><th>List at</th><th>Net at max price</th><th class="hide-m">Activity</th>',
          f.hits.map(h => { const c = h.x.c; return `<tr data-id="${c.id}">${who(c, nameOf(c), esc([c.rarity, c.pos, c.nation, c.club || c.league].filter(Boolean).join(" · ")))}<td>${fmt(h.x.m)}</td><td>−${h.disc}%</td><td>${px(h.x.sell, "lst")}</td><td class="pos">${fmt(h.net)}</td><td class="hide-m">${Math.round(h.x.act * 100)}%</td></tr>`; }).join("")))
        + (f.ignore && f.ignore.length ? `<p class="foot"><b class="warn">Do not buy</b> these if they show up, they are cheaper cards listed too high: ${f.ignore.map(x => `${esc(nameOf(x.c))} ${x.c.rating || ""} (normally ${fmt(x.m)})`).join(", ")}</p>` : ""),
        `<button class="btn sm" type="button" data-ftxt="${esc(txt)}">${UI.icon("copy")}Copy filter</button>`);
    }
    // Bygg eget filter: välj fält som i spelet, radarn räknar resten.
    function customHtml(s) {
      const o = S.fopts || (S.fopts = R.filterOptions(S.data.cards)), cf = S.f.cf || {}, isSet = Object.values(cf).some(Boolean);
      const sel = (d, label, map) => `<label>${label}<select data-cf="${d}" name="cf-${d}">${option("", "All", cf[d] || "")}${o[d].map(v => option(v, (map && map[v]) || v, cf[d])).join("")}</select></label>`;
      const form = panel("Build your own filter", "Choose the fields as in the game’s search. The radar works out the prices and the targets", `<div class="in"><div class="form">${sel("q", "Quality", R.QUAL_SV)}${sel("r", "Rarity", R.RAR_SV)}${sel("p", "Position")}${sel("na", "Nation")}${sel("l", "League")}${sel("c", "Club")}</div></div>`, isSet ? '<button class="btn sm" type="button" id="cf-clear">Clear</button>' : "");
      if (!isSet) return form;
      const r = R.customFilter(S.data.cards, s, cf, { now: now(), fbPrices: S.futbinPrices, genTs: S.data.generated_at });
      return form + (r.none ? `<div class="card">${UI.empty("search", "No price range works for this filter", `${R.cardCount(r.members)} match and ${r.targets} work as targets, but no range gives at least ${fmt(S.settings.bidMinNet)} net without cheaper cards filling the results. Remove a field or try another one.`)}</div>` : filterCard(r, "Your filter"));
    }
    function viewFilters() {
      const s = { ...S.settings, bidSellMode: "markup" }, cards = S.data.cards, known = cards.filter(c => c.rarity).length;
      const list = R.snipeFilters(cards, s, { now: now(), fbPrices: S.futbinPrices, genTs: S.data.generated_at, limit: 20 }), cov = Math.round(cards.filter(c => c.nation || c.pos).length / Math.max(1, cards.length) * 100);
      const how = `<section class="card"><ol class="steps"><li><b>Set the fields</b><span>Exactly as the filter shows, with Min and Max Buy Now.</span></li><li><b>Search again and again</b><span>Change Min Bid Price one step between searches (150, 200, 250) to get fresh results.</span></li><li><b>Buy only the listed players</b><span>Leave other cards in the results. List right away at List at, for 1 h.</span></li></ol>
        ${help("filters", `<div class="note">Min Buy Now is just above the cards in the filter that normally cost less, which would otherwise fill the results. Net assumes you pay Max Buy Now, so cheaper finds give more. At least ${fmt(S.settings.bidMinNet)} net per buy.</div>
        <div class="note">Metadata is available for ${fmt(known)} of ${fmt(cards.length)} cards (nation and position for ${fmt(cards.filter(c => c.nation).length)}), and more is added with every scan. Unknown cards are cards without metadata in the price range. More of them means a bit more noise. Activity is an estimate of how often the lowest price changes.</div>`)}</section>`;
      const none = `<div class="card">${UI.empty("filters", "No clean filters yet", `The radar is waiting for card data (${cov}% done). A filter is only shown when almost all cards in the price range are known, otherwise unknown cards would fill your search results.`)}</div>`;
      return banners() + how + (list.length ? list.map((f, i) => filterCard(f, `#${i + 1}`)).join("") : none) + customHtml(s) + (cov < 90 && list.length ? `<p class="foot">Card data ${cov}% done. More and cleaner filters show up as it grows.</p>` : "");
    }
    function bindFilters() {
      all("[data-cf]", el => el.onchange = () => setF({ cf: { ...S.f.cf, [el.dataset.cf]: el.value } }));
      const clear = $("#cf-clear");
      if (clear) clear.onclick = () => setF({ cf: {} });
      all("[data-ftxt]", el => el.onclick = () => ctx.copyText(el.dataset.ftxt, "Filter copied"));
    }

    // ---------------------------------------------------------- snipe- och budlista
    // Kalkylator: priset du ser i spelet → snipe, bud, sälj, netto. Båda lägena sida vid sida.
    function calcOut() {
      const v = +S.calcPrice || 0;
      if (v < 1000) return '<p class="foot">Enter a price to get your max buy, max bid and list price.</p>';
      const card = S.calcId ? cardOf(S.calcId) : null, calc = mode => R.snipeCalc(v, card, { ...S.settings, bidSellMode: mode });
      const line = (t, hint, k) => `<tr><td class="l">${t}<small>${hint}</small></td>${k ? `<td>${px(k.maxSnipe, "buyp")}</td><td>${px(k.maxBid)}</td><td>${px(k.sell, "lst")}</td><td class="pos">${fmt(k.net)}</td><td class="pos">${fmt(k.netBid)}</td>` : `<td colspan="5" class="mut l">Not possible with at least ${fmt(S.settings.bidMinNet)} net</td>`}</tr>`;
      return tbl('<th class="l">Mode</th><th>Snipe ≤</th><th>Max bid</th><th>List at</th><th>Net, snipe</th><th>Net, bid</th>', line("Fast", "more hits, about 2k below", calc("markup")) + (card ? line("Big profit", `needs ${S.settings.bidMinRoi}% ROI, rare`, calc("median")) : ""))
        + `<p class="foot">${card ? `Based on ${esc(nameOf(card))}: the history is scaled to your price, and the sell price never goes above where the card has been.` : "No card selected: market price plus markup. Select the card to use its history too."}</p>`;
    }
    const calcHtml = () => panel("Calculator", "Uses the price you see in the game", `<div class="in"><div class="form"><label>Lowest Buy Now in the game<input id="calc-p" name="calc" type="number" inputmode="numeric" autocomplete="off" step="250" value="${esc(S.calcPrice || "")}" placeholder="For example 59500…"></label>
      <label>Card (optional)<select id="calc-c" name="calc-card">${option("", "None", S.calcId || "")}${(S.calcOpts || []).map(r => option(r.c.id, `${r.name} ${r.c.rating || ""}`, S.calcId)).join("")}</select></label></div></div><div id="calc-out">${calcOut()}</div>`);

    // Topp 10 trending (FUTBIN Popular) med snipe-siffror och status.
    function topHtml() {
      const title = 'Top 10 trending', budget = S.f.topBudget !== false;
      if (!S.pop) return panel(title, "From FUTBIN Popular", UI.empty("popular", "The list is not loaded", Store.inExtension ? "Open FUTBIN Popular once, and the extension reads it." : "FUTBIN is read by the Chrome extension on the computer.", Store.inExtension ? `<a class="btn" href="https://www.futbin.com/27/popular" target="_blank" rel="noopener">Open FUTBIN Popular ${UI.icon("external")}</a>` : ""));
      const { rows, old, limit, total } = R.topTrending(S.pop, S.data.cards, S.settings, now(), S.futbinPrices, S.data.generated_at, 10, budget);
      return panel(title, `FUTBIN Popular, read ${Math.round((now() - S.pop.ts) / 60000)} min ago. ${budget ? `The 10 most popular of ${total} you can afford` : "The full top 10"}`, (old ? `<p class="foot warn">The list is more than ${S.settings.popularMaxAgeH} h old. Open FUTBIN Popular again.</p>` : "")
        + listed("top", "Top 10 trending", rows.filter(r => r.c).map(r => ({ c: r.c, name: r.it.name, m: r.mkt, buyMax: r.k && r.k.maxSnipe, bid: r.k && r.k.maxBid, noButton: true, sell: r.k && r.k.sell, net: r.k && r.k.net, status: r.ok ? tag("OK", "buy") : tag("CAREFUL", "warn"), notes: r.why.length ? `<br>${esc(r.why.join(" · "))}` : "" })), tbl('<th class="l">Player</th><th>Price now</th><th>Snipe ≤</th><th>Max bid</th><th>List at</th><th>Net, snipe / bid</th><th class="l">Status</th>', rows.map(r => `<tr${r.c ? ` data-id="${r.c.id}"` : ""}>${who(r.c, r.it.name, `#${r.it.rank} · ${esc(r.it.version || (r.c && r.c.rarity) || "")} · ${ext(r.it.url, "FUTBIN")}`, r.it.rating)}
          <td>${fmt(r.mkt)}<small>${r.src || ""}</small></td><td>${px(r.k && r.k.maxSnipe, "buyp")}</td><td>${px(r.k && r.k.maxBid)}</td><td>${px(r.k && r.k.sell, "lst")}</td><td class="pos">${r.k ? `${fmt(r.k.net)} / ${fmt(r.k.netBid)}` : "–"}</td>
          <td class="l full wrap">${r.ok ? tag("OK", "buy") : tag("CAREFUL", "warn")}<small>${esc(r.why.join(" · "))}</small></td></tr>`).join("")))
        + help("top", `<div class="note">The most popular cards sell fastest. The numbers are market price plus markup with at least ${fmt(S.settings.bidMinNet)} net (at least ${S.settings.markupMinRoi}% on expensive cards), never above where the card has been. CAREFUL = the radar advises against it right now, with the reason.</div>`),
        `<label class="chk"><input type="checkbox" id="top-budget" name="top-budget"${budget ? " checked" : ""}>Within my limit (${fmt(5000)}–${fmt(limit)})</label>`);
    }
    const bidRows = () => R.bidList(S.data.cards, S.settings, regime().state, pages(), nameOf, now(), 40, S.futbinPrices, S.data.generated_at);
    const bidWarn = r => `${r.totw ? ' · <span class="warn">in packs right now</span>' : ""}${r.check ? '<br><span class="warn">Unusually low, check in the game</span>' : ""}`;
    function viewBids() {
      const { rows, paused: off } = bidRows(), popRank = id => R.popularityFor(id, S.pop, S.settings, now()), s = S.settings, cap = s.budget * s.maxPlayerPct / 100;
      const list = S.calcOpts = S.f.bidPop ? rows.filter(r => popRank(r.c.id) != null) : rows;
      const table = () => listed("bids", "Bid List", list.map(r => ({ ...r, m: r.mkt, buyMax: r.maxSnipe, bid: r.maxBid, noButton: true, notes: bidWarn(r) })), tbl('<th class="l">Player</th><th>Price now</th><th>Max Buy Now</th><th>Max bid</th><th>List at</th><th>Net, snipe</th><th>Net, bid</th><th class="hide-t">Below price</th><th>Activity</th><th class="hide-t">1h</th><th class="hide-t">6h</th>',
        list.map(r => { const rank = popRank(r.c.id); return `<tr data-id="${r.c.id}">${who(r.c, r.name, `${esc(rar(r.c))}${r.c.club ? " · " + esc(r.c.club) : ""}${bidWarn(r)}`)}
          <td>${fmt(r.mkt)}<small class="${r.src === "FUTBIN" ? "pos" : ""}">${r.src} ${r.srcAge != null ? r.srcAge + " min" : ""}</small>${r.diff != null && Math.abs(r.diff) >= 2 ? `<small>FUT.GG ${fmt(r.c.price)}</small>` : ""}</td>
          <td>${px(r.maxSnipe, "buyp")}${r.buyNow ? '<small class="pos">buy now</small>' : ""}</td><td>${px(r.maxBid)}</td><td>${px(r.sell, "lst")}</td><td class="pos">${fmt(r.net)}<small>${r.roi}%</small></td><td class="pos">${fmt(r.netBid)}</td><td class="hide-t">${r.under > 0 ? "−" + r.under + "%" : "below max"}</td>
          <td>${r.sph != null ? `${r.sph} sold/h` : `<span data-tip="Estimate: how often the lowest price changes">${Math.round((r.liq || 0) * 100)}%</span>`}${rank ? `<small class="pos">popular #${rank}</small>` : ""}</td><td class="hide-t">${pct(r.c.ch?.["1h"])}</td><td class="hide-t">${pct(r.c.ch?.["6h"])}</td></tr>`; }).join("")));
      const none = nothing("No cards meet the requirements right now", S.f.bidPop ? "No popular cards meet them. Turn off Popular only, or open FUTBIN Popular again." : "Raise the max price or lower the min profit in Settings.");
      const tools = off ? "" : `<label class="chk" data-tip="Market price plus markup, at least ${fmt(s.bidMinNet)} net"><input type="checkbox" id="bid-marko" name="bid-marko"${s.bidSellMode === "markup" ? " checked" : ""}>Marko’s pricing</label><label class="chk"><input type="checkbox" id="bid-pop" name="bid-pop"${S.f.bidPop ? " checked" : ""}>Popular only</label>
        <button class="btn sm" type="button" id="bid-marko-preset" data-tip="Cards at 40–120k, market plus markup, popular only">Marko’s setup</button>${list.length ? `<button class="btn sm" type="button" id="bid-copy">${UI.icon("copy")}Copy list</button>` : ""}`;
      return banners() + panel(`Snipe and bid list ${count(off ? 0 : list.length)}`, `Cards at ${fmt(s.bidMinPrice)}–${fmt(Math.min(s.bidMaxPrice, cap))} that trade often and are not falling`, (off ? paused(off) : list.length ? table() : none)
        + help("bids", `<div class="note">A buy just below the market gives at least ${fmt(s.bidMinNet)} net and ${s.bidMinRoi}% ROI after tax. The price comes from FUTBIN if you opened the card there in the last ${s.liveMaxMin} min (green), otherwise from the radar’s scan. The sell price never goes above where the card has been in the last 24h. <b>Max Buy Now</b> = highest price for a snipe. <b>Max bid</b> = highest bid on auctions.</div>
          <div class="note"><b>Best times:</b> Thursday 09:00–11:00 Swedish time (after Rivals rewards), one hour after pack releases on Friday and Saturday evening, and bids that end late at night. Avoid bidding wars, and never go above the max bid.</div>
          <div class="note">Activity: sold/h comes from Recent Sales when you have opened the card on FUT.GG. Otherwise a percentage shows how often the lowest price changes.${s.bidMaxPrice > cap ? ` The ceiling is your limit per card: ${s.maxPlayerPct}% of the budget = ${fmt(cap)}. Raise Max per player in Settings to include more expensive cards.` : ""}</div>`), tools) + calcHtml() + topHtml();
    }
    function bindBids() {
      const on = (id, ev, fn) => { const el = $(id); if (el) el[ev] = () => fn(el); };
      const redraw = () => { $("#calc-out").innerHTML = calcOut(); UI.labelTables($("#calc-out")); };
      on("#top-budget", "onchange", el => setF({ topBudget: el.checked }));
      on("#bid-pop", "onchange", el => setF({ bidPop: el.checked }));
      on("#bid-marko", "onchange", el => setS({ bidSellMode: el.checked ? "markup" : "median" }));
      on("#bid-marko-preset", "onclick", () => { S.f = { ...S.f, bidPop: true }; save("filters", S.f); return setS({ bidMinPrice: 40000, bidMaxPrice: 120000, bidSellMode: "markup" }); });
      on("#bid-copy", "onclick", () => ctx.copyText(bidRows().rows.map(r => `${r.name} ${r.c.rating || ""} (${r.c.rarity || ""}) – max bid ${r.maxBid} · max Buy Now ${r.maxSnipe} · sell ${r.sell}`).join("\n"), "List copied"));
      on("#calc-p", "oninput", el => { S.calcPrice = el.value; redraw(); });
      on("#calc-c", "onchange", el => { S.calcId = el.value ? +el.value : null; const r = (S.calcOpts || []).find(x => x.c.id === S.calcId); if (r && !S.calcPrice) { S.calcPrice = r.mkt; $("#calc-p").value = r.mkt; } redraw(); });
    }
    return { logBuy, payFor, followAs, ideaRow, methodLists, buyNotes, pages: { pass: [viewPass, bindPass], ideas: [viewIdeas, bindIdeas], lazy: [viewLazy, bindLazy], big: [viewBig, bindBig], fodder: [viewFodder], filters: [viewFilters, bindFilters], bids: [viewBids, bindBids] } };
  };
})(typeof self !== "undefined" ? self : this);
