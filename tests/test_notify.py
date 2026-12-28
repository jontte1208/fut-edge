import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent / "collector"))
import notify  # noqa: E402


def card(i, price, **kw):
    c = {"id": i, "name": f"K{i}", "rating": 87, "price": price, "hours": 30, "flags": [], "in_packs": False,
         "ch": {"1h": 0.5, "6h": -1}, "liq3": 0.6, "vol": 3, "trend": 0, "touches": 6,
         "p10": 26000, "low": 25500, "p90": 30600, "high": 31000, "med24": 28500, "p50": 28500, "p80": 30000}
    c.update(kw)
    return c


class Notify(unittest.TestCase):
    def test_only_buyable_bottom_cards(self):
        ideas = notify.buy_ideas([card(1, 25500), card(2, 30500), card(3, 25500, in_packs=True),
                                  card(4, 25500, ch={"1h": -3, "6h": -2}), card(5, 25500, ch={"1h": -3, "6h": -18})])
        self.assertEqual([r["id"] for r in ideas], [1])
        r = ideas[0]
        self.assertLessEqual(r["price"], r["buy_max"])
        self.assertGreaterEqual(r["net"], notify.MIN_NET)

    def test_skips_holo_and_choppy(self):
        self.assertEqual(notify.buy_ideas([card(1, 25500, holo="pristine")]), [])
        self.assertEqual(notify.buy_ideas([card(2, 25500, vol=12)]), [])

    def test_only_safe_cards(self):
        risky = {"liq3": 0.95, "vol": 6, "trend": 5, "touches": 1}
        ideas = notify.buy_ideas([card(1, 25500, **risky), card(2, 25500, hours=20), card(3, 25500, touches=2), card(4, 25500)])
        self.assertEqual([(r["id"], r["conf"]) for r in ideas], [(4, "HÖG"), (3, "MEDEL")])

    def test_safe_falling_cards_allowed(self):
        fall = {"1h": -3, "6h": -9}
        ideas = notify.buy_ideas([card(1, 25500, ch=fall), card(2, 25500, ch=fall, vol=6, touches=1, trend=5)])
        self.assertEqual([r["id"] for r in ideas], [1])

    def test_market_plan_30_to_100k(self):
        self.assertEqual(notify.market_plan(52_000, 58_000), (50_000, 57_000))
        self.assertEqual(notify.market_plan(52_000, 54_000), (49_000, 54_000))
        self.assertIsNone(notify.market_plan(52_000, 52_500))   # säljs för långsamt
        self.assertIsNone(notify.market_plan(100_000, 110_000))
        c = card(1, 49_500, p10=49_000, low=48_000, med24=52_000, p50=52_000, p80=54_000, p90=56_000, med3=52_000, hi24=57_000)
        self.assertEqual([(r["buy_max"], r["sell"]) for r in notify.buy_ideas([c])], [(50_000, 57_000)])

    def test_popular_safe_cards_first(self):
        ideas = notify.buy_ideas([card(1, 25500, liq=0.3), card(2, 25500, liq=0.7, touches=2)])
        self.assertEqual([(r["id"], r["popular"]) for r in ideas], [(2, True), (1, False)])

    def test_swingers_need_a_calm_market(self):
        c = card(1, 49_500, liq=0.8, liq3=0.9, vol=6, trend=4, touches=2, ch={"1h": -5, "6h": -1}, p10=45_000, low=44_000,
                 med24=52_000, p50=52_000, p80=54_000, p90=57_000, med3=52_000, hi24=57_000)
        self.assertEqual([(r["buy_max"], r["sell"]) for r in notify.buy_ideas([c], "STABLE")], [(50_000, 57_000)])
        self.assertEqual(notify.buy_ideas([c], "VOLATILE"), [])
        self.assertEqual(notify.buy_ideas([c], "STABLE", release=True), [])
        self.assertEqual(notify.buy_ideas([{**c, "liq": 0.4}], "STABLE"), [])

    def test_sell_price_reached_within_three_hours(self):
        c = card(1, 49_000, p10=49_000, low=48_000, med24=52_000, p50=52_000, p80=54_000, p90=56_000, med3=52_000, hi24=57_000)
        self.assertEqual([r["sell"] for r in notify.buy_ideas([{**c, "peak3h": 54_500}])], [54_500])
        self.assertEqual(notify.buy_ideas([{**c, "peak3h": 52_500}]), [])

    def test_near_release(self):
        at = datetime(2027, 1, 1, 18, tzinfo=timezone.utc).timestamp()
        events = [{"at": "2027-01-01T18:00:00Z", "label": "Running Riot"}]
        self.assertEqual([notify.near_release(events, at + h * 3600) for h in (-25, -23, 0, 5, 7)], [False, True, True, True, False])
        self.assertFalse(notify.near_release(None, at))

    def test_no_topic_no_send(self):
        self.assertEqual(notify.main("/nonexistent"), 0)


if __name__ == "__main__":
    unittest.main()
