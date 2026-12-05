"""Static server for the SOG console.

Identical to `python -m http.server` except every response carries
`Cache-Control: no-store`. Without it, Chrome caches ES modules hard
enough that editing a .js file and reloading still runs the old code —
which turns "edit and refresh" into "edit, refresh, wonder why nothing
changed, hard-reload". The whole point of this console is that the data
file and the source are live-editable, so caching is the wrong default.

    python serve.py [port]
"""

import functools
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DEFAULT_PORT = 5180


class NoStoreHandler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store, must-revalidate")
        self.send_header("Pragma", "no-cache")
        super().end_headers()

    def log_message(self, fmt, *args):
        # One line per request is noise for a page that polls every 4s.
        if "304" in (args[1] if len(args) > 1 else ""):
            return
        super().log_message(fmt, *args)


def main() -> int:
    port = int(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_PORT
    handler = functools.partial(NoStoreHandler, directory=str(ROOT))
    with ThreadingHTTPServer(("127.0.0.1", port), handler) as httpd:
        print(f"SOLDIER OF GOD -- console on http://127.0.0.1:{port}/")
        print(f"root: {ROOT}")
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\nstopped")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
