import unittest
from unittest.mock import Mock
from fundamentals import read_profile
from transport import UpstreamFailure


class ProfileTests(unittest.TestCase):
    def test_valid_partial_and_quarter_fallback(self):
        calls = []
        def query(resource, params):
            calls.append(params)
            if resource == "valuation":
                return {"item": [{"thscode": "OTHER", "pe_ttm": 55},
                                 {"thscode": "SIM", "pe_ttm": -3, "pb_mrq": None}]}
            value = None if len(calls) == 2 else "0.00"
            return {**params, "abilities": [{"indicators": [
                {"index_id": "net_profit_yoy_growth_ratio", "value": value},
                {"index_id": "assets_debt_ratio", "value": "NaN"}]}]}
        client = Mock()
        client.get.side_effect = query
        result = read_profile(client, "SIM")
        self.assertEqual(result["profit"], 0)
        self.assertIsNone(result["debt"])
        self.assertEqual(result["pe"], -3)
        self.assertIsNone(result["pb"])
        self.assertEqual(result["report"], calls[-1]["report"])
        self.assertEqual(len(calls), 3)

    def test_bad_symbol_is_not_a_profile(self):
        client = Mock()
        client.get.return_value = {"thscode": "OTHER", "item": [{"thscode": "OTHER", "pe_ttm": 3}]}
        with self.assertRaises(UpstreamFailure):
            read_profile(client, "SIM")

    def test_rate_limit_stops_calls(self):
        client = Mock()
        client.get.side_effect = UpstreamFailure(429)
        with self.assertRaises(UpstreamFailure) as raised:
            read_profile(client, "SIM")
        self.assertEqual(raised.exception.status, 429)
        client.get.assert_called_once()
