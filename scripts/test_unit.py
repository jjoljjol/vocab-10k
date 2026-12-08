#!/usr/bin/env python3
"""Run the app-core unit tests (tests/unit.html) in headless Chromium."""
from __future__ import annotations

import functools
import http.server
import socketserver
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass


def main() -> int:
    handler = functools.partial(Quiet, directory=str(ROOT))
    httpd = Server(("127.0.0.1", 8766), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            page = browser.new_page()
            page.goto("http://127.0.0.1:8766/tests/unit.html")
            page.wait_for_function("window.__RESULTS__ !== undefined", timeout=15000)
            res = page.evaluate("window.__RESULTS__")
            print(page.inner_text("#out"))
            browser.close()
    finally:
        httpd.shutdown()
        httpd.server_close()
    print(f"\n{res['passed']} passed, {res['failed']} failed")
    return 0 if res["failed"] == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
