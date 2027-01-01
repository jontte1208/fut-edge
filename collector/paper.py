"""Paper trading och backtest.

Paper trading (framåt): varje körning loggas köpsignaler där marknadspriset
redan ligger på eller under max_buy, alltså ett köp som gick att göra just då.
Affären utvärderas sedan på prisdata som kommer EFTER signalen:
  - VINST    om lägsta BIN senare når säljpriset (då hade listningen troligen sålt)
  - FÖRLUST  om priset når exit-nivån först
  - UTGÅNGEN efter 72 h, värderad till senaste pris
Det är en approximation: att lägsta BIN når säljpriset betyder inte garanterat
att just din listning säljs. Snipe-signaler (köp under marknad) loggas inte,
eftersom det inte går att veta om en snipe hade lyckats.

Backtest (bakåt): samma motor körs på historiken avklippt vid varje tidpunkt,
så att inga framtida priser kan påverka beslutet.
"""
from __future__ import annotations

from statistics import mean, median

from analysis import tax
from engine import BUY_SIGNALS, evaluate, market_regime, series_stats

MAX_HOLD_H = 72
DEDUPE_H = 6


def open_trade(ts: int, cid: str, st: dict, score: int, signal: str, name: str | None) -> dict:
    return {"ts": ts, "id": cid, "name": name, "strategy": st["key"], "signal": signal, "score": score,
            "buy": st["market"], "sell": st["sell"], "exit": st["exit"], "status": "OPEN"}


def settle(trade: dict, ts: list[int], prices: list, now: int) -> dict:
    """Utvärdera en affär mot prisdata efter öppningen (aldrig före)."""
    if trade["status"] != "OPEN":
        return trade
    after = [(t, p) for t, p in zip(ts, prices) if t > trade["ts"] and p]
    for t, p in after:
        if p >= trade["sell"]:
            return {**trade, "status": "VINST", "closed": t, "exit_price": trade["sell"],
                    "net": trade["sell"] - tax(trade["sell"]) - trade["buy"]}
        if p <= trade["exit"]:
            return {**trade, "status": "FÖRLUST", "closed": t, "exit_price": p,
                    "net": p - tax(p) - trade["buy"]}
    if now - trade["ts"] >= MAX_HOLD_H * 3600:
        if after:
            p = after[-1][1]
            return {**trade, "status": "UTGÅNGEN", "closed": now, "exit_price": p,
                    "net": p - tax(p) - trade["buy"]}
        return {**trade, "status": "INGEN DATA", "closed": now}
    return trade


def summarize(trades: list[dict]) -> dict:
    closed = [t for t in trades if t["status"] in ("VINST", "FÖRLUST", "UTGÅNGEN")]
    out = {"total": len(trades), "open": sum(t["status"] == "OPEN" for t in trades),
           "closed": len(closed), "no_data": sum(t["status"] == "INGEN DATA" for t in trades)}
    if closed:
        nets = [t["net"] for t in closed]
        out.update({
            "win_rate": round(sum(t["status"] == "VINST" for t in closed) / len(closed) * 100, 1),
            "avg_net": round(mean(nets)),
            "sum_net": sum(nets),
            "avg_roi": round(mean(t["net"] / t["buy"] * 100 for t in closed), 2),
            "median_hours": round(median((t["closed"] - t["ts"]) / 3600 for t in closed), 1),
        })
        by = {}
        for t in closed:
            b = by.setdefault(t["strategy"], {"n": 0, "wins": 0, "net": 0})
            b["n"] += 1
            b["wins"] += t["status"] == "VINST"
            b["net"] += t["net"]
        out["by_strategy"] = by
    return out


def update_paper(paper: dict, h: dict, evaluated: dict, names: dict, now: int) -> dict:
    trades = paper.get("trades", [])
    ts = h["ts"]
    trades = [settle(t, ts, h["prices"].get(t["id"], []), now) for t in trades]
    recent = {(t["id"], t["strategy"]) for t in trades if now - t["ts"] < DEDUPE_H * 3600}
    for cid, ev in evaluated.items():
        for st in ev["strategies"]:
            if st["signal"] in BUY_SIGNALS and st["valid"] and st.get("buy_now") and (cid, st["key"]) not in recent:
                trades.append(open_trade(now, cid, st, st["score"], st["signal"], names.get(cid)))
    # Behåll 30 dagar
    trades = [t for t in trades if now - t["ts"] < 30 * 86400]
    return {"trades": trades, "summary": summarize(trades), "updated": now}


def backtest(h: dict, meta: dict, step: int = 2, min_hours: float = 24, only: set | None = None,
             time_budget: float | None = None) -> dict:
    """Kör motorn på historik avklippt vid varje tidpunkt (ingen framåtblick).

    only: begränsa till dessa kort-id (snabbare). Marknadsläget räknas ändå på alla kort.
    time_budget: max sekunder; avbryts tidigt och markeras som ofullständigt.
    """
    import time as _t
    t_start = _t.time()
    ts = h["ts"]
    if not ts or (ts[-1] - ts[0]) / 3600 < min_hours + 12:
        return {"status": "not enough history",
                "hours": round((ts[-1] - ts[0]) / 3600, 1) if ts else 0,
                "needed_hours": min_hours + 12}
    trades = []
    start = next(i for i, t in enumerate(ts) if t - ts[0] >= min_hours * 3600)
    open_keys = {}
    partial = False
    for i in range(start, len(ts), step):
        if time_budget and _t.time() - t_start > time_budget:
            partial = True
            break
        now = ts[i]
        cut_ts = ts[: i + 1]
        stats = {k: series_stats(cut_ts, v[: i + 1], now) for k, v in h["prices"].items()}
        stats = {k: s for k, s in stats.items() if s}
        regime = market_regime(list(stats.values()))
        for cid, s in stats.items():
            if only is not None and cid not in only:
                continue
            ev = evaluate(s, regime=regime, known=cid in meta)
            for st in ev["strategies"]:
                if st["signal"] in BUY_SIGNALS and st["valid"] and st.get("buy_now"):
                    if now - open_keys.get((cid, st["key"]), 0) < DEDUPE_H * 3600:
                        continue
                    open_keys[(cid, st["key"])] = now
                    trades.append(open_trade(now, cid, st, st["score"], st["signal"], None))
    end = ts[-1]
    trades = [settle(t, ts, h["prices"].get(t["id"], []), end) for t in trades]
    return {"status": "incomplete (time limit)" if partial else "ok", "from": ts[start], "to": end,
            "summary": summarize(trades), "generated_at": int(_t.time()),
            "trades": trades[-200:],
            "caveats": ["The sell price counts as reached when the lowest BIN gets there – your listing is not guaranteed to sell.",
                        "Snipe buys below market are not included.",
                        "Cards with no later price count as NO DATA, not as a win."]}
