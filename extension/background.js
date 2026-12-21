// Klick på ikonen: öppna/stäng panelen på fut.gg, annars öppna Momentum-sidan.
chrome.action.onClicked.addListener(async (tab) => {
  if (tab.url && tab.url.startsWith("https://www.fut.gg/")) {
    chrome.tabs.sendMessage(tab.id, { type: "toggle" }).catch(() => {});
  } else {
    chrome.tabs.create({ url: "https://www.fut.gg/players/momentum/?hours=%226%22" });
  }
});

// Hämtar din egen FUT EDGE-data (Vercel) åt panelen.
chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg.type !== "getData") return;
  chrome.storage.sync.get({ apiUrl: "", key: "" }).then(async ({ apiUrl, key }) => {
    if (!apiUrl) return reply({ error: "Ange din Vercel-adress under Alternativ." });
    try {
      const url = apiUrl.replace(/\/+$/, "") + "/api/data" + (key ? `?key=${encodeURIComponent(key)}` : "");
      const r = await fetch(url, { cache: "no-store" });
      const j = await r.json();
      reply(r.ok ? { data: j } : { error: j.error || `HTTP ${r.status}` });
    } catch (e) {
      reply({ error: String(e) });
    }
  });
  return true;
});
