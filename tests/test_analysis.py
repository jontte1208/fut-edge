import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "collector"))

from analysis import (analyse_card, break_even, count_touches, net_after_tax,  # noqa: E402
                      percentile, price_step, round_down, round_up, tax)
from collect import add_snapshot, decode_price_blob, prune  # noqa: E402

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


class Collector(unittest.TestCase):
    def test_decode(self):
        blob = {"id0": 10, "d": [5, 2], "p": [100, 200, 300], "s": [0, 1, 0]}
        self.assertEqual(decode_price_blob(blob), {10: 100, 17: 300})

    def test_snapshots_and_prune(self):
        h = {"v": 1, "ts": [], "blob_hash": [], "prices": {}}
        add_snapshot(h, 0, "a", {1: 5_000, 2: 500})
        add_snapshot(h, 3600, "b", {1: 5_100, 3: 9_000})
        self.assertEqual(h["prices"]["1"], [5_000, 5_100])
        self.assertEqual(h["prices"]["3"], [None, 9_000])
        self.assertNotIn("2", h["prices"])  # under minsta pris
        prune(h, 3600 + 96 * 3600 - 1)
        self.assertEqual(h["ts"], [3600])
        self.assertEqual(h["prices"]["1"], [5_100])


if __name__ == "__main__":
    unittest.main()
