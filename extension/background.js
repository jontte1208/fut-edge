// Klick på ikonen: öppna/stäng panelen på fut.gg, annars öppna Momentum-sidan.
chrome.action.onClicked.addListener(async (tab) => {
  if (tab.url && tab.url.startsWith("https://www.fut.gg/")) {
    chrome.tabs.sendMessage(tab.id, { type: "toggle" }).catch(() => {});
  } else {
    chrome.tabs.create({ url: "https://www.fut.gg/players/momentum/?hours=%226%22" });
  }
});

// Hämtar din egen FUT EDGE-data direkt från ditt privata GitHub-repo (gren "data").
// Token sparas bara i din Chrome och behöver bara läsrätt.
chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg.type !== "getData") return;
  chrome.storage.sync.get({ repo: "jontte1208/fut-edge", ghToken: "" }).then(async ({ repo, ghToken }) => {
    if (!ghToken) return reply({ error: "Lägg in din GitHub-token under Alternativ för kandidatlistan. Köpbeskedet på kortsidor fungerar ändå." });
    try {
      const r = await fetch(`https://api.github.com/repos/${repo}/contents/latest.json?ref=data`, {
        headers: { Authorization: `Bearer ${ghToken}`, Accept: "application/vnd.github.raw+json" },
        cache: "no-store",
      });
      if (!r.ok) return reply({ error: `GitHub svarade ${r.status}. Kontrollera token och repo.` });
      reply({ data: await r.json() });
    } catch (e) {
      reply({ error: String(e) });
    }
  });
  return true;
});
