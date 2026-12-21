#!/usr/bin/env python3
"""FUT EDGE - insamlare.

Körs var 30:e minut av GitHub Actions. Per körning:
  1. FUT.GG:s CDN-manifest (1 litet anrop)
  2. Konsolens prisfil för alla kort (1 anrop, bara om den ändrats)
  3. Momentum 6h, specialkort, sida 1-2 (2 anrop)

Sparar egen prishistorik (history.json.gz) och skriver latest.json som
dashboarden läser. Inga EA-konton, inga skyddade anrop.
Kräver bara Python 3.10+ standardbibliotek.
"""
from __future__ import annotations

import argparse
import gzip
import json
import os
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from analysis import analyse_card, group_of, market_window  # noqa: E402
from statistics import median  # noqa: E402

UA = os.environ.get("FUT_EDGE_UA", "FUT-EDGE personal tool (low-rate, 30 min)")
CDN = "https://r2.fut.gg/27"
MOMENTUM_URL = ("https://www.fut.gg/api/fut/players/v2/momentum/6/"
                "?game=27&platform=ps5&excluded_quality_id=2,3,5,6,8,9&page={page}")
MOMENTUM_PAGES = int(os.environ.get("FUT_EDGE_MOMENTUM_PAGES", "2"))
ROTATE_PAGES = 2             # extra sidor per körning för att lära sig kortens grupp
GROUP_MIN_CARDS = 8
EVENTS_FILE = Path(__file__).parent / "events.json"
MIN_TRACK_PRICE = 2_000      # spara bara historik för kort från 2 000 coins
KEEP_HOURS = 96              # 4 dygn historik
MAX_CANDIDATES = 40
SPARK_POINTS = 48


def fetch_json(url: str, retries: int = 2):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
    for attempt in range(retries + 1):
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code == 429 and attempt < retries:
                time.sleep(20 * (attempt + 1))
                continue
            raise
        except urllib.error.URLError:
            if attempt < retries:
                time.sleep(5)
                continue
            raise
    return None


def decode_price_blob(blob: dict) -> dict[int, int]:
    """FUT.GG-prisfilen: id kodade som id0 + kumulativa deltan i `d`."""
    ids = [blob["id0"]]
    for delta in blob["d"]:
        ids.append(ids[-1] + delta)
    return {i: p for i, p, s in zip(ids, blob["p"], blob["s"]) if s == 0 and p}


def load_history(path: Path) -> dict:
    if path.exists():
        with gzip.open(path, "rt", encoding="utf-8") as f:
            return json.load(f)
    return {"v": 1, "ts": [], "blob_hash": [], "prices": {}}


def save_history(path: Path, h: dict) -> None:
    with gzip.open(path, "wt", encoding="utf-8") as f:
        json.dump(h, f, separators=(",", ":"))


def add_snapshot(h: dict, ts: int, blob_hash: str, prices: dict[int, int]) -> None:
    n = len(h["ts"])
    h["ts"].append(ts)
    h["blob_hash"].append(blob_hash)
    store = h["prices"]
    for cid, p in prices.items():
        key = str(cid)
        if key not in store:
            if p < MIN_TRACK_PRICE:
                continue
            store[key] = [None] * n
        store[key].append(p)
    for key, arr in store.items():
        if len(arr) < n + 1:
            arr.append(None)


def prune(h: dict, now: int) -> None:
    cutoff = now - KEEP_HOURS * 3600
    keep_from = next((i for i, t in enumerate(h["ts"]) if t >= cutoff), len(h["ts"]))
    if keep_from == 0:
        return
    h["ts"] = h["ts"][keep_from:]
    h["blob_hash"] = h["blob_hash"][keep_from:]
    for key in list(h["prices"]):
        arr = h["prices"][key][keep_from:]
        if any(arr):
            h["prices"][key] = arr
        else:
            del h["prices"][key]


def price_change(h: dict, hours: float) -> dict[str, float]:
    """Procentuell förändring per kort mellan senaste snapshot och ~`hours` sedan."""
    ts = h["ts"]
    if len(ts) < 2:
        return {}
    target = ts[-1] - hours * 3600
    i = min(range(len(ts)), key=lambda k: abs(ts[k] - target))
    if abs(ts[i] - target) > 1.5 * 3600 or i == len(ts) - 1:
        return {}
    out = {}
    for key, arr in h["prices"].items():
        a, b = arr[i], arr[-1]
        if a and b:
            out[key] = (b / a - 1) * 100
    return out


def group_moves(h: dict, meta: dict, now: int) -> dict:
    """Median-rörelse per grupp, bara från egen historik (alla spårade kort).

    FUT.GG:s 6h-värden används inte här: de kort vi ser därifrån är de som
    rört sig mest, så medianen skulle bli snedvriden.
    """
    cards = meta.get("cards", {})
    result: dict[str, dict] = {}
    for label, hours in (("6h", 6), ("24h", 24)):
        ch = price_change(h, hours)
        buckets: dict[str, list[float]] = {}
        for key, pct in ch.items():
            c = cards.get(key)
            if c:
                buckets.setdefault(group_of(c["r"]), []).append(pct)
        for g, vals in buckets.items():
            if len(vals) >= GROUP_MIN_CARDS:
                result.setdefault(g, {})[label] = round(median(vals), 1)
                result[g]["n"] = max(result[g].get("n", 0), len(vals))
    return result


def card_points(h: dict, cid: int):
    arr = h["prices"].get(str(cid), [])
    return list(zip(h["ts"], arr))


def run(data_dir: Path, offline_blob: Path | None = None, offline_momentum: Path | None = None) -> dict:
    data_dir.mkdir(parents=True, exist_ok=True)
    hist_path = data_dir / "history.json.gz"
    h = load_history(hist_path)
    now = int(time.time())
    errors: list[str] = []

    # 1-2. Prisfil
    prices: dict[int, int] = {}
    blob_hash = ""
    try:
        if offline_blob:
            blob = json.loads(offline_blob.read_text())
            blob_hash = "offline"
        else:
            manifest = fetch_json(f"{CDN}/manifest.json")
            blob_hash = manifest["player-prices-ps5"]
            version = manifest.get("_version", 1)
            blob = None
            if h["blob_hash"] and h["blob_hash"][-1] == blob_hash:
                errors.append("prisfilen oförändrad sedan förra körningen")
                prices = {int(k): v[-1] for k, v in h["prices"].items() if v and v[-1]}
            else:
                blob = fetch_json(f"{CDN}/player-prices-ps5.v{version}.{blob_hash}.json")
        if blob:
            prices = decode_price_blob(blob)
            add_snapshot(h, now, blob_hash, prices)
    except Exception as e:  # nätverk/format: fortsätt med det vi har
        errors.append(f"prisfil: {e}")

    prune(h, now)
    save_history(hist_path, h)

    # 3. Momentum: sida 1-2 (största fallen) + två roterande sidor för kortens grupp
    meta_path = data_dir / "meta.json"
    meta = json.loads(meta_path.read_text()) if meta_path.exists() else {"cursor": MOMENTUM_PAGES + 1, "cards": {}}
    momentum: list[dict] = []
    seen: list[dict] = []
    try:
        if offline_momentum:
            momentum = json.loads(offline_momentum.read_text())["data"]
            seen = list(momentum)
        else:
            total_pages = None
            for page in range(1, MOMENTUM_PAGES + 1):
                d = fetch_json(MOMENTUM_URL.format(page=page))
                momentum.extend(d.get("data", []))
                total_pages = max(1, -(-int(d.get("total") or 0) // 30))
                time.sleep(2)
            seen = list(momentum)
            cursor = meta.get("cursor", MOMENTUM_PAGES + 1)
            for _ in range(ROTATE_PAGES):
                if not total_pages or total_pages <= MOMENTUM_PAGES:
                    break
                if cursor > total_pages:
                    cursor = MOMENTUM_PAGES + 1
                d = fetch_json(MOMENTUM_URL.format(page=cursor))
                seen.extend(d.get("data", []))
                cursor += 1
                time.sleep(2)
            meta["cursor"] = cursor
    except Exception as e:
        errors.append(f"momentum: {e}")
    for m in seen:
        if m.get("eaId"):
            meta["cards"][str(m["eaId"])] = {"r": m.get("rarityName", ""), "t": now,
                                            "m6": -float(m.get("momentumPercentage") or 0)}
    meta_path.write_text(json.dumps(meta, ensure_ascii=False, separators=(",", ":")))

    events = json.loads(EVENTS_FILE.read_text()) if EVENTS_FILE.exists() else []
    window = market_window(now, events)
    groups = group_moves(h, meta, now)

    candidates = []
    for m in momentum:
        # FUT.GG-API:t: positivt värde = prisfall. Vi visar fall som negativt.
        pct = -float(m.get("momentumPercentage") or 0)
        cid = m.get("eaId")
        current = prices.get(cid) or m.get("currentDbPrice")
        if not cid or not current or pct > -5:
            continue
        pts = card_points(h, cid)
        grp = group_of(m.get("rarityName", ""))
        a = analyse_card(pts, now, int(current), pct, m.get("rarityName", ""),
                         momentum_ref=m.get("currentDbPrice"),
                         group_move=groups.get(grp), buy_ok=window["buy_ok"])
        spark = [p for _, p in pts if p][-SPARK_POINTS:]
        candidates.append({
            "id": cid,
            "name": m.get("commonName") or m.get("cardName"),
            "rating": m.get("overall"),
            "rarity": m.get("rarityName"),
            "url": "https://www.fut.gg" + (m.get("url") or ""),
            "img": m.get("cardImageUrl"),
            "price": int(current),
            "mom6h": round(pct, 2),
            "group": grp,
            "spark": spark,
            **a,
        })
    # Kort med egen graf först. Kort utan graf rankas inte, bara efter 6h-fall.
    candidates.sort(key=lambda c: (c["basis"] != "graf",
                                   -c["score"] if c["basis"] == "graf" else c["mom6h"]))

    hours = (now - h["ts"][0]) / 3600 if h["ts"] else 0
    latest = {
        "generated_at": now,
        "last_snapshot": h["ts"][-1] if h["ts"] else None,
        "history_hours": round(hours, 1),
        "tracked_cards": len(h["prices"]),
        "platform": "konsol (PS + Xbox)",
        "errors": errors,
        "market": {"window": window, "groups": groups},
        "candidates": candidates[:MAX_CANDIDATES],
    }
    (data_dir / "latest.json").write_text(json.dumps(latest, ensure_ascii=False, separators=(",", ":")))
    return latest


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data-dir", default="data")
    ap.add_argument("--offline-blob")
    ap.add_argument("--offline-momentum")
    args = ap.parse_args()
    latest = run(Path(args.data_dir),
                 Path(args.offline_blob) if args.offline_blob else None,
                 Path(args.offline_momentum) if args.offline_momentum else None)
    print(f"{len(latest['candidates'])} kandidater, {latest['tracked_cards']} kort spåras, "
          f"{latest['history_hours']} h historik")
    for e in latest["errors"]:
        print("OBS:", e)
    return 0


if __name__ == "__main__":
    sys.exit(main())
