// FC27 Trading Radar – bakgrund.
// Hämtar radarns data (cards.json, paper.json, latest.json) från GitHub-repot, cachar den
// och skickar notiser om nya köpsignaler. Repot är publikt: ingen token behövs för att läsa.
// En token behövs bara för "Mät nu". Inga anrop mot EA; FUT.GG:s publika prisfiler läses för livepriser.
importScripts("lib.js");
try { importScripts("token.local.js"); } catch (e) { /* ingen inbyggd token */ }

// ------------------------------------------------------------ automatisk omladdning
// När uppdatera.bat har skrivit nya filer i mappen laddar tillägget om sig självt.
async function checkLocalUpdate() {
  try {
    const r = await fetch(chrome.runtime.getURL("manifest.json"), { cache: "no-store" });
    const disk = (await r.json()).version;
    if (disk && disk !== chrome.runtime.getManifest().version) chrome.runtime.reload();
  } catch (e) { /* ignorera */ }
}
chrome.alarms.create("localUpdate", { periodInMinutes: 1 });
checkLocalUpdate();

const FILES = ["cards.json", "paper.json", "latest.json", "backtest.json"];
const CACHE_MS = 4 * 60 * 1000;
const memo = {};

async function cfg() {
  const c = await chrome.storage.sync.get({ repo: "jontte1208/fut-edge", ghToken: "" });
  // Inbyggd token används när ingen är sparad, så att den aldrig behöver skrivas in igen.
  if (!c.ghToken && self.RADAR_DEFAULT_TOKEN) c.ghToken = self.RADAR_DEFAULT_TOKEN;
  return c;
}

async function getFile(file, force) {
  if (!FILES.includes(file)) throw new Error("okänd fil");
  const hit = memo[file];
  if (!force && hit && Date.now() - hit.t < CACHE_MS) return hit.data;
  const { repo, ghToken } = await cfg();
  let r;
  if (ghToken) {
    r = await fetch(`https://api.github.com/repos/${repo}/contents/${file}?ref=data`, {
      headers: { Authorization: `Bearer ${ghToken}`, Accept: "application/vnd.github.raw+json" },
      cache: "no-store",
    });
    // Ogiltig eller utgången token: läs publikt i stället.
    if (r.status === 401 || r.status === 403) r = null;
  }
  if (!r) r = await fetch(`https://raw.githubusercontent.com/${repo}/data/${file}`, { cache: "no-store" });
  if (r.status === 404 && file !== "latest.json") throw new Error(`GitHub hittar inte ${file}: insamlingen har inte skapat filen ännu, eller så är repot inte publikt.`);
  if (!r.ok) throw new Error(`GitHub svarade ${r.status}. Kontrollera repot under Inställningar.`);
  const data = await r.json();
  memo[file] = { t: Date.now(), data };
  return data;
}

// Startar insamlingen på GitHub direkt (kräver att token har Actions: Read and write).
let lastDispatch = 0;
async function measureNow() {
  if (Date.now() - lastDispatch < 10 * 60000) return { error: "Mätning startades nyss – vänta några minuter." };
  const { repo, ghToken } = await cfg();
  if (!ghToken) return { error: "\"Mät nu\" kräver en egen GitHub-token. Mätningen sker ändå automatiskt var 5:e minut." };
  const r = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/collect.yml/dispatches`, {
    method: "POST",
    headers: { Authorization: `Bearer ${ghToken}`, Accept: "application/vnd.github+json", "Content-Type": "application/json" },
    body: JSON.stringify({ ref: "main" }),
  });
  if (r.status === 204) { lastDispatch = Date.now(); return { ok: true }; }
  if (r.status === 403 || r.status === 404) return { error: "Token saknar rätt att starta mätningen. Lägg till Actions: Read and write på din token på GitHub (se instruktion i dashboarden)." };
  return { error: `GitHub svarade ${r.status}` };
}

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg.type === "getFile" || msg.type === "getData") {
    const file = msg.type === "getData" ? "latest.json" : msg.file;
    getFile(file, msg.force).then(data => reply({ data }), e => reply({ error: e.message || String(e) }));
    return true;
  }
  if (msg.type === "getLive") {
    getLive(msg.ids).then(r => reply(r), e => reply({ error: e.message || String(e) }));
    return true;
  }
  if (msg.type === "measureNow") {
    measureNow().then(r => reply(r), e => reply({ error: e.message || String(e) }));
    return true;
  }
  if (msg.type === "openDashboard") {
    chrome.tabs.create({ url: chrome.runtime.getURL("dashboard.html" + (msg.hash || "")) });
  }
});

// Ikonen öppnar alltid dashboarden. Panelen på fut.gg/futbin öppnas med knappen på sidan.
chrome.action.onClicked.addListener(() => {
  chrome.tabs.create({ url: chrome.runtime.getURL("dashboard.html") });
});

// ------------------------------------------------------------ notiser
chrome.runtime.onInstalled.addListener(() => chrome.alarms.create("radar", { periodInMinutes: 5, delayInMinutes: 1 }));
chrome.runtime.onStartup.addListener(() => chrome.alarms.create("radar", { periodInMinutes: 5, delayInMinutes: 1 }));
// Äldre installationer hade 15 min: byt intervall utan att nollställa ett larm som redan stämmer.
chrome.alarms.get("radar", a => { if (!a || a.periodInMinutes !== 5) chrome.alarms.create("radar", { periodInMinutes: 5, delayInMinutes: 1 }); });

chrome.alarms.onAlarm.addListener(async a => {
  if (a.name === "localUpdate") return checkLocalUpdate();
  if (a.name !== "radar") return;
  try { await checkSignals(); } catch (e) { /* tyst: ingen token eller nätverk */ }
});

// Skapar notisen och sparar den i en logg som dashboarden visar ("Senaste notiser").
function notify(id, opts, log, entry) {
  chrome.notifications.create(id, Object.assign({ type: "basic", iconUrl: "icon128.png" }, opts));
  log.unshift(Object.assign({ ts: Date.now(), title: opts.title, message: opts.message }, entry));
  log.length = Math.min(log.length, 40);
}

async function checkSignals() {
  const st = await chrome.storage.local.get({ settings: {}, positions: [], futbinPopular: null, notified: {}, watchlist: [], notifLog: [] });
  const log = st.notifLog;
  const s = Radar.withDefaults(st.settings);
  if (!s.notify) return;
  const data = await getFile("cards.json", true);
  const now = Date.now();
  // GitHub kan försena schemalagda körningar (särskilt nattetid). Är datan äldre än 15 min
  // och din token får starta mätningen: starta den själv (högst var 10:e minut).
  if ((now / 1000 - data.last_snapshot) / 60 > 15) { try { await measureNow(); } catch (e) { /* ingen token */ } }
  if ((now / 1000 - data.last_snapshot) / 60 > s.staleMinutes) return; // gammal data: inga notiser
  const regime = data.regime.state;
  const minRank = Radar.SIG_RANK[s.notifyMin] ?? 3;
  const release = Radar.releaseWarning(data, now) ? " · OBS: släpp nära, priserna kan falla" : "";
  const hits = [];
  for (const c of data.cards) {
    if (!c.name) continue;
    const { best } = Radar.bestFor(c, data.texts, s, st.futbinPopular, regime, now);
    if (Radar.SIG_RANK[best.signal] < minRank || !Radar.isBuy(best.signal)) continue;
    const key = `${c.id}:${best.key}`;
    if (now - (st.notified[key] || 0) < 6 * 3600000) continue;
    hits.push({ c, best, key });
  }
  hits.sort((x, y) => y.best.score - x.best.score);
  for (const { c, best, key } of hits.slice(0, 3)) {
    st.notified[key] = now;
    const how = best.buy_now ? `Köp nu ≤ ${best.max_buy.toLocaleString("sv-SE")}` : `Snipa ≤ ${best.max_buy.toLocaleString("sv-SE")}`;
    notify(key + ":" + now, { priority: 1,
      title: `${best.signal}: ${c.name} ${c.rating || ""}`,
      message: `${how} · sälj ${best.sell.toLocaleString("sv-SE")} · netto ${best.net.toLocaleString("sv-SE")} (${best.roi} %) · score ${best.score}${release}`,
    }, log, { kind: "buy", eaId: c.id });
  }
  // Köpförslag från grafen där priset redan ligger under köpgränsen
  if (s.ideaNotify !== false) {
    const ideas = Radar.buyIdeas(data.cards, s, { now, regime, events: data.events, pop: st.futbinPopular, limit: Infinity }).filter(r => r.buyNow && r.conf !== "LÅG");
    let sent = 0;
    for (const r of ideas) {
      const key = `idea:${r.c.id}`;
      if (sent >= 3 || now - (st.notified[key] || 0) < 3 * 3600000) continue;
      st.notified[key] = now; sent++;
      notify(key + ":" + now, { priority: 2,
        title: `Köpläge: ${r.name} ${r.c.rating || ""}`,
        message: `Köp ≤ ${r.buyMax.toLocaleString("sv-SE")} (nu ${r.m.toLocaleString("sv-SE")}) · lista ${r.sell.toLocaleString("sv-SE")} · netto ${r.net.toLocaleString("sv-SE")} · säkerhet ${r.conf}${release}`,
      }, log, { kind: "idea", eaId: r.c.id });
    }
  }
  // Bevakade kort: pris når ditt mål
  for (const w of st.watchlist) {
    if (!w.target) continue;
    const c = data.cards.find(x => String(x.id) === String(w.eaId));
    const key = `watch:${w.eaId}`;
    if (c && c.price <= w.target && now - (st.notified[key] || 0) > 3 * 3600000) {
      st.notified[key] = now;
      notify(key + ":" + now, { priority: 2,
        title: `Bevakning: ${w.name}`,
        message: `Lägsta pris ${c.price.toLocaleString("sv-SE")} ≤ ditt mål ${w.target.toLocaleString("sv-SE")}`,
      }, log, { kind: "watch", eaId: w.eaId });
    }
  }
  // Exit-varningar för dina öppna positioner
  if (s.positionAlerts) {
    for (const p of st.positions.filter(x => !x.sellPrice)) {
      const c = data.cards.find(x => String(x.id) === String(p.eaId));
      const ps = Radar.positionStatus(p, c, data.events, regime, now);
      if (!ps || ps.level === "HÅLL") continue;
      const key = `pos:${p.id}:${ps.level}:${ps.reasons[0].slice(0, 20)}`;
      if (now - (st.notified[key] || 0) < 3 * 3600000) continue;
      st.notified[key] = now;
      notify(key + ":" + now, { priority: 2,
        title: `${ps.level === "SÄLJ" ? "Sälj" : "Varning"}: ${p.name}`, message: ps.reasons.join(" · ") }, log, { kind: "pos", eaId: p.eaId });
    }
  }
  // Dagsplanens viktigaste tider
  if (s.planAlerts) {
    const t = Radar.swedishTime(now), slot = `${t.wd}-${t.h}`;
    const plan = { "4-9": "Torsdag: veckans bästa köptillfälle – massbjud på budlistan nu",
      "3-11": "Onsdag: sälj dyrare kort före lunch", "5-18": "Fredag: innehållet släpps kl 19 – sälj eller sänk priset nu",
      "1-21": "Måndag kväll: lägg bud som slutar i natt" }[slot];
    const dayKey = `plan:${slot}:${new Date(now).toDateString()}`;
    if (plan && t.m >= 15 && !st.notified[dayKey]) {
      st.notified[dayKey] = now;
      notify(dayKey, { priority: 1, title: "FC27 Radar – dagsplan", message: plan }, log, { kind: "plan" });
    }
  }
  for (const k of Object.keys(st.notified)) if (now - st.notified[k] > 2 * 86400000) delete st.notified[k];
  await chrome.storage.local.set({ notified: st.notified, notifLog: log });
}

// Klick på en notis öppnar rätt ställe: kortet, portföljen eller budlistan.
chrome.notifications.onClicked.addListener(id => {
  let hash = "";
  const m = id.match(/^(?:watch:)?(\d+):/);
  if (id.startsWith("pos:")) hash = "#portfolio";
  else if (id.startsWith("idea:")) hash = "#ideas";
  else if (id.startsWith("plan:")) hash = "#bids";
  else if (m) hash = "#card=" + m[1];
  chrome.tabs.create({ url: chrome.runtime.getURL("dashboard.html" + hash) });
  chrome.notifications.clear(id);
});

// ------------------------------------------------------------ livepriser från FUT.GG
// FUT.GG:s publika prisfiler uppdateras med några minuters mellanrum. Dashboarden frågar
// var 3:e minut medan den är öppen, FUTBIN- och FUT.GG-panelen när de läser in korten. Filerna hämtas bara om manifestet
// visar en ny version: namnet byts med innehållet, så Chromes cache räcker även när bakgrundsskriptet startats om.
const CDN = "https://r2.fut.gg/27";
let LIVE = null, LIVE_CHECK = 0;
function decodeIds(blob) {
  const ids = [blob.id0];
  for (const d of blob.d) ids.push(ids[ids.length - 1] + d);
  return ids;
}
async function getJson(url, cache = "no-store") {
  let r = await fetch(url, { cache });
  if (!r.ok && cache === "force-cache") r = await fetch(url, { cache: "reload" });   // ett fel ska inte ligga kvar i cachen
  if (!r.ok) throw new Error(`FUT.GG svarade ${r.status}`);
  return { body: await r.json(), at: Date.parse(r.headers.get("last-modified")) || Date.now() };
}
// ts är när FUT.GG skrev filen, inte när den hämtades: annars ser en gammal fil nyare ut än priset på sidan du har öppen.
async function getLive(ids) {
  if (!LIVE || Date.now() - LIVE_CHECK > 150000) {
    LIVE_CHECK = Date.now();
    const { body: m } = await getJson(`${CDN}/manifest.json`);
    const v = m._version || 1, mh = m["player-prices-ps5"], dh = m["player-prices-ps5-dyn"] || "";
    if (!mh) throw new Error("FUT.GG:s manifest saknar prisfil");
    const key = mh + ":" + dh;
    if (!LIVE || (LIVE.key !== key && Date.now() - LIVE.fetched > 270000)) {   // ny fil hämtas högst var 4,5 min
      const { body: blob, at } = await getJson(`${CDN}/player-prices-ps5.v${v}.${mh}.json`, "force-cache");
      const all = decodeIds(blob), prices = {};
      let ts = at;
      all.forEach((id, i) => { if (blob.s[i] === 0 && blob.p[i]) prices[id] = blob.p[i]; });
      if (dh) {
        try {
          const { body: dyn, at: dynAt } = await getJson(`${CDN}/player-prices-ps5-dyn.v${v}.${dh}.json`, "force-cache");
          if (dyn.p && dyn.p.length === all.length) {
            all.forEach((id, i) => { if (dyn.s[i] === 0 && dyn.p[i]) prices[id] = dyn.p[i]; });
            ts = Math.max(ts, dynAt);
          }
        } catch (e) { /* huvudfilen räcker */ }
      }
      LIVE = { key, ts, fetched: Date.now(), prices };
    }
  }
  const out = {};
  for (const id of ids || []) if (LIVE.prices[id]) out[id] = LIVE.prices[id];
  return { ts: LIVE.ts, checked: LIVE_CHECK, prices: out };
}
