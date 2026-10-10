"""A tiny OpenAI-compatible server standing in for a real model during the e2e run."""

import json
from http.server import BaseHTTPRequestHandler, HTTPServer

ANSWER = {
    "summary": "The instance on port 9044 stopped answering health checks after the latest release; "
    "restarting did not help, which points at the release itself.",
    "likely_causes": [
        {
            "cause": "The newest release fails during start-up",
            "confidence": "high",
            "evidence": "Two restart attempts failed and the previous release was healthy.",
        }
    ],
    "recommended_actions": [
        {"action": "rollback", "reason": "Return to the last release that built and served."},
        {"action": "investigate", "reason": "Read the application error log for the start-up error."},
    ],
}


class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        length = int(self.headers.get("content-length", 0))
        body = json.loads(self.rfile.read(length) or b"{}")
        reply = {
            "choices": [{"message": {"content": json.dumps(ANSWER)}}],
            "usage": {"prompt_tokens": 800, "completion_tokens": 120},
        }
        data = json.dumps(reply).encode()
        self.send_response(200)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass


HTTPServer(("127.0.0.1", 8031), Handler).serve_forever()
