"""Use an isolated loopback dashboard, generated test keys and an in-memory GM stub."""

import json
import secrets
import sys
import unittest
from datetime import datetime, timedelta, timezone
from http.client import HTTPConnection
from threading import Thread
from types import SimpleNamespace
from unittest.mock import Mock, patch

import gm_bridge
from broker import Broker, MAX_BODY, SNAPSHOTS, STATUS, TTL
from server import DashboardServer, HOST, main


def snapshot(offset: int = 0) -> dict:
    stamp = datetime.now(timezone.utc) + timedelta(seconds=offset)
    return {"asOf": stamp.isoformat().replace("+00:00", "Z"), "nav": 2000,
            "available": 2000, "marketValue": 0, "positions": []}


class BrokerTests(unittest.TestCase):
    def setUp(self) -> None:
        self.view = secrets.token_urlsafe(32)
        self.bridge = secrets.token_urlsafe(32)
        self.config = {"PULSE_BROKER_VIEW_KEY": self.view, "PULSE_BROKER_BRIDGE_KEY": self.bridge}
        self.server = DashboardServer(0, None)
        self.addCleanup(self.server.server_close)
        thread = Thread(target=self.server.serve_forever, args=(0.01,), daemon=True)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(self.server.shutdown)

    def request(self, status: int, key: str = "", *, path: str = SNAPSHOTS,
                method: str = "GET", body: bytes = b"", **headers: str) -> dict | None:
        conn = HTTPConnection(HOST, self.server.server_port, timeout=3)
        if method == "GET":
            headers.setdefault("X-Pulse-Client", "dashboard")
        if key:
            headers["Authorization"] = "Bearer " + key
        try:
            conn.request(method, path, body=body, headers=headers)
            response = conn.getresponse()
            raw = response.read()
            self.assertEqual(response.status, status)
            self.assertEqual(response.getheader("Cache-Control"), "no-store")
            self.assertIsNone(response.getheader("Access-Control-Allow-Origin"))
            self.assertFalse(any(k.encode() in raw for k in (self.view, self.bridge)))
            if method == "HEAD":
                self.assertEqual(raw, b"")
                return None
            frame = json.loads(raw)
            self.assertRegex(frame["requestId"], "^[0-9a-f]{32}$")
            self.assertEqual(frame["code"], 0 if status == 200 else status * 100)
            if status != 200 or method == "POST":
                self.assertIsNone(frame["data"])
            return frame["data"]
        finally:
            conn.close()

    def send(self, status: int, data: dict | bytes, **headers: str) -> None:
        headers.setdefault("Content-Type", "application/json")
        body = data if isinstance(data, bytes) else json.dumps(data).encode()
        self.request(status, self.bridge, method="POST", body=body, **headers)

    def test_startup_distinguishes_demo_market_from_broker_mode(self) -> None:
        with (patch("server.os", SimpleNamespace(environ=self.config)),
              patch("server.DashboardServer"), patch("server.DIST") as dist,
              patch("sys.argv", ["server.py", "--broker", "emquant"]),
              patch("builtins.print") as output):
            (dist / "index.html").is_file.return_value = True
            main()
        output.assert_called_once_with(
            "Local dashboard (market=demo, broker=emquant) http://127.0.0.1:8765/", flush=True)

    def test_default_off_and_demo_never_accept_bridge_data(self) -> None:
        self.assertEqual(self.request(200, path=STATUS), {"mode": "off"})
        self.request(404, self.view)
        self.send(404, b"")
        self.server.broker = Broker("demo")
        self.assertEqual(self.request(200, path=STATUS), {"mode": "demo"})
        self.send(404, b"")
        data = self.request(200)
        self.assertEqual(data["mode"], "demo")
        self.assertTrue(data["positions"])

    def test_reject_missing_short_or_reused_keys(self) -> None:
        for view in ("", "short", self.bridge):
            with self.assertRaises(ValueError):
                Broker("emquant", {**self.config, "PULSE_BROKER_VIEW_KEY": view})
        with self.assertRaises(ValueError):
            Broker("emquant", {"PULSE_BROKER_VIEW_KEY": self.view})

    def test_view_and_bridge_are_not_interchangeable(self) -> None:
        self.server.broker = Broker("emquant", self.config)
        self.request(401)
        self.request(401, self.bridge)
        self.request(401, self.view, method="POST")
        self.request(403, self.view, **{"X-Pulse-Client": ""})
        self.request(403, self.view, Origin="https://other.invalid")
        self.request(403, self.view, **{"Sec-Fetch-Site": "cross-site"})
        self.request(403, self.view, Host="other.invalid")
        self.send(403, b"", Origin=f"http://{HOST}:{self.server.server_port}")
        self.request(405, self.view, method="HEAD")
        self.request(405, self.bridge, method="PUT")
        self.request(404, self.view, path=SNAPSHOTS + "?account=other")
        self.request(503, self.view)

    def test_reject_invalid_inputs_without_overwriting_last_good_empty_portfolio(self) -> None:
        self.server.broker = Broker("emquant", self.config)
        valid = snapshot(-5)
        self.send(200, valid)
        self.send(415, b"", **{"Content-Type": "text/plain"})
        self.send(413, b"", **{"Content-Length": str(MAX_BODY + 1)})
        self.send(400, b"\xff")
        self.send(400, b'{"nav":1,' + json.dumps(snapshot()).encode()[1:])
        row = {"symbol": "SHSE.699998", "volume": 100, "availableNow": 0,
               "vwap": None, "price": None, "fpnl": None}
        for patch_data in ({"nav": True}, {"available": float("nan")}, {"account_id": "fake"},
                           {"asOf": "invalid"}, {"positions": [row, row]}, {"marketValue": 100},
                           {"positions": [{**row, "availableNow": 101}]},
                           {"positions": [{**row, "account_name": "fake"}]}):
            self.send(400, {**snapshot(), **patch_data})
        self.assertEqual(self.request(200, self.view), {**valid, "mode": "emquant"})

    def test_replays_and_expired_snapshots_never_replace_recent_data(self) -> None:
        self.server.broker = Broker("emquant", self.config)
        valid = snapshot(-2)
        self.send(410, snapshot(-TTL))
        self.send(410, snapshot(60))
        with patch("broker.time") as clock:
            clock.monotonic.return_value = 10
            self.send(200, valid)
            self.send(409, valid)
            self.send(409, snapshot(-4))
            self.assertEqual(self.request(200, self.view), {**valid, "mode": "emquant"})
            clock.monotonic.return_value += TTL
            self.server.service_actions()
            self.assertIsNone(self.server.broker._data)
            self.request(410, self.view)
            self.send(200, snapshot())
            self.request(200, self.view)

    def test_rate_limit_is_per_role_and_recovers(self) -> None:
        self.server.broker = Broker("emquant", self.config)
        with patch("broker.time") as clock:
            clock.monotonic.return_value = 1
            for _ in range(10):
                self.request(401)
            self.request(429, self.view)
            self.send(200, snapshot())
            clock.monotonic.return_value += 60
            self.request(200, self.view)

    def test_gm_strategy_to_real_loopback_dashboard_only_forwards_allowlisted_fields(self) -> None:
        self.server.broker = Broker("emquant", self.config)
        settings = {"PULSE_GM_ACCOUNT_ID": "fixture", "PULSE_GM_CNY_CODE": "42",
                    "PULSE_BROKER_PORT": str(self.server.server_port),
                    "PULSE_BROKER_BRIDGE_KEY": self.bridge}
        private = {"account_id": "fixture", "account_name": "synthetic"}
        cash = {**private, "currency": 42, "nav": 2000, "available": 800, "market_value": 1200}
        stock = {**private, "symbol": "SHSE.699998", "volume": 100, "side": 1,
                 "available_now": 0, "vwap": 13, "price": 12, "fpnl": -100}
        api = SimpleNamespace(PositionSide_Long=1, get_cash=Mock(return_value=cash),
                              get_position=Mock(return_value=[stock]))
        with (patch.object(gm_bridge, "os", SimpleNamespace(getenv=settings.get)),
              patch.dict(sys.modules, {"gm": SimpleNamespace(api=api), "gm.api": api})):
            self.assertTrue(gm_bridge.sync_once())
        api.get_cash.assert_called_once_with(account_id="fixture")
        api.get_position.assert_called_once_with(account_id="fixture")
        data = self.request(200, self.view)
        self.assertTrue(data.pop("asOf").endswith("Z"))
        self.assertEqual(data, {"mode": "emquant", "nav": 2000, "available": 800,
                                "marketValue": 1200, "positions": [
                                    {"symbol": "SHSE.699998", "volume": 100, "availableNow": 0,
                                     "vwap": 13, "price": 12, "fpnl": -100}]})
