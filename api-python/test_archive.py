"""Synthetic DuckDB fixture for the optional local research mode."""

import importlib.util
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from pathlib import Path

from archive import Archive


def create_fixture(path: str) -> None:
    import duckdb

    with duckdb.connect(path) as db:
        db.execute('CREATE TABLE sample (thscode VARCHAR, date DATE, open DOUBLE, high DOUBLE, '
                   'low DOUBLE, close DOUBLE, volume DOUBLE)')
        rows = []
        for i in range(35):
            for index in range(8):
                if index == 3 and i == 30:
                    continue
                price = 60 + (index % 3 - 1) * i
                volume = 0 if index == 4 and i == 31 else 1000 + (index % 3 == 2) * i * 20
                row = (f"00000{index}.SZ", date(2023, 1, 1) + timedelta(days=i),
                       price, price + 1, price - 1, price, volume)
                rows.append(row)
                if index == 6 and i == 30:
                    rows.append(row)
        rows.append(("000002.SZ", date(2199, 1, 1), 1, 2, 1, 2, 1000))
        db.executemany("INSERT INTO sample VALUES (?, ?, ?, ?, ?, ?, ?)", rows)
        db.execute('CREATE VIEW v_daily_qfq AS SELECT * FROM sample')


@unittest.skipUnless(importlib.util.find_spec("duckdb"), "Optional DuckDB not installed")
class ArchiveTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        folder = tempfile.TemporaryDirectory()
        cls.addClassCleanup(folder.cleanup)
        path = str(Path(folder.name) / "synthetic.duckdb")
        create_fixture(path)
        cls.archive = Archive(path)
        cls.addClassCleanup(cls.archive.close)

    def test_rank_factors_and_ties(self):
        result = self.archive.screen()
        self.assertEqual((result["total"], result["eligible"]), (8, 5))
        self.assertEqual(result["date"], "2023-02-04")
        self.assertEqual([s["code"] for s in result["rows"][:2]], ["000002.SZ", "000005.SZ"])
        best = result["rows"][0]
        self.assertAlmostEqual(best["momentum"], 100 * (94 / 89 - 1))
        self.assertAlmostEqual(best["volumeRatio"], 1680 / 1620)
        self.assertAlmostEqual(best["score"], result["rows"][1]["score"])
        self.assertTrue(all(0 <= s["score"] <= 100 for s in result["rows"]))

    def test_history_and_rejection(self):
        result = self.archive.stock("000002.SZ")
        self.assertNotIn("quote", result)
        self.assertEqual(len(result["bars"]), 35)
        self.assertEqual(result["bars"][-1]["date"], "2023-02-04")
        for code in ("BAD", "000006.SZ", "999999.SZ"):
            with self.assertRaises(ValueError):
                self.archive.stock(code)

    def test_threaded(self):
        with ThreadPoolExecutor(max_workers=4) as pool:
            dates = list(pool.map(lambda _: self.archive.screen()["date"], range(10)))
        self.assertEqual(len(set(dates)), 1)

    def test_invalid_database(self):
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(ValueError):
                Archive(str(Path(tmp)/"missing.duckdb"))
