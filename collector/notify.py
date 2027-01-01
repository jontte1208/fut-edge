"""Pushnotiser till mobilen via ntfy (https://ntfy.sh) efter varje mätning.

Samma köplogik som fliken Köpförslag i tillägget (ideaFor i lib.js): kort som inte rasar,
inte finns i packs och säljs regelbundet, dygnslägsta först – och där priset redan ligger på eller
under köpgränsen. Bara säkerhet HÖG eller MEDEL. Skickar bara när ämnet (NTFY_TOPIC) finns som hemlighet i GitHub,
bara 08–24 svensk tid, max 3 per körning och samma kort högst var 3:e timme.

Ingenting här interagerar med EA – notisen är bara information för manuell handel.
"""
from __future__ import annotations

import json
import os
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).parent))
from engine import max_buy_for, net_profit, price_step, round_down  # noqa: E402

BUDGET = int(os.environ.get("NOTIFY_BUDGET", "1400000"))
MAX_PCT = float(os.environ.get("NOTIFY_MAX_PCT", "7.5"))
MIN_NET = int(os.environ.get("NOTIFY_MIN_NET", "2000"))
MIN_ROI = float(os.environ.get("NOTIFY_MIN_ROI", "4"))
POPULAR_LIQ = 0.6              # så ofta ändras lägsta priset på populära kort (isPopular i lib.js)
MAX_VOL = 8
RESTLESS = ("VOLATILE", "MARKET CRASH")
RELEASE_BEFORE_H, RELEASE_AFTER_H = 24, 6     # varning runt kända släpp (releaseWarning i lib.js)
TIER_MIN_PRICE, TIER_MAX_PRICE, TIER_UNDER = 30_000, 200_000, 0.06
TIER_RANK = {"low": 3, "under": 2}            # ordningen i ideaRank i lib.js
QUIET = (0, 8)                 # ingen notis 00–08 svensk tid
DEDUPE_S = 3 * 3600
MAX_PER_RUN = 3


def odd(c: dict, m: int) -> bool:
    base = c.get("med24") or c.get("p50")
    return bool(base) and not (0.7 <= m / base <= 1.3)


def safety_points(c: dict, price: int, rng: float) -> int:
    """Säkerhetspoäng 0–6, samma regler som safetyPoints i lib.js."""
    act = c.get("liq3") if c.get("liq3") is not None else (c.get("liq") or 0)
    trend = c.get("trend")
    return sum((0.08 <= rng < 0.18, 2 <= (c.get("vol") or 0) < 4, 0.4 <= act < 0.8,
                trend is not None and -6 <= trend < 2, (c.get("touches") or 0) >= 5, 10_000 <= price < 20_000))


def is_tier_card(c: dict) -> bool:
    """Kort på 30–200k som säljs ofta, samma regel som isTierCard i lib.js."""
    return TIER_MIN_PRICE <= (c.get("med3") or c["price"]) < TIER_MAX_PRICE and (c.get("liq") or 0) >= POPULAR_LIQ


def tier_plan(c: dict, price: int) -> tuple[str, int, int] | None:
    """(steg, köpgräns, säljpris) om priset ligger på dygnslägsta eller minst 6 % under, samma regel som tierPlan i lib.js."""
    market = c.get("med3") or c["price"]
    for tier, level, target in (("low", c.get("lo24") or c.get("p10"), market), ("under", market * (1 - TIER_UNDER), c.get("peak3h"))):
        if not level or not target:
            continue
        sell = round_down(target)
        buy_max = min(round_down(level), max_buy_for(sell, MIN_NET))
        if price <= buy_max:
            return tier, buy_max, sell
    return None


def near_release(events: list[dict] | None, now: float) -> bool:
    left = [(datetime.fromisoformat(e["at"].replace("Z", "+00:00")).timestamp() - now) / 3600 for e in events or []]
    return any(-RELEASE_AFTER_H <= h <= RELEASE_BEFORE_H for h in left)


def buy_ideas(cards: list[dict], regime: str | None = None) -> list[dict]:
    max_price = BUDGET * MAX_PCT / 100
    out = []
    for c in cards:
        name, m = c.get("name"), c.get("price")
        if not name or not m or m < 3000 or m > max_price:
            continue
        if (c.get("hours") or 0) < 12 or c.get("flags") or c.get("in_packs") or c.get("holo") or odd(c, m):
            continue
        ch = c.get("ch") or {}
        ch6, ch1 = ch.get("6h") or 0, ch.get("1h") or 0
        # Säkra kort som fallit 5–16 % på 6 h är med: de studsade oftast (se FALL_6H i lib.js)
        tiered = is_tier_card(c)
        if tiered and regime in RESTLESS:
            continue                                    # köps när de dyker, så de pausas i orolig marknad
        if ch6 <= -16 or (ch1 < -2 and ch6 > -5 and not tiered) or ch1 >= 8:
            continue
        if c.get("trend") is not None and c["trend"] < -6 and not tiered:
            continue
        act = c.get("liq3") if c.get("liq3") is not None else (c.get("liq") or 0)
        if act < 0.3:
            continue
        lo = c.get("p10") or c.get("low")
        hi = c.get("p90") or c.get("high")
        med = c.get("med24") or c.get("p50")
        p80 = c.get("p80") or hi
        if not lo or not hi or not med or hi <= lo or hi / lo - 1 < 0.04:
            continue
        if (hi / lo - 1 > 0.3 and not tiered) or (c.get("vol") or 0) > MAX_VOL:
            continue                                    # hackig graf – ingen notis
        pos = max(0.0, min(1.0, (m - lo) / (hi - lo)))
        plan = tier_plan(c, m) if tiered else None
        if (tiered and not plan) or (pos > 0.8 and not plan):
            continue
        peak = c.get("peak3h")
        if plan:
            tier, buy_max, sell = plan
        else:
            tier = None
            wanted = max((med + p80) / 2, m + price_step(m) * 2)
            sell = round_down(min(wanted, peak or wanted))
            if sell > hi:
                continue
            buy_max = max_buy_for(sell, max(MIN_NET, sell * MIN_ROI / 100))
            if not buy_max or buy_max < lo * 0.97:
                continue
        if m > buy_max:
            continue                                    # bara kort som går att köpa nu
        net = net_profit(m, sell)
        points = safety_points(c, m, hi / lo - 1)
        if (points < 4 and not tier) or (c.get("hours") or 0) < 24:
            continue                                    # bara säkra kort och kort i de två stegen som notis
        conf = "HIGH" if (tier == "low" if tier else points >= 5) else "MEDIUM"
        out.append({"id": c["id"], "name": name, "rating": c.get("rating"), "rarity": c.get("rarity"), "url": c.get("url"),
                    "price": m, "buy_max": buy_max,
                    "sell": sell, "net": net, "conf": conf, "points": points, "popular": (c.get("liq") or 0) >= POPULAR_LIQ,
                    "tier": tier, "under": 1 - m / (c.get("med3") or m) if tier else 0})
    # Dygnslägsta först, sedan minst 6 % under, med störst rabatt överst (buyIdeas i lib.js)
    out.sort(key=lambda r: (-TIER_RANK.get(r["tier"], 1), -r["under"], -r["popular"], -r["points"], -r["net"]))
    return out


def fmt(n: int) -> str:
    return f"{n:,}"


def send(topic: str, title: str, body: str, click: str | None = None) -> None:
    # JSON-publicering: klarar å/ä/ö i rubriken.
    payload = {"topic": topic, "title": title, "message": body, "tags": ["moneybag"], "priority": 4}
    if click:
        payload["click"] = click
    req = urllib.request.Request("https://ntfy.sh/", data=json.dumps(payload).encode("utf-8"),
                                 headers={"Content-Type": "application/json"}, method="POST")
    urllib.request.urlopen(req, timeout=15).read()


def main(data_dir: str = "data") -> int:
    topic = os.environ.get("NTFY_TOPIC", "").strip()
    if not topic:
        print("notifications: no NTFY_TOPIC – skipping")
        return 0
    now = time.time()
    h = datetime.now(ZoneInfo("Europe/Stockholm")).hour
    if QUIET[0] <= h < QUIET[1]:
        print("notifications: quiet hours")
        return 0
    d = Path(data_dir)
    cards = json.loads((d / "cards.json").read_text())
    if (now - (cards.get("last_snapshot") or 0)) / 60 > 30:
        print("notifications: old data – sending nothing")
        return 0
    state_path = d / "push_state.json"
    state = json.loads(state_path.read_text()) if state_path.exists() else {}
    state = {k: v for k, v in state.items() if now - v < 2 * 86400}
    sent = 0
    release = near_release(cards.get("events"), now) or (cards.get("window") or {}).get("buy_ok") is False
    warning = "\nNote: release soon, prices may fall." if release else ""
    for r in buy_ideas(cards.get("cards", []), (cards.get("regime") or {}).get("state")):
        key = f"idea:{r['id']}"
        if sent >= MAX_PER_RUN or now - state.get(key, 0) < DEDUPE_S:
            continue
        title = f"Buy idea: {r['name']} {r['rating'] or ''} ({r['rarity'] or ''})".replace(" ()", "").strip()
        body = (f"Buy ≤ {fmt(r['buy_max'])} (now {fmt(r['price'])})\n"
                f"List at {fmt(r['sell'])} · net approx. {fmt(r['net'])}\n"
                f"Confidence {r['conf']} – check the price in the game first.{warning}")
        try:
            send(topic, title, body, r.get("url") or f"https://www.fut.gg/players/?search={urllib.parse.quote(r['name'])}")
            state[key] = now
            sent += 1
        except Exception as e:  # nätverk: försök nästa körning
            print("notifications: error", e)
            break
    state_path.write_text(json.dumps(state))
    print(f"notifications: {sent} sent")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1] if len(sys.argv) > 1 else "data"))
