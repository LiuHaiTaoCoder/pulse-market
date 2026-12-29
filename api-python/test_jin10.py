import io
import json
import time
import unittest
from unittest.mock import Mock, patch

from jin10 import _flashes, _read_reply, fetch_jin10


class Jin10Tests(unittest.TestCase):
    def test_list_with_duplicate_and_invalid_rows(self):
        item = dict(id="test", content="Synthetic", time="2025-01-01T05:00:00+00:00", important=1)
        result = {"data": {"items": [item, item, {}, dict(item, time="bad")]}}
        with patch("jin10._rpc", side_effect=[
            {"protocolVersion": "2025-06-18"}, {},
            {"content": [{"type": "text", "text": json.dumps(result)}]},
        ]) as rpc:
            news = fetch_jin10("synthetic")
            self.assertEqual(news, _flashes({"structuredContent": result}))
            self.assertEqual(len(news), 1)
            self.assertEqual(news[0]["time"], "2025-01-01 13:00:00")
            self.assertTrue(news[0]["important"])
            self.assertEqual(rpc.call_args.args[2]["name"], "list_flash")

    def test_stream_ignores_unrelated_events(self):
        response = Mock()
        response.getheader.return_value = "text/event-stream; charset=UTF-8"
        response.readline.side_effect = io.BytesIO(
            b'data: {"method":"progress"}\n\nevent: message\ndata: {"id":2,"result":{}}\n\n'
        ).readline
        self.assertEqual(_read_reply(response, 2, time.monotonic() + 3)["id"], 2)

    def test_bad_response_is_flattened(self):
        with patch("jin10._rpc", side_effect=OSError("synthetic-detail")):
            with self.assertRaisesRegex(ValueError, "^Jin10 unavailable$"):
                fetch_jin10("synthetic")
        with self.assertRaises(ValueError):
            _flashes({"structuredContent": {"status": 403}})
