"""An opt-in SQLite snapshot of normalized daily bars, isolated by source and pool."""

import math
import sqlite3
from collections.abc import Iterator
from contextlib import closing, contextmanager
from datetime import date
from pathlib import Path

from transport import Payload

SOURCE = "hithink/rest/a-share/prices/historical-batch/1d/forward/v1"
APP_ID = 0x50444C59
MAX_DAYS = 551
FIELDS = ("open", "high", "low", "close", "volume")
SCHEMA = """
CREATE TABLE daily_bars (
    source TEXT NOT NULL,
    pool TEXT NOT NULL,
    code TEXT NOT NULL,
    day TEXT NOT NULL,
    open REAL NOT NULL,
    high REAL NOT NULL,
    low REAL NOT NULL,
    close REAL NOT NULL,
    volume REAL NOT NULL,
    PRIMARY KEY (source, pool, code, day),
    CHECK (0 < low AND low <= open AND open <= high AND
           low <= close AND close <= high AND 0 < volume)
) WITHOUT ROWID
"""


def local_file(value: str) -> Path:
    if (not value.strip() or value == ":memory:" or value.lower().startswith("file:")
            or value.startswith(("\\\\", "//"))):
        raise ValueError("Expected a dedicated local SQLite file")
    try:
        path = Path(value)
        if path.is_symlink() or path.suffix.lower() == ".duckdb":
            raise ValueError()
        path = path.parent.resolve(strict=True) / path.name
        if str(path).startswith(("\\\\", "//")):
            raise ValueError()
        if path.exists() and (not path.is_file() or path.stat().st_nlink != 1):
            raise ValueError()
        return path
    except (OSError, RuntimeError, ValueError):
        raise ValueError("Invalid local history path") from None


class HistoryStore:
    def __init__(self, path: str, codes: tuple[str, ...]) -> None:
        self._path = local_file(path)
        self._codes = codes
        self._pool = ",".join(sorted(codes))
        with self._connect(initialize=True):
            pass

    @contextmanager
    def _connect(self, initialize: bool = False) -> Iterator[sqlite3.Connection]:
        try:
            with closing(sqlite3.connect(self._path, timeout=2)) as db, db:
                db.execute("PRAGMA trusted_schema = OFF")
                db.execute("BEGIN IMMEDIATE" if initialize else "BEGIN")
                identity = db.execute("PRAGMA application_id").fetchone()[0]
                version = db.execute("PRAGMA user_version").fetchone()[0]
                if initialize and identity == 0 and version == 0 and not db.execute(
                    "SELECT 1 FROM sqlite_schema LIMIT 1"
                ).fetchone():
                    db.execute(SCHEMA)
                    db.execute("PRAGMA application_id = 0x50444C59")
                    db.execute("PRAGMA user_version = 1")
                elif identity != APP_ID or version != 1:
                    raise ValueError("Expected a dedicated history database")
                yield db
        except (sqlite3.Error, OSError, OverflowError):
            raise ValueError("Local history unavailable") from None

    def replace(self, daily: Payload) -> None:
        if not daily or not daily.keys() <= set(self._codes):
            raise ValueError("Invalid history batch")
        with self._connect() as db:
            # Missing members of a partial response must not silently inherit older data.
            db.execute("DELETE FROM daily_bars WHERE source=? AND pool=?", (SOURCE, self._pool))
            for code, bars in daily.items():
                if not isinstance(bars, list) or not 0 < len(bars) <= MAX_DAYS:
                    raise ValueError("Invalid history size")
                db.executemany(
                    """INSERT INTO daily_bars
                       (source, pool, code, day, open, high, low, close, volume)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    ((SOURCE, self._pool, code, row["date"], *(row[k] for k in FIELDS))
                     for row in bars),
                )

    def load(self, cutoff: date) -> Payload:
        grouped: dict[str, list[Payload]] = {}
        with self._connect() as db:
            cursor = db.execute(
                """SELECT code, day, open, high, low, close, volume
                   FROM daily_bars WHERE source=? AND pool=? AND day<=?
                   ORDER BY code, day LIMIT ?""",
                (SOURCE, self._pool, cutoff.isoformat(), len(self._codes) * MAX_DAYS + 1),
            )
            for code, day, *values in cursor:
                if (code not in self._codes or not isinstance(day, str)
                        or date.fromisoformat(day).isoformat() != day):
                    raise ValueError("Invalid history key")
                if not all(isinstance(x, (int, float)) and math.isfinite(x)
                           and 0 < x <= 1e15 for x in values):
                    raise ValueError("Invalid history values")
                opening, high, low, close, _ = values
                bars = grouped.setdefault(code, [])
                if len(bars) >= MAX_DAYS or not low <= opening <= high or not low <= close <= high:
                    raise ValueError("Invalid history bars")
                bars.append({"date": day, **dict(zip(FIELDS, values, strict=True))})
        return dict(grouped)
