// Lagring och datahämtning som fungerar både i Chrome-tillägget och på
// mobilsidan (Vercel). I tillägget: chrome.storage + bakgrundsskriptet.
// På webben: localStorage + /api/data.
(function (root) {
  "use strict";
  const inExt = typeof chrome !== "undefined" && chrome.storage && chrome.storage.local;

  const Store = {
    inExtension: !!inExt,
    async get(key, def) {
      if (inExt) {
        const v = await chrome.storage.local.get({ [key]: def });
        return v[key];
      }
      try {
        const raw = localStorage.getItem("radar:" + key);
        return raw == null ? def : JSON.parse(raw);
      } catch (e) { return def; }
    },
    async set(key, val) {
      if (inExt) return chrome.storage.local.set({ [key]: val });
      try { localStorage.setItem("radar:" + key, JSON.stringify(val)); } catch (e) { /* fullt/privat läge */ }
    },
  };

  // Hämtar en datafil (cards.json, paper.json, latest.json) från din egen insamling.
  async function fetchData(file, force) {
    if (inExt) {
      const r = await chrome.runtime.sendMessage({ type: "getFile", file, force: !!force });
      if (!r || r.error) throw new Error((r && r.error) || "ingen data");
      return r.data;
    }
    let key = "";
    try {
      const q = new URLSearchParams(location.search).get("key");
      if (q) localStorage.setItem("radar:key", q);
      key = localStorage.getItem("radar:key") || "";
    } catch (e) { /* ignorera */ }
    const r = await fetch(`/api/data?file=${encodeURIComponent(file)}&key=${encodeURIComponent(key)}`, { cache: "no-store" });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `servern svarade ${r.status}`);
    return j;
  }

  root.RadarStore = Store;
  root.RadarFetch = fetchData;
})(typeof self !== "undefined" ? self : this);
