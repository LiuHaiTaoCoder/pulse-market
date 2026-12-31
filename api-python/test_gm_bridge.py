"""Use a synthetic strategy, a fake environment and a stub loopback client."""

import io
import json
import secrets
import sys
import unittest
from contextlib import redirect_stderr, redirect_stdout
from datetime import datetime, timezone
from types import ModuleType, SimpleNamespace
from unittest.mock import MagicMock, Mock, patch

import gm_bridge
from broker import Broker, SNAPSHOTS


class BridgeTests(unittest.TestCase):
    def setUp(self):
        self.account = "SIM-ONLY"
        self.key = secrets.token_urlsafe(32)
        self.env = {
            "PULSE_GM_ACCOUNT_ID": self.account,
            "PULSE_BROKER_BRIDGE_KEY": self.key,
            "PULSE_GM_CNY_CODE": "42",  # Synthetic enum, not an SDK value.
        }
        self.cash = {
            "account_id": self.account, "account_name": "Synthetic name",
            "currency": 42, "available": 8000.5, "nav": 9000.5, "market_value": 1000,
        }
        self.row = {
            "account_id": self.account, "account_name": "Synthetic name",
            "symbol": "SHSE.600000", "side": 1, "volume": 100,
            "available": 99, "available_now": 0, "price": 10, "vwap": 10.02,
            "fpnl": -2, "irrelevant": "not for transport",
        }
        api = self.api = ModuleType("gm.api")
        api.get_cash = Mock(return_value=self.cash)
        api.get_position = Mock(return_value=[self.row])
        api.PositionSide_Long = 1
        api.timer = Mock(return_value={"timer_status": 0, "timer_id": 9})
        self.http = MagicMock()
        self.connection = self.http.return_value
        self.response = self.connection.getresponse.return_value.__enter__.return_value
        self.response.status = 200
        for stub in (
            patch.dict(sys.modules, {"gm": ModuleType("gm"), "gm.api": api}),
            patch.object(gm_bridge, "os", SimpleNamespace(getenv=self.env.get)),
            patch.object(gm_bridge, "HTTPConnection", self.http),
        ):
            stub.start()
            self.addCleanup(stub.stop)

    def delivered(self):
        args, kwargs = self.connection.request.call_args
        self.assertEqual(args, ("POST", "/api/v1/broker-snapshots"))
        self.assertTrue(kwargs["headers"]["Authorization"] == "Bearer " + self.key)
        self.assertEqual(kwargs["headers"]["Content-Type"], "application/json")
        return json.loads(kwargs["body"])

    def test_timer_queries_only_selected_account_and_sends_allowlisted_fields(self):
        context = SimpleNamespace()
        gm_bridge.init(context)
        self.assertEqual(context.pulse_timer_id, 9)
        self.api.get_cash.assert_not_called()
        args = self.api.timer.call_args.kwargs
        self.assertEqual((args["period"], args["start_delay"]), (30000, 0))
        before = datetime.now(timezone.utc).timestamp()
        args["timer_func"](context)
        self.assertTrue(context.pulse_sync_ok)
        self.api.get_cash.assert_called_once_with(account_id=self.account)
        self.api.get_position.assert_called_once_with(account_id=self.account)
        self.http.assert_called_once_with("127.0.0.1", 8765, timeout=3)
        self.connection.close.assert_called_once()
        data = self.delivered()
        timestamp = data.pop("asOf")
        self.assertTrue(timestamp.endswith("Z"))
        started = datetime.fromisoformat(timestamp.replace("Z", "+00:00")).timestamp()
        self.assertLessEqual(before - 0.001, started)
        self.assertLessEqual(started, datetime.now(timezone.utc).timestamp())
        self.assertEqual(data, {
            "nav": 9000.5, "available": 8000.5, "marketValue": 1000,
            "positions": [{"symbol": "SHSE.600000", "volume": 100,
                           "availableNow": 0, "vwap": 10.02, "price": 10, "fpnl": -2}],
        })

    def test_empty_account_positions_and_missing_market_value(self):
        self.env["PULSE_BROKER_PORT"] = "8766"
        del self.cash["market_value"]
        self.api.get_position.return_value = []
        self.response.status = 204
        self.assertTrue(gm_bridge.sync_once())
        self.http.assert_called_once_with("127.0.0.1", 8766, timeout=3)
        self.assertEqual(self.delivered()["positions"], [])
        self.assertIsNone(self.delivered()["marketValue"])

    def test_server_accepts_the_bridge_contract_without_exposing_the_ingest_key(self):
        broker = Broker("emquant", {
            "PULSE_BROKER_BRIDGE_KEY": self.key,
            "PULSE_BROKER_VIEW_KEY": secrets.token_urlsafe(32),
        })
        self.assertTrue(gm_bridge.sync_once())
        args, kwargs = self.connection.request.call_args
        self.assertEqual(args[1], SNAPSHOTS)
        bearer = kwargs["headers"]["Authorization"]
        self.assertEqual(broker.authorize(bearer, ingest=True), 200)
        self.assertEqual(broker.authorize(bearer, ingest=False), 401)
        self.assertEqual(broker.ingest(kwargs["body"]), 200)
        status, data = broker.read()
        self.assertEqual(status, 200)
        self.assertEqual(data, {**self.delivered(), "mode": "emquant"})

    def test_does_not_invent_available_or_zero_prices(self):
        self.api.get_position.return_value = [{
            "symbol": "SZSE.000001", "account_id": self.account, "side": 1,
            "volume": 100, "available": 100, "price": 0, "vwap": 0,
        }]
        self.assertTrue(gm_bridge.sync_once())
        self.assertEqual(self.delivered()["positions"], [{
            "symbol": "SZSE.000001", "volume": 100, "availableNow": None,
            "price": None, "vwap": None, "fpnl": None,
        }])

    def test_rejects_bad_settings_before_calling_the_sdk(self):
        for name, value in [
            ("PULSE_GM_ACCOUNT_ID", ""), ("PULSE_GM_ACCOUNT_ID", " "),
            ("PULSE_BROKER_BRIDGE_KEY", ""), ("PULSE_BROKER_BRIDGE_KEY", self.key + "\r\n"),
            ("PULSE_GM_CNY_CODE", ""), ("PULSE_GM_CNY_CODE", "CNY"),
            ("PULSE_BROKER_PORT", "https://example.invalid"),
            ("PULSE_BROKER_PORT", "0"), ("PULSE_BROKER_PORT", "65536"),
        ]:
            with self.subTest(name=name), patch.dict(self.env, {name: value}):
                self.assertFalse(gm_bridge.sync_once())
                with self.assertRaises(RuntimeError):
                    gm_bridge.init(SimpleNamespace())
        self.api.get_cash.assert_not_called()
        self.api.timer.assert_not_called()
        self.http.assert_not_called()

    def test_rejects_missing_mismatched_or_invalid_cash(self):
        for cash in [None, {}, {**self.cash, "account_id": "OTHER"},
                     {**self.cash, "currency": 99}, {**self.cash, "currency": None},
                     {**self.cash, "nav": float("nan")}, {**self.cash, "available": True},
                     {**self.cash, "market_value": -1}]:
            self.api.get_cash.return_value = cash
            self.assertFalse(gm_bridge.sync_once())
        self.http.assert_not_called()

    def test_a_single_bad_row_disqualifies_the_entire_snapshot(self):
        for change in [
            {"account_id": "OTHER"}, {"symbol": "CFFEX.INVALID"}, {"side": 2},
            {"symbol": "SHSE.900000"}, {"symbol": "SZSE.000001?x=1"},
            {"price": -1}, {"vwap": True}, {"fpnl": float("inf")},
            {"volume": 0}, {"volume": 0.5}, {"available_now": 101},
        ]:
            self.api.get_position.return_value = [self.row, {**self.row, "symbol": "SZSE.000001", **change}]
            self.assertFalse(gm_bridge.sync_once())
        for rows in [None, [], [self.row, self.row], [self.row] * 1001]:
            self.api.get_position.return_value = rows
            self.assertFalse(gm_bridge.sync_once())
        self.http.assert_not_called()

    def test_errors_do_not_disclose_sdk_or_transport_details(self):
        out = io.StringIO()
        with redirect_stdout(out), redirect_stderr(out):
            self.api.get_cash.side_effect = RuntimeError(self.account)
            self.assertFalse(gm_bridge.sync_once())
            self.http.assert_not_called()
            self.api.get_cash.side_effect = None
            self.response.status = 307
            self.assertFalse(gm_bridge.sync_once())
            self.assertEqual(self.connection.request.call_count, 1)
            self.connection.request.side_effect = TimeoutError(self.key)
            self.assertFalse(gm_bridge.sync_once())
            self.assertEqual(self.connection.close.call_count, 2)
            self.api.timer.side_effect = RuntimeError(self.key)
            with self.assertRaises(RuntimeError) as error:
                gm_bridge.init(SimpleNamespace())
            self.assertFalse(self.key in str(error.exception))
        self.assertFalse(out.getvalue())
