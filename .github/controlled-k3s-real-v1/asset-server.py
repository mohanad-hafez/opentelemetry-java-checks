"""Serve only three immutable public guest assets. Never serve the private root."""
import http.server
import pathlib
import sys

ROOT = pathlib.Path(sys.argv[1]).resolve(strict=True)
ALLOWED = {"/assets/k3s": "k3s", "/assets/k3s-images.tar.gz": "k3s-images.tar.gz", "/assets/tailscale.tgz": "tailscale.tgz"}


class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        name = ALLOWED.get(self.path)
        if name is None:
            self.send_error(404)
            return
        target = ROOT / name
        if target.is_symlink() or target.resolve(strict=True).parent != ROOT:
            self.send_error(403)
            return
        self.send_response(200)
        self.send_header("Content-Length", str(target.stat().st_size))
        self.end_headers()
        with target.open("rb") as source:
            while chunk := source.read(1024 * 1024):
                self.wfile.write(chunk)

    def log_message(self, fmt, *args):
        pass


http.server.ThreadingHTTPServer(("0.0.0.0", 80), Handler).serve_forever()
