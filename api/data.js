// Vercel-funktion: hämtar latest.json från grenen "data" i ditt privata repo.
// Miljövariabler i Vercel:
//   GH_REPO       t.ex. jontte1208/fut-edge
//   GH_TOKEN      fine-grained token med läsrätt (Contents: Read) till repot
//   DASHBOARD_KEY valfri nyckel, öppna sidan med ?key=DIN_NYCKEL en gång
export default async function handler(req, res) {
  const key = process.env.DASHBOARD_KEY;
  if (key && req.query.key !== key) {
    res.status(401).json({ error: "Fel eller saknad nyckel" });
    return;
  }
  const repo = process.env.GH_REPO;
  const token = process.env.GH_TOKEN;
  if (!repo || !token) {
    res.status(500).json({ error: "GH_REPO eller GH_TOKEN saknas i Vercel" });
    return;
  }
  try {
    const r = await fetch(
      `https://api.github.com/repos/${repo}/contents/latest.json?ref=data`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.github.raw+json",
          "User-Agent": "fut-edge",
        },
      }
    );
    if (!r.ok) {
      res.status(502).json({ error: `GitHub svarade ${r.status}` });
      return;
    }
    res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate=300");
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.status(200).send(await r.text());
  } catch (e) {
    res.status(502).json({ error: String(e) });
  }
}
