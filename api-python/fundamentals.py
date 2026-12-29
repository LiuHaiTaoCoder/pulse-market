"""Selected read-only metrics for the watchlist report, independent of time-series training."""
import math
from datetime import datetime

from transport import CHINA, Client, Payload, UpstreamFailure

METRICS = {
    "net_profit_yoy_growth_ratio": "profit",
    "operating_income_yoy_growth_ratio": "sales",
    "index_weighted_avg_roe": "roe",
    "assets_debt_ratio": "debt",
}


def _value(raw: object) -> float | None:
    if type(raw) not in (int, float, str):
        return None
    try:
        number = float(raw)
    except (ValueError, OverflowError):
        return None
    if not math.isfinite(number) or abs(number) > 1e12:
        return None
    return number


def _valuation(data: Payload, code: str) -> Payload:
    rows = data.get("item")
    if not isinstance(rows, list):
        raise ValueError()
    row = next((r for r in rows if isinstance(r, dict) and r.get("thscode") == code), None)
    if not row:
        raise ValueError()
    stamp = data.get("timestamp")
    day = None
    if type(stamp) is int and 946684800000 < stamp < 4102444800000:
        day = datetime.fromtimestamp(stamp / 1000, CHINA).date().isoformat()
    return {"pe": _value(row.get("pe_ttm")), "pb": _value(row.get("pb_mrq")), "asOf": day}


def _indicators(data: Payload, code: str, report: str) -> Payload:
    if data.get("thscode") != code or data.get("report") != report:
        raise ValueError()
    blocks = data.get("abilities")
    if not isinstance(blocks, list):
        raise ValueError()
    result: Payload = {name: None for name in METRICS.values()}
    for block in blocks:
        if not isinstance(block, dict) or not isinstance(block.get("indicators"), list):
            continue
        for item in block["indicators"]:
            if not isinstance(item, dict) or not isinstance(item.get("index_id"), str):
                continue
            name = METRICS.get(item["index_id"])
            if name:
                result[name] = _value(item.get("value"))
    return result


def read_profile(client: Client, code: str) -> Payload:
    # Use the latest quarter that ended at least one full calendar month ago.
    now = datetime.now(CHINA)
    index = now.year * 4 + (now.month - 2) // 3 - 1
    result: Payload = {"code": code, "pe": None, "pb": None, "asOf": None,
                       "report": None, **{key: None for key in METRICS.values()}}
    try:
        result.update(_valuation(client.get("valuation", {"thscodes": code}), code))
    except UpstreamFailure as exc:
        if exc.status == 429:
            raise
    except ValueError:
        pass
    for offset in (0, 1):
        year, quarter = divmod(index-offset, 4)
        report = f"{year}-{quarter + 1}"
        try:
            response = client.get("financials", {"thscode": code, "report": report})
            metrics = _indicators(response, code, report)
        except UpstreamFailure as exc:
            if exc.status == 429 and result["pe"] is None and result["pb"] is None:
                raise
            break
        except ValueError:
            continue
        if any(value is not None for value in metrics.values()):
            result.update(metrics)
            result["report"] = report
            break
    if not result["report"] and result["pe"] is None and result["pb"] is None:
        raise UpstreamFailure()
    return result
