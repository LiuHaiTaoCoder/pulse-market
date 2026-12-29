"""Synthetic fixtures only. The network transport is stubbed in all tests."""

import io
import json
import sys
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from types import SimpleNamespace
from unittest.mock import Mock, patch
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit

import transport
from hithink import Feed, history, quotes
from transport import CHINA, Client, UpstreamFailure

SYMBOL = "000000.SH"
SECOND = "000000.SZ"
DAY = datetime(2025, 3, 18, 10, tzinfo=CHINA)
STAMP = int(DAY.timestamp()) * 1000
PRICES = {"open_price": 10, "high_price": 12, "low_price": 9, "volume": 10000}
FIRST = {"date_ms": STAMP, "close_price": 11, **PRICES}
NEXT = {**FIRST, "date_ms": STAMP + 86400000}
SNAPSHOT = {
    "timestamp": STAMP,
    "item": [{"thscode": SYMBOL, **PRICES, "last_price": 11, "prev_price": 9.75}],
}
FLASH = {
    "id": "9007199254740993",
    "title": "合成测试",
    "create_time_ms": STAMP,
    "seq": "902",
}
DATA = {
    "history": {
        "interval": "1d", "adjust": "forward",
        "item": [{"thscode": SYMBOL, "item": [NEXT, FIRST]}],
    },
    "snapshot": SNAPSHOT,
    "names": {"item": [{"thscode": SYMBOL, "name": "示例公司"}]},
    "flashes": {"items": [FLASH]},
}


def synthetic_client(data: dict = DATA) -> Mock:
    client = Mock(spec=Client)
    client.get.side_effect = lambda key, params: data[key]
    return client


def response(payload: dict, status: int = 200) -> io.BytesIO:
    body = io.BytesIO(json.dumps(payload).encode())
    body.code = status
    return body


class NormalizationTests(unittest.TestCase):
    def test_forward_daily_ascending_excludes_today_before_close(self) -> None:
        result = history(DATA["history"], (SYMBOL,), DAY.date())
        self.assertEqual([row["date"] for row in result[SYMBOL]], ["2025-03-18"])
        end = DAY.date() + timedelta(days=1)
        result = history(DATA["history"], (SYMBOL,), end)
        self.assertEqual([row["date"] for row in result[SYMBOL]], ["2025-03-18", "2025-03-19"])
        self.assertEqual(result[SYMBOL][0]["volume"], 10000)
        with self.assertRaises(ValueError):
            history({**DATA["history"], "adjust": "none"}, (SYMBOL,), end)

    def test_malformed_days_or_duplicates_do_not_create_spurious_prices(self) -> None:
        for values in ([FIRST, FIRST], [{**FIRST, "close_price": float("nan")}],
                       [{**FIRST, "low_price": 15}], [{**FIRST, "volume": -1}],
                       [{**FIRST, "date_ms": 5}]):
            raw = {**DATA["history"], "item": [{"thscode": SYMBOL, "item": values}]}
            with self.assertRaises(ValueError):
                history(raw, (SYMBOL,), DAY.date())

    def test_snapshot_converts_chinese_time_and_filters_suspended(self) -> None:
        row = SNAPSHOT["item"][0]
        raw = {"timestamp": STAMP, "item": [row, {**row, "thscode": SECOND, "volume": 0}]}
        result = quotes(raw, (SYMBOL, SECOND))
        self.assertEqual(list(result), [SYMBOL])
        self.assertEqual(result[SYMBOL]["time"], "2025-03-18 10:00:00")
        self.assertEqual(result[SYMBOL]["prevClose"], 9.75)


class FeedTests(unittest.TestCase):
    def test_invalid_configuration(self) -> None:
        for codes in ("", "000000", SYMBOL + "," + SYMBOL, SYMBOL + "&offset=1",
                      ",".join(f"{i:06d}.SZ" for i in range(11))):
            with self.assertRaises(ValueError):
                Feed.configured({"HITHINK_CODES": codes, "HITHINK_API_KEY": "synthetic"})
        with self.assertRaises(ValueError):
            Feed.configured({"HITHINK_CODES": SYMBOL})

    def test_cache_is_shared_across_concurrent_readers(self) -> None:
        client = synthetic_client()
        feed = Feed(client, (SYMBOL,))
        with ThreadPoolExecutor(max_workers=5) as pool:
            results = list(pool.map(lambda _: feed.read(), range(10)))
        self.assertEqual(client.get.call_count, 4)
        self.assertTrue(all(item == results[0] for item in results))
        first = results[0]
        self.assertEqual(first["stocks"][0]["name"], "示例公司")
        self.assertEqual(first["news"][0]["id"], FLASH["id"])
        self.assertEqual(first["warnings"], [])
        self.assertEqual(first["mode"], "live")

    def test_profiles_guarded_and_cached_by_symbol_for_thirty_minutes(self) -> None:
        read = Mock(side_effect=lambda client, code: {"code": code})
        feed = Feed(synthetic_client(), (SYMBOL, SECOND))
        with (patch.dict(sys.modules, {"fundamentals": SimpleNamespace(read_profile=read)}),
              patch("hithink.time.monotonic", return_value=100) as clock):
            with self.assertRaises(ValueError):
                feed.profile("000000.BJ")
            read.assert_not_called()
            self.assertEqual(feed.profile(SYMBOL), {"code": SYMBOL})
            self.assertEqual(feed.profile(SECOND), {"code": SECOND})
            clock.return_value = 1899
            self.assertEqual(feed.profile(SYMBOL), {"code": SYMBOL})
            self.assertEqual(read.call_count, 2)
            clock.return_value = 1900
            feed.profile(SYMBOL)
            self.assertEqual(read.call_count, 3)

    def test_cursor_matches_newest_row_and_replay_is_deduplicated(self) -> None:
        latest = {**FLASH, "id": "908", "seq": "909", "create_time_ms": STAMP + 5000}
        client = synthetic_client({
            **DATA, "flashes": {"items": [FLASH, latest]},
            "updates": {"items": [latest, {**FLASH, "title": "更正"}]},
        })
        feed = Feed(client, (SYMBOL,))
        with patch("hithink.time.monotonic", return_value=100):
            feed.read()
        with patch("hithink.time.monotonic", return_value=131):
            result = feed.read()
        client.get.assert_any_call("updates", {
            "tag_id": 21103, "seq": "909", "create_time_ms": STAMP + 5000,
        })
        self.assertEqual(len(result["news"]), 2)
        self.assertEqual(result["news"][1]["title"], "更正")

    def test_close_invalidates_previous_history_even_inside_ttl(self) -> None:
        client = synthetic_client()
        feed = Feed(client, (SYMBOL,))
        before = (DAY + timedelta(days=1)).replace(hour=14, minute=59)
        with patch("hithink.datetime", wraps=datetime) as clock:
            clock.max = datetime.max
            clock.now.return_value = before
            self.assertEqual(len(feed.read()["stocks"][0]["bars"]), 1)
            clock.now.return_value = before + timedelta(minutes=1)
            self.assertEqual(len(feed.read()["stocks"][0]["bars"]), 2)
        requests = [call.args for call in client.get.call_args_list if call.args[0] == "history"]
        self.assertEqual(len(requests), 2)
        self.assertEqual(requests[1][1]["end"] - requests[0][1]["end"], 86400000)

    def test_partial_failure_and_no_fabricated_quote(self) -> None:
        feed = Feed(synthetic_client({
            **DATA, "names": {"item": []}, "snapshot": {"timestamp": None},
            "flashes": {"items": "invalid"},
        }), (SYMBOL, SECOND))
        result = feed.read()
        self.assertEqual(len(result["stocks"]), 1)
        self.assertNotIn("quote", result["stocks"][0])
        self.assertEqual(result["stocks"][0]["name"], SYMBOL)
        self.assertEqual(set(result["warnings"]), {
            "history_partial", "names_partial", "snapshot_partial", "news_unavailable"
        })
        self.assertEqual(result["news"], [])

    def test_missing_daily_data_stops_and_backs_off(self) -> None:
        client = synthetic_client({"history": {}})
        feed = Feed(client, (SYMBOL,))
        for _ in range(2):
            with self.assertRaises(UpstreamFailure):
                feed.read()
        self.assertEqual(client.get.call_count, 1)

    def test_optional_source_does_not_replace_primary_source(self) -> None:
        extra = {"id": "j-1", "time": "2025-03-18 10:30:00", "title": "附加", "source": "J"}
        for effect in (ValueError(), [extra]):
            fetch = Mock(side_effect=effect if isinstance(effect, Exception) else None,
                         return_value=effect)
            feed = Feed(synthetic_client(), (SYMBOL,), "synthetic")
            with patch.dict(sys.modules, {"jin10": SimpleNamespace(fetch_jin10=fetch)}):
                feed.read()
                result = feed.read()
            fetch.assert_called_once()
            self.assertEqual(result["news"][-1]["id"], FLASH["id"])
            if isinstance(effect, Exception):
                self.assertIn("jin10_unavailable", result["warnings"])
            else:
                self.assertEqual(result["news"][0], extra)


class ClientTests(unittest.TestCase):
    def setUp(self) -> None:
        self.client = Client("synthetic")
        self.open = Mock()
        self.client._opener.open = self.open

    def test_request_target_uses_fixed_route_and_header(self) -> None:
        self.open.return_value = response({"code": 0, "data": {"item": []}})
        self.client.get("snapshot", {"thscodes": SYMBOL})
        request = self.open.call_args.args[0]
        target = urlsplit(request.full_url)
        self.assertEqual(target.netloc, "fuyao.aicubes.cn")
        self.assertEqual(target.path, "/api/a-share/prices/snapshot")
        self.assertEqual(parse_qs(target.query), {"thscodes": [SYMBOL]})
        self.assertIn("X-api-key", request.unredirected_hdrs)
        self.assertIsNone(transport.NoRedirect().redirect_request())

    def test_http_429_rejects_followups_without_replaying_request(self) -> None:
        self.open.side_effect = HTTPError(
            "https://example.invalid", 429, "limited", {},
            response({"code": 4001, "message": "daily_limited"}),
        )
        for key in ("history", "snapshot"):
            with self.assertRaises(UpstreamFailure) as failure:
                self.client.get(key, {})
            self.assertEqual(failure.exception.status, 429)
        self.open.assert_called_once()

    def test_permission_failure_disables_endpoint(self) -> None:
        self.open.return_value = response({"code": 2004, "message": "private"})
        for _ in range(2):
            with self.assertRaises(UpstreamFailure) as failure:
                self.client.get("history", {})
            self.assertNotIn("private", str(failure.exception))
        self.open.assert_called_once()

    def test_empty_rate_limit_reply_is_respected(self) -> None:
        self.open.side_effect = HTTPError(
            "https://example.invalid", 429, "limited", {}, io.BytesIO(b"")
        )
        for _ in range(2):
            with self.assertRaises(UpstreamFailure) as failure:
                self.client.get("history", {})
            self.assertEqual(failure.exception.status, 429)
        self.open.assert_called_once()

    def test_rejects_malformed_and_oversized_responses(self) -> None:
        with patch("transport.MAX_BYTES", 50), patch("transport.time.sleep"):
            for raw in ({"code": False, "data": {}}, {"code": 0, "data": []},
                        {"code": 0, "data": {"text": "a" * 100}}):
                self.open.return_value = response(raw)
                with self.assertRaises(UpstreamFailure):
                    self.client.get("history", {})
