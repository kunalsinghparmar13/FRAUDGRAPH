"""Run FRAUDGRAPH locally: serves ../frontend and routes /api/* to the Lambda handler.

    python3 backend/local_server.py   ->  http://localhost:8787
"""
import json
import os
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qsl, urlparse

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "src"))
import handler  # noqa: E402

FRONTEND = os.path.join(HERE, "..", "frontend")


class H(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=FRONTEND, **kw)

    def _api(self, method):
        u = urlparse(self.path)
        n = int(self.headers.get("Content-Length") or 0)
        ev = {"rawPath": u.path, "queryStringParameters": dict(parse_qsl(u.query)),
              "requestContext": {"http": {"method": method}},
              "body": self.rfile.read(n).decode() if n else None}
        r = handler.handler(ev)
        self.send_response(r["statusCode"])
        for k, v in r["headers"].items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(r["body"].encode())

    def do_GET(self):
        if self.path.startswith("/api/"):
            return self._api("GET")
        return super().do_GET()

    def do_POST(self):
        return self._api("POST")

    def do_OPTIONS(self):
        return self._api("OPTIONS")


if __name__ == "__main__":
    port = int(os.environ.get("PORT", 8787))
    print(f"FRAUDGRAPH local: http://localhost:{port}")
    ThreadingHTTPServer(("127.0.0.1", port), H).serve_forever()
