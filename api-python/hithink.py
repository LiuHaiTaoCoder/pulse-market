"""Normalize public Hithink A-share data for one local watchlist."""

import re
import time
from collections.abc import Callable, Mapping
from datetime import date, datetime, timedelta
from threading import Lock

from history_store import HistoryStore
from transport import CHINA, Client, Payload, UpstreamFailure

CODE = re.compile(r"[0-9]{6}\.(SH|SZ|BJ)")
TIME_FORMAT = "%Y-%m-%d %H:%M:%S"
MAX_SYMBOLS = 10
FLASH_CHANNEL = 21103


def items(data: Payload, field: str = "item") -> list[Payload]:
    rows = data.get(field)
    if not isinstance(rows, list) or not all(isinstance(row, dict) for row in rows):
        raise ValueError()
    return rows


def instant(value: object) -> datetime:
    if type(value) is not int or not 946684800000 <= value <= 4102444800000:
        raise ValueError()
    return datetime.fromtimestamp(value / 1000, CHINA)


def number(row: Payload, key: str) -> float:
    value = row.get(key)
    if not isinstance(value, (int, float)) or isinstance(value, bool) or not 0 < value <= 1e15:
        raise ValueError()
    return value


def identifier(value: object) -> str:
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]{1,20}", value):
        raise ValueError()
    return value


def prices(row: Payload, close_field: str) -> dict[str, float]:
    result = {
        "open": number(row, "open_price"),
        "high": number(row, "high_price"),
        "low": number(row, "low_price"),
        "close": number(row, close_field),
        "volume": number(row, "volume"),
    }
    for key in ("open", "close"):
        if not result["low"] <= result[key] <= result["high"]:
            raise ValueError()
    return result


def history(data: Payload, codes: tuple[str, ...], cutoff: date) -> Payload:
    if data.get("interval") != "1d" or data.get("adjust") != "forward":
        raise ValueError()
    groups: Payload = {}
    for group in items(data):
        symbol = group.get("thscode")
        if not isinstance(symbol, str) or symbol not in codes:
            continue
        try:
            by_day: dict[date, Payload] = {}
            for row in items(group):
                day = instant(row.get("date_ms")).date()
                if day > cutoff or row.get("volume") == 0:
                    continue
                if day in by_day:
                    raise ValueError()
                bar = prices(row, "close_price")
                by_day[day] = {"date": day.isoformat(), **bar}
            if by_day:
                groups[symbol] = [by_day[day] for day in sorted(by_day)]
        except ValueError:
            # Never stitch a partial malformed series into otherwise valid bars.
            continue
    if not groups:
        raise ValueError()
    return groups


def quotes(data: Payload, codes: tuple[str, ...]) -> Payload:
    as_of = instant(data.get("timestamp")).strftime(TIME_FORMAT)
    result: Payload = {}
    for row in items(data):
        symbol = row.get("thscode")
        if isinstance(symbol, str) and symbol in codes:
            try:
                quote = prices(row, "last_price")
                result[symbol] = {
                    "time": as_of, **quote, "prevClose": number(row, "prev_price")
                }
            except ValueError:
                continue
    return result


class Feed:
    def __init__(
        self, client: Client, codes: tuple[str, ...], jin10_token: str = "",
        history_db: str | None = None,
    ) -> None:
        self.client = client
        self.codes = codes
        self._lock = Lock()
        self._cache: dict[str, tuple[object, float, Payload]] = {}
        self._failures: dict[str, tuple[float, int]] = {}
        self._cursor: tuple[int, str] | None = None
        self._headlines: dict[str, Payload] = {}
        self._jin10_token = jin10_token
        self._store = HistoryStore(history_db, codes) if history_db is not None else None
        self._save_failed = False

    @classmethod
    def configured(cls, env: Mapping[str, str], history_db: str | None = None) -> "Feed":
        key = env.get("HITHINK_API_KEY", "")
        codes = tuple(part.strip().upper() for part in env.get("HITHINK_CODES", "").split(","))
        if not re.fullmatch(r"[!-~]{1,1024}", key):
            raise ValueError("Missing or invalid HITHINK_API_KEY")
        if (
            not 1 <= len(codes) <= MAX_SYMBOLS
            or len(set(codes)) != len(codes)
            or not all(CODE.fullmatch(code) for code in codes)
        ):
            raise ValueError("Expected 1-10 unique HITHINK_CODES with SH, SZ or BJ suffixes")
        return cls(Client(key), codes, env.get("JIN10_MCP_TOKEN", ""), history_db)

    def _cached(
        self, key: str, ttl: int, load: Callable[[], Payload], period: object = None
    ) -> Payload:
        cached = self._cache.get(key)
        if cached and cached[0] == period and cached[1] > time.monotonic():
            return cached[2]
        failure = self._failures.get(key)
        if failure and failure[0] > time.monotonic():
            raise UpstreamFailure(failure[1])
        try:
            result = load()
        except (UpstreamFailure, ValueError) as exc:
            status = exc.status if isinstance(exc, UpstreamFailure) else 502
            self._failures[key] = (time.monotonic() + 30, status)
            raise UpstreamFailure(status) from None
        self._cache[key] = (period, time.monotonic() + ttl, result)
        return result

    def _daily(self, cutoff: date) -> Payload:
        end = datetime.combine(cutoff, datetime.max.time(), CHINA)
        data = self.client.get("history", {
            "thscodes": ",".join(self.codes), "interval": "1d", "adjust": "forward",
            "start": int((end - timedelta(days=550)).timestamp() * 1000),
            "end": int(end.timestamp() * 1000),
        })
        daily = history(data, self.codes, cutoff)
        if self._store is not None:
            try:
                self._store.replace(daily)
                self._save_failed = False
            except ValueError:
                self._save_failed = True
        return daily

    def _warnings(self, daily: Payload) -> list[str]:
        warnings = [] if len(daily) == len(self.codes) else ["history_partial"]
        if self._save_failed:
            warnings.append("history_save_failed")
        return warnings

    def _offline(self, daily: Payload) -> Payload:
        return {
            "mode": "live",
            "warnings": ["history_offline", *self._warnings(daily)],
            "stocks": [
                {"code": code, "name": code, "sector": "未分类", "bars": daily[code]}
                for code in self.codes if code in daily
            ],
            "news": [],
        }

    def _snapshots(self) -> Payload:
        data = self.client.get("snapshot", {"thscodes": ",".join(self.codes)})
        return quotes(data, self.codes)

    def _names(self) -> Payload:
        data = self.client.get("names", {"asset_type": "a-share", "limit": 10000})
        names: Payload = {}
        for row in items(data):
            code, name = row.get("thscode"), row.get("name")
            if not isinstance(code, str) or code not in self.codes:
                continue
            if isinstance(name, str) and 0 < len(name.strip()) <= 64:
                names[code] = name.strip()
        return names

    def _news(self) -> Payload:
        if self._cursor is None:
            data = self.client.get("flashes", {"tag_id": FLASH_CHANNEL, "seq": "0"})
        else:
            data = self.client.get("updates", {
                "tag_id": FLASH_CHANNEL, "seq": self._cursor[1], "create_time_ms": self._cursor[0]
            })
        merged = self._headlines.copy()
        cursor = self._cursor
        for row in items(data, "items"):
            identity, seq = identifier(row.get("id")), identifier(row.get("seq"))
            created, title = row.get("create_time_ms"), row.get("title")
            if not isinstance(created, int):
                raise ValueError()
            stamp = instant(created).strftime(TIME_FORMAT)
            if not isinstance(title, str) or not title.strip() or len(title) > 2000:
                raise ValueError()
            merged[identity] = {
                "id": identity, "title": title.strip(), "time": stamp, "source": "同花顺"
            }
            if cursor is None or (created, int(seq)) > (cursor[0], int(cursor[1])):
                cursor = (created, seq)
        ordered = sorted(merged.values(), key=lambda item: str(item["time"]), reverse=True)
        self._headlines = {str(item["id"]): item for item in ordered[:100]}
        # Only complete second-aligned source cursors are legal refresh inputs.
        self._cursor = cursor if cursor and cursor[0] % 1000 == 0 else None
        return dict(self._headlines)

    def _jin10(self) -> Payload:
        from jin10 import fetch_jin10

        return {str(row["id"]): row for row in fetch_jin10(self._jin10_token)}

    def profile(self, code: str) -> Payload:
        if code not in self.codes:
            raise ValueError("Unavailable symbol")
        from fundamentals import read_profile

        with self._lock:
            return self._cached(f"profile/{code}", 1800, lambda: read_profile(self.client, code))

    def read(self) -> Payload:
        with self._lock:
            now = datetime.now(CHINA)
            cutoff = now.date() if now.hour >= 15 else now.date() - timedelta(days=1)
            try:
                daily = self._cached(
                    "history", 300 if now.hour == 15 else 3600, lambda: self._daily(cutoff), cutoff
                )
            except UpstreamFailure:
                if self._store is None:
                    raise
                try:
                    saved = self._store.load(cutoff)
                except ValueError:
                    saved = {}
                if not saved:
                    raise
                return self._offline(saved)
            warnings = self._warnings(daily)
            parts: dict[str, Payload] = {}
            for key, ttl, load, warning in (
                ("snapshot", 15, self._snapshots, "snapshot_partial"),
                ("news", 30, self._news, "news_unavailable"),
                ("names", 43200, self._names, "names_partial"),
            ):
                try:
                    parts[key] = self._cached(key, ttl, load)
                except UpstreamFailure:
                    if key == "snapshot" and self._store is not None:
                        return self._offline(daily)
                    parts[key] = {}
                    warnings.append(warning)
                else:
                    if key != "news" and not daily.keys() <= parts[key].keys():
                        warnings.append(warning)
            if self._jin10_token:
                try:
                    combined = self._cached("jin10", 30, self._jin10)
                    parts["news"] = {**parts["news"], **combined}
                except UpstreamFailure:
                    warnings.append("jin10_unavailable")
            headlines = [item for item in parts["news"].values() if isinstance(item, dict)]
            headlines.sort(key=lambda row: row["time"], reverse=True)
            stocks = []
            for code in self.codes:
                if code not in daily:
                    continue
                stock = {
                    "code": code, "name": parts["names"].get(code, code),
                    "sector": "未分类", "bars": daily[code],
                }
                if code in parts["snapshot"]:
                    stock["quote"] = parts["snapshot"][code]
                stocks.append(stock)
            return {
                "mode": "live", "stocks": stocks,
                "news": headlines[:100], "warnings": warnings,
            }
