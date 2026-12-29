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
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from analysis import analyse_card, group_of, market_window  # noqa: E402
from engine import DEFAULTS, evaluate, market_regime, max_quantity, series_stats  # noqa: E402
from paper import update_paper  # noqa: E402
from statistics import median  # noqa: E402

UA = os.environ.get("FUT_EDGE_UA", "FUT-EDGE personal tool (low-rate, 30 min)")
CDN = "https://r2.fut.gg/27"
MOMENTUM_URL = ("https://www.fut.gg/api/fut/players/v2/momentum/6/"
                "?game=27&platform=ps5&excluded_quality_id=2,3,5,6,8,9&page={page}")
MOMENTUM_PAGES = int(os.environ.get("FUT_EDGE_MOMENTUM_PAGES", "2"))
ROTATE_PAGES = 1             # extra sidor per körning för att lära sig kortens grupp
ALL_MOMENTUM_URL = ("https://www.fut.gg/api/fut/players/v2/momentum/6/"
                    "?game=27&platform=ps5&page={page}")
DEF_PER_RUN = 60             # kort utan metadata som slås upp per körning (FUT.GG item definitions)
DEF_URL = "https://www.fut.gg/api/fut/player-item-definitions/27/{id}/"
POS_NAMES = {0: "GK", 2: "RWB", 3: "RB", 5: "CB", 7: "LB", 8: "LWB", 10: "CDM", 12: "RM", 14: "CM",
             16: "LM", 18: "CAM", 21: "CF", 23: "RW", 25: "ST", 27: "LW"}
ROTATE_ALL_PAGES = 3         # alla kort inkl. guld: namn, klubb, liga (full runda ca var 12:e timme)
IN_PACKS_DAYS = 7            # kort från en squad som släpptes för färre dagar sedan finns i packs
GROUP_MIN_CARDS = 8
EVENTS_FILE = Path(__file__).parent / "events.json"
MIN_TRACK_PRICE = 2_000      # spara bara historik för kort från 2 000 coins …
FODDER_MIN_PRICE = 500       # … men SBC-fodder (rating 83+) följs från 500 coins
FODDER_MIN_RATING = 83
KEEP_HOURS = 192             # 8 dygn historik (för 7d-förändring)
FULL_RES_HOURS = 48          # äldre än så glesas ut till en mätning per timme
MAX_CANDIDATES = 40
SPARK_POINTS = 48
CARDS_SPARK = 30             # punkter per kort i cards.json
IDEA_MIN_PRICE = 3000        # Köpförslag (buyIdeas i lib.js) tar inte med billigare kort
TOP_N = 10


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


def merge_dyn(blob: dict, dyn: dict, prices: dict[int, int]) -> dict[int, int]:
    """dyn-filen har samma kortordning som huvudfilen; använd dess pris när det finns."""
    ids = [blob["id0"]]
    for delta in blob["d"]:
        ids.append(ids[-1] + delta)
    if len(dyn.get("p", [])) != len(ids):
        return prices
    out = dict(prices)
    for i, p, st in zip(ids, dyn["p"], dyn["s"]):
        if st == 0 and p:
            out[i] = p
    return out


def load_gg(data_dir: Path, manifest: dict | None, errors: list) -> dict[str, float]:
    path = data_dir / "gg.json"
    cache = json.loads(path.read_text()) if path.exists() else {"hash": None, "sc": {}}
    if manifest and manifest.get("player-gg-ratings") and manifest["player-gg-ratings"] != cache.get("hash"):
        try:
            g = fetch_json(f"{CDN}/player-gg-ratings.v{manifest.get('_version', 1)}.{manifest['player-gg-ratings']}.json")
            ids = [g["id0"]]
            for delta in g["d"]:
                ids.append(ids[-1] + delta)
            cache = {"hash": manifest["player-gg-ratings"], "sc": {str(i): sc / 100 for i, sc in zip(ids, g["sc"]) if sc}}
            path.write_text(json.dumps(cache, separators=(",", ":")))
        except Exception as e:
            errors.append(f"meta-betyg: {e}")
    return cache.get("sc", {})


def load_squads(data_dir: Path, manifest: dict | None, errors: list) -> dict:
    """Squads (TOTW 14, Winter Wildcards 1 …) med släppdatum ur FUT.GG:s publika kärndata."""
    path = data_dir / "squads.json"
    cache = json.loads(path.read_text()) if path.exists() else {"hash": None, "squads": {}}
    h = manifest.get("fc-core-data") if manifest else None
    if h and h != cache.get("hash"):
        try:
            core = fetch_json(f"{CDN}/fc-core-data.v{manifest.get('_version', 1)}.{h}.json")
            cache = {"hash": h, "squads": {str(s["id"]): {"n": s.get("name"), "d": s.get("releaseDate")}
                                             for s in core.get("raritySquads", []) if s.get("releaseDate")}}
            path.write_text(json.dumps(cache, ensure_ascii=False, separators=(",", ":")))
        except Exception as e:
            errors.append(f"kärndata: {e}")
    return cache.get("squads", {})


def load_history(path: Path) -> dict:
    if path.exists():
        with gzip.open(path, "rt", encoding="utf-8") as f:
            return json.load(f)
    return {"v": 1, "ts": [], "blob_hash": [], "prices": {}}


def save_history(path: Path, h: dict) -> None:
    with gzip.open(path, "wt", encoding="utf-8") as f:
        json.dump(h, f, separators=(",", ":"))


def add_snapshot(h: dict, ts: int, blob_hash: str, prices: dict[int, int], fodder: set | None = None) -> None:
    n = len(h["ts"])
    h["ts"].append(ts)
    h["blob_hash"].append(blob_hash)
    store = h["prices"]
    for cid, p in prices.items():
        key = str(cid)
        if key not in store:
            if p < MIN_TRACK_PRICE and not (fodder and key in fodder and p >= FODDER_MIN_PRICE):
                continue
            store[key] = [None] * n
        store[key].append(p)
    for key, arr in store.items():
        if len(arr) < n + 1:
            arr.append(None)


def same_prices(a: str, b: str) -> bool:
    """Sant om två mätningar kommer från samma dyn-fil: då är priserna desamma även om huvudfilen har bytt hash."""
    dyn_a, dyn_b = a.partition(":")[2], b.partition(":")[2]
    return a == b if not (dyn_a and dyn_b) else dyn_a == dyn_b


def prune(h: dict, now: int) -> None:
    """Ta bort mätningar äldre än KEEP_HOURS, gles ut de äldre än 48 h och ta bort kopior av samma prisfil."""
    cutoff = now - KEEP_HOURS * 3600
    dense_from = now - FULL_RES_HOURS * 3600
    keep: list[int] = []
    last_hour = None
    for i, t in enumerate(h["ts"]):
        if t < cutoff:
            continue
        if i and ":" in h["blob_hash"][i] and same_prices(h["blob_hash"][i - 1], h["blob_hash"][i]):
            continue
        if t < dense_from:
            hour = t // 3600
            if hour == last_hour:
                continue
            last_hour = hour
        keep.append(i)
    if len(keep) == len(h["ts"]):
        return
    h["ts"] = [h["ts"][i] for i in keep]
    h["blob_hash"] = [h["blob_hash"][i] for i in keep]
    for key in list(h["prices"]):
        arr = [h["prices"][key][i] for i in keep]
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


SIG_RANK = {"STRONG BUY": 4, "BUY": 3, "WATCH": 2, "HOLD/WAIT": 1, "AVOID": 0}


FULL_KEYS = ("key", "valid", "reasons", "market", "max_buy", "rec_buy", "snipe", "sell", "quick_sell",
             "slow_sell", "buy_now", "break_even", "net", "roi", "net_expected", "net_potential", "stress",
             "exit", "exit_loss", "score", "signal", "caps", "components", "markup", "note", "meta_ok")
SHORT_KEYS = ("key", "valid", "reasons", "max_buy", "sell", "score", "signal")


def _compact_strategy(st: dict, full: bool, texts: dict) -> dict:
    """Kortar ner en strategi. Skäl/spärrar ersätts med index i en texttabell."""
    keys = FULL_KEYS if full else SHORT_KEYS
    out = {k: st[k] for k in keys if k in st and st[k] not in (None, [], "")}
    for k in ("reasons", "caps"):
        if k in out:
            out[k] = [texts.setdefault(t, len(texts)) for t in out[k]]
    if "note" in out:
        out["note"] = texts.setdefault(out["note"], len(texts))
    return out


def _clean(d: dict) -> dict:
    return {k: v for k, v in d.items() if v is not None and v != []}


def _spark(ts: list[int], arr: list, n: int) -> list:
    pts = [p for p in arr if p]
    if len(pts) <= n:
        return pts
    step = len(pts) / n
    return [pts[int(i * step)] for i in range(n - 1)] + [pts[-1]]


def in_packs(mc: dict, squads: dict, now: int) -> bool | None:
    """True om kortets squad (t.ex. TOTW 14) släpptes för färre än IN_PACKS_DAYS dagar sedan."""
    q = mc.get("q")
    if not q or str(q) not in squads:
        return None
    try:
        rel = datetime.strptime(squads[str(q)]["d"], "%Y-%m-%d").replace(tzinfo=timezone.utc).timestamp()
    except Exception:
        return None
    return now - rel < IN_PACKS_DAYS * 86400


def build_radar(h: dict, meta: dict, now: int, window: dict, groups: dict, data_dir: Path,
                gg: dict | None = None, squads: dict | None = None) -> dict:
    gg = gg or {}
    squads = squads or {}
    cards_meta = meta.get("cards", {})
    stats = {k: series_stats(h["ts"], v, now) for k, v in h["prices"].items()}
    stats = {k: s for k, s in stats.items() if s}
    regime = market_regime(list(stats.values()))
    evaluated, rows, texts = {}, [], {}
    for cid, s in stats.items():
        mc = cards_meta.get(cid, {})
        grp = (group_of(mc.get("r", "")) if mc.get("s", True) else "Guld") if mc else None
        g6 = (groups.get(grp) or {}).get("6h") if grp else None
        ev = evaluate(s, regime=regime, group_6h=g6, buy_ok=window["buy_ok"], known=bool(mc.get("n")),
                      meta_rating=gg.get(cid))
        evaluated[cid] = ev
        best = next(x for x in ev["strategies"] if x["key"] == ev["best"])
        rows.append({
            "id": int(cid), "name": mc.get("n"), "rating": mc.get("o"), "rarity": mc.get("r"), "group": grp,
            "meta": gg.get(cid), "club": mc.get("c"), "league": mc.get("l"),
            "nation": mc.get("na"), "pos": mc.get("p"), "quality": mc.get("qu"), "holo": mc.get("ho"),
            "in_packs": in_packs(mc, squads, now) if mc else None,
            "url": ("https://www.fut.gg" + mc["u"]) if mc.get("u") else None, "img": mc.get("i"),
            "price": s["cur"], "age_min": s["age_min"], "hours": s["hours"], "ch": s["ch"],
            "low": s["low"], "high": s["high"], "p10": s["p10"], "p50": s["p50"], "p80": s["p80"],
            "p90": s["p90"], "med24": s["med24"], "n24": s["n24"], "vol": s["vol"], "range_pct": s["range_pct"], "liq": s["liq"], "liq3": s.get("liq3"),
            "trend": s["trend"], "touches": s["touches"], "flags": s["flags"],
            **({k: s[k] for k in ("prev", "low6", "n6", "med3", "lo24", "hi24", "peak3h")} if mc.get("n") and s["cur"] >= IDEA_MIN_PRICE else {}),
            "score": ev["score"], "signal": ev["signal"], "best": ev["best"],
            "reliability": ev["reliability"], "rel_label": ev["rel_label"],
            "max_qty": max_quantity(best.get("rec_buy") or 0, {}, ev["signal"], regime["state"]),
            "strategies": [_compact_strategy(x, x["key"] == ev["best"], texts) for x in ev["strategies"]],
            "spark": _spark(h["ts"], h["prices"][cid], CARDS_SPARK) if (mc.get("n") or s["cur"] >= 10_000) else None,
        })
        rows[-1] = _clean(rows[-1])
    rows.sort(key=lambda r: (SIG_RANK[r["signal"]], r["reliability"] >= 45, r["score"]), reverse=True)
    top = [r["id"] for r in rows if r["signal"] in ("STRONG BUY", "BUY")][:TOP_N]

    paper_path = data_dir / "paper.json"
    paper = json.loads(paper_path.read_text()) if paper_path.exists() else {"trades": []}
    names = {k: v.get("n") for k, v in cards_meta.items()}
    paper = update_paper(paper, h, evaluated, names, now)
    paper_path.write_text(json.dumps(paper, ensure_ascii=False, separators=(",", ":")))

    # Holografiska versioner (nytt i FC 27) har eget id och eget pris. Saknas uppgiften ännu:
    # samma namn, rating och sällsynthet två gånger → de dyrare är troligen holo.
    grp: dict = {}
    for r in rows:
        if r.get("name") and r.get("rarity"):
            grp.setdefault((r["name"], r.get("rating"), r["rarity"]), []).append(r)
    for g in grp.values():
        if len(g) > 1:
            g.sort(key=lambda r: r.get("price") or 0)
            for r in g[1:]:
                if r.get("holo") is None:
                    r["holo"] = "trolig"
    cards = {"generated_at": now, "last_snapshot": h["ts"][-1] if h["ts"] else None,
             "history_hours": round((now - h["ts"][0]) / 3600, 1) if h["ts"] else 0,
             "platform": "konsol (PS + Xbox)", "regime": regime, "window": window, "groups": groups,
             "defaults": DEFAULTS, "top": top, "paper": paper["summary"],
             "events": json.loads(EVENTS_FILE.read_text()) if EVENTS_FILE.exists() else [],
             "texts": [t for t, _ in sorted(texts.items(), key=lambda x: x[1])], "cards": rows}
    (data_dir / "cards.json").write_text(json.dumps(cards, ensure_ascii=False, separators=(",", ":")))
    return {"regime": regime, "top": top, "paper": paper["summary"]}


def run(data_dir: Path, offline_blob: Path | None = None, offline_momentum: Path | None = None) -> dict:
    data_dir.mkdir(parents=True, exist_ok=True)
    hist_path = data_dir / "history.json.gz"
    h = load_history(hist_path)
    now = int(time.time())
    errors: list[str] = []
    # Kända kort med rating 83+ (från tidigare körningar) följs även under 2 000 coins (fodder).
    try:
        _m = json.loads((data_dir / "meta.json").read_text())["cards"]
        fodder = {k for k, v in _m.items() if (v.get("o") or 0) >= FODDER_MIN_RATING}
    except Exception:
        fodder = set()

    # 1-2. Prisfiler: huvudfilen + FUT.GG:s "dyn"-fil (uppdateras oftare, samma ordning)
    prices: dict[int, int] = {}
    blob_hash = ""
    manifest = None
    try:
        if offline_blob:
            blob = json.loads(offline_blob.read_text())
            prices = decode_price_blob(blob)
            add_snapshot(h, now, "offline", prices)
        else:
            manifest = fetch_json(f"{CDN}/manifest.json")
            version = manifest.get("_version", 1)
            main_hash = manifest["player-prices-ps5"]
            dyn_hash = manifest.get("player-prices-ps5-dyn", "")
            blob_hash = f"{main_hash}:{dyn_hash}"
            if h["blob_hash"] and same_prices(h["blob_hash"][-1], blob_hash):
                errors.append("prisfilerna oförändrade sedan förra körningen")
                prices = {int(k): v[-1] for k, v in h["prices"].items() if v and v[-1]}
            else:
                blob = fetch_json(f"{CDN}/player-prices-ps5.v{version}.{main_hash}.json")
                prices = decode_price_blob(blob)
                if dyn_hash:
                    try:
                        dyn = fetch_json(f"{CDN}/player-prices-ps5-dyn.v{version}.{dyn_hash}.json")
                        prices = merge_dyn(blob, dyn, prices)
                    except Exception as e:
                        errors.append(f"dyn-pris: {e}")
                        blob_hash = f"{main_hash}:"  # utan dyn-hash hämtas filerna om nästa gång
                add_snapshot(h, now, blob_hash, prices, fodder)
    except Exception as e:  # nätverk/format: fortsätt med det vi har
        errors.append(f"prisfil: {e}")

    # FUT.GG:s meta-betyg per kort (används som meta-signal i score)
    gg = load_gg(data_dir, manifest, errors)
    squads = load_squads(data_dir, manifest, errors)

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
    # Alla kort (även guld), några sidor per körning: namn, klubb och liga
    try:
        if not offline_momentum:
            cur = meta.get("cursor_all", 1)
            for _ in range(ROTATE_ALL_PAGES):
                d = fetch_json(ALL_MOMENTUM_URL.format(page=cur))
                seen.extend(d.get("data", []))
                total_all = max(1, -(-int(d.get("total") or 0) // 30))
                cur = cur + 1 if cur < total_all else 1
                time.sleep(2)
            meta["cursor_all"] = cur
    except Exception as e:
        errors.append(f"momentum alla: {e}")
    def nm(v):
        return v.get("name") if isinstance(v, dict) else (v if isinstance(v, str) else None)
    for m in seen:
        if m.get("eaId"):
            pos = m.get("position")
            meta["cards"][str(m["eaId"])] = {
                "r": m.get("rarityName", ""), "t": now,
                "m6": -float(m.get("momentumPercentage") or 0),
                "n": m.get("commonName") or m.get("cardName"), "o": m.get("overall"),
                "u": m.get("url"), "i": m.get("cardImageUrl"),
                "c": nm(m.get("club")), "l": nm(m.get("league")), "s": bool(m.get("isSpecial")),
                "q": m.get("raritySquadId"), "na": nm(m.get("nation")),
                "p": POS_NAMES.get(pos, pos) if isinstance(pos, int) else pos, "qu": m.get("quality"),
                "ho": m.get("holographicType") or ""}
    # Kort som inte syns i momentumlistorna: slå upp några per körning (dyraste/aktiva först).
    if not offline_momentum:
        nodef = meta.setdefault("nodef", {})
        # Saknas helt, eller saknar nation/position (äldre poster): slå upp. Tar slut av sig självt.
        missing = [cid for cid, p in prices.items() if p and p >= 2000
                   and (str(cid) not in meta["cards"] or "na" not in meta["cards"][str(cid)] or "ho" not in meta["cards"][str(cid)])
                   and now - nodef.get(str(cid), 0) > 86400]
        missing.sort(key=lambda cid: (not (2000 <= prices[cid] <= 300_000), -prices[cid]))
        for cid in missing[:DEF_PER_RUN]:
            try:
                d = (fetch_json(DEF_URL.format(id=cid)) or {}).get("data") or {}
                if not d.get("eaId"):
                    nodef[str(cid)] = now
                    continue
                rar = d.get("rarity")
                pos = d.get("position")
                rname = rar.get("name") if isinstance(rar, dict) else (d.get("rarityName") or "")
                prev = meta["cards"].get(str(cid), {})
                meta["cards"][str(cid)] = {**prev,
                    "r": rname or prev.get("r", ""), "t": now, "m6": prev.get("m6", 0.0),
                    "n": d.get("commonName") or " ".join(x for x in [d.get("firstName"), d.get("lastName")] if x) or None,
                    "o": d.get("overall"), "u": d.get("url") or prev.get("u"), "i": prev.get("i"),
                    "c": nm(d.get("club")), "l": nm(d.get("league")),
                    "s": bool(rar.get("isSpecial")) if isinstance(rar, dict) and "isSpecial" in rar else rname not in ("Rare", "Common", ""),
                    "q": d.get("raritySquadId"), "na": nm(d.get("nation")),
                    "p": POS_NAMES.get(pos, pos) if isinstance(pos, int) else pos,
                    "qu": prev.get("qu"), "ho": d.get("holographicType") or ""}
            except Exception as e:
                nodef[str(cid)] = now
                errors.append(f"definition {cid}: {e}")
            time.sleep(0.5)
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

    # 4. Strategimotorn på alla spårade kort
    radar = build_radar(h, meta, now, window, groups, data_dir, gg, squads)

    hours = (now - h["ts"][0]) / 3600 if h["ts"] else 0
    latest = {
        "generated_at": now,
        "last_snapshot": h["ts"][-1] if h["ts"] else None,
        "history_hours": round(hours, 1),
        "tracked_cards": len(h["prices"]),
        "platform": "konsol (PS + Xbox)",
        "errors": errors,
        "market": {"window": window, "groups": groups, "regime": radar["regime"]},
        "top": radar["top"],
        "paper": radar["paper"],
        "candidates": candidates[:MAX_CANDIDATES],
    }
    (data_dir / "latest.json").write_text(json.dumps(latest, ensure_ascii=False, separators=(",", ":")))
    return latest


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data-dir", default="data")
    ap.add_argument("--offline-blob")
    ap.add_argument("--offline-momentum")
    ap.add_argument("--backtest", action="store_true", help="kör även backtest och skriv backtest.json")
    args = ap.parse_args()
    latest = run(Path(args.data_dir),
                 Path(args.offline_blob) if args.offline_blob else None,
                 Path(args.offline_momentum) if args.offline_momentum else None)
    print(f"{len(latest['candidates'])} kandidater, {latest['tracked_cards']} kort spåras, "
          f"{latest['history_hours']} h historik")
    for e in latest["errors"]:
        print("OBS:", e)
    if args.backtest:
        from paper import backtest
        d = Path(args.data_dir)
        h = load_history(d / "history.json.gz")
        meta = json.loads((d / "meta.json").read_text()).get("cards", {}) if (d / "meta.json").exists() else {}
        named = {k for k, v in meta.items() if v.get("n")}
        bt = backtest(h, meta, step=4, only=named, time_budget=150)
        (d / "backtest.json").write_text(json.dumps(bt, ensure_ascii=False, separators=(",", ":")))
        print("backtest:", bt["status"], bt.get("summary", ""))
    return 0


if __name__ == "__main__":
    sys.exit(main())
