"""Exercise a real ephemeral loopback socket with synthetic responses only."""

import json
import tempfile
import unittest
from http.client import HTTPConnection
from pathlib import Path
from threading import Thread
from unittest.mock import Mock, patch

from server import DEMO, HOST, MARKETS, DashboardServer, main
from transport import UpstreamFailure


class ServerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        directory = tempfile.TemporaryDirectory()
        cls.addClassCleanup(directory.cleanup)
        dist = Path(directory.name)
        (dist / "assets").mkdir()
        (dist / "index.html").write_text("<html></html>", encoding="utf-8")
        (dist / "assets" / "index-abc_9.js").write_text("void 0", encoding="utf-8")
        (dist / "blocked.txt").write_text("not public", encoding="utf-8")
        cls.server = DashboardServer(0, None, dist)
        cls.addClassCleanup(cls.server.server_close)
        thread = Thread(target=cls.server.serve_forever, daemon=True)
        thread.start()
        cls.addClassCleanup(thread.join)
        cls.addClassCleanup(cls.server.shutdown)

    def setUp(self) -> None:
        self.server.feed = None
        self.server.archive = None

    def request(self, path: str = MARKETS, method: str = "GET",
                **headers: str) -> tuple[int, dict, bytes]:
        conn = HTTPConnection(HOST, self.server.server_port, timeout=3)
        try:
            conn.request(method, path, headers=headers)
            result = conn.getresponse()
            return result.status, dict(result.getheaders()), result.read()
        finally:
            conn.close()

    def test_default_mode_never_loads_live_configuration(self) -> None:
        with (patch("server.Feed.configured") as configured,
              patch("server.DashboardServer"), patch("server.DIST", self.server.dist),
              patch("sys.argv", ["server.py"]), patch("builtins.print")):
            main()
        configured.assert_not_called()

    def test_history_requires_live_before_any_credentials_or_file_access(self) -> None:
        path = self.server.dist / "new.sqlite"
        with (patch("server.Feed.configured") as configured,
              patch("sys.argv", ["server.py", "--history-db", str(path)]),
              patch("sys.stderr"), self.assertRaises(SystemExit)):
            main()
        configured.assert_not_called()
        self.assertFalse(path.exists())

    def test_history_cannot_be_saved_as_public_asset(self) -> None:
        path = self.server.dist / "assets" / "private.js"
        with (patch("server.Feed.configured") as configured,
              patch("server.DIST", self.server.dist),
              patch("sys.argv", ["server.py", "--live", "--history-db", str(path)]),
              patch("sys.stderr"), self.assertRaises(SystemExit)):
            main()
        configured.assert_not_called()
        self.assertFalse(path.exists())

    def test_profile_requires_live_and_configured_code(self) -> None:
        route = "/api/v1/profiles/000000.SZ"
        self.server.archive = Mock()
        self.assertEqual(self.request(route)[0], 404)
        self.server.feed = Mock()
        self.server.feed.codes = ("000000.SZ",)
        self.assertEqual(self.request(route, Origin="https://example.invalid")[0], 403)
        self.assertEqual(self.request(route + "?bad=1")[0], 404)
        self.assertEqual(self.request("/api/v1/profiles/000000.SH")[0], 404)
        self.server.feed.profile.assert_not_called()
        self.server.feed.profile.return_value = {"code": "000000.SZ"}
        status, _, body = self.request(route)
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body)["data"]["code"], "000000.SZ")
        self.server.feed.profile.assert_called_once_with("000000.SZ")
        for expected in (429, 502):
            self.server.feed.profile.side_effect = UpstreamFailure(expected)
            status, _, body = self.request(route)
            self.assertEqual(status, expected)
            self.assertIsNone(json.loads(body)["data"])

    def test_demo_envelope_headers_and_head(self) -> None:
        status, headers, body = self.request()
        self.assertEqual(status, 200)
        self.assertEqual(headers["Cache-Control"], "no-store")
        self.assertNotIn("Access-Control-Allow-Origin", headers)
        parsed = json.loads(body)
        self.assertEqual(parsed["code"], 0)
        self.assertEqual(parsed["data"], DEMO)
        self.assertTrue(parsed["requestId"])
        status, head, empty = self.request(method="HEAD")
        self.assertEqual(status, 200)
        self.assertEqual(head["Content-Length"], headers["Content-Length"])
        self.assertEqual(empty, b"")

    def test_dist_files_are_allowlisted(self) -> None:
        self.assertEqual(self.request("/")[0], 200)
        self.assertEqual(self.request("/assets/index-abc_9.js")[1]["Content-Type"],
                         "text/javascript")
        for path in ("/blocked.txt", "/assets/../blocked.txt", "/assets/%2e%2e/server.py"):
            self.assertEqual(self.request(path)[0], 404)

    def test_reject_before_provider_access(self) -> None:
        self.server.feed = Mock()
        self.assertEqual(self.request(Host="example.invalid")[0], 403)
        self.assertEqual(self.request(Origin="https://example.invalid")[0], 403)
        self.assertEqual(self.request(**{"Sec-Fetch-Site": "cross-site"})[0], 403)
        self.assertEqual(self.request(MARKETS + "?url=invalid")[0], 404)
        self.assertEqual(self.request(method="POST")[0], 405)
        self.server.feed.read.assert_not_called()

    def test_no_demo_fallback_on_live_failure(self) -> None:
        self.server.feed = Mock()
        for failure, status in ((UpstreamFailure(), 502), (UpstreamFailure(429), 429),
                                (ValueError("hidden"), 500)):
            self.server.feed.read.side_effect = failure
            http_status, _, body = self.request()
            self.assertEqual(http_status, status)
            self.assertNotIn(b"hidden", body)
            parsed = json.loads(body)
            self.assertIsNone(parsed["data"])
            self.assertEqual(parsed["code"], status * 100)

    def test_local_archive_only_when_enabled(self) -> None:
        route = "/api/v1/stocks/000000.SZ"
        self.assertEqual(self.request(route)[0], 404)
        archive = Mock()
        archive.stock.return_value = {"code": "000000.SZ"}
        archive.screen.return_value = {"rows": []}
        self.server.archive = archive
        self.assertEqual(self.request(route, Origin="https://example.invalid")[0], 403)
        self.assertEqual(self.request(route + "?bad=1")[0], 404)
        archive.stock.assert_not_called()
        self.assertEqual(json.loads(self.request()[2])["data"]["mode"], "archive")
        self.assertEqual(self.request(route)[0], 200)
        archive.stock.assert_called_once_with("000000.SZ")
        self.assertEqual(self.request("/api/v1/screens")[0], 200)
        archive.stock.side_effect = ValueError()
        self.assertEqual(self.request(route)[0], 404)
