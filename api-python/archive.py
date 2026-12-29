"""Optional read-only Financial-API marketdb screening and per-symbol daily history."""

import math
from bisect import bisect_left, bisect_right
from collections import defaultdict
from datetime import date, datetime, timedelta
from pathlib import Path
from statistics import pstdev
from threading import Lock

from hithink import CODE
from transport import CHINA

WINDOW = 20
MAX_CODES = 10000
COLUMNS = 'thscode, "date", "open", high, low, "close", volume'
WEIGHTS = {"momentum": 0.4, "volumeRatio": 0.2, "trend": 0.2, "volatility": -0.2}


def _bar(row: tuple) -> dict:
    _, day, *values = row
    if len(values) != 5 or any(v is None or not 0 < float(v) <= 1e15 for v in values):
        raise ValueError()
    opening, high, low, close, volume = map(float, values)
    if low > min(opening, close) or high < max(opening, close):
        raise ValueError()
    return {"date": day.isoformat(), "open": opening, "high": high, "low": low,
            "close": close, "volume": volume}


def _metrics(code: str, bars: list[dict]) -> dict:
    close = [bar["close"] for bar in bars]
    changes = [100 * (close[i] / close[i-1] - 1) for i in range(-10, 0)]
    return {
        "code": code,
        "momentum": 100 * (close[-1] / close[-6] - 1),
        "trend": 100 * (close[-1] * WINDOW / sum(close) - 1),
        "volumeRatio": 5 * bars[-1]["volume"] / sum(b["volume"] for b in bars[-6:-1]),
        "volatility": pstdev(changes),
    }


def _rank(rows: list[dict]) -> None:
    for key, weight in WEIGHTS.items():
        ordered = sorted(row[key] for row in rows)
        for row in rows:
            pos = (bisect_left(ordered, row[key]) + bisect_right(ordered, row[key]) - 1) / 2
            percentile = pos / (len(rows)-1) if len(rows) > 1 else 0.5
            strength = percentile if weight > 0 else 1 - percentile
            row["score"] = row.get("score", 0) + 100 * abs(weight) * strength
    rows.sort(key=lambda row: (-row["score"], row["code"]))


class Archive:
    """Open one local snapshot. Close and reopen after the upstream database is refreshed."""

    def __init__(self, path: str) -> None:
        import duckdb

        self._lock = Lock()
        self._cache: dict | None = None
        self._db = None
        now = datetime.now(CHINA)
        self.cutoff = now.date() if now.hour >= 15 else now.date() - timedelta(days=1)
        if not path or path.startswith(("//", "\\\\")) or not Path(path).is_file():
            raise ValueError()
        try:
            self._db = duckdb.connect(str(Path(path).resolve()), read_only=True, config={
                "enable_external_access": "false", "autoload_known_extensions": "false",
                "autoinstall_known_extensions": "false", "threads": "2", "memory_limit": "768MB",
            })
            self._db.execute("SELECT " + COLUMNS + " FROM v_daily_qfq LIMIT 0")
        except Exception:
            self.close()
            raise ValueError("Invalid marketdb") from None

    def _query(self, sql: str, params: list) -> list[tuple]:
        try:
            return self._db.execute(sql, params).fetchall()
        except Exception:
            raise ValueError("Local query failed") from None

    def screen(self) -> dict:
        with self._lock:
            if self._cache is not None:
                return self._cache
            days = self._query(
                'SELECT DISTINCT "date" FROM v_daily_qfq WHERE "date" <= ? '
                'ORDER BY "date" DESC LIMIT 20', [self.cutoff])
            if len(days) != WINDOW or type(days[0][0]) is not date:
                raise ValueError("Not enough completed sessions")
            raw = self._query(
                "SELECT " + COLUMNS + ' FROM v_daily_qfq WHERE "date" BETWEEN ? AND ? '
                'ORDER BY "date" LIMIT 200001', [days[-1][0], days[0][0]])
            if len(raw) > WINDOW * MAX_CODES:
                raise ValueError("Unexpected market size")
            grouped: dict[str, list] = defaultdict(list)
            for row in raw:
                if isinstance(row[0], str) and CODE.fullmatch(row[0]):
                    grouped[row[0]].append(row)
            rows = []
            for code, series in grouped.items():
                if len(series) != WINDOW or len({r[1] for r in series}) != WINDOW:
                    continue
                try:
                    metrics = _metrics(code, [_bar(row) for row in series])
                    if all(math.isfinite(metrics[k]) for k in WEIGHTS):
                        rows.append(metrics)
                except (ArithmeticError, ValueError, TypeError):
                    continue
            _rank(rows)
            self._cache = {"date": days[0][0].isoformat(), "total": len(grouped),
                           "eligible": len(rows), "rows": rows}
            return self._cache

    def stock(self, code: str) -> dict:
        if not CODE.fullmatch(code):
            raise ValueError()
        with self._lock:
            raw = self._query("SELECT " + COLUMNS + ' FROM v_daily_qfq '
                              'WHERE thscode = ? AND "date" <= ? AND volume > 0 '
                              'ORDER BY "date" DESC LIMIT 320', [code, self.cutoff])
        if not raw or len({r[1] for r in raw}) != len(raw):
            raise ValueError()
        return {"code": code, "name": code, "sector": "未分类",
                "bars": [_bar(row) for row in reversed(raw)]}

    def close(self) -> None:
        with self._lock:
            if self._db is not None:
                self._db.close()
                self._db = None
            self._cache = None
