"""FUT EDGE - analysmotor.

Ren logik utan nätverk, så allt går att testa. Bygger på metoden från
EnaffCoins video: hitta kort som fallit, läs det återkommande taket i
3-dagarsgrafen, köp 10 % under taket och sälj vid taket.

Alla trösklar här är startvärden, inte bevisat optimala. De ska justeras
med backtesting när det finns egen historik.
"""
from __future__ import annotations

import math
from statistics import median

EA_TAX = 0.05
BUY_DISCOUNT = 0.10          # videons regel: köp 10 % under säljmålet
WINDOW_HOURS = 72            # videons 3-dagarsgraf
MIN_HOURS_FOR_PATTERN = 24   # under detta: för lite egen historik
FALLING_TREND_PCT = -8.0     # median sista 24 h vs första 24 h
NARROW_RANGE = 1.06          # tak/golv under detta = för smalt intervall
RISE_THEN_DROP_PCT = 12.0    # tak minst så mycket över fönstrets början = spik
FALLBACK_RECOVERY = 0.5      # utan graf: räkna bara med halva återhämtningen


# ---------------------------------------------------------------- prissteg
def price_step(price: float) -> int:
    """Prissteg på transfermarknaden (FC-standard)."""
    if price < 1_000:
        return 50
    if price < 10_000:
        return 100
    if price < 50_000:
        return 250
    if price < 100_000:
        return 500
    return 1_000


def round_down(price: float) -> int:
    """Närmaste giltiga pris som är <= price."""
    if price <= 0:
        return 0
    step = price_step(price)
    return int(price // step * step)


def round_up(price: float) -> int:
    """Närmaste giltiga pris som är >= price."""
    if price <= 0:
        return 0
    down = round_down(price)
    if down >= price:
        return down
    return down + price_step(down)


def tax(sale: int) -> int:
    """EA:s avgift på 5 %, avrundad uppåt (försiktigt räknat)."""
    return math.ceil(sale * EA_TAX)


def net_after_tax(sale: int) -> int:
    return sale - tax(sale)


def break_even(buy: int) -> int:
    """Lägsta giltiga säljpris som täcker köp + skatt."""
    p = round_up(buy / (1 - EA_TAX))
    while net_after_tax(p) < buy:
        p += price_step(p)
    return p


# ---------------------------------------------------------------- statistik
def percentile(values: list[float], q: float) -> float:
    """Linjär percentil, q i [0, 100]."""
    if not values:
        raise ValueError("empty list")
    s = sorted(values)
    if len(s) == 1:
        return float(s[0])
    pos = (len(s) - 1) * q / 100
    lo = math.floor(pos)
    hi = math.ceil(pos)
    return s[lo] + (s[hi] - s[lo]) * (pos - lo)


def count_touches(prices: list[float], level: float, reset: float) -> int:
    """Hur många separata gånger priset nått `level`.

    Ett nytt besök räknas först när priset gått ner till `reset` emellan,
    så en lång topp räknas som en topp.
    """
    touches = 0
    armed = True
    for p in prices:
        if armed and p >= level:
            touches += 1
            armed = False
        elif not armed and p <= reset:
            armed = True
    return touches


# ---------------------------------------------------------------- marknad
GROUP_FALLING_24H = -5.0     # gruppens median 24 h
GROUP_FALLING_6H = -4.0      # gruppens median 6 h
FOLLOWS_MARKET_PP = 4.0      # kortet måste falla minst så många %-enheter mer än gruppen


def group_of(rarity: str) -> str:
    r = (rarity or "").lower()
    if "icon" in r:
        return "Icons"
    if "hero" in r:
        return "Heroes"
    if "team of the week" in r:
        return "TOTW"
    return "Promo cards"


def market_window(now: int, events: list[dict] | None = None) -> dict:
    """Veckocykeln (UTC). buy_ok=False betyder: ett släpp är nära, varna men stoppa inga köp."""
    import datetime as dt
    t = dt.datetime.fromtimestamp(now, dt.timezone.utc)
    for e in events or []:
        start = dt.datetime.fromisoformat(e["at"].replace("Z", "+00:00"))
        if dt.timedelta(0) <= start - t <= dt.timedelta(hours=24):
            try:
                from zoneinfo import ZoneInfo
                local = start.astimezone(ZoneInfo("Europe/Stockholm"))
            except Exception:
                local = start.astimezone(dt.timezone(dt.timedelta(hours=1)))
            day = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][local.weekday()]
            return {"label": f"{e['label']} releases {day} {local:%H:%M} Swedish time, prices may fall", "buy_ok": False}
    wd, h = t.weekday(), t.hour + t.minute / 60   # mån=0
    if wd == 4 and 15 <= h < 18:
        return {"label": "New content at 19:00 Swedish time, prices may fall", "buy_ok": False}
    if wd == 3 and 7 <= h < 12:
        return {"label": "Buy window: Rivals rewards are out", "buy_ok": True}
    if (wd == 3 and h >= 18) or wd == 4 or (wd == 5 and h < 12):
        return {"label": "Sell window: Champions weekend", "buy_ok": True}
    return {"label": "Normal market", "buy_ok": True}


# ---------------------------------------------------------------- analys
def analyse_card(points: list[tuple[int, int | None]], now: int,
                 current: int, momentum_pct: float | None = None,
                 rarity: str = "", momentum_ref: int | None = None,
                 group_move: dict | None = None, buy_ok: bool = True) -> dict:
    """Analysera ett kort.

    points: (unix_ts, pris) från egen historik, äldst först. None = saknas.
    current: aktuellt pris.
    momentum_pct: FUT.GG:s 6h-förändring i procent (negativ = fall).
    """
    window_start = now - WINDOW_HOURS * 3600
    series = [(t, p) for t, p in points if p and t >= window_start]
    hours = (now - series[0][0]) / 3600 if series else 0.0
    prices = [p for _, p in series]
    flags: list[str] = []

    if "team of the week" in rarity.lower():
        flags.append("TOTW")
    if group_move:
        g6, g24 = group_move.get("6h"), group_move.get("24h")
        if (g24 is not None and g24 <= GROUP_FALLING_24H) or (g6 is not None and g6 <= GROUP_FALLING_6H):
            flags.append("GRUPP_FALLER")
        elif g6 is not None and momentum_pct is not None and g6 <= -2 and momentum_pct - g6 > -FOLLOWS_MARKET_PP:
            flags.append("FOLJER_MARKNADEN")
    if not buy_ok:
        flags.append("TIMING")

    if hours >= MIN_HOURS_FOR_PATTERN and len(prices) >= 12:
        basis = "graph"
        floor = percentile(prices, 20)
        ceiling = percentile(prices, 80)
        mid = median(prices)
        lazy_level = percentile(prices, 95)
        # reset måste ligga tydligt under taket, annars räknas en platt kurs som många toppar
        touches = count_touches(prices, ceiling * 0.99, min(mid, ceiling * 0.97))
        trend = None
        if hours >= 48:
            first = [p for t, p in series if t < window_start + 24 * 3600] or prices[:len(prices) // 3]
            last = [p for t, p in series if t >= now - 24 * 3600]
            if first and last:
                trend = (median(last) / median(first) - 1) * 100
        if trend is not None and trend <= FALLING_TREND_PCT:
            flags.append("FALLANDE_TREND")
        if ceiling / floor < NARROW_RANGE:
            flags.append("SMALT_INTERVALL")
        if touches < 2:
            flags.append("SVAGT_MONSTER")
        # Uppgång följd av fall: taket är en spik från en nyligen stigande
        # kurs, inte en nivå kortet brukar återvända till (videon 1:50).
        early = prices[:max(3, len(prices) // 4)]
        rise = (ceiling / median(early) - 1) * 100
        if rise >= RISE_THEN_DROP_PCT and touches < 3:
            flags.append("EFTER_UPPGANG")
    else:
        # För lite egen historik. Priset före 6h-fallet kan vara toppen på en
        # spik som vi inte ser, så sikta bara på halva återhämtningen.
        basis = "6h_fore_fall"
        flags.append("OVERIFIERAD")
        if momentum_pct is not None and momentum_pct < 0:
            # momentum_pct är räknat på FUT.GG:s eget pris, så använd det som bas
            ref = momentum_ref or current
            before = ref / (1 + momentum_pct / 100)
            ceiling = max(current, ref + (before - ref) * FALLBACK_RECOVERY)
        else:
            ceiling = current
        floor = min(current, ceiling * (1 - BUY_DISCOUNT))
        mid = (floor + ceiling) / 2
        lazy_level = ceiling * 1.08
        touches = None
        trend = None

    sell = round_down(ceiling)
    buy_max = round_down(sell * (1 - BUY_DISCOUNT))
    snipe = min(buy_max, round_down(floor))
    quick = max(round_down((mid + ceiling) / 2), round_down(buy_max * 1.0) + price_step(buy_max))
    quick = min(quick, sell)
    lazy = max(round_down(lazy_level), sell)
    net = net_after_tax(sell) - buy_max
    roi = net / buy_max * 100 if buy_max else 0.0

    if current <= buy_max:
        action = "KOP"
    elif current <= buy_max * 1.05:
        action = "BEVAKA"
    else:
        action = "VANTA"
    if basis != "graph" and action == "KOP":
        action = "KOLLA_GRAF"   # utan egen historik: aldrig blind köpsignal
    if action == "KOP" and ("SVAGT_MONSTER" in flags or "SMALT_INTERVALL" in flags):
        action = "BEVAKA"       # taket måste ha nåtts minst två gånger, med marginal
    if "EFTER_UPPGANG" in flags and action in ("KOP", "BEVAKA"):
        action = "VANTA"        # vänta på att ett nytt intervall bildas
    if action == "KOP" and "FOLJER_MARKNADEN" in flags:
        action = "BEVAKA"       # fallet är marknadens
    if "GRUPP_FALLER" in flags and action in ("KOP", "BEVAKA", "KOLLA_GRAF"):
        action = "VANTA"        # hela gruppen är på väg ned: inget fyndläge
    if "FALLANDE_TREND" in flags:
        action = "UNDVIK"

    return {
        "basis": basis,
        "history_hours": round(hours, 1),
        "floor": round_down(floor),
        "ceiling": round_down(ceiling),
        "touches": touches,
        "trend_pct": None if trend is None else round(trend, 1),
        "sell": sell,
        "quick_sell": quick,
        "lazy": lazy,
        "buy_max": buy_max,
        "snipe": snipe,
        "break_even": break_even(buy_max) if buy_max else 0,
        "net": net,
        "roi": round(roi, 2),
        "action": action,
        "flags": flags,
        "score": preliminary_score(roi, touches, trend, flags, current, buy_max),
    }


def preliminary_score(roi: float, touches, trend, flags, current: int, buy_max: int) -> int:
    """Preliminär rangordning 0-100. Godtyckliga vikter tills backtesting finns."""
    s = 50.0
    s += max(-20, min(25, (roi - 5) * 3))              # avkastning mot 5 %-målet
    if touches is not None:
        s += min(15, (touches - 1) * 5)                 # återkommande toppar
    if trend is not None:
        s += max(-25, min(10, trend))                   # trend senaste dygnet
    if buy_max:
        gap = (current - buy_max) / buy_max * 100       # hur nära köppriset
        s -= max(0, min(20, gap * 2))
    if "TOTW" in flags:
        s -= 15
    if "OVERIFIERAD" in flags:
        s -= 15
    if "SVAGT_MONSTER" in flags or "SMALT_INTERVALL" in flags:
        s -= 10
    if "EFTER_UPPGANG" in flags:
        s -= 25
    if "GRUPP_FALLER" in flags:
        s -= 25
    if "FOLJER_MARKNADEN" in flags:
        s -= 10
    if "FALLANDE_TREND" in flags:
        s -= 30
    return int(max(0, min(100, round(s))))
