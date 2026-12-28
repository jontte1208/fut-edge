import sys
import unittest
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
        ideas = notify.buy_ideas([card(1, 26000), card(2, 30500), card(3, 26000, in_packs=True),
                                  card(4, 26000, ch={"1h": -3, "6h": -2}), card(5, 26000, ch={"1h": -3, "6h": -18})])
        self.assertEqual([r["id"] for r in ideas], [1])
        r = ideas[0]
        self.assertLessEqual(r["price"], r["buy_max"])
        self.assertGreaterEqual(r["net"], notify.MIN_NET)

    def test_skips_holo_and_choppy(self):
        self.assertEqual(notify.buy_ideas([card(1, 26000, holo="pristine")]), [])
        self.assertEqual(notify.buy_ideas([card(2, 26000, vol=12)]), [])

    def test_only_safe_cards(self):
        risky = {"liq3": 0.95, "vol": 6, "trend": 5, "touches": 1}
        ideas = notify.buy_ideas([card(1, 26000, **risky), card(2, 26000, hours=20), card(3, 26000, touches=2), card(4, 26000)])
        self.assertEqual([(r["id"], r["conf"]) for r in ideas], [(4, "HÖG"), (3, "MEDEL")])

    def test_safe_falling_cards_allowed(self):
        fall = {"1h": -3, "6h": -9}
        ideas = notify.buy_ideas([card(1, 26000, ch=fall), card(2, 26000, ch=fall, vol=6, touches=1, trend=5)])
        self.assertEqual([r["id"] for r in ideas], [1])

    def test_no_topic_no_send(self):
        self.assertEqual(notify.main("/nonexistent"), 0)


if __name__ == "__main__":
    unittest.main()
