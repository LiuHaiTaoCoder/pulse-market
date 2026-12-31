"""Local Eastmoney GM strategy helper. Call gm_bridge.init(context) once.

The strategy host owns the logged-in account and the SDK event loop. This
module needs only Python's standard library until a strategy calls init().
"""

from __future__ import annotations

import json
import math
import os
import re
from collections.abc import Mapping
from datetime import datetime, timezone
from http.client import HTTPConnection

INTERVAL_MS = 30_000
MAX_ROWS = 1000
MAX_AMOUNT = 10**15
SYMBOL = re.compile(r"(?:SHSE\.6[0-9]{5}|SZSE\.[03][0-9]{5}|BJSE\.[489][0-9]{5})")
PATH = "/api/v1/broker-snapshots"


def _settings() -> tuple[str, str, int, int]:
    account = os.getenv("PULSE_GM_ACCOUNT_ID", "")
    key = os.getenv("PULSE_BROKER_BRIDGE_KEY", "")
    port = os.getenv("PULSE_BROKER_PORT", "8765")
    # The public Cash documentation does not assign numeric currency codes.
    cny = os.getenv("PULSE_GM_CNY_CODE", "")
    if not (re.fullmatch(r"[A-Za-z0-9_.-]{1,128}", account)
            and re.fullmatch(r"[A-Za-z0-9_-]{32,128}", key)
            and re.fullmatch(r"[0-9]{1,5}", port) and 1 <= int(port) <= 65535
            and re.fullmatch(r"[0-9]{1,9}", cny)):
        raise ValueError("Invalid bridge configuration")
    return account, key, int(port), int(cny)


def _amount(value: object, *, signed: bool = False) -> int | float:
    if (type(value) not in (int, float) or abs(value) > MAX_AMOUNT
            or not math.isfinite(value) or (not signed and value < 0)):
        raise ValueError("Invalid amount")
    return value


def _position(row: Mapping, account: str, long_side: int) -> dict:
    if (not isinstance(row, Mapping) or row.get("account_id") != account
            or type(row.get("side")) is not int or row["side"] != long_side):
        raise ValueError("Unsupported position")
    symbol = row.get("symbol")
    if not isinstance(symbol, str) or not SYMBOL.fullmatch(symbol):
        raise ValueError("Unsupported instrument")
    volume = row.get("volume")
    available = row.get("available_now")
    if type(volume) is not int or not 0 < volume <= MAX_AMOUNT:
        raise ValueError("Invalid quantity")
    if available is not None and (type(available) is not int or not 0 <= available <= volume):
        raise ValueError("Invalid availability")
    # A zero SDK price is not evidence of a market price of zero.
    return {
        "symbol": symbol,
        "volume": volume,
        "availableNow": available,
        "vwap": None if row.get("vwap") is None else _amount(row["vwap"]) or None,
        "price": None if row.get("price") is None else _amount(row["price"]) or None,
        "fpnl": None if row.get("fpnl") is None else _amount(row["fpnl"], signed=True),
    }


def _snapshot(account: str, cny: int) -> dict:
    from gm.api import PositionSide_Long, get_cash, get_position

    started = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    cash = get_cash(account_id=account)
    if (not isinstance(cash, Mapping) or cash.get("account_id") != account
            or type(cash.get("currency")) is not int or cash["currency"] != cny):
        raise ValueError("Account or currency mismatch")
    nav = _amount(cash.get("nav"))
    available = _amount(cash.get("available"))
    market = cash.get("market_value")
    rows = get_position(account_id=account)
    if not isinstance(rows, list) or len(rows) > MAX_ROWS:
        raise ValueError("Invalid position list")
    if not rows and market is not None and _amount(market) > 0:
        raise ValueError("Incomplete position list")
    positions = [_position(row, account, PositionSide_Long) for row in rows]
    if len({row["symbol"] for row in positions}) != len(positions):
        raise ValueError("Duplicate position")
    return {
        "asOf": started,
        "nav": nav,
        "available": available,
        "marketValue": None if market is None else _amount(market),
        "positions": positions,
    }


def sync_once() -> bool:
    """Deliver one complete snapshot to loopback without logging SDK details."""
    try:
        account, key, port, cny = _settings()
        body = json.dumps(_snapshot(account, cny), allow_nan=False, separators=(",", ":")).encode()
        # HTTPConnection does not discover proxies or follow redirects.
        connection = HTTPConnection("127.0.0.1", port, timeout=3)
        try:
            connection.set_debuglevel(0)
            connection.request("POST", PATH, body=body, headers={
                "Authorization": "Bearer " + key,
                "Content-Type": "application/json",
            })
            with connection.getresponse() as response:
                return response.status in (200, 204)
        finally:
            connection.close()
    except Exception:
        # SDK exceptions can embed account details, terminal paths and tokens.
        return False


def _on_timer(context) -> None:
    context.pulse_sync_ok = sync_once()


def init(context) -> None:
    """Register a recurring callback in a dedicated, already bound GM strategy."""
    try:
        _settings()
        from gm.api import timer

        context.pulse_sync_ok = None
        result = timer(timer_func=_on_timer, period=INTERVAL_MS, start_delay=0)
        if result["timer_status"] == 0:
            context.pulse_timer_id = result["timer_id"]
            return
    except Exception:
        pass
    raise RuntimeError("Check the local GM bridge settings and strategy timer support")
