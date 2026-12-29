"""Read the optional Jin10 flash list via its official MCP endpoint."""

import json
import re
import time
from datetime import datetime, timedelta, timezone
from http.client import HTTPException, HTTPSConnection, HTTPResponse

CHINA = timezone(timedelta(hours=8))
MAX_REPLY = 1024 * 1024
VERSIONS = ("2025-11-25", "2025-06-18", "2025-03-26")


def _read_reply(response: HTTPResponse, request_id: int, deadline: float) -> dict:
    if response.getheader("Content-Type", "").split(";")[0].strip() == "text/event-stream":
        remaining = MAX_REPLY
        event: list[bytes] = []
        while remaining > 0 and time.monotonic() < deadline:
            line = response.readline(remaining + 1)
            remaining -= len(line)
            if not line or remaining < 0:
                break
            if line.startswith(b"data:"):
                event.append(line[5:].strip())
            if not line.strip() and event:
                reply = json.loads(b"\n".join(event))
                if isinstance(reply, dict) and reply.get("id") == request_id:
                    return reply
                event.clear()
        raise ValueError()
    raw = response.read(MAX_REPLY + 1)
    if len(raw) > MAX_REPLY:
        raise ValueError()
    reply = json.loads(raw)
    if not isinstance(reply, dict) or reply.get("id") != request_id:
        raise ValueError()
    return reply


def _rpc(headers: dict[str, str], method: str, params: dict, request_id: int | None) -> dict:
    payload = {"jsonrpc": "2.0", "method": method, "params": params}
    if request_id is not None:
        payload["id"] = request_id
    connection = HTTPSConnection("mcp.jin10.com", timeout=4)
    try:
        connection.request("POST", "/mcp", json.dumps(payload), headers)
        with connection.getresponse() as response:
            if request_id is None and response.status in (200, 202, 204):
                return {}
            if response.status != 200 or request_id is None:
                raise ValueError()
            if method == "initialize":
                session = response.getheader("Mcp-Session-Id")
                if session:
                    if not re.fullmatch(r"[!-~]{1,512}", session):
                        raise ValueError()
                    headers["Mcp-Session-Id"] = session
            reply = _read_reply(response, request_id, time.monotonic() + 4)
            result = reply.get("result")
            if "error" in reply or not isinstance(result, dict) or result.get("isError"):
                raise ValueError()
            return result
    finally:
        connection.close()


def _flashes(result: dict) -> list[dict[str, object]]:
    data = result.get("structuredContent")
    if not isinstance(data, dict):
        parts = result.get("content")
        if not isinstance(parts, list):
            raise ValueError()
        raw = next((part.get("text") for part in parts
                    if isinstance(part, dict) and part.get("type") == "text"), None)
        if not isinstance(raw, str):
            raise ValueError()
        data = json.loads(raw)
    if not isinstance(data, dict) or data.get("status", 200) != 200:
        raise ValueError()
    data = data.get("data", data)
    if not isinstance(data, dict) or not isinstance(data.get("items"), list):
        raise ValueError()
    news: dict[str, dict[str, object]] = {}
    for item in data["items"][:100]:
        if not isinstance(item, dict):
            continue
        key, stamp = item.get("id"), item.get("time")
        body = item.get("content") or item.get("title")
        if not isinstance(key, (str, int)) or not 1 <= len(str(key)) <= 128:
            continue
        if not isinstance(stamp, str) or not isinstance(body, str) or not body.strip():
            continue
        try:
            published = datetime.fromisoformat(stamp)
            if published.tzinfo is None:
                continue
            local = published.astimezone(CHINA).strftime("%Y-%m-%d %H:%M:%S")
        except (ValueError, OverflowError):
            continue
        uid = f"jin10-{key}"
        news[uid] = {"id": uid, "time": local, "source": "金十数据",
                     "title": " ".join(body.split())[:1000],
                     "important": item.get("important") in (1, True, "1")}
    if data["items"] and not news:
        raise ValueError()
    return sorted(news.values(), key=lambda item: str(item["time"]), reverse=True)


def fetch_jin10(token: str) -> list[dict[str, object]]:
    """Use only the read-only list tool. Do not follow redirects or log server text."""
    if not re.fullmatch(r"[!-~]{1,4096}", token):
        raise ValueError()
    headers = {"Authorization": "Bearer " + token, "Content-Type": "application/json",
               "Accept": "application/json, text/event-stream"}
    try:
        handshake = _rpc(headers, "initialize", {
            "protocolVersion": VERSIONS[0], "capabilities": {},
            "clientInfo": {"name": "pulse-market", "version": "0.1.0"},
        }, 1)
        version = handshake.get("protocolVersion")
        if version not in VERSIONS:
            raise ValueError()
        headers["MCP-Protocol-Version"] = version
        _rpc(headers, "notifications/initialized", {}, None)
        return _flashes(_rpc(headers, "tools/call", {"name": "list_flash", "arguments": {}}, 2))
    except (ValueError, OSError, HTTPException, RecursionError, OverflowError):
        raise ValueError("Jin10 unavailable") from None
