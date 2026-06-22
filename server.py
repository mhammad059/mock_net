#!/usr/bin/env python3
"""
Local static server for the MET (Mock Entry Test) app.

The deployable site lives in docs/ and talks directly to Supabase (auth + per-user
logs), so there are no API endpoints here anymore — this just serves the static
files over http the same way GitHub Pages will, which is handy for local testing
(file:// can't reach Supabase auth / fetch the bank reliably).

Run:  python3 server.py   then open http://localhost:8000/

(Equivalent to:  python3 -m http.server -d docs 8000)
"""
import os
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "docs")
PORT = int(os.environ.get("PORT", "8000"))


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=ROOT, **k)

    def log_message(self, *a):  # quieter console
        pass


if __name__ == "__main__":
    print(f"MET static server -> http://localhost:{PORT}/  (serving docs/, Ctrl+C to stop)")
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
