"""Ephemeral demo and synthetic data servers scoped to a single test run."""

import json
import sys
import tempfile
from contextlib import ExitStack
from pathlib import Path
from threading import Thread

from server import DashboardServer
from broker import Broker


def serve(stack: ExitStack, archive=None) -> int:
    server = stack.enter_context(DashboardServer(0, None, archive=archive, broker=Broker("demo")))
    worker = Thread(target=server.serve_forever, daemon=True)
    worker.start()
    stack.callback(worker.join)
    stack.callback(server.shutdown)
    return server.server_port


with ExitStack() as stack:
    demo = serve(stack)
    fixture = None
    if "--fixture" in sys.argv:
        from archive import Archive
        from test_archive import create_fixture
        directory = stack.enter_context(tempfile.TemporaryDirectory())
        path = str(Path(directory) / "fixture.duckdb")
        create_fixture(path)
        source = Archive(path)
        stack.callback(source.close)
        fixture = serve(stack, source)
    print(json.dumps({"demo": demo, "fixture": fixture}), flush=True)
    sys.stdin.read()
