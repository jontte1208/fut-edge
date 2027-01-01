// Dashboard och Market Overview. Allt som visas kommer från listorna i lib.js och methods.js och från dina loggade köp:
// inga egna priser eller råd räknas fram här. ctx = det gemensamma i dashboard.js.
(function (root) {
  "use strict";
  root.RadarHome = ctx => {
    const { S, R, M, UI, $, esc, fmt, pct, signed, now, save } = ctx;
    const HOUR = 3600000, DAY = 24 * HOUR, ROWS = 8, MIN_GROUP_PRICE = 5000, MIN_MOVER_PRICE = 20000, MOVERS = 8;

    // ---------------------------------------------------------- köplägen
    // Alla köplistor i en: samma kort visas en gång, med metoden som gäller. Ordningen i varje lista är kvar.
    const METHODS = ["Session", "Lazy", "Expensive"], isReady = o => !!o.r.buyNow && !o.r.risk;
    function opportunities(v, lazy, big) {
      const seen = new Set(), out = [];
      const add = (rows, method, label) => rows.forEach(r => {
        if (seen.has(r.c.id)) return;
        seen.add(r.c.id);
        const net = R.netProfit(r.buyMax, r.sell);      // samma sätt som i köplistorna: på Buy ≤, inte på priset nu
        out.push({ r, method, label, net, roi: net / r.buyMax * 100 });
      });
      add(lazy.buys, "Lazy", "Lazy"); add(v.buys, "Session", "Session");      // Lazy gäller när kortet står i båda, som i cardAdvice
      add(big.volume.filter(r => r.sold != null), "Lazy", "Lazy, cheap cards");
      add(big.dips, "Expensive", "Dip"); add(big.icons, "Expensive", "Icon, bid only"); add(big.bids, "Expensive", "Bid only");
      return out.sort((a, b) => isReady(b) - isReady(a));
    }
    const PAGE_OF = { Session: "Trading Session", Lazy: "Lazy Trading", Expensive: "Expensive Cards" };
    const asRow = o => ({ ...o.r, net: o.net, from: PAGE_OF[o.method], notes: ctx.buyNotes(o.r) });
    // Kortets rad i köplistorna när det öppnas från en annan sida.
    function bestRow(id) {
      const opts = { ...ctx.ideaOpts(), stale: ctx.stale() };
      const o = opportunities(R.passView(S.data.cards, S.settings, S.positions, opts), R.lazyList(S.data.cards, S.settings, S.positions, opts), ctx.methodLists()).find(x => x.r.c.id === id);
      return o ? asRow(o) : ctx.ideaRow(id);
    }
    const SORTS = { name: o => o.r.name, price: o => o.r.m, buy: o => o.r.buyMax, sell: o => o.r.sell, net: o => o.net, roi: o => o.roi, ch24: o => (o.r.c.ch || {})["24h"] ?? -999 };
    function sorted(rows) {
      const { key, dir } = S.homeSort || {}, val = SORTS[key];
      return val ? [...rows].sort((a, b) => (val(a) > val(b) ? 1 : val(a) < val(b) ? -1 : 0) * dir) : rows;
    }
    function oppTable(rows) {
      const th = (key, text, cls = "") => {
        const on = S.homeSort && S.homeSort.key === key, dir = on ? S.homeSort.dir : 0;
        return `<th class="${cls}" aria-sort="${on ? (dir > 0 ? "ascending" : "descending") : "none"}"><button type="button" class="ths" data-hsort="${key}">${text}<i>${on ? (dir > 0 ? "▲" : "▼") : ""}</i></button></th>`;
      };
      return `<div class="tw opp" data-list="home"><table><thead><tr>${th("name", "Player", "l")}<th class="l">Status</th>${th("price", "Price now")}${th("buy", "Buy ≤")}${th("sell", "List at")}${th("net", "Net")}${th("roi", "ROI", "hide-t")}${th("ch24", "24h", "hide-m")}<th class="hide-t">${ctx.trendLabel()}</th><th class="hide-t">Buy – now – list</th><th><span class="sr">Action</span></th></tr></thead><tbody>
        ${rows.map(({ r, label, net, roi }, i) => { const c = r.c; return `<tr data-id="${c.id}">${ctx.who(c, r.name, `${esc(c.rarity || "")} · ${label}${r.have ? ` · you have ${r.have}` : ""}${ctx.buyNotes(r)}`)}
          <td class="l">${ctx.statusTag(r)}</td><td data-price="${c.id}">${fmt(r.m)}</td><td>${ctx.px(r.buyMax, "buyp")}</td><td>${ctx.px(r.sell, "lst")}</td>
          <td class="${net > 0 ? "pos" : "neg"}">${fmt(net)}</td><td class="hide-t">${roi.toFixed(1)}%</td>
          <td class="hide-m">${pct((c.ch || {})["24h"])}</td><td class="hide-t">${UI.spark(c.spark)}</td>
          <td class="hide-t">${UI.ladder({ lo: c.lo24, hi: c.hi24, buy: r.buyMax, price: r.m, sell: r.sell })}</td>
          <td class="act"><button class="btn buy" type="button" data-hbuy="${i}">Bought</button></td></tr>`; }).join("")}</tbody></table></div>`;
    }
    function opportunitiesCard(v, lazy, big) {
      const all = opportunities(v, lazy, big), pick = METHODS.includes(S.f.homeMethod) ? S.f.homeMethod : "All";
      const match = all.filter(o => (pick === "All" || o.method === pick) && (!S.f.homeNow || isReady(o))), rows = sorted(match), shown = S.homeAll ? rows : rows.slice(0, ROWS);
      S.homeBuys = shown.map(o => o.r); ctx.showRows("home", all.map(asRow));
      const seg = ["All", ...METHODS].map(k => `<button type="button" data-hmethod="${k}" aria-pressed="${pick === k}">${k}<small>${k === "All" ? all.length : all.filter(o => o.method === k).length}</small></button>`).join("");
      const ready = all.filter(isReady).length;
      const none = v.paused ? UI.empty("stop", "Buying is paused", esc(ctx.PASS_PAUSED[v.paused]))
        : all.length ? UI.empty("search", "No card matches the filter", "Choose All, or turn off Buy now only.")
        : UI.empty("inbox", "No card is at a good price right now", "The list updates every minute. You do not need to refresh.");
      return `<section class="card flush"><div class="ch"><div><h2>Trading opportunities</h2><p class="mut">${ready ? `<b class="pos">${ready}</b> can be bought right now, ${all.length - ready} to snipe or bid on` : `${all.length} to snipe or bid on, none at the max price this minute`}</p></div>
        <div class="tools">${ctx.sortTool("home", [["", "Best first"], ["net", "Net"], ["roi", "ROI"], ["price", "Price now"], ["buy", "Buy ≤"], ["sell", "List at"], ["ch24", "24h change"], ["name", "Player"]], S.homeSort)}<div class="seg" role="group" aria-label="Method">${seg}</div><label class="chk"><input type="checkbox" id="home-now" name="home-now"${S.f.homeNow ? " checked" : ""}>Buy now only</label></div></div>
        ${shown.length ? oppTable(shown) : none}
        ${rows.length > ROWS ? `<button class="more" type="button" id="home-all">${S.homeAll ? "Show fewer" : `Show all ${rows.length}`}</button>` : ""}
        ${!v.paused && big.paused ? `<p class="foot">${esc(ctx.METHOD_PAUSED[big.paused])} This applies to Expensive Cards and the cheap cards in Lazy Trading.</p>` : ""}</section>`;
    }

    // ---------------------------------------------------------- korten du har
    // Kort i Pass som ska sänkas först, sedan övriga positioner som inte ska ligga kvar.
    function attention(passOpen) {
      const lower = passOpen.filter(o => o.lowerTo), ids = new Set(lower.map(o => o.p.id)), state = ctx.regime().state;
      const rest = S.positions.filter(p => !p.sellPrice && !ids.has(p.id))
        .map(p => { const c = ctx.cardOf(p.eaId); return { p, c, ps: R.positionStatus(p, c, S.data.events, state, now()) }; })
        .filter(a => a.ps && a.ps.level !== "HOLD" && a.ps.reasons[0] !== "No current price for the card");      // kort utan id går inte att följa
      return { lower, rest };
    }
    function actionCard({ lower, rest }, title = "Your cards need attention") {
      const n = lower.length + rest.length;
      const item = (c, p, tag, why, from, to, buttons, price) => {
        const net = to ? R.netProfit(p.buyPrice, to) * p.qty : null, diff = from && to ? to - from : null;
        return `<li>${UI.thumb(c, p.name)}<div class="ai"><div class="an">${c ? `<a class="pn" href="#card=${c.id}">${esc(p.name)}</a>` : `<b class="pn">${esc(p.name)}</b>`} <span class="rt">${esc(p.rating || "")}</span>${tag}</div>
          <div class="ap">${from ? (to ? `<s>${fmt(from)}</s>` : `<span class="mut">listed at ${fmt(from)}</span>`) : ""}${to ? ctx.px(to, "lst") : ""}${diff ? `<span class="mut">${diff > 0 ? "+" : "−"}${fmt(Math.abs(diff))}</span>` : ""}${net != null ? `<span class="mut">net ${signed(net)}</span>` : ""}${price ? `<span>now ${fmt(price)}</span>` : ""}</div><div class="sub">${esc(UI.nums(why))}</div></div><div class="ab">${buttons}</div></li>`;
      };
      const rows = [...lower.map(o => item(ctx.cardOf(o.p.eaId), o.p, ctx.tag("LOWER", "warn"), o.reasons[0].split(" – lower")[0], o.p.targetSell, o.lowerTo,
        `<button class="btn buy" type="button" data-plower="${esc(o.p.id)}" data-tip="You have lowered the price in the game">Lowered</button><button class="btn" type="button" data-psold="${esc(o.p.id)}">Sold for ${fmt(o.p.targetSell)}</button>`)),
      ...rest.map(a => item(a.c, a.p, a.ps.level === "SELL" ? ctx.tag("SELL", "sell") : ctx.tag("CHECK", "warn"), a.ps.reasons[0] || "", a.p.targetSell, null,
        `<button class="btn" type="button" data-sold="${esc(a.p.id)}">Log sale</button>`, a.c && a.c.price))];
      return `<section class="card flush"><div class="ch"><div><h2>${title} <span class="n">${n}</span></h2><p class="mut">${lower.length ? "The blue price is what to list at now" : n ? "The reason is under each card" : "Checked against the latest prices"}</p></div><a class="btn sm" href="#portfolio">Portfolio</a></div>
        ${n ? `<ul class="acts">${rows.join("")}</ul>` : UI.empty("check", "Nothing to do", S.positions.some(p => !p.sellPrice) ? "Leave your cards listed. They show up here when a price should be changed." : "Log a buy with Bought, and the card is followed here until it is sold.")}</section>`;
    }

    // ---------------------------------------------------------- pengar
    function stats() {
      const st = R.stats(S.positions, ctx.currentPrice, now()), cap = R.capital(S.settings, S.positions, st.realized);
      const sum = (from, to) => S.positions.filter(p => p.sellPrice && now() - p.sellTs >= from && now() - p.sellTs < to).reduce((a, p) => ({ net: a.net + R.tradeNet(p), n: a.n + 1 }), { net: 0, n: 0 });
      // Jämförelsen visas bara när perioden före har en vinst att jämföra med.
      const versus = (cur, span, what) => { const before = sum(span, 2 * span); return before.net > 0 ? `${pct((cur - before.net) / before.net * 100, 0)} vs ${what}` : null; };
      const day = sum(0, DAY), week = sum(0, 7 * DAY), line = UI.profitSeries(S.positions, R.tradeNet, "7D", now()).points.map(p => p.sum);
      const sales = n => `${n} ${n === 1 ? "sale" : "sales"}`;
      const mini = line.length >= 3 ? `<span class="mini">${UI.spark(line.map((v, _, a) => v - Math.min(0, ...a) + 1), 92, 30)}</span>` : "";
      return `<div class="stats">${ctx.stat("coins", "Available coins", fmt(cap.available), `of ${fmt(cap.bank)}, ${fmt(cap.reserve)} kept in reserve`)}
        ${ctx.stat("box", "Invested coins", fmt(cap.invested), `${R.cardCount(st.open)}, unrealized ${signed(st.unrealized)}`)}
        ${ctx.stat("profit", "Today’s profit", signed(st.today), [`${sales(day.n)} in 24 h`, versus(st.today, DAY, "the day before")].filter(Boolean).join(", "))}
        ${ctx.stat("week", "Weekly profit", signed(st.week), [`${sales(week.n)} in 7 days`, versus(st.week, 7 * DAY, "the week before")].filter(Boolean).join(", "), mini)}</div>`;
    }
    function profitCard() {
      const range = UI.RANGES[S.f.range] !== undefined ? S.f.range : "7D", st = R.stats(S.positions, ctx.currentPrice, now()), series = UI.profitSeries(S.positions, R.tradeNet, range, now());
      const seg = Object.keys(UI.RANGES).map(k => `<button type="button" data-range="${k}" aria-pressed="${k === range}">${k}</button>`).join("");
      return `<section class="card flush"><div class="ch"><div><h2>Profit</h2><p class="mut">After 5% tax, from your logged sales</p></div><div class="seg" role="group" aria-label="Time range">${seg}</div></div>
        <div class="pf"><div><small>Realized, ${range === "ALL" ? "all time" : range}</small><b>${signed(series.total)}</b></div><div><small>Unrealized now</small><b>${signed(st.unrealized)}</b></div><div><small>Sales</small><b>${series.sales}</b></div></div>
        ${series.sales ? UI.profitChart(series, st.unrealized, range, root.innerWidth < 640 ? 360 : 640) + `<div class="legend"><span><i class="r"></i>Realized</span><span><i class="u"></i>With open cards sold at today’s price</span></div>`
          : UI.empty("week", st.closed ? "No sales in this period" : "No sales logged yet", st.closed ? "Choose a longer time range." : "Press Log sale when a card sells. The chart is built only from your own trades.")}</section>`;
    }

    function viewHome() {
      const opts = { ...ctx.ideaOpts(), stale: ctx.stale() }, big = ctx.methodLists();
      const v = R.passView(S.data.cards, S.settings, S.positions, opts), lazy = R.lazyList(S.data.cards, S.settings, S.positions, opts);
      S.passOpen = v.open;
      const release = R.releaseWarning(S.data, now());
      const lead = v.paused ? ["err", "Do not buy right now", ctx.PASS_PAUSED[v.paused]] : release ? ["warn", "Buy fewer cards now", release]
        : big.paused ? ["warn", "Buy carefully", ctx.METHOD_PAUSED[big.paused].replace(/ Buy nothing now.*$/, "") + " Trading Session is open, Expensive Cards is paused."] : ["ok", "OK to buy", "The market is calm enough for every method."];
      return ctx.banners(lead) + stats() + opportunitiesCard(v, lazy, big) + `<div class="duo">${actionCard(attention(v.open))}${profitCard()}</div>
        <div class="duo">${v.paused ? "" : ctx.planCard()}${ctx.notifCard()}</div>`;
    }
    const keep = fields => { S.f = { ...S.f, ...fields }; save("filters", S.f); ctx.render(); };
    function bindProfit() {
      document.querySelectorAll("[data-range]").forEach(el => el.onclick = () => keep({ range: el.dataset.range }));
      document.querySelectorAll("[data-chart]").forEach(UI.bindChart);
    }
    function bindHome() {
      bindProfit(); ctx.bindPositions();
      document.querySelectorAll("[data-hbuy]").forEach(el => el.onclick = async () => { if (await ctx.logBuy(S.homeBuys[+el.dataset.hbuy])) ctx.render(); });
      document.querySelectorAll("[data-hmethod]").forEach(el => el.onclick = () => keep({ homeMethod: el.dataset.hmethod }));
      document.querySelectorAll("[data-hsort]").forEach(el => el.onclick = () => { const key = el.dataset.hsort, old = S.homeSort; S.homeSort = { key, dir: old && old.key === key ? -old.dir : key === "name" ? 1 : -1 }; ctx.render(); });
      ctx.bindSort("home", (key, dir) => { S.homeSort = key ? { key, dir } : null; ctx.render(); });
      const only = $("#home-now"), all = $("#home-all");
      if (only) only.onchange = () => keep({ homeNow: only.checked });
      if (all) all.onclick = () => { S.homeAll = !S.homeAll; ctx.render(); };
    }

    // ---------------------------------------------------------- marknaden
    const median = list => { const a = list.filter(v => v != null).sort((x, y) => x - y); return a.length ? a[Math.floor(a.length / 2)] : null; };
    function groupRows() {
      const big = S.data.cards.filter(c => c.price >= MIN_GROUP_PRICE && c.group), names = [...new Set(big.map(c => c.group))].sort();
      return names.map(g => {
        const cards = big.filter(c => c.group === g), ch = k => cards.map(c => (c.ch || {})[k]).filter(v => v != null), day = ch("24h");
        return { g, n: cards.length, h1: median(ch("1h")), h6: median(ch("6h")), h24: median(day), down: day.length ? day.filter(v => v < 0).length / day.length * 100 : null };
      });
    }
    // Korten som rört sig mest senaste dygnet. Udda priser (nu eller för ett dygn sedan) och kort som knappt byts räknas inte.
    function movers(dir) {
      return S.data.cards.filter(c => !/^Card #/.test(ctx.nameOf(c)) && c.price >= MIN_MOVER_PRICE && (c.liq ?? 0) >= 0.4 && !(c.flags || []).length && !c.holo && (c.ch || {})["24h"] != null && R.oddPrice(c, c.price) !== "far" && R.oddPrice(c, c.price / (1 + c.ch["24h"] / 100)) !== "far" && c.ch["24h"] * dir > 0)
        .sort((a, b) => (b.ch["24h"] - a.ch["24h"]) * dir).slice(0, MOVERS);
    }
    function viewMarket() {
      const reg = ctx.regime(), own = S.data.regime || {}, events = (S.data.events || []).map(e => ({ ...e, ts: Date.parse(e.at) })).filter(e => e.ts > now()).sort((a, b) => a.ts - b.ts);
      const bar = v => (v == null ? "" : `<span class="dbar" aria-hidden="true"><i class="${v >= 0 ? "up" : "down"}" style="width:${Math.min(50, Math.abs(v) * 5)}%"></i></span>`);
      const list = dir => movers(dir).map(c => `<tr data-id="${c.id}">${ctx.who(c, ctx.nameOf(c), esc(c.rarity || ""))}<td data-price="${c.id}">${fmt(c.price)}</td><td>${pct(c.ch["24h"])}</td><td class="hide-m">${UI.spark(c.spark)}</td></tr>`).join("");
      const head = `<tr><th class="l">Player</th><th>Price now</th><th>24h</th><th class="hide-m">${ctx.trendLabel()}</th></tr>`;
      const table = (title, text, dir) => `<section class="card flush"><div class="ch"><div><h2>${title}</h2><p class="mut">${text}</p></div></div>${list(dir) ? `<div class="tw"><table><thead>${head}</thead><tbody>${list(dir)}</tbody></table></div>` : UI.empty("inbox", "No card has moved that way in 24 h")}</section>`;
      const when = ts => new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(ts);
      return ctx.banners() + `<div class="stats">${ctx.stat("market", "Market status", `<span style="color:${ctx.REGC[reg.state]}">${esc(reg.state)}</span>`, esc(reg.reason || ""))}
        ${ctx.stat("clock", "Median change 6 h", pct(own.m6), `${fmt(own.n)} cards from 5,000 coins`)}${ctx.stat("calendar", "Median change 24 h", pct(own.m24), "same cards")}
        ${ctx.stat("alert", "Falling fast", own.down_share != null ? `${Math.round(own.down_share * 100)}%` : "–", "share down more than 5% in 6 h")}</div>
        <div class="duo"><section class="card flush"><div class="ch"><div><h2>By card type</h2><p class="mut">Median change, tracked cards from ${fmt(MIN_GROUP_PRICE)} coins</p></div></div>
        <div class="tw"><table><thead><tr><th class="l">Type</th><th>1h</th><th>6h</th><th>24h</th><th class="hide-w"><span class="sr">24h bar</span></th><th>Down in 24h</th><th class="hide-m">Cards</th></tr></thead><tbody>
        ${groupRows().map(r => `<tr><td class="l"><b>${esc(r.g)}</b></td><td>${pct(r.h1)}</td><td>${pct(r.h6)}</td><td>${pct(r.h24)}</td><td class="hide-w">${bar(r.h24)}</td><td>${r.down == null ? "–" : Math.round(r.down) + "%"}</td><td class="hide-m">${fmt(r.n)}</td></tr>`).join("")}</tbody></table></div></section>
        <div class="stack">${ctx.planCard()}<section class="card flush"><div class="ch"><h2>Upcoming content</h2></div>${events.length ? `<ul class="cal">${events.map(e => `<li>${UI.icon("calendar")}<b>${esc(e.label)}</b><span>${when(e.ts)}</span><em>in ${ctx.leftText(e.ts - now())}</em></li>`).join("")}</ul>` : UI.empty("calendar", "No release is known right now")}</section></div></div>
        <div class="duo">${table("Biggest rises", "Last 24 h, cards from 20,000 that trade often", 1)}${table("Biggest falls", "A fall alone is not a reason to buy", -1)}</div>${S.market ? '<p class="foot">FUTBIN’s index, gainers and losers are in <a href="#popular">Popular</a>.</p>' : ""}`;
    }
    return { bestRow, viewHome, bindHome, viewMarket, profitCard, bindProfit, attention, actionCard };
  };
})(typeof self !== "undefined" ? self : this);
