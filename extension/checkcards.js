// Kolla alla: öppnar kortens FUT.GG-sidor i bakgrunden, en i taget, väntar tills content.js sparat försäljningarna och stänger fliken.
// En i taget, för flikarna skriver till samma sparade lista och FUT.GG ska inte få många anrop på en gång. Bara i tillägget.
(function (root) {
  "use strict";
  // SETTLE_MS: content.js läser sidan varannan sekund, så den hinner läsa auktioner och graf som laddas efter försäljningarna.
  const PAGE_MS = 20000, POLL_MS = 500, SETTLE_MS = 2500, MAX_CARDS = 30, MAX_MISSES = 3;
  const HASH = "#kolla";      // content.js öppnar panelen, och läser sidan, även om du stängt av automatisk öppning
  const sleep = ms => new Promise(done => setTimeout(done, ms));
  const isCardPage = url => /^https:\/\/www\.fut\.gg\/players\/[^#?]+$/.test(url || "");

  let openTab = null;
  const closeTab = () => {
    const id = openTab;
    openTab = null;
    return id == null ? Promise.resolve() : chrome.tabs.remove(id).catch(() => {});      // du kan ha stängt fliken själv
  };

  // true när sidans försäljningar har sparats, false om det inte gick inom PAGE_MS.
  async function readCard(card, stopped) {
    if (!isCardPage(card.url)) return false;
    const start = Date.now();
    openTab = (await chrome.tabs.create({ url: card.url + HASH, active: false })).id;
    try {
      while (Date.now() - start < PAGE_MS && !stopped()) {
        await sleep(POLL_MS);
        const { pageVerdicts } = await chrome.storage.local.get({ pageVerdicts: {} }), seen = pageVerdicts[card.id];
        if (seen && seen.bidsTs >= start) { await sleep(SETTLE_MS); return true; }
      }
      return false;
    } finally { await closeTab(); }
  }

  // next(tried) ger nästa okollade kort, för listan ändras medan korten läses. Slutar när inga är kvar, efter MAX_CARDS kort eller
  // när MAX_MISSES sidor i rad inte gick att läsa.
  async function checkAll({ next, onStep, stopped }) {
    const tried = new Set();
    let read = 0, failed = 0, misses = 0;
    while (tried.size < MAX_CARDS && misses < MAX_MISSES && !stopped()) {
      const card = await next(tried);
      if (!card) break;
      tried.add(card.id);
      onStep(card, tried.size);
      if (await readCard(card, stopped)) { read++; misses = 0; } else if (!stopped()) { failed++; misses++; }
    }
    return { read, failed, blocked: misses >= MAX_MISSES };
  }

  root.RadarCheck = { checkAll, closeTab };
})(self);
