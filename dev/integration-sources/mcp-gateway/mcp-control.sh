#!/usr/bin/env bash
# Controls only the app-base MCP gateway and tunnel; never pkill by name.
set -Eeuo pipefail
DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
cd "$DIR"
if [[ -f .env ]]; then set -a; source .env; set +a; fi
PY="$DIR/.venv/bin/python"
NG="/home/deml-lap/.local/bin/ngrok"
CF="/home/deml-lap/.local/bin/cloudflared"
mkdir -p .run
owned() {
  local kind="$1" p cmd
  local pattern
  case "$kind" in server) pattern=server_mcp.py;; ngrok) pattern='ngrok http 8000';; cloudflared) pattern=cloudflared;; esac
  while read -r p; do
    [[ "$p" =~ ^[0-9]+$ && -r "/proc/$p/cmdline" ]] || continue
    cmd="$(tr '\0' ' ' <"/proc/$p/cmdline")"
    case "$kind" in
      server) [[ "$cmd" == "$PY -u $DIR/server_mcp.py "* ]] && { echo "$p"; return 0; };;
      ngrok) [[ "$cmd" == "$NG http 8000 --url="* ]] && { echo "$p"; return 0; };;
      cloudflared)
        if [[ -r "$DIR/.run/tunnel.pid" && "$(cat "$DIR/.run/tunnel.pid")" == "$p" && "$cmd" == "$CF tunnel "* ]]; then echo "$p"; return 0; fi
        [[ "$cmd" == "$CF tunnel --url http://127.0.0.1:8000 "* ]] && { echo "$p"; return 0; };;
    esac
  done < <(pgrep -f "$pattern" 2>/dev/null || true)
  return 1
}
health() { curl -fsS --max-time 3 http://127.0.0.1:8000/ >/dev/null; }
status() {
  local p
  if p="$(owned server)"; then
    if health; then echo "MCP: RUNNING (PID $p) http://127.0.0.1:8000"; else echo "MCP: UNHEALTHY (PID $p)"; fi
  else echo "MCP: STOPPED"; fi
  if p="$(owned ngrok)"; then
    echo "Tunnel: NGROK RUNNING (PID $p)"
    [[ -z "${NGROK_DOMAIN:-}" ]] || echo "Public MCP: https://$NGROK_DOMAIN/mcp"
  elif p="$(owned cloudflared)"; then
    echo "Tunnel: CLOUDFLARED RUNNING (PID $p)"
    [[ -z "${CLOUDFLARE_DOMAIN:-}" ]] || echo "Public MCP: https://$CLOUDFLARE_DOMAIN/mcp"
  else echo "Tunnel: STOPPED"; fi
  echo "Logs: $DIR/mcp.log, ngrok.log, cloudflared.log"
}
stop_one() {
  local kind="$1" p i
  if ! p="$(owned "$kind")"; then echo "$kind: already stopped"; return; fi
  echo "Stopping owned $kind PID $p"
  kill -TERM "$p"
  for i in {1..30}; do
    if ! kill -0 "$p" 2>/dev/null; then return 0; fi
    if [[ -r "/proc/$p/stat" && "$(awk '{print $3}' "/proc/$p/stat")" == Z ]]; then return 0; fi
    sleep .2
  done
  echo "ERROR: $kind PID $p did not exit (no force-kill)" >&2
  return 1
}
start_server() {
  local p i
  if p="$(owned server)"; then
    health && { echo "MCP already running (PID $p)"; return 0; }
    echo "ERROR: existing MCP process unhealthy, inspect mcp.log" >&2; return 1
  fi
  [[ -x "$PY" && -f "$DIR/server_mcp.py" ]] || { echo "ERROR: missing server or venv" >&2; return 1; }
  if curl -sS --max-time 2 http://127.0.0.1:8000/ >/dev/null 2>&1; then
    echo "ERROR: :8000 occupied by an unmanaged server" >&2; return 1
  fi
  setsid "$PY" -u "$DIR/server_mcp.py" </dev/null >>"$DIR/mcp.log" 2>&1 &
  echo "$!" > .run/server.pid
  for i in {1..30}; do
    if health && owned server >/dev/null; then echo "MCP ready on port 8000"; return; fi
    sleep .5
  done
  echo "ERROR: gateway startup failed; inspect mcp.log" >&2
  return 1
}
start_tunnel() {
  local p i url
  if p="$(owned ngrok)"; then echo "Ngrok already running PID $p"; return; fi
  if p="$(owned cloudflared)"; then echo "Cloudflared already running PID $p"; return; fi
  if [[ -n "${NGROK_DOMAIN:-}" ]]; then
    [[ -x "$NG" ]] || { echo "ERROR: ngrok missing" >&2; return 1; }
    if [[ -n "${NGROK_AUTHTOKEN:-}" ]]; then "$NG" config add-authtoken "$NGROK_AUTHTOKEN" >/dev/null 2>&1; fi
    setsid "$NG" http 8000 --url="$NGROK_DOMAIN" </dev/null >>"$DIR/ngrok.log" 2>&1 &
    echo "$!" > .run/tunnel.pid
    sleep 2
    owned ngrok >/dev/null || { echo "ERROR: ngrok exited; see ngrok.log" >&2; return 1; }
    echo "Public MCP: https://$NGROK_DOMAIN/mcp"
  elif [[ -n "${CLOUDFLARE_TUNNEL_TOKEN:-}" ]]; then
    [[ -x "$CF" ]] || { echo "ERROR: cloudflared missing" >&2; return 1; }
    setsid "$CF" tunnel run --token "$CLOUDFLARE_TUNNEL_TOKEN" </dev/null >>"$DIR/cloudflared.log" 2>&1 &
    echo "$!" > .run/tunnel.pid
    sleep 2
    owned cloudflared >/dev/null || { echo "ERROR: tunnel exited; see cloudflared.log" >&2; return 1; }
    echo "Cloudflare named tunnel process started (check log for connectivity)"
  else
    [[ -x "$CF" ]] || { echo "ERROR: cloudflared missing" >&2; return 1; }
    setsid "$CF" tunnel --url http://127.0.0.1:8000 </dev/null >>"$DIR/cloudflared.log" 2>&1 &
    echo "$!" > .run/tunnel.pid
    for i in {1..30}; do
      url="$(grep -om1 -E 'https://[a-zA-Z0-9-]+\.trycloudflare\.com' "$DIR/cloudflared.log" || true)"
      [[ -z "$url" ]] || { echo "Temporary public MCP: $url/mcp"; return; }
      sleep 1
    done
    echo "WARNING: quick tunnel URL unavailable; check cloudflared.log" >&2
    return 1
  fi
}
case "${1:-status}" in
  status) status;;
  start) start_server; start_tunnel; status;;
  stop) stop_one ngrok; stop_one cloudflared; stop_one server; status;;
  restart) stop_one ngrok; stop_one cloudflared; stop_one server; start_server; start_tunnel; status;;
  logs) tail -n 70 "$DIR/mcp.log";;
  *) echo "Usage: ./start-mcp.sh {start|status|stop|restart|logs}" >&2; exit 2;;
esac
