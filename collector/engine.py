"""FC27 Trading Radar - strategimotor.

Allt räknas ENBART på egen sparad prishistorik (FUT.GG:s publika prisfil,
konsol) och kortets egna mätpunkter fram till nu. Inget här tittar framåt i
tiden, vilket gör att samma funktioner kan köras i backtest på en avklippt
historik.

Begrepp
  market      senaste lägsta BIN-pris enligt FUT.GG (konsol)
  max_buy     högsta inköpspris som fortfarande ger strategins krav på vinst
  snipe       lågt bud-/snipemål (historisk 10:e percentil, aldrig över max_buy)
  sell        strategins säljpris (normal)
  quick_sell  säljpris för snabb affär (förväntad vinst räknas på denna)
  break_even  lägsta säljpris som går jämnt ut efter 5 % skatt
  exit        nivå där positionen bör säljas för att begränsa förlust

Trading Score är ett viktat betyg 0-100, ingen sannolikhet. Datapålitlighet
redovisas separat och stoppar köpsignaler när den är låg.
"""
from __future__ import annotations

import math
from statistics import median, pstdev

from analysis import price_step, round_down, round_up, tax, percentile, count_touches

# --------------------------------------------------------------------------- #
# Inställningar (standardvärden, kan ändras i tillägget)
# --------------------------------------------------------------------------- #
DEFAULTS = {
    "budget": 2_000_000,
    "reserve_pct": 25,          # andel som aldrig investeras
    "max_player_pct": 5.0,      # max per spelare, vanlig signal
    "max_player_pct_strong": 7.5,
    "max_type_pct": 30,         # max exponering per korttyp
    "safe_min_roi": 5.0,
    "safe_min_net": 500,
    "safe_margin_pct": 3.0,
    "slow_min_net": 1000,
    "slow_min_roi": 1.5,        # dyra kort: minst så här mycket i ROI, annars är risken för stor
    "slow_markup_level": "low",   # low | mid | high inom bandet
    "rebound_min_drop": 8.0,
    "rebound_min_net": 1000,
    "rebound_min_roi": 5.0,
    "stale_minutes": 75,
}

# Hypotesband för slow flip (påslag över marknadspris). Inte bevisat optimala.
MARKUP_BANDS = [
    (10_000, 20_000, 500, 1_000),
    (20_000, 40_000, 1_000, 2_000),
    (40_000, 70_000, 2_000, 3_000),
    (70_000, 100_000, 2_500, 4_000),
    (100_000, 200_000, 5_000, 7_000),   # Marko: minst +5k över 100k
]

META_POPULAR = 90.0   # FUT.GG:s meta-betyg (gg rating) som räknas som "meta-kort"

WEIGHTS = {"popularity": 20, "trend": 15, "recovery": 15, "liquidity": 15,
           "net": 15, "stability": 10, "market": 10}

HORIZONS = {"30m": 0.5, "1h": 1, "3h": 3, "6h": 6, "12h": 12, "24h": 24, "7d": 168}
WINDOW_H = 72
LIQ_SCALE = 0.88             # aktivitetsgränserna testades när var åttonde mätning var en kopia av den förra (prune i collect.py)
LOW6_POINTS = 15             # så många av de lägsta priserna senaste 6 h sparas per kort
SELL_HOURS = 3               # korten ska säljas inom så här många timmar
SELL_SHARE = 0.7             # så stor andel av dygnets tretimmarsperioder ska ha nått säljpriset

SIGNALS = [(90, "STRONG BUY"), (80, "BUY"), (70, "WATCH"), (60, "HOLD/WAIT"), (0, "AVOID")]
BUY_SIGNALS = ("STRONG BUY", "BUY")


def net_profit(buy: int, sell: int) -> int:
    return sell - tax(sell) - buy


def break_even_sell(buy: int) -> int:
    s = round_up(math.ceil(buy / 0.95))
    while net_profit(buy, s) < 0:
        s = round_up(s + price_step(s))
    return s


def max_buy_for(sell: int, required: float) -> int:
    """Max Buy = Sell*0.95 - krav, avrundat nedåt till giltigt prissteg."""
    raw = sell - tax(sell) - required
    if raw <= 0:
        return 0
    b = round_down(raw)
    while b > 0 and net_profit(b, sell) < required:
        b = round_down(b - price_step(b))
    return b


def markup_for(price: int, level: str = "low") -> int:
    for lo, hi, mlo, mhi in MARKUP_BANDS:
        if lo <= price < hi:
            return {"low": mlo, "mid": (mlo + mhi) // 2, "high": mhi}.get(level, mlo)
    if price >= 200_000:
        pct = {"low": 0.025, "mid": 0.03, "high": 0.035}.get(level, 0.025)
        return max(5_000, int(price * pct))
    return 0  # under 10 000: slow flip räknas inte


# --------------------------------------------------------------------------- #
# Serie-statistik
# --------------------------------------------------------------------------- #
def _value_near(pts, t, tol):
    best = None
    for ts, p in pts:
        d = abs(ts - t)
        if d <= tol and (best is None or d < best[0]):
            best = (d, p)
    return best[1] if best else None


def quick_sell_level(pts: list[tuple[int, int]], now: int) -> int | None:
    """Högsta pris som nåtts i minst SELL_SHARE av de rullande tretimmarsperioderna senaste dygnet.

    Priset ska ha legat kvar i två mätningar i rad, så att enstaka toppar inte räknas.
    """
    hourly: dict[int, int] = {}
    for (_, a), (t, b) in zip(pts, pts[1:]):
        h = int((now - t) // 3600)
        if h < 24:
            hourly[h] = max(hourly.get(h, 0), min(a, b))
    windows = [[hourly[h] for h in range(start, start + SELL_HOURS) if h in hourly] for start in range(24 - SELL_HOURS + 1)]
    peaks = sorted(max(w) for w in windows if w)
    return peaks[int((len(peaks) - 1) * (1 - SELL_SHARE))] if len(peaks) >= 4 else None


def change_share(prices: list[int], min_pairs: int) -> float | None:
    """Aktivitet: hur ofta lägsta BIN ändras mellan mätningar, i den skala som gränserna är testade i (LIQ_SCALE)."""
    pairs = list(zip(prices, prices[1:]))
    return round(sum(1 for a, b in pairs if a != b) / len(pairs) * LIQ_SCALE, 2) if len(pairs) >= min_pairs else None


def series_stats(ts: list[int], prices: list, now: int) -> dict | None:
    pts = [(t, p) for t, p in zip(ts, prices) if p]
    if not pts:
        return None
    cur_ts, cur = pts[-1]
    out = {"cur": cur, "cur_ts": cur_ts, "age_min": round((now - cur_ts) / 60),
           "hours": round((cur_ts - pts[0][0]) / 3600, 1), "n": len(pts)}
    ch = {}
    for label, h in HORIZONS.items():
        tol = max(20 * 60, 0.25 * h * 3600)
        ref = _value_near(pts[:-1], cur_ts - h * 3600, tol)
        ch[label] = round((cur / ref - 1) * 100, 1) if ref else None
    out["ch"] = ch

    win = [p for t, p in pts if t >= cur_ts - WINDOW_H * 3600]
    out.update({
        "p10": percentile(win, 10), "p20": percentile(win, 20), "p30": percentile(win, 30),
        "p50": percentile(win, 50), "p80": percentile(win, 80), "p90": percentile(win, 90),
        "p95": percentile(win, 95), "low": min(win), "high": max(win),
    })
    for k in ("p10", "p20", "p30", "p50", "p80", "p90", "p95"):
        out[k] = round(out[k])
    prior = [p for t, p in pts if cur_ts - WINDOW_H * 3600 <= t < cur_ts - 6 * 3600]
    out["prior_low"] = min(prior) if prior else None
    last24 = [p for t, p in pts if t >= cur_ts - 24 * 3600]
    out["med24"] = round(median(last24))
    out["n24"] = len(last24)

    rets = [(b / a - 1) * 100 for a, b in zip(win, win[1:]) if a]
    out["vol"] = round(pstdev(rets), 2) if len(rets) >= 3 else None
    out["range_pct"] = round((out["p90"] / out["p10"] - 1) * 100, 1) if out["p10"] else None
    # Likviditet (uppskattning): hur ofta lägsta BIN ändras mellan mätningar.
    out["liq"] = change_share(last24, 6)
    # Samma sak de senaste 3 timmarna: vad som rör sig just nu.
    last3 = [p for t, p in pts if t >= cur_ts - 3 * 3600]
    out["liq3"] = change_share(last3, 5)

    # Normalpris senaste 3 h och dygnets lägsta och högsta nivå (tierPlan i lib.js)
    out["med3"] = round(median(last3))
    out["prev"] = pts[-2][1] if len(pts) > 1 else None   # förra mätningen: skiljer en enda billig listning från ett lägre pris (lazyIdea i lib.js)
    out["lo24"], out["hi24"] = round(percentile(last24, 10)), round(percentile(last24, 90))
    out["peak3h"] = quick_sell_level(pts, cur_ts)   # nivå där kortet brukar säljas inom 3 h

    # Lägsta priserna senaste 6 h: visar hur ofta kortet nått ner till en köpgräns (dipShare i lib.js)
    last6 = [p for t, p in pts if t >= cur_ts - 6 * 3600]
    out["low6"], out["n6"] = sorted(last6)[:LOW6_POINTS], len(last6)

    # Trend: median senaste 24 h mot median 24-72 h bakåt
    older = [p for t, p in pts if cur_ts - WINDOW_H * 3600 <= t < cur_ts - 24 * 3600]
    out["trend"] = round((out["med24"] / median(older) - 1) * 100, 1) if len(older) >= 6 else None

    # Touches av taket (återkommande toppar) inom fönstret
    ceiling = out["p80"]
    out["touches"] = count_touches(win, ceiling * 0.99, min(out["p50"], ceiling * 0.97)) if len(win) >= 12 else None

    # Avvikelser: ett enskilt hopp eller ett bekräftat nivåskifte
    flags = []
    prev = [p for _, p in pts[-7:-1]]
    if len(prev) >= 4:
        base = median(prev)
        dev = (cur / base - 1) * 100
        if abs(dev) >= 30 and abs(prev[-1] / base - 1) < 0.15:
            flags.append("PRISHOPP")  # bara sista mätningen avviker kraftigt
    if len(pts) >= 8:
        a = median([p for _, p in pts[-8:-3]])
        b = median([p for _, p in pts[-3:]])
        if a and (b / a - 1) * 100 <= -25 and "PRISHOPP" not in flags:
            flags.append("NIVASKIFTE")  # bekräftat ras, troligen ny version/SBC/utsläpp
        if a and (b / a - 1) * 100 >= 25 and "PRISHOPP" not in flags:
            flags.append("SPIK_UPP")    # plötslig rusning, ofta SBC/läcka – faller ofta tillbaka
    # Inbromsning / högre botten
    if len(pts) >= 6:
        recent = [p for _, p in pts[-2:]]
        before = [p for _, p in pts[-6:-2]]
        out["higher_low"] = min(recent) >= min(before)
    else:
        out["higher_low"] = None
    out["flags"] = flags
    return out


# --------------------------------------------------------------------------- #
# Marknadsläge
# --------------------------------------------------------------------------- #
def market_regime(all_stats: list[dict], min_price: int = 5_000) -> dict:
    ch6 = [s["ch"]["6h"] for s in all_stats if s and s["cur"] >= min_price and s["ch"]["6h"] is not None]
    ch24 = [s["ch"]["24h"] for s in all_stats if s and s["cur"] >= min_price and s["ch"]["24h"] is not None]
    if len(ch6) < 100:
        return {"state": "OKÄNT", "reason": "för lite egen historik för marknadsläge",
                "n": len(ch6), "m6": None, "m24": None, "down_share": None}
    m6 = median(ch6)
    m24 = median(ch24) if len(ch24) >= 100 else None
    down = sum(1 for x in ch6 if x <= -5) / len(ch6)
    abs6 = median([abs(x) for x in ch6])
    if m6 <= -6 or (m24 is not None and m24 <= -12) or down >= 0.5:
        state, reason = "MARKET CRASH", "bred nedgång över hela marknaden"
    elif m6 <= -3 or abs6 >= 6 or down >= 0.3:
        state, reason = "VOLATILE", "stora eller breda prisrörelser"
    elif m6 >= 3 and (m24 is None or m24 >= 5):
        state, reason = "BULLISH", "bred uppgång"
    else:
        state, reason = "STABLE", "inga breda rörelser"
    return {"state": state, "reason": reason, "n": len(ch6), "m6": round(m6, 1),
            "m24": round(m24, 1) if m24 is not None else None, "down_share": round(down, 2)}


REGIME_ADJ = {
    "BULLISH": {"extra_margin_pct": 0, "qty_factor": 1.0, "pause": False},
    "STABLE": {"extra_margin_pct": 0, "qty_factor": 1.0, "pause": False},
    "VOLATILE": {"extra_margin_pct": 2, "qty_factor": 0.5, "pause": False},
    "OKÄNT": {"extra_margin_pct": 2, "qty_factor": 0.5, "pause": False},
    "MARKET CRASH": {"extra_margin_pct": 5, "qty_factor": 0.0, "pause": True},
}


# --------------------------------------------------------------------------- #
# Strategier
# --------------------------------------------------------------------------- #
def _pricing(market: int, sell: int, required: float, s: dict, quick: int | None = None) -> dict:
    mb = max_buy_for(sell, required)
    rec = min(mb, market) if mb else 0
    snipe = round_down(min(mb, s["p10"])) if mb else 0
    quick = quick or sell
    out = {
        "market": market, "max_buy": mb, "rec_buy": rec, "snipe": snipe, "sell": sell,
        "quick_sell": quick, "slow_sell": round_down(max(sell, s["p95"])),
        "buy_now": bool(mb) and market <= mb,
    }
    if rec:
        out["break_even"] = break_even_sell(rec)
        out["net"] = net_profit(rec, sell)
        out["roi"] = round(out["net"] / rec * 100, 2)
        out["net_expected"] = net_profit(rec, quick)
        out["net_potential"] = net_profit(rec, out["slow_sell"])
        out["stress"] = {str(x): net_profit(rec, round_down(sell * (1 - x / 100))) for x in (1, 3, 5, 10)}
        out["exit"] = round_down(min(s["low"], rec) * 0.95)
        out["exit_loss"] = net_profit(rec, out["exit"])
    return out


def strategy_safe(s: dict, cfg: dict, adj: dict) -> dict:
    reasons = []
    base = s["med24"] if s["n24"] >= 12 else s["p50"]
    sell = round_down(min(base, s["p80"]) * (1 - cfg["safe_margin_pct"] / 100))
    roi = cfg["safe_min_roi"] + adj["extra_margin_pct"]
    # krav: både minsta nettobelopp och minsta ROI (räknat på köpet)
    req_net = cfg["safe_min_net"]
    mb_roi = round_down((sell - tax(sell)) / (1 + roi / 100))
    required = max(req_net, (sell - tax(sell)) - mb_roi)
    out = _pricing(s["cur"], sell, required, s)
    if s["hours"] < 12:
        reasons.append("för lite egen historik (<12 h)")
    if s["trend"] is not None and s["trend"] < -8:
        reasons.append(f"fallande trend {s['trend']} %")
    if s["range_pct"] is not None and s["range_pct"] > 40:
        reasons.append("för stora svängningar för säker flip")
    if (s["ch"]["6h"] or 0) <= -5 or (s["ch"]["1h"] or 0) < -1:
        reasons.append("pågående prisfall (se REBOUND i stället)")
    if s["flags"]:
        reasons.append("avvikande prisdata")
    if not out["max_buy"]:
        reasons.append("ingen marginal efter skatt")
    elif s["cur"] > out["max_buy"] * 1.05:
        gap = (s["cur"] / out["max_buy"] - 1) * 100
        reasons.append(f"marknaden ligger {gap:.0f} % över max köp – ingen säker flip nu")
    out.update({"key": "safe", "label": "SAFE FLIP", "valid": not reasons, "reasons": reasons,
                "rule": f"Konservativt säljpris (median −{cfg['safe_margin_pct']:g} %), krav ≥{roi:g} % ROI och ≥{req_net} netto"})
    return out


def strategy_slow(s: dict, cfg: dict, adj: dict, popular: bool | None) -> dict:
    reasons = []
    m = s["cur"]
    mk = markup_for(m, cfg["slow_markup_level"])
    sell = round_up(m + mk) if mk else 0
    if sell and sell > s["p90"]:
        sell = round_down(s["p90"])
    required = max(cfg["slow_min_net"], m * (cfg["slow_min_roi"] + adj["extra_margin_pct"]) / 100)
    out = _pricing(m, sell, required, s) if sell > m else {"market": m, "max_buy": 0, "rec_buy": 0,
                                                             "snipe": 0, "sell": sell, "buy_now": False}
    if not mk:
        reasons.append("under 10 000 coins: påslag för litet")
    if sell and sell <= m:
        reasons.append("kortet har inte nått över dagens pris i historiken (taket nås inte)")
    if s["hours"] < 12:
        reasons.append("för lite egen historik (<12 h)")
    if m > s["p30"]:
        reasons.append("ligger inte nära lokal botten")
    if (s["ch"]["6h"] or 0) <= -5 or (s["ch"]["1h"] or 0) <= -2:
        reasons.append("pågående prisfall")
    if s["trend"] is not None and s["trend"] < -10:
        reasons.append("fallande trend")
    if popular is False:
        reasons.append("inte bland populära kort")
    out.update({"key": "slow", "label": "SLOW FLIP", "valid": not reasons, "reasons": reasons, "markup": mk,
                "rule": f"Snipa under marknad, lista +{mk:,} (hypotesband), krav ≥{cfg['slow_min_net']:,} netto och ≥{cfg['slow_min_roi']:g} % ROI".replace(",", " ")})
    if popular is None:
        out["note"] = "inte bekräftat populärt eller meta – öppna FUTBIN Popular med tillägget"
    return out


def strategy_rebound(s: dict, cfg: dict, adj: dict, group_6h: float | None) -> dict:
    reasons = []
    m = s["cur"]
    pre = s["p80"]  # nivån kortet återkommande legat på
    drop = (m / pre - 1) * 100 if pre else 0
    ch6 = s["ch"]["6h"]
    target = round_down(min(m + 0.5 * (pre - m), s["p80"])) if pre > m else 0
    required = max(cfg["rebound_min_net"], m * (cfg["rebound_min_roi"] + adj["extra_margin_pct"]) / 100)
    out = _pricing(m, target, required, s) if target else {"market": m, "max_buy": 0, "rec_buy": 0,
                                                            "snipe": 0, "sell": 0, "buy_now": False}
    if s["hours"] < 24:
        reasons.append("rekyl kräver minst 24 h egen graf")
    if drop > -cfg["rebound_min_drop"] and (ch6 is None or ch6 > -cfg["rebound_min_drop"]):
        reasons.append("inget tydligt fall att studsa från")
    if "NIVASKIFTE" in s["flags"]:
        reasons.append("bekräftat ras >25 % – troligen ny version/SBC (fallande kniv)")
    if "PRISHOPP" in s["flags"]:
        reasons.append("fallet syns bara i en mätning – kontrollera")
    if (s["ch"]["1h"] or 0) < -1:
        reasons.append("faller fortfarande senaste timmen")
    if s["higher_low"] is False:
        reasons.append("ingen högre botten ännu")
    if s.get("prior_low") and m < s["prior_low"] * 0.85:
        reasons.append("mer än 15 % under tidigare botten (inget stöd)")
    if (s["touches"] or 0) < 2:
        reasons.append("taket är inte bekräftat (färre än 2 toppar)")
    if group_6h is not None and group_6h <= -4:
        reasons.append("hela korttypen faller")
    if (s["ch"]["24h"] or 0) <= -35:
        reasons.append("ras över 35 % på 24 h")
    out.update({"key": "rebound", "label": "REBOUND FLIP", "valid": not reasons, "reasons": reasons,
                "drop": round(drop, 1),
                "rule": "Köp vid lokal botten efter fall med inbromsning; mål halva återhämtningen mot taket"})
    out["note"] = "Ett prisfall är aldrig ensamt en köpsignal"
    return out


# --------------------------------------------------------------------------- #
# Score, pålitlighet, signal
# --------------------------------------------------------------------------- #
def clamp(x, lo=0, hi=100):
    return max(lo, min(hi, x))


def components(s: dict, strat: dict, regime: dict, popularity_rank: int | None,
               group_6h: float | None, buy_ok: bool, meta_rating: float | None = None) -> dict:
    c = {}
    if popularity_rank is not None:
        c["popularity"] = clamp(100 - (popularity_rank - 1) * 2, 20, 100)
    elif meta_rating is not None:
        # FUT.GG:s meta-betyg som ersättning tills FUTBIN Popular är öppnad: 80 -> 0, 90 -> 65, 95+ -> 100
        c["popularity"] = clamp((meta_rating - 80) * 6.5)
    else:
        c["popularity"] = None
    tr = s["trend"] if s["trend"] is not None else s["ch"]["24h"]
    if tr is None:
        c["trend"] = None
    else:
        c["trend"] = 70 + tr * 3
        if (s["ch"]["1h"] or 0) > 0:
            c["trend"] += 10
        if s.get("higher_low"):
            c["trend"] += 10
        c["trend"] = clamp(c["trend"])
    t = s["touches"]
    c["recovery"] = None if t is None else {0: 10, 1: 40, 2: 70}.get(t, 100)
    c["liquidity"] = None if s["liq"] is None else clamp(s["liq"] * 140)
    # Netto/ROI räknas på det du faktiskt kan betala nu (marknadspris). För
    # slow flip, där köpet alltid är en snipe under marknad, räknas max_buy men
    # med avdrag för hur långt under marknaden du måste komma.
    mb, m, sell = strat.get("max_buy") or 0, strat.get("market") or 0, strat.get("sell") or 0
    if not mb or not sell:
        c["net"] = 0
    elif strat.get("key") == "slow":
        n = net_profit(mb, sell)
        gap = (m / mb - 1) * 100 if mb else 100
        c["net"] = 0 if n < 500 else clamp(n / mb * 100 * 10 - gap * 4)
    else:
        n = net_profit(m, sell)
        c["net"] = 0 if n < 500 else clamp(n / m * 100 * 10)
    rp = s["range_pct"]
    c["stability"] = None if rp is None else clamp(110 - rp * 3)
    mk = {"BULLISH": 100, "STABLE": 80, "VOLATILE": 40, "OKÄNT": 50, "MARKET CRASH": 0}[regime["state"]]
    if group_6h is not None and group_6h <= -4:
        mk -= 30
    if not buy_ok:
        mk -= 30
    c["market"] = clamp(mk)
    return {k: (round(v) if v is not None else None) for k, v in c.items()}



def combine(comp: dict, weights: dict = WEIGHTS) -> int:
    tot = sum(weights[k] for k, v in comp.items() if v is not None)
    if not tot:
        return 0
    return round(sum(weights[k] * v for k, v in comp.items() if v is not None) / tot)


def reliability(s: dict, known: bool, stale_min: int) -> int:
    r = min(s["hours"] / WINDOW_H, 1) * 40
    r += min(s["n24"] / 40, 1) * 20
    r += 20 if s["age_min"] <= 40 else (10 if s["age_min"] <= stale_min else 0)
    r += 10 if known else 0
    r += 0 if s["flags"] else 10
    return round(r)


def rel_label(r: int) -> str:
    return "HÖG" if r >= 70 else ("MEDEL" if r >= 45 else "LÅG")


def signal_for(score: int, strat: dict, rel: int, s: dict, regime: dict, buy_ok: bool, stale_min: int):
    sig = next(lbl for thr, lbl in SIGNALS if score >= thr)
    caps = []
    if not strat["valid"]:
        hard = any(k in " ".join(strat["reasons"]) for k in ("kniv", "ras", "fallande trend", "pågående"))
        sig = "AVOID" if hard else ("HOLD/WAIT" if score >= 60 else "AVOID")
        caps.append("strategins villkor uppfylls inte")
    if sig in BUY_SIGNALS:
        if rel < 45:
            sig, _ = "WATCH", caps.append("låg datapålitlighet")
        elif s["age_min"] > stale_min:
            sig, _ = "WATCH", caps.append("priset är för gammalt")
        elif regime["state"] == "MARKET CRASH":
            sig, _ = "WATCH", caps.append("marknadskrasch – köp pausade")
        elif not buy_ok:
            sig, _ = "WATCH", caps.append("innehållssläpp nära – vänta")
    return sig, caps


def evaluate(s: dict, *, regime: dict, cfg: dict | None = None, popularity_rank: int | None = None,
             group_6h: float | None = None, buy_ok: bool = True, known: bool = True,
             meta_rating: float | None = None) -> dict:
    cfg = {**DEFAULTS, **(cfg or {})}
    adj = REGIME_ADJ[regime["state"]]
    meta_ok = meta_rating is not None and meta_rating >= META_POPULAR
    popular = True if (popularity_rank is not None and popularity_rank <= 50) or meta_ok else \
        (False if popularity_rank is not None else None)
    strats = [strategy_safe(s, cfg, adj), strategy_slow(s, cfg, adj, popular),
              strategy_rebound(s, cfg, adj, group_6h)]
    rel = reliability(s, known, cfg["stale_minutes"])
    best = None
    for st in strats:
        comp = components(s, st, regime, popularity_rank, group_6h, buy_ok, meta_rating)
        st["meta_ok"] = meta_ok
        st["components"] = comp
        st["score"] = combine(comp)
        st["signal"], st["caps"] = signal_for(st["score"], st, rel, s, regime, buy_ok, cfg["stale_minutes"])
        rank = (st["valid"], st["signal"] in BUY_SIGNALS, st["score"])
        if best is None or rank > best[0]:
            best = (rank, st)
    b = best[1]
    return {"strategies": strats, "best": b["key"], "score": b["score"], "signal": b["signal"],
            "reliability": rel, "rel_label": rel_label(rel)}


def max_quantity(buy: int, cfg: dict, signal: str, regime_state: str) -> int:
    if not buy:
        return 0
    cfg = {**DEFAULTS, **cfg}
    pct = cfg["max_player_pct_strong"] if signal == "STRONG BUY" else cfg["max_player_pct"]
    cap = cfg["budget"] * pct / 100 * REGIME_ADJ[regime_state]["qty_factor"]
    return int(cap // buy)
