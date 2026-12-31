"""Ephemeral, single-account snapshots. The dashboard never imports the brokerage SDK."""

import json
import math
import re
import secrets
import threading
import time
from collections import deque
from collections.abc import Mapping
from datetime import datetime, timezone

from transport import Payload

STATUS = "/api/v1/broker-status"
SNAPSHOTS = "/api/v1/broker-snapshots"
MAX_BODY = 256 * 1024
TTL = 90
KEY = re.compile(r"[A-Za-z0-9_-]{32,128}")
SYMBOL = re.compile(r"(?:SHSE\.6[0-9]{5}|SZSE\.[03][0-9]{5}|BJSE\.[489][0-9]{5})")
STAMP = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,6})?Z")
FIELDS = {"asOf", "nav", "available", "marketValue", "positions"}
ROW = {"symbol", "volume", "availableNow", "vwap", "price", "fpnl"}


def _object(items: list[tuple[str, object]]) -> Payload:
    result = dict(items)
    if len(result) != len(items):
        raise ValueError
    return result


def _number(value: object, *, optional: bool = False) -> bool:
    if value is None:
        return optional
    return type(value) in (int, float) and abs(value) <= 1e15 and math.isfinite(value)


def parse_snapshot(body: bytes) -> tuple[datetime, Payload]:
    if not 0 < len(body) <= MAX_BODY:
        raise ValueError
    data = json.loads(body.decode("utf-8"), object_pairs_hook=_object)
    if not isinstance(data, dict) or data.keys() != FIELDS:
        raise ValueError
    if not isinstance(data["asOf"], str) or not STAMP.fullmatch(data["asOf"]):
        raise ValueError
    stamp = datetime.fromisoformat(data["asOf"])
    if not _number(data["nav"]) or not _number(data["available"]):
        raise ValueError
    if not _number(data["marketValue"], optional=True) or any(
        data[key] is not None and data[key] < 0 for key in ("nav", "available", "marketValue")
    ):
        raise ValueError
    rows = data["positions"]
    if not isinstance(rows, list) or len(rows) > 1000 or (not rows and data["marketValue"]):
        raise ValueError
    symbols = set()
    for row in rows:
        if not isinstance(row, dict) or row.keys() != ROW:
            raise ValueError
        symbol = row["symbol"]
        if not isinstance(symbol, str) or not SYMBOL.fullmatch(symbol) or symbol in symbols:
            raise ValueError
        symbols.add(symbol)
        volume, available = row["volume"], row["availableNow"]
        if type(volume) is not int or not 0 < volume <= 10**15:
            raise ValueError
        if available is not None and (type(available) is not int or not 0 <= available <= volume):
            raise ValueError
        if not all(_number(row[k], optional=True) for k in ("vwap", "price", "fpnl")):
            raise ValueError
        if any(row[key] is not None and row[key] <= 0 for key in ("price", "vwap")):
            raise ValueError
    return stamp, data


def _demo() -> Payload:
    stamp = datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
    return {
        "mode": "demo", "asOf": stamp, "nav": 100000, "available": 72800,
        "marketValue": 27200,
        "positions": [
            {"symbol": "SHSE.699998", "volume": 1000, "availableNow": 800,
             "price": 12.20, "vwap": 11.80, "fpnl": 400},
            {"symbol": "SZSE.399998", "volume": 500, "availableNow": 500,
             "price": 20, "vwap": 20.3, "fpnl": -150},
            {"symbol": "BJSE.999997", "volume": 200, "availableNow": None,
             "price": 25, "vwap": 25, "fpnl": 0},
        ],
    }


class Broker:
    """Only the bridge can replace a snapshot. Only the viewer can retrieve one."""

    def __init__(self, mode: str = "off", config: Mapping[str, str] | None = None):
        if mode not in ("off", "demo", "emquant"):
            raise ValueError("Invalid broker mode")
        self.mode = mode
        self._lock = threading.Lock()
        self._last: datetime | None = None
        self._deadline = 0.0
        self._data: Payload | None = None
        self._failed: dict[bool, deque[float]] = {True: deque(), False: deque()}
        if mode == "emquant":
            if config is None:
                raise ValueError("Missing broker configuration")
            view = config.get("PULSE_BROKER_VIEW_KEY", "")
            bridge = config.get("PULSE_BROKER_BRIDGE_KEY", "")
            if not KEY.fullmatch(view) or not KEY.fullmatch(bridge) or view == bridge:
                raise ValueError("Set two different broker keys (32-128 URL-safe characters)")
            self._keys = {False: view, True: bridge}

    def authorize(self, header: str, *, ingest: bool) -> int:
        if self.mode == "off" or (ingest and self.mode != "emquant"):
            return 404
        if self.mode == "demo":
            return 200
        now = time.monotonic()
        with self._lock:
            failures = self._failed[ingest]
            while failures and now - failures[0] >= 60:
                failures.popleft()
            if len(failures) >= 10:
                return 429
            if not header.isascii() or not secrets.compare_digest(header, "Bearer " + self._keys[ingest]):
                failures.append(now)
                return 401
        return 200

    def ingest(self, body: bytes) -> int:
        if self.mode != "emquant":
            return 404
        try:
            stamp, payload = parse_snapshot(body)
        except (ValueError, OverflowError, RecursionError):
            return 400
        with self._lock:
            age = (datetime.now(timezone.utc) - stamp).total_seconds()
            if age < -5 or age >= TTL:
                return 410
            if self._last and stamp <= self._last:
                return 409
            self._data = {**payload, "mode": self.mode}
            self._last = stamp
            self._deadline = time.monotonic() + TTL - max(0, age)
        return 200

    def expire(self) -> None:
        if self.mode != "emquant":
            return
        with self._lock:
            if self._last and self._data is not None:
                age = (datetime.now(timezone.utc) - self._last).total_seconds()
                if not -5 <= age < TTL or time.monotonic() >= self._deadline:
                    self._data = None

    def read(self) -> tuple[int, Payload | None]:
        if self.mode == "demo":
            return 200, _demo()
        if self.mode != "emquant":
            return 404, None
        self.expire()
        with self._lock:
            if self._data is None:
                return (410 if self._last else 503), None
            return 200, self._data
