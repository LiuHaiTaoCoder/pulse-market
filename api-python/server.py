"""Serve a local-only research dashboard and its same-origin market endpoint."""

import argparse
import json
import mimetypes
import os
import re
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Protocol
from uuid import uuid4

from broker import Broker, MAX_BODY, SNAPSHOTS, STATUS
from hithink import Feed
from history_store import local_file
from transport import Payload, UpstreamFailure

HOST = "127.0.0.1"
PORT = 8765
MARKETS = "/api/v1/markets"
DEMO = {"mode": "demo", "stocks": [], "news": []}
DIST = Path(__file__).resolve().parents[1] / "web-react" / "dist"
ASSET = re.compile(r"/assets/[a-zA-Z0-9_-]+\.(?:js|css|svg|png|woff2|webp)")
STOCK = re.compile(r"/api/v1/stocks/([0-9]{6}\.(?:SH|SZ|BJ))")
PROFILE = re.compile(r"/api/v1/profiles/([0-9]{6}\.(?:SH|SZ|BJ))")


class ArchiveReader(Protocol):
    def screen(self) -> dict: ...
    def stock(self, code: str) -> dict: ...
    def close(self) -> None: ...


class DashboardServer(ThreadingHTTPServer):
    def __init__(self, port: int, feed: Feed | None, dist: Path = DIST,
                 archive: ArchiveReader | None = None, broker: Broker | None = None) -> None:
        self.broker = broker or Broker()
        self.feed = feed
        self.archive = archive
        self.dist = dist.resolve()
        super().__init__((HOST, port), Handler)

    def service_actions(self) -> None:
        self.broker.expire()

    def handle_error(self, request, client_address) -> None:
        # A broken socket must not print the request or a stack trace.
        print("Local connection interrupted.", file=sys.stderr)


class Handler(BaseHTTPRequestHandler):
    server: DashboardServer
    server_version = "Dashboard"
    sys_version = ""
    timeout = 10

    def log_message(self, *args: object) -> None:
        # Do not retain query strings or provider response bodies.
        pass

    def _write(self, status: int, data: bytes, media_type: str) -> None:
        self.send_response(status)
        self.send_header("Content-Type", media_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; style-src 'self' 'unsafe-inline'; "
            "img-src 'self' data:; object-src 'none'; base-uri 'none'; "
            "frame-ancestors 'none'; form-action 'none'",
        )
        if status == 405:
            self.send_header("Allow", "GET, POST" if self.path == SNAPSHOTS else "GET, HEAD")
        if status == 401:
            self.send_header("WWW-Authenticate", 'Bearer realm="pulse-local"')
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    def _json(self, status: int, message: str, data: Payload | None = None) -> None:
        payload = {
            "code": 0 if status == 200 else status * 100,
            "message": message,
            "data": data,
            "requestId": uuid4().hex,
        }
        body = json.dumps(payload, ensure_ascii=False, allow_nan=False).encode("utf-8")
        self._write(status, body, "application/json; charset=utf-8")

    def _local(self) -> bool:
        host = self.headers.get("Host")
        port = self.server.server_port
        return (
            host in (f"{HOST}:{port}", f"localhost:{port}")
            and self.headers.get("Origin") in (None, f"http://{host}")
            and self.headers.get("Sec-Fetch-Site") in (None, "same-origin", "none")
        )

    def _asset(self) -> None:
        if self.path in ("/", "/index.html"):
            path = self.server.dist / "index.html"
        elif ASSET.fullmatch(self.path):
            path = self.server.dist / self.path[1:]
        else:
            return self._json(404, "Not found")
        try:
            if not path.resolve(strict=True).is_relative_to(self.server.dist):
                return self._json(404, "Not found")
            data = path.read_bytes()
        except OSError:
            return self._json(404, "Not found")
        media = {".js": "text/javascript", ".css": "text/css", ".html": "text/html"}
        self._write(200, data, media.get(path.suffix) or mimetypes.guess_type(path.name)[0]
                    or "application/octet-stream")

    def do_GET(self) -> None:
        if not self._local():
            return self._json(403, "Local requests only")
        if self.path == STATUS:
            return self._json(200, "OK", {"mode": self.server.broker.mode})
        if self.path == SNAPSHOTS:
            if self.command != "GET":
                return self._json(405, "Method not allowed")
            if self.headers.get_all("X-Pulse-Client", []) != ["dashboard"]:
                return self._json(403, "Local dashboard only")
            status = self._broker_auth(ingest=False)
            if status != 200:
                return self._json(status, "Snapshot unavailable")
            status, data = self.server.broker.read()
            return self._json(status, "OK" if status == 200 else "Snapshot unavailable", data)
        profile = PROFILE.fullmatch(self.path)
        if profile:
            feed = self.server.feed
            if not feed or profile[1] not in feed.codes:
                return self._json(404, "Not found")
            try:
                data = feed.profile(profile[1])
            except UpstreamFailure as failure:
                return self._json(failure.status, "Profile unavailable")
            except Exception:
                return self._json(502, "Profile unavailable")
            return self._json(200, "OK", data)
        archive = self.server.archive
        stock = STOCK.fullmatch(self.path)
        if archive and (stock or self.path == "/api/v1/screens"):
            try:
                data = archive.stock(stock[1]) if stock else archive.screen()
            except ValueError:
                return self._json(404 if stock else 503, "Archive data unavailable")
            except Exception:
                return self._json(500, "Archive request failed")
            return self._json(200, "OK", data)
        if self.path != MARKETS:
            return self._asset()
        try:
            data = self.server.feed.read() if self.server.feed else DEMO
        except UpstreamFailure as failure:
            return self._json(failure.status, "Market data unavailable")
        except Exception:
            return self._json(500, "Request failed")
        if archive:
            data = {**data, "archive": True, "mode": "live" if self.server.feed else "archive"}
        self._json(200, "OK", data)

    do_HEAD = do_GET

    def _broker_auth(self, *, ingest: bool) -> int:
        headers = self.headers.get_all("Authorization", [])
        return self.server.broker.authorize(headers[0] if len(headers) == 1 else "", ingest=ingest)

    def do_POST(self) -> None:
        if self.path != SNAPSHOTS:
            return self._unsupported()
        if not self._local() or "Origin" in self.headers or "Sec-Fetch-Site" in self.headers:
            return self._json(403, "Local bridge only")
        status = self._broker_auth(ingest=True)
        if status != 200:
            return self._json(status, "Snapshot rejected")
        if self.headers.get_content_type() != "application/json":
            return self._json(415, "JSON required")
        sizes = self.headers.get_all("Content-Length", [])
        if "Transfer-Encoding" in self.headers or len(sizes) != 1 or not re.fullmatch(r"[0-9]{1,9}", sizes[0]):
            return self._json(400, "Invalid request")
        length = int(sizes[0])
        if length > MAX_BODY:
            return self._json(413, "Request too large")
        body = self.rfile.read(length)
        if len(body) != length:
            return self._json(400, "Invalid request")
        status = self.server.broker.ingest(body)
        self._json(status, "OK" if status == 200 else "Snapshot rejected")

    def _unsupported(self) -> None:
        self._json(405, "Method not allowed")

    do_PUT = do_PATCH = do_DELETE = do_OPTIONS = _unsupported


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true", help="Enable the authorized data service")
    parser.add_argument("--history-db", help="Optional SQLite file for --live daily bars")
    parser.add_argument("--market-db", help="Optional read-only local Financial-API marketdb")
    parser.add_argument("--port", type=int, default=PORT)
    parser.add_argument("--broker", choices=("off", "demo", "emquant"), default="off",
                        help="Optional read-only account view (off by default)")
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("Invalid port")
    if args.history_db is not None and not args.live:
        parser.error("--history-db requires --live")
    if not (DIST / "index.html").is_file():
        parser.error("Build apps/web-react first")
    try:
        broker = Broker(args.broker, os.environ if args.broker == "emquant" else None)
        if args.history_db is not None and local_file(args.history_db).is_relative_to(DIST.resolve()):
            parser.error("Keep the history database outside the web folder")
        feed = Feed.configured(os.environ, args.history_db) if args.live else None
    except ValueError as exc:
        parser.error(str(exc))
    archive = None
    if args.market_db:
        try:
            from archive import Archive
            archive = Archive(args.market_db)
        except (ImportError, ValueError, OSError):
            parser.error("Archive unavailable. Check local marketdb and the optional DuckDB dependency")
    try:
        with DashboardServer(args.port, feed, archive=archive, broker=broker) as server:
            mode = "live" if feed else "archive" if archive else "demo"
            print(f"Local dashboard (market={mode}, broker={broker.mode}) "
                  f"http://{HOST}:{args.port}/", flush=True)
            server.serve_forever()
    except KeyboardInterrupt:
        pass
    except OSError:
        parser.error("Could not start local dashboard, check --port")
    finally:
        if archive:
            archive.close()


if __name__ == "__main__":
    main()
