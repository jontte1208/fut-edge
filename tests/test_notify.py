import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent / "collector"))
import notify  # noqa: E402


def card(i, price, **kw):
    c = {"id": i, "name": f"K{i}", "rating": 87, "price": price, "hours": 30, "flags": [], "in_packs": False,
         "ch": {"1h": 0.5, "6h": -1}, "liq3": 0.8, "p10": 26000, "low": 25500, "p90": 30800, "high": 31000,
         "med24": 28500, "p50": 28500, "p80": 30000}
    c.update(kw)
    return c


class Notify(unittest.TestCase):
    def test_only_buyable_bottom_cards(self):
        ideas = notify.buy_ideas([card(1, 26000), card(2, 30500), card(3, 26000, in_packs=True),
                                  card(4, 26000, ch={"1h": -3, "6h": -6})])
        self.assertEqual([r["id"] for r in ideas], [1])
        r = ideas[0]
        self.assertLessEqual(r["price"], r["buy_max"])
        self.assertGreaterEqual(r["net"], notify.MIN_NET)

    def test_skips_holo_and_choppy(self):
        self.assertEqual(notify.buy_ideas([card(1, 26000, holo="pristine")]), [])
        self.assertEqual(notify.buy_ideas([card(2, 26000, vol=12)]), [])

    def test_no_topic_no_send(self):
        self.assertEqual(notify.main("/nonexistent"), 0)


if __name__ == "__main__":
    unittest.main()
