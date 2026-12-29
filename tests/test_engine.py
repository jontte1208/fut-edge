"""Tester för strategimotorn, marknadsläge, signaler och paper trading."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "collector"))

from engine import (DEFAULTS, LIQ_SCALE, break_even_sell, combine, evaluate, market_regime, markup_for,  # noqa: E402
                    max_buy_for, max_quantity, net_profit, series_stats)
from paper import backtest, settle, summarize  # noqa: E402

T0 = 1_800_000_000
STEP = 30 * 60  # en mätning var 30:e minut


def series(prices, step=STEP, end=T0):
    ts = [end - (len(prices) - 1 - i) * step for i in range(len(prices))]
    return ts, list(prices)


def wave(hours, lo, hi, period_h=12):
    """Pris som pendlar mellan lo och hi (återkommande toppar)."""
    import math
    n = int(hours * 2)
    return [int(round((lo + (hi - lo) * (0.5 + 0.5 * math.sin(2 * math.pi * i / (period_h * 2)))) / 250) * 250)
            for i in range(n)]


STABLE = {"state": "STABLE", "reason": "", "n": 500, "m6": 0, "m24": 0, "down_share": 0.1}
CRASH = {**STABLE, "state": "MARKET CRASH"}


class Pricing(unittest.TestCase):
    def test_trader_example_loses_after_tax(self):
        # Marknad 50 000, lista 52 000: köp till marknadspris ger förlust efter skatt
        self.assertEqual(net_profit(50_000, 52_000), -600)

    def test_max_buy_formula(self):
        # 52 000 × 0,95 − 1 000 = 48 400 → giltigt steg nedåt 48 250
        self.assertEqual(max_buy_for(52_000, 1_000), 48_250)
        self.assertGreaterEqual(net_profit(48_250, 52_000), 1_000)

    def test_max_buy_impossible(self):
        self.assertEqual(max_buy_for(1_000, 2_000), 0)

    def test_break_even(self):
        self.assertEqual(break_even_sell(50_000), 53_000)
        self.assertGreaterEqual(net_profit(50_000, break_even_sell(50_000)), 0)
        self.assertLess(net_profit(50_000, 52_500), 0)

    def test_markup_bands(self):
        self.assertEqual(markup_for(15_000), 500)
        self.assertEqual(markup_for(50_000), 2_000)
        self.assertEqual(markup_for(50_000, "high"), 3_000)
        self.assertEqual(markup_for(150_000), 5_000)            # Marko: minst +5k över 100k
        self.assertEqual(markup_for(150_000, "mid"), 6_000)
        self.assertEqual(markup_for(300_000), 7_500)
        self.assertEqual(markup_for(5_000), 0)


class Stats(unittest.TestCase):
    def test_changes(self):
        prices = [10_000] * 20 + [9_000] * 12 + [9_500]  # sista 6 h på 9 000, sist 9 500
        ts, p = series(prices)
        s = series_stats(ts, p, T0)
        self.assertAlmostEqual(s["ch"]["30m"], 5.6, 1)
        self.assertAlmostEqual(s["ch"]["6h"], 5.6, 1)    # 6 h sedan: 9 000
        self.assertAlmostEqual(s["ch"]["12h"], -5.0, 1)  # 12 h sedan: 10 000
        self.assertIsNone(s["ch"]["7d"])
        self.assertEqual(s["cur"], 9_500)
        self.assertEqual((s["low6"], s["n6"]), ([9_000] * 12 + [9_500], 13))   # bara senaste 6 h, lägst först
        self.assertEqual(s["prev"], 9_000)
        self.assertEqual((s["med3"], s["lo24"], s["hi24"]), (9_000, 9_000, 10_000))   # normalpris 3 h, lägsta och högsta nivå 24 h

    def test_quick_sell_level(self):
        # 5-minuterspriser: varje timme två mätningar i rad på 11 000, och en ensam topp på 20 000
        prices = ([10_000] * 5 + [11_000] * 2 + [10_000] * 5) * 26
        prices[-30] = 20_000
        ts = [T0 - 300 * (len(prices) - 1 - i) for i in range(len(prices))]
        self.assertEqual(series_stats(ts, prices, T0)["peak3h"], 11_000)
        # Nivån har bara nåtts de senaste 4 timmarna: räknas inte som snabb försäljning
        rare = [11_000 if i > len(prices) - 48 else 10_000 for i in range(len(prices))]
        self.assertEqual(series_stats(ts, rare, T0)["peak3h"], 10_000)

    def test_activity_keeps_the_scale_the_limits_were_tested_in(self):
        half = [10_000 + 500 * (i // 2 % 2) for i in range(49)]          # priset ändras varannan mätning
        ts = [T0 - 300 * (48 - i) for i in range(49)]
        s = series_stats(ts, half, T0)
        self.assertEqual((s["liq"], s["liq3"]), (round(0.5 * LIQ_SCALE, 2),) * 2)
        self.assertIsNone(series_stats(ts[-5:], half[-5:], T0)["liq"])   # för få mätningar

    def test_single_spike_flagged(self):
        ts, p = series([60_000] * 30 + [16_500])
        s = series_stats(ts, p, T0)
        self.assertIn("PRISHOPP", s["flags"])

    def test_confirmed_crash_flagged(self):
        ts, p = series([60_000] * 30 + [30_000] * 3)
        s = series_stats(ts, p, T0)
        self.assertIn("NIVASKIFTE", s["flags"])

    def test_spike_up_flagged(self):
        ts, p = series([12_000] * 30 + [46_000] * 3)
        self.assertIn("SPIK_UPP", series_stats(ts, p, T0)["flags"])

    def test_missing_points_ok(self):
        ts, p = series([None, 10_000, None, 10_500])
        s = series_stats(ts, p, T0)
        self.assertEqual(s["cur"], 10_500)
        self.assertIsNone(series_stats([T0], [None], T0))

    def test_stale_age(self):
        ts, p = series([10_000] * 10)
        s = series_stats(ts, p, T0 + 3 * 3600)
        self.assertEqual(s["age_min"], 180)


def fake_stats(m6):
    return {"cur": 20_000, "ch": {"6h": m6, "24h": m6 * 2}}


class Regime(unittest.TestCase):
    def test_states(self):
        self.assertEqual(market_regime([fake_stats(0.0)] * 300)["state"], "STABLE")
        self.assertEqual(market_regime([fake_stats(-8.0)] * 300)["state"], "MARKET CRASH")
        self.assertEqual(market_regime([fake_stats(-4.0)] * 300)["state"], "VOLATILE")
        self.assertEqual(market_regime([fake_stats(4.0)] * 300)["state"], "BULLISH")
        self.assertEqual(market_regime([fake_stats(0.0)] * 20)["state"], "OKÄNT")

    def test_crash_quantity_zero(self):
        self.assertEqual(max_quantity(20_000, {}, "BUY", "MARKET CRASH"), 0)
        self.assertEqual(max_quantity(20_000, {}, "BUY", "STABLE"), 5)   # 5 % av 2M = 100k
        self.assertEqual(max_quantity(20_000, {}, "STRONG BUY", "STABLE"), 7)
        self.assertEqual(max_quantity(20_000, {}, "BUY", "VOLATILE"), 2)


def rebound_case(final=(44_000, 43_750, 44_000, 44_250)):
    """72 h pendling 50-55k, fall till ~44k de senaste timmarna, botten håller."""
    base = wave(72, 50_000, 55_000)
    drop = [52_000, 50_000, 48_000, 46_000, 45_000, 44_500, 44_000, 43_750]
    return series(base + drop + list(final))


class Strategies(unittest.TestCase):
    def test_rebound_valid_and_buy(self):
        ts, p = rebound_case()
        s = series_stats(ts, p, T0 + 60)
        ev = evaluate(s, regime=STABLE)
        rb = next(x for x in ev["strategies"] if x["key"] == "rebound")
        self.assertTrue(rb["valid"], rb["reasons"])
        self.assertTrue(rb["buy_now"])
        self.assertGreaterEqual(rb["net"], 1_000)
        self.assertLessEqual(rb["sell"], s["p80"])
        self.assertEqual(rb["stress"]["10"] < rb["stress"]["1"], True)

    def test_falling_knife_rejected(self):
        ts, p = rebound_case(final=(42_000, 40_000, 38_000, 36_000))
        s = series_stats(ts, p, T0 + 60)
        rb = next(x for x in evaluate(s, regime=STABLE)["strategies"] if x["key"] == "rebound")
        self.assertFalse(rb["valid"])
        self.assertTrue(any("faller" in r or "botten" in r for r in rb["reasons"]))
        self.assertNotIn(rb["signal"], ("BUY", "STRONG BUY"))

    def test_drop_alone_is_not_signal(self):
        # 15 % fall men bara 10 h historik: ingen köpsignal
        ts, p = series([50_000] * 12 + [42_500] * 8)
        ev = evaluate(series_stats(ts, p, T0), regime=STABLE)
        self.assertNotIn(ev["signal"], ("BUY", "STRONG BUY"))

    def test_crash_pauses_buys(self):
        ts, p = rebound_case()
        ev = evaluate(series_stats(ts, p, T0 + 60), regime=CRASH)
        for st in ev["strategies"]:
            self.assertNotIn(st["signal"], ("BUY", "STRONG BUY"))

    def test_stale_data_blocks_buy(self):
        ts, p = rebound_case()
        ev = evaluate(series_stats(ts, p, T0 + 5 * 3600), regime=STABLE)
        for st in ev["strategies"]:
            self.assertNotIn(st["signal"], ("BUY", "STRONG BUY"))

    def test_event_window_blocks_buy(self):
        ts, p = rebound_case()
        ev = evaluate(series_stats(ts, p, T0 + 60), regime=STABLE, buy_ok=False)
        for st in ev["strategies"]:
            self.assertNotIn(st["signal"], ("BUY", "STRONG BUY"))

    def test_slow_flip_needs_floor_and_net(self):
        prices = wave(72, 48_000, 54_000)
        ts, p = series(prices + [48_250])
        s = series_stats(ts, p, T0)
        sl = next(x for x in evaluate(s, regime=STABLE)["strategies"] if x["key"] == "slow")
        self.assertEqual(sl["markup"], 2_000)
        self.assertEqual(sl["sell"], 50_500)  # 50 250 är inget giltigt steg över 50k
        self.assertGreaterEqual(net_profit(sl["max_buy"], sl["sell"]), 1_000)
        self.assertLess(sl["max_buy"], sl["market"])  # måste snipas under marknad
        self.assertFalse(sl["buy_now"])

    def test_safe_requires_roi(self):
        ts, p = series(wave(72, 30_000, 34_000) + [27_000])
        s = series_stats(ts, p, T0)
        sf = next(x for x in evaluate(s, regime=STABLE)["strategies"] if x["key"] == "safe")
        if sf.get("rec_buy"):
            self.assertGreaterEqual(sf["net"], DEFAULTS["safe_min_net"])
            self.assertGreaterEqual(sf["roi"], DEFAULTS["safe_min_roi"] - 0.01)

    def test_safe_not_valid_far_above_max_buy(self):
        # Gerrard-fallet: pendlar 108-122k, marknad 116k -> säljmål under marknaden
        ts, p = series(wave(24, 108_000, 122_000) + [116_000])
        sf = next(x for x in evaluate(series_stats(ts, p, T0), regime=STABLE)["strategies"] if x["key"] == "safe")
        self.assertFalse(sf["valid"])
        self.assertTrue(any("över max köp" in r for r in sf["reasons"]))

    def test_meta_rating_fills_popularity(self):
        ts, p = rebound_case()
        st = series_stats(ts, p, T0 + 60)
        a = evaluate(st, regime=STABLE)
        b = evaluate(st, regime=STABLE, meta_rating=94.0)
        rb_a = next(x for x in a["strategies"] if x["key"] == "rebound")
        rb_b = next(x for x in b["strategies"] if x["key"] == "rebound")
        self.assertIsNone(rb_a["components"]["popularity"])
        self.assertEqual(rb_b["components"]["popularity"], 91)
        self.assertTrue(rb_b["meta_ok"])
        # FUTBIN-rang går före meta
        c = evaluate(st, regime=STABLE, meta_rating=94.0, popularity_rank=1)
        self.assertEqual(next(x for x in c["strategies"] if x["key"] == "rebound")["components"]["popularity"], 100)

    def test_combine_skips_missing(self):
        self.assertEqual(combine({"popularity": None, "trend": 100, "recovery": 0, "liquidity": None,
                                  "net": None, "stability": None, "market": None}), 50)


class Paper(unittest.TestCase):
    trade = {"ts": T0, "id": "1", "strategy": "rebound", "buy": 44_000, "sell": 49_000, "exit": 40_000,
             "status": "OPEN", "score": 85, "signal": "BUY", "name": "X"}

    def test_win_only_after_entry(self):
        ts = [T0 - 3600, T0, T0 + 3600]
        t = settle(self.trade, ts, [60_000, 44_000, 45_000], T0 + 3600)
        self.assertEqual(t["status"], "OPEN")  # 60 000 före köpet räknas inte
        t = settle(self.trade, ts + [T0 + 7200], [60_000, 44_000, 45_000, 49_000], T0 + 7200)
        self.assertEqual(t["status"], "VINST")
        self.assertEqual(t["net"], 49_000 - 2_450 - 44_000)

    def test_loss_and_expiry(self):
        ts = [T0 + 3600, T0 + 7200]
        self.assertEqual(settle(self.trade, ts, [41_000, 39_500], T0 + 7200)["status"], "FÖRLUST")
        t = settle(self.trade, ts, [45_000, 46_000], T0 + 73 * 3600)
        self.assertEqual(t["status"], "UTGÅNGEN")
        self.assertEqual(t["net"], 46_000 - 2_300 - 44_000)

    def test_summary(self):
        a = {**self.trade, "status": "VINST", "closed": T0 + 3600, "net": 2_000}
        b = {**self.trade, "status": "FÖRLUST", "closed": T0 + 7200, "net": -4_000}
        s = summarize([a, b, self.trade])
        self.assertEqual(s["win_rate"], 50.0)
        self.assertEqual(s["sum_net"], -2_000)
        self.assertEqual(s["open"], 1)

    def test_backtest_needs_history(self):
        ts, p = series([10_000] * 10)
        self.assertEqual(backtest({"ts": ts, "prices": {"1": p}}, {})["status"], "för lite historik")

    def test_backtest_no_lookahead(self):
        # Kortet rusar EFTER varje tidpunkt; ett beslut som tjuvkikar skulle reagera på det
        ts, p = rebound_case()
        future = [60_000] * 4
        full = p + future
        ts_full = ts + [ts[-1] + STEP * (i + 1) for i in range(4)]
        flat = {str(i): [20_000] * len(p) for i in range(2, 130)}  # lugn marknad runt kortet
        flat_full = {k: v + [20_000] * 4 for k, v in flat.items()}
        r1 = backtest({"ts": ts, "prices": {"1": p, **flat}}, {}, step=1)
        r2 = backtest({"ts": ts_full, "prices": {"1": full, **flat_full}}, {}, step=1)
        opened1 = [(t["ts"], t["id"], t["strategy"], t["buy"]) for t in r1.get("trades", []) if t["id"] == "1"]
        opened2 = [(t["ts"], t["id"], t["strategy"], t["buy"]) for t in r2.get("trades", [])
                   if t["id"] == "1" and t["ts"] <= ts[-1]]
        self.assertTrue(opened1, "testfallet ska ge minst en affär")
        self.assertEqual(opened1, opened2)


if __name__ == "__main__":
    unittest.main()
