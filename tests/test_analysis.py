import json
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "collector"))

from analysis import (analyse_card, break_even, count_touches, net_after_tax,  # noqa: E402
                      percentile, price_step, round_down, round_up, tax)
import collect  # noqa: E402
from collect import add_snapshot, decode_price_blob, prune, same_prices  # noqa: E402

HOUR = 3600


def series(prices, start=0, step_h=0.5):
    return [(int(start + i * step_h * HOUR), p) for i, p in enumerate(prices)]


class PriceSteps(unittest.TestCase):
    def test_steps(self):
        self.assertEqual(price_step(900), 50)
        self.assertEqual(price_step(9_900), 100)
        self.assertEqual(price_step(10_000), 250)
        self.assertEqual(price_step(49_750), 250)
        self.assertEqual(price_step(50_000), 500)
        self.assertEqual(price_step(100_000), 1_000)

    def test_rounding_gives_valid_prices(self):
        self.assertEqual(round_down(13_950), 13_750)
        self.assertEqual(round_up(13_950), 14_000)
        self.assertEqual(round_down(324_500), 324_000)
        self.assertEqual(round_down(14_000), 14_000)
        self.assertEqual(round_up(14_000), 14_000)
        for p in range(200, 200_000, 137):
            d = round_down(p)
            self.assertEqual(d % price_step(d), 0)
            self.assertLessEqual(d, p)
            u = round_up(p)
            self.assertEqual(u % price_step(u), 0)
            self.assertGreaterEqual(u, p)


class TaxAndBreakEven(unittest.TestCase):
    def test_tax(self):
        self.assertEqual(tax(15_500), 775)
        self.assertEqual(net_after_tax(15_500), 14_725)
        self.assertEqual(tax(15_750), 788)  # 787.5 avrundat uppåt

    def test_video_example(self):
        # Videon: sälj 15,5K, köp 14K => ~5 % efter skatt
        self.assertEqual(net_after_tax(15_500) - 14_000, 725)

    def test_break_even(self):
        be = break_even(14_000)
        self.assertGreaterEqual(net_after_tax(be), 14_000)
        self.assertLess(net_after_tax(be - price_step(be - 1)), 14_000)
        self.assertEqual(be % price_step(be), 0)


class Stats(unittest.TestCase):
    def test_percentile(self):
        self.assertEqual(percentile([1, 2, 3, 4, 5], 50), 3)
        self.assertEqual(percentile([10], 80), 10)

    def test_touches(self):
        p = [10, 15, 15, 10, 15, 11, 15]
        self.assertEqual(count_touches(p, 15, 10), 2)
        self.assertEqual(count_touches(p, 15, 11), 3)


class Analyse(unittest.TestCase):
    def oscillating(self, hours=72, low=14_000, high=15_500):
        n = int(hours * 2)
        return [high if (i // 8) % 2 else low for i in range(n)]

    def test_stable_pattern_gives_video_prices(self):
        prices = self.oscillating()
        pts = series(prices)
        now = pts[-1][0]
        a = analyse_card(pts, now, current=14_000)
        self.assertEqual(a["basis"], "graf")
        self.assertEqual(a["sell"], 15_500)
        self.assertEqual(a["buy_max"], 13_750)
        self.assertEqual(a["action"], "BEVAKA")  # 14 000 är inom 5 % från 13 750
        a2 = analyse_card(pts, now, current=15_000)
        self.assertEqual(a2["action"], "VANTA")
        self.assertGreater(a["net"], 0)
        self.assertNotIn("FALLANDE_TREND", a["flags"])
        self.assertGreaterEqual(a["touches"], 3)

    def test_buy_signal(self):
        pts = series(self.oscillating())
        a = analyse_card(pts, pts[-1][0], current=13_500)
        self.assertEqual(a["action"], "KOP")

    def test_falling_knife(self):
        prices = [20_000 - i * 60 for i in range(144)]  # stadigt fall 3 dygn
        pts = series(prices)
        a = analyse_card(pts, pts[-1][0], current=prices[-1])
        self.assertIn("FALLANDE_TREND", a["flags"])
        self.assertEqual(a["action"], "UNDVIK")

    def test_little_history_uses_momentum(self):
        a = analyse_card([], 1_000_000, current=14_000, momentum_pct=-10.0)
        self.assertEqual(a["basis"], "6h_fore_fall")
        self.assertIn("OVERIFIERAD", a["flags"])
        # före fallet 15 555; halva återhämtningen ger 14 777 -> 14 750
        self.assertEqual(a["sell"], 14_750)
        self.assertEqual(a["buy_max"], 13_250)
        b = analyse_card([], 1_000_000, current=13_000, momentum_pct=-10.0, momentum_ref=14_000)
        self.assertEqual(b["action"], "KOLLA_GRAF")  # aldrig KOP utan egen graf

    def test_spike_after_rise_is_not_a_buy(self):
        # Beckham-fallet: jämn uppgång 160K -> 201K på 60 h, sedan fall till 169K
        rise = [160_000 + int(41_000 * i / 119) for i in range(120)]
        drop = [201_000 - int(32_000 * i / 23) for i in range(24)]
        pts = series(rise + drop)
        a = analyse_card(pts, pts[-1][0], current=169_000)
        self.assertIn("EFTER_UPPGANG", a["flags"])
        self.assertNotIn(a["action"], ("KOP", "BEVAKA"))
        # även om priset rasar vidare blir det aldrig KÖP på en spik
        b = analyse_card(pts, pts[-1][0], current=150_000)
        self.assertNotEqual(b["action"], "KOP")

    def test_single_touch_never_buy(self):
        prices = [14_000] * 100 + [15_500] + [14_000] * 43
        pts = series(prices)
        a = analyse_card(pts, pts[-1][0], current=12_000)
        self.assertNotEqual(a["action"], "KOP")

    def test_totw_flag(self):
        a = analyse_card([], 1, 10_000, -12, "Team of the week")
        self.assertIn("TOTW", a["flags"])

    def test_all_prices_valid(self):
        pts = series(self.oscillating(low=31_000, high=35_500))
        a = analyse_card(pts, pts[-1][0], current=31_000)
        for k in ("sell", "quick_sell", "lazy", "buy_max", "snipe", "break_even"):
            self.assertEqual(a[k] % price_step(a[k]), 0, k)
        self.assertLessEqual(a["buy_max"], a["quick_sell"])
        self.assertLessEqual(a["quick_sell"], a["sell"])
        self.assertLessEqual(a["sell"], a["lazy"])
        self.assertLessEqual(a["snipe"], a["buy_max"])


class Market(unittest.TestCase):
    def osc(self):
        return series([15_500 if (i // 8) % 2 else 14_000 for i in range(144)])

    def test_group_of(self):
        from analysis import group_of
        self.assertEqual(group_of("Base Icon"), "Ikoner")
        self.assertEqual(group_of("Winter Wildcards ICON"), "Ikoner")
        self.assertEqual(group_of("Base Hero"), "Heroes")
        self.assertEqual(group_of("Team of the week"), "TOTW")
        self.assertEqual(group_of("Ultimate Scream"), "Promokort")

    def test_group_falling_blocks_buy(self):
        pts = self.osc()
        a = analyse_card(pts, pts[-1][0], current=13_500, momentum_pct=-12,
                         rarity="Base Icon", group_move={"6h": -3.0, "24h": -7.5})
        self.assertIn("GRUPP_FALLER", a["flags"])
        self.assertEqual(a["action"], "VANTA")

    def test_card_only_follows_market(self):
        pts = self.osc()
        a = analyse_card(pts, pts[-1][0], current=13_500, momentum_pct=-10,
                         group_move={"6h": -8.0 + 4.5, "24h": -1})   # grupp -3,5 %, kort -10 %
        self.assertNotIn("FOLJER_MARKNADEN", a["flags"])            # 6,5 %-enheter värre än gruppen
        b = analyse_card(pts, pts[-1][0], current=13_500, momentum_pct=-5,
                         group_move={"6h": -3.0, "24h": -1})
        self.assertIn("FOLJER_MARKNADEN", b["flags"])
        self.assertEqual(b["action"], "BEVAKA")

    def test_independent_drop_still_buy(self):
        pts = self.osc()
        a = analyse_card(pts, pts[-1][0], current=13_500, momentum_pct=-12,
                         group_move={"6h": 0.5, "24h": 1.0})
        self.assertEqual(a["action"], "KOP")

    def test_timing_is_only_a_flag(self):
        pts = self.osc()
        a = analyse_card(pts, pts[-1][0], current=13_500, buy_ok=False)
        self.assertIn("TIMING", a["flags"])
        self.assertEqual(a["action"], "KOP")

    def test_market_window(self):
        import datetime as dt
        from analysis import market_window
        ts = lambda s: int(dt.datetime.fromisoformat(s).replace(tzinfo=dt.timezone.utc).timestamp())
        self.assertFalse(market_window(ts("2026-12-18T16:00:00"))["buy_ok"])    # fredag före innehåll
        self.assertIn("Köpfönster", market_window(ts("2026-12-17T08:00:00"))["label"])  # torsdag morgon
        self.assertIn("Säljfönster", market_window(ts("2026-12-19T09:00:00"))["label"])  # lördag förmiddag
        self.assertTrue(market_window(ts("2026-12-22T10:00:00"))["buy_ok"])     # tisdag
        ev = [{"at": "2026-12-25T18:00:00Z", "label": "Winter Wildcards lag 2"}]
        w = market_window(ts("2026-12-25T06:00:00"), ev)
        self.assertFalse(w["buy_ok"])
        self.assertIn("fre 19:00", w["label"])
        self.assertTrue(market_window(ts("2026-12-23T06:00:00"), ev)["buy_ok"])  # mer än 24 h kvar


class GroupMoves(unittest.TestCase):
    def test_uses_own_history_only(self):
        from collect import group_moves
        n = 13   # 6 h med 30-minutersintervall
        h = {"ts": [i * 1800 for i in range(n)], "blob_hash": [""] * n, "prices": {}}
        meta = {"cards": {}}
        for k in range(10):   # 10 ikoner som fallit 10 %, 10 heroes oförändrade
            h["prices"][f"i{k}"] = [10_000] * (n - 1) + [9_000]
            h["prices"][f"h{k}"] = [10_000] * n
            meta["cards"][f"i{k}"] = {"r": "Base Icon", "m6": -10}
            meta["cards"][f"h{k}"] = {"r": "Base Hero", "m6": -30}   # m6 ska ignoreras
        g = group_moves(h, meta, h["ts"][-1])
        self.assertEqual(g["Ikoner"]["6h"], -10.0)
        self.assertEqual(g["Heroes"]["6h"], 0.0)

    def test_no_history_no_groups(self):
        from collect import group_moves
        h = {"ts": [0], "blob_hash": [""], "prices": {"a": [1]}}
        self.assertEqual(group_moves(h, {"cards": {"a": {"r": "Base Icon", "m6": -20}}}, 0), {})


class Collector(unittest.TestCase):
    def test_decode(self):
        blob = {"id0": 10, "d": [5, 2], "p": [100, 200, 300], "s": [0, 1, 0]}
        self.assertEqual(decode_price_blob(blob), {10: 100, 17: 300})

    def test_merge_dyn(self):
        from collect import merge_dyn
        blob = {"id0": 10, "d": [5, 2], "p": [100, 200, 300], "s": [0, 1, 0]}
        prices = decode_price_blob(blob)
        self.assertEqual(merge_dyn(blob, {"p": [110, 0, 290], "s": [0, 0, 0]}, prices), {10: 110, 17: 290})
        self.assertEqual(merge_dyn(blob, {"p": [1], "s": [0]}, prices), prices)  # fel längd: ignoreras

    def test_in_packs(self):
        from collect import in_packs
        squads = {"14": {"n": "TOTW 14", "d": "2026-12-16"}, "12": {"n": "TOTW 12", "d": "2026-12-02"}}
        now = 1_797_840_000  # 2026-12-21
        self.assertTrue(in_packs({"q": 14}, squads, now))
        self.assertFalse(in_packs({"q": 12}, squads, now))
        self.assertIsNone(in_packs({"q": None}, squads, now))

    def test_snapshots_and_prune(self):
        h = {"v": 1, "ts": [], "blob_hash": [], "prices": {}}
        add_snapshot(h, 0, "a", {1: 5_000, 2: 500})
        add_snapshot(h, 3600, "b", {1: 5_100, 3: 9_000})
        self.assertEqual(h["prices"]["1"], [5_000, 5_100])
        self.assertEqual(h["prices"]["3"], [None, 9_000])
        self.assertNotIn("2", h["prices"])  # under minsta pris
        prune(h, 3600 + 192 * 3600 - 1)
        self.assertEqual(h["ts"], [3600])
        self.assertEqual(h["prices"]["1"], [5_100])

    def test_prune_drops_copies_of_the_same_price_file(self):
        h = {"v": 1, "ts": [], "blob_hash": [], "prices": {}}
        for i, blob_hash in enumerate(["m1:d1", "m2:d1", "m3:d2", "m3:d2", "m3:d1"]):
            add_snapshot(h, i * 300, blob_hash, {1: 5_000 + i})
        prune(h, 1500)
        self.assertEqual(h["ts"], [0, 600, 1200])
        self.assertEqual(h["prices"]["1"], [5_000, 5_002, 5_004])
        self.assertTrue(same_prices("m1:d1", "m2:d1"))
        self.assertFalse(same_prices("m1:", "m2:"))  # utan dyn-fil gäller huvudfilen

    def test_failed_dyn_file_is_fetched_again(self):
        steps = [("m1", "d1", True), ("m2", "d2", False), ("m3", "d2", True)]  # dyn-filen d2 går inte att hämta första gången
        prices = []
        with tempfile.TemporaryDirectory() as folder:
            for i, (main_hash, dyn_hash, dyn_works) in enumerate(steps):
                def fetch(url, retries=2):
                    if "manifest" in url:
                        return {"_version": 1, "player-prices-ps5": main_hash, "player-prices-ps5-dyn": dyn_hash}
                    if "ps5-dyn" in url:
                        if not dyn_works:
                            raise OSError("404")
                        return {"p": [30_000], "s": [0]}
                    if "player-prices-ps5.v" in url:
                        return {"id0": 100, "d": [], "p": [36_000], "s": [0]}
                    return {"data": [], "total": 0}
                clock = SimpleNamespace(time=lambda: 1_798_500_000 + i * 300, sleep=lambda s: None)
                with mock.patch.object(collect, "fetch_json", fetch), mock.patch.object(collect, "time", clock):
                    collect.run(Path(folder))
                prices.append(json.loads((Path(folder) / "cards.json").read_text())["cards"][0]["price"])
        self.assertEqual(prices, [30_000, 36_000, 30_000])

    def test_prune_thins_old_points(self):
        h = {"v": 1, "ts": [], "blob_hash": [], "prices": {}}
        now = 100 * 3600
        for i in range(0, 100 * 2):  # var 30:e minut i 100 h
            add_snapshot(h, i * 1800, str(i), {1: 5_000 + i})
        prune(h, now)
        old = [t for t in h["ts"] if t < now - 48 * 3600]
        new = [t for t in h["ts"] if t >= now - 48 * 3600]
        self.assertEqual(len(old), len({t // 3600 for t in old}))  # max en per timme
        self.assertEqual(len(new), 96)                               # full upplösning
        self.assertEqual(len(h["prices"]["1"]), len(h["ts"]))


if __name__ == "__main__":
    unittest.main()
