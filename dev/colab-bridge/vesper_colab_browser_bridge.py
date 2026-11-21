#!/usr/bin/env python3
"""Loopback-only OpenAI-compatible gateway to Qwen in a live Colab notebook.

Uses the already authenticated Colab browser output iframe via Chrome CDP
(local 127.0.0.1:9222), NOT a public relay, remote proxy or exposed Colab port.

Notebook prerequisite: run the Vesper callback cell that registers
google.colab.output.register_callback('vesper.bridge.infer', ...), returning
an IPython.display.HTML element with a <span class="vesper-json">BASE64</span>.

Usage: python vesper_colab_browser_bridge.py [--port 18117]
WSL Pi endpoint (mirrored localhost): http://127.0.0.1:18117/v1
"""
import argparse
import base64
import concurrent.futures
import json
import logging
import re
import socket
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import websocket

MODEL = "/content/models/Qwen3.8-27B-UD-Q4_K_M.gguf"
CDP = "http://127.0.0.1:9222/json/list"
AUTH = "vesper-colab-loopback"
HEADERS = {
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "http://127.0.0.1",
}
cached_frame = None
frame_lock = threading.Lock()


def cdp_eval(target, expression, *, timeout=25):
    ws = websocket.create_connection(
        target["webSocketDebuggerUrl"], timeout=timeout, suppress_origin=True
    )
    try:
        ws.send(json.dumps({
            "id": 1, "method": "Runtime.evaluate",
            "params": {
                "expression": expression, "returnByValue": True, "awaitPromise": True,
            },
        }))
        while True:
            d = json.loads(ws.recv())
            if d.get("id") == 1:
                result = d.get("result", {})
                if "exceptionDetails" in result:
                    raise RuntimeError("Colab script exception: " + str(result["exceptionDetails"].get("text")))
                obj = result.get("result", {})
                if obj.get("subtype") == "error":
                    raise RuntimeError(str(obj.get("description")))
                return obj.get("value")
    finally:
        ws.close()


def target_list():
    with urllib.request.urlopen(CDP, timeout=5) as r:
        return json.load(r)


def find_bridge_frame():
    global cached_frame
    with frame_lock:
        targets = target_list()
        if cached_frame:
            matched = next((x for x in targets if x.get("id") == cached_frame), None)
            if matched:
                try:
                    if cdp_eval(matched, "window.__vesperInferenceProof?.ok===true", timeout=3):
                        return matched
                except Exception:
                    pass
        targets = [
            x for x in targets
            if x.get("type") == "iframe" and "colab.googleusercontent.com/outputframe" in x.get("url", "")
        ]
        # Keep probes bounded; a broken Colab tab must not make /health hang indefinitely.
        def inspect(x):
            try:
                return x if cdp_eval(x, "window.__vesperInferenceProof?.ok===true", timeout=3) else None
            except Exception:
                return None
        with concurrent.futures.ThreadPoolExecutor(max_workers=12) as pool:
            for found in pool.map(inspect, targets):
                if found:
                    cached_frame = found["id"]
                    return found
        cached_frame = None
        raise ConnectionError("No active authenticated Colab callback iframe. Run the Colab bridge cell.")


def kernel_ready(frame):
    try:
        result = cdp_eval(frame, """(async()=>{try {
          let r=await google.colab.kernel.invokeFunction('vesper.bridge.ping',[7],{});
          return r?.status==='ok'
        } catch(e) { return false }})()""", timeout=12)
        return result is True
    except Exception:
        return False


def infer(request):
    frame = find_bridge_frame()
    if not kernel_ready(frame):
        raise ConnectionError("The Colab kernel is disconnected or restarting")
    payload = {
        "messages": request.get("messages", []),
        "tools": request.get("tools"),
        "tool_choice": request.get("tool_choice"),
        "max_tokens": request.get("max_tokens", 384),
        "temperature": request.get("temperature", 0.6),
    }
    expression = (
        "(async()=>{let r=await google.colab.kernel.invokeFunction("
        "'vesper.bridge.infer',[" + json.dumps(payload, ensure_ascii=False) + "],{});"
        "if(r.status!=='ok')throw Error(JSON.stringify(r));"
        "return r.data['text/html']||''})()"
    )
    response = cdp_eval(frame, expression, timeout=285)
    match = re.search(r'<span class="vesper-json">([A-Za-z0-9+/=]+)</span>', response or "")
    if not match:
        raise ValueError("Colab did not return the expected JSON MIME payload")
    return json.loads(base64.b64decode(match.group(1)))


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "VesperColabLoopback/1"
    def log_message(self, fmt, *args):
        logging.info("%s %s", self.address_string(), fmt % args)

    def send_data(self, status, data, mime="application/json"):
        b = data if isinstance(data, bytes) else data.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(b)))
        for k, v in HEADERS.items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(b)

    def do_GET(self):
        if self.path in ("/health", "/v1/models", "/models"):
            try:
                frame = find_bridge_frame()
                if not kernel_ready(frame):
                    raise ConnectionError("The Colab kernel is not currently connected")
            except Exception as e:
                self.send_data(503, json.dumps({"error": "colab_offline", "detail": str(e)}))
                return
            if self.path == "/health":
                self.send_data(200, '{"status":"ok","backend":"colab-browser-bridge"}')
            else:
                self.send_data(200, json.dumps({
                    "object": "list", "data": [
                        {"id": MODEL, "object": "model", "owned_by": "colab"}
                    ],
                }))
            return
        self.send_data(404, '{"error":"not_found"}')

    def do_POST(self):
        if self.path not in ("/v1/chat/completions", "/chat/completions"):
            self.send_data(404, '{"error":"not_found"}')
            return
        if self.headers.get("Authorization", "") != f"Bearer {AUTH}":
            self.send_data(401, '{"error":"unauthorized"}')
            return
        try:
            size = int(self.headers.get("Content-Length", 0))
            if not 0 < size <= 3_000_000:
                raise ValueError("invalid body size")
            payload = json.loads(self.rfile.read(size))
            if not isinstance(payload.get("messages"), list):
                raise ValueError("messages must be a list")
            response = infer(payload)
            logging.info("Colab responded: %s, tokens=%s",
                         response.get("choices", [{}])[0].get("finish_reason"),
                         response.get("usage", {}).get("completion_tokens"))
            if payload.get("stream"):
                choice = response["choices"][0]
                message = choice.get("message", {})
                delta = {"role": "assistant"}
                for key in ("content", "reasoning_content", "tool_calls"):
                    if key in message:
                        delta[key] = message[key]
                common = {
                    "id": response.get("id", "vesper-colab"),
                    "object": "chat.completion.chunk",
                    "created": response.get("created", int(time.time())),
                    "model": response.get("model", MODEL),
                }
                chunks = [
                    {"choices": [{"index": 0, "delta": delta, "finish_reason": None}], **common},
                    {"choices": [{"index": 0, "delta": {}, "finish_reason": choice.get("finish_reason", "stop")}], **common},
                ]
                body = "".join("data: " + json.dumps(x, ensure_ascii=False) + "\n\n" for x in chunks) + "data: [DONE]\n\n"
                self.send_data(200, body, "text/event-stream")
            else:
                self.send_data(200, json.dumps(response, ensure_ascii=False))
        except Exception as e:
            logging.exception("Bridge request failed")
            try:
                self.send_data(502, json.dumps({"error": "colab_bridge_failed", "detail": str(e)[:220]}))
            except (BrokenPipeError, ConnectionResetError):
                pass


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=18117)
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    logging.info("Vesper Colab browser bridge listening on 127.0.0.1:%d", args.port)
    server.serve_forever(poll_interval=0.3)


if __name__ == "__main__":
    main()
