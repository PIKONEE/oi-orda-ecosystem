# -*- coding: utf-8 -*-
"""Dev-сервер content/ с теми же заголовками, что у оболочки (COOP/COEP → SharedArrayBuffer).

    python3 tools/serve.py [порт] [--plain]   → http://127.0.0.1:8765/
"""
import functools
import http.server
import os
import sys

ROOT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "..", "content")


class H(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map,
                      ".wasm": "application/wasm", ".js": "application/javascript", ".mjs": "application/javascript"}

    isolate = True

    def end_headers(self):
        if self.isolate:
            self.send_header("Cross-Origin-Opener-Policy", "same-origin")
            self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
            self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, *a):
        pass


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    H.isolate = "--plain" not in sys.argv     # --plain: как обычный хостинг (без SharedArrayBuffer)
    port = int(args[0]) if args else 8765
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", port), functools.partial(H, directory=os.path.abspath(ROOT)))
    print(f"http://127.0.0.1:{port}/")
    srv.serve_forever()
