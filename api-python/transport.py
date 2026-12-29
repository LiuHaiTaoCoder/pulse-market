"""Bounded read-only transport for the documented public Hithink REST API."""

import json
import time
from datetime import datetime, timedelta, timezone
from http.client import HTTPException
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener

CHINA = timezone(timedelta(hours=8))
BASE_URL = "https://fuyao.aicubes.cn/api/"
PATHS = {
    "history": "a-share/prices/historical-batch",
    "snapshot": "a-share/prices/snapshot",
    "names": "meta/tickers/list",
    "flashes": "news/flash/list",
    "updates": "news/flash/refresh",
    "valuation": "a-share/valuations/snapshot",
    "financials": "a-share/financials/indicators",
}
MAX_BYTES = 8 * 1024 * 1024
Payload = dict[str, object]


class UpstreamFailure(Exception):
    """Only the normalized failure category may leave the adapter."""

    def __init__(self, status: int = 502) -> None:
        self.status = status
        super().__init__("Provider unavailable")


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs) -> None:
        return None


class Client:
    """Called serially by one feed. Never place the credential in the URL."""

    def __init__(self, key: str) -> None:
        self._key = key
        self._opener = build_opener(ProxyHandler({}), NoRedirect())
        self._disabled: set[str] = set()
        self._blocked_until = 0.0
        self._backoff = 30
        self._next_request = 0.0

    def _load(self, request: Request) -> tuple[int, Payload]:
        status = 0
        try:
            try:
                response = self._opener.open(request, timeout=4)
            except HTTPError as exc:
                response = exc
            with response:
                status = response.code
                body = response.read(MAX_BYTES + 1)
            if len(body) > MAX_BYTES:
                raise ValueError()
            envelope = json.loads(body)
            if not isinstance(envelope, dict):
                raise ValueError()
            return status, envelope
        except (OSError, HTTPException, ValueError, RecursionError):
            if status in (401, 403, 429):
                # Some intermediaries serve HTML or an empty body on denial.
                return status, {}
            raise UpstreamFailure() from None

    def get(self, resource: str, params: dict[str, str | int]) -> Payload:
        if resource in self._disabled:
            raise UpstreamFailure()
        if time.monotonic() < self._blocked_until:
            raise UpstreamFailure(429)
        url = BASE_URL + PATHS[resource] + "?" + urlencode(params)
        request = Request(url, headers={"Accept": "application/json"})
        request.add_unredirected_header("X-api-key", self._key)
        time.sleep(max(0.0, self._next_request - time.monotonic()))
        self._next_request = time.monotonic() + 0.35
        status, envelope = self._load(request)

        code = envelope.get("code")
        if status == 429 or code == 4001:
            if envelope.get("message") == "daily_limited":
                now = datetime.now(CHINA)
                midnight = (now + timedelta(days=1)).replace(
                    hour=0, minute=0, second=0, microsecond=0
                )
                delay = (midnight - now).total_seconds()
            else:
                delay = self._backoff
                self._backoff = min(self._backoff * 2, 900)
            self._blocked_until = time.monotonic() + delay
            raise UpstreamFailure(429)
        if status in (401, 403) or (type(code) is int and 1000 <= code < 3000):
            self._disabled.add(resource)
        data = envelope.get("data")
        if status != 200 or type(code) is not int or code != 0 or not isinstance(data, dict):
            raise UpstreamFailure()
        self._backoff = 30
        return data
