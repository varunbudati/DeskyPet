"""Static file server for the check scripts: python -m http.server with a longer accept queue.

http.server's default queue holds 5 waiting connections. Headless Chrome opens some forty at once when a page
imports its modules, and on a busy PC the ones past the fifth are refused (net::ERR_CONNECTION_REFUSED), which
shows as "Failed to fetch dynamically imported module". It also names the script types itself: Python asks the
operating system, and a Windows machine with no registry entry for .mjs (a CI runner) answers text/plain, which Chrome
refuses for a module script. Usage: python tools/serve.py PORT   (serves the current
directory on 127.0.0.1; the check scripts run it from the repo root).
"""
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer


class QuietHandler(SimpleHTTPRequestHandler):
    def guess_type(self, path):
        if str(path).lower().endswith((".js", ".mjs")):
            return "text/javascript"
        return super().guess_type(path)

    def log_message(self, *args):
        pass


class Server(ThreadingHTTPServer):
    request_queue_size = 256
    daemon_threads = True

    def handle_error(self, request, client_address):
        pass  # a browser that goes away mid-response is not an error here


if __name__ == "__main__":
    Server(("127.0.0.1", int(sys.argv[1])), QuietHandler).serve_forever()
