import json
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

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
        self.assertEqual([(r["id"], r["conf"]) for r in ideas], [(4, "HIGH"), (3, "MEDIUM")])

    def test_safe_falling_cards_allowed(self):
        fall = {"1h": -3, "6h": -9}
        ideas = notify.buy_ideas([card(1, 25500, ch=fall), card(2, 25500, ch=fall, vol=6, touches=1, trend=5)])
        self.assertEqual([r["id"] for r in ideas], [1])

    def tier(self, price, **kw):
        return card(1, price, **{**dict(liq=0.8, liq3=0.9, vol=5, touches=2, ch={"1h": -3, "6h": -4}, p10=46_000, low=44_000, med24=50_000,
                                        p50=50_000, p80=52_000, p90=54_000, med3=50_000, lo24=46_000, hi24=54_000, peak3h=53_000), **kw})

    def test_day_low_first_then_six_percent_under(self):
        # Samma siffror som i test_lib.js
        self.assertEqual(notify.tier_plan(self.tier(45_000), 45_000), ("low", 45_500, 50_000))
        self.assertEqual(notify.tier_plan(self.tier(46_500), 46_500), ("under", 47_000, 53_000))
        self.assertIsNone(notify.tier_plan(self.tier(49_000), 49_000))
        cards = [{**self.tier(p), "id": i} for i, p in ((1, 46_500), (2, 45_500), (3, 43_000), (4, 49_000))] + [card(5, 25500)]
        self.assertEqual([(r["id"], r["tier"], r["conf"]) for r in notify.buy_ideas(cards, "STABLE")],
                         [(3, "low", "HIGH"), (2, "low", "HIGH"), (1, "under", "MEDIUM"), (5, None, "HIGH")])

    def test_popular_safe_cards_first(self):
        ideas = notify.buy_ideas([card(1, 25500, liq=0.3), card(2, 25500, liq=0.7, touches=2)])
        self.assertEqual([(r["id"], r["popular"]) for r in ideas], [(2, True), (1, False)])

    def test_tier_cards_need_a_calm_market(self):
        c = self.tier(45_000, ch={"1h": -6, "6h": -10}, trend=-8)          # dippen är köpläget
        self.assertEqual([r["tier"] for r in notify.buy_ideas([c], "STABLE")], ["low"])
        self.assertEqual(notify.buy_ideas([c], "VOLATILE"), [])
        self.assertEqual(notify.buy_ideas([{**c, "liq": 0.4}], "STABLE"), [])
        self.assertEqual(notify.buy_ideas([{**c, "ch": {"1h": -6, "6h": -17}}], "STABLE"), [])

    def test_near_release(self):
        at = datetime(2027, 1, 1, 18, tzinfo=timezone.utc).timestamp()
        events = [{"at": "2027-01-01T18:00:00Z", "label": "Running Riot"}]
        self.assertEqual([notify.near_release(events, at + h * 3600) for h in (-25, -23, 0, 5, 7)], [False, True, True, True, False])
        self.assertFalse(notify.near_release(None, at))

    def test_release_only_adds_a_warning(self):
        now = datetime(2027, 1, 1, 12, tzinfo=timezone.utc).timestamp()
        def body(events, window=None):
            with tempfile.TemporaryDirectory() as d, mock.patch.dict("os.environ", {"NTFY_TOPIC": "t"}), mock.patch.object(notify.time, "time", return_value=now), \
                    mock.patch.object(notify, "QUIET", (0, 0)), mock.patch.object(notify, "ZoneInfo", return_value=timezone.utc), mock.patch.object(notify, "send") as send:
                (Path(d) / "cards.json").write_text(json.dumps({"cards": [self.tier(45_000)], "last_snapshot": now, "regime": {"state": "STABLE"}, "events": events, "window": window}))
                notify.main(d)
                self.assertEqual(send.call_count, 1)
                return send.call_args.args[2]
        self.assertIn("release soon", body([{"at": "2027-01-01T18:00:00Z", "label": "Running Riot"}]))
        self.assertIn("release soon", body([], {"buy_ok": False}))      # fredag utan inlagt släpp
        self.assertNotIn("release", body([], {"buy_ok": True}))

    def test_no_topic_no_send(self):
        self.assertEqual(notify.main("/nonexistent"), 0)


if __name__ == "__main__":
    unittest.main()
