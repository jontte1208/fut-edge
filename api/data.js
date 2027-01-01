// Vercel-funktion: hämtar din data från grenen "data" i ditt privata repo.
// Miljövariabler i Vercel:
//   GH_REPO       t.ex. jontte1208/fut-edge
//   GH_TOKEN      fine-grained token med läsrätt (Contents: Read) till repot
//   DASHBOARD_KEY valfri nyckel, öppna sidan med ?key=DIN_NYCKEL en gång
const FILES = ["cards.json", "paper.json", "latest.json", "backtest.json"];

export default async function handler(req, res) {
  const key = process.env.DASHBOARD_KEY;
  if (key && req.query.key !== key) {
    res.status(401).json({ error: "Wrong or missing key. Open the page with ?key=YOUR_KEY once." });
    return;
  }
  const file = req.query.file || "latest.json";
  if (!FILES.includes(file)) {
    res.status(400).json({ error: "Unknown file" });
    return;
  }
  const repo = process.env.GH_REPO;
  const token = process.env.GH_TOKEN;
  if (!repo || !token) {
    res.status(500).json({ error: "GH_REPO or GH_TOKEN is missing in Vercel" });
    return;
  }
  try {
    const r = await fetch(`https://api.github.com/repos/${repo}/contents/${file}?ref=data`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github.raw+json", "User-Agent": "fut-edge" },
    });
    if (!r.ok) {
      res.status(502).json({ error: `GitHub responded ${r.status} for ${file}` });
      return;
    }
    res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate=300");
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.status(200).send(await r.text());
  } catch (e) {
    res.status(502).json({ error: String(e) });
  }
}
