"""Temporary databases, synthetic requests, no real data or configuration."""

import sqlite3
import tempfile
import unittest
from contextlib import closing
from datetime import date
from pathlib import Path
from unittest.mock import Mock, patch

from history_store import HistoryStore
from hithink import Feed
from test_provider import DATA, FIRST, SECOND, SYMBOL, synthetic_client
from transport import Client, UpstreamFailure

BAR = {"date": "2025-03-18", "open": 10, "high": 12, "low": 9, "close": 11, "volume": 100}
NEXT_BAR = {**BAR, "date": "2025-03-19"}
END = date(2025, 3, 19)


def offline() -> Mock:
    client = Mock(spec=Client)
    client.get.side_effect = UpstreamFailure(429)
    return client


class StoreTests(unittest.TestCase):
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = str(Path(folder.name) / "test.sqlite")

    def test_replace_entire_adjusted_series_and_apply_cutoff(self) -> None:
        db = HistoryStore(self.path, (SYMBOL,))
        db.replace({SYMBOL: [BAR, NEXT_BAR]})
        self.assertEqual(db.load(date(2025, 3, 18)), {SYMBOL: [BAR]})
        revised = {**NEXT_BAR, "close": 9.5}
        db.replace({SYMBOL: [revised]})
        self.assertEqual(db.load(END), {SYMBOL: [revised]})

    def test_invalid_row_mid_batch_rolls_back_all_changes(self) -> None:
        db = HistoryStore(self.path, (SYMBOL, SECOND))
        initial = {SYMBOL: [BAR], SECOND: [BAR]}
        db.replace(initial)
        with self.assertRaises(ValueError):
            db.replace({SYMBOL: [NEXT_BAR], SECOND: [BAR, BAR]})
        self.assertEqual(db.load(END), initial)
        db.replace({SYMBOL: [NEXT_BAR]})
        self.assertEqual(db.load(END), {SYMBOL: [NEXT_BAR]})

    def test_isolation_across_sources_and_watchlists(self) -> None:
        first = HistoryStore(self.path, (SYMBOL, SECOND))
        second = HistoryStore(self.path, (SYMBOL,))
        first.replace({SYMBOL: [BAR], SECOND: [BAR]})
        second.replace({SYMBOL: [NEXT_BAR]})
        self.assertEqual(first.load(END), {SYMBOL: [BAR], SECOND: [BAR]})
        self.assertEqual(second.load(END), {SYMBOL: [NEXT_BAR]})
        with patch("history_store.SOURCE", "different-source"):
            self.assertEqual(first.load(END), {})
            first.replace({SYMBOL: [NEXT_BAR]})
        self.assertEqual(first.load(END), {SYMBOL: [BAR], SECOND: [BAR]})
        self.assertEqual(HistoryStore(self.path, (SECOND, SYMBOL)).load(END), first.load(END))

    def test_preexisting_unrelated_database_rejected_without_writing(self) -> None:
        with closing(sqlite3.connect(self.path)) as db:
            db.execute("CREATE TABLE unrelated (n INTEGER)")
        with self.assertRaises(ValueError):
            HistoryStore(self.path, (SYMBOL,))
        with closing(sqlite3.connect(self.path)) as db:
            self.assertEqual(db.execute("SELECT name FROM sqlite_schema").fetchall(), [("unrelated",)])
        for path in ("", ":memory:", "file:temporary", "//example.invalid/share"):
            with self.assertRaises(ValueError):
                HistoryStore(path, (SYMBOL,))

    def test_cold_restart_recovers_daily_only_for_same_exact_watchlist(self) -> None:
        online = Feed(synthetic_client(), (SYMBOL,), history_db=self.path)
        live = online.read()
        self.assertIn("quote", live["stocks"][0])
        restored = Feed(offline(), (SYMBOL,), history_db=self.path).read()
        self.assertEqual(restored["mode"], "live")
        self.assertEqual(restored["warnings"], ["history_offline"])
        self.assertEqual(restored["news"], [])
        self.assertNotIn("quote", restored["stocks"][0])
        self.assertEqual(restored["stocks"][0]["bars"], live["stocks"][0]["bars"])
        for feed in (Feed(offline(), (SYMBOL,)), Feed(offline(), (SYMBOL, SECOND), history_db=self.path)):
            with self.assertRaises(UpstreamFailure) as failure:
                feed.read()
            self.assertEqual(failure.exception.status, 429)

    def test_warm_snapshot_failure_drops_old_quote_and_recovers(self) -> None:
        client = synthetic_client()
        feed = Feed(client, (SYMBOL,), history_db=self.path)
        with patch("hithink.time.monotonic", return_value=0) as clock:
            feed.read()
            clock.return_value = 16
            client.get.side_effect = UpstreamFailure()
            unavailable = feed.read()
            self.assertEqual(unavailable["warnings"], ["history_offline"])
            self.assertNotIn("quote", unavailable["stocks"][0])
            self.assertEqual(unavailable["news"], [])
            clock.return_value = 47
            client.get.side_effect = lambda key, params: {**DATA, "updates": {"items": []}}[key]
            recovered = feed.read()
            self.assertEqual(recovered["warnings"], [])
            self.assertIn("quote", recovered["stocks"][0])

    def test_failed_persistence_preserves_live_response_and_previous_batch(self) -> None:
        Feed(synthetic_client(), (SYMBOL,), history_db=self.path).read()
        revised = {**FIRST, "close_price": 9.25}
        data = {**DATA, "history": {**DATA["history"], "item": [
            {"thscode": SYMBOL, "item": [revised]},
        ]}}
        updated = Feed(synthetic_client(data), (SYMBOL,), history_db=self.path)
        with patch.object(HistoryStore, "replace", side_effect=ValueError()):
            result = updated.read()
        self.assertEqual(result["warnings"], ["history_save_failed"])
        self.assertIn("quote", result["stocks"][0])
        self.assertEqual(result["stocks"][0]["bars"][0]["close"], 9.25)
        saved = Feed(offline(), (SYMBOL,), history_db=self.path).read()
        self.assertEqual(saved["stocks"][0]["bars"][0]["close"], FIRST["close_price"])
