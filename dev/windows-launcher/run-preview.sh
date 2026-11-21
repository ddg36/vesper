#!/usr/bin/env bash
# Independent preview. Never runs cargo, touches :7780 or reads dev's DB.
set -Eeuo pipefail
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd -P)"
RUNTIME="$ROOT/tmp/dev-runtime/windows-preview"
BIN="$RUNTIME/vesper"
UI="$RUNTIME/ui"
STATE="$ROOT/users/previews/windows"
DATA="$STATE/data"
PID_FILE="$STATE/preview.pid"
PORT="${VESPER_PREVIEW_PORT:-7781}"
ADDR="127.0.0.1:$PORT"

case "$PORT" in
  7780|1420|0|''|*[!0-9]*) echo "Invalid or reserved preview port $PORT" >&2; exit 2 ;;
esac
if (( PORT < 1024 || PORT > 65535 )); then
  echo "Preview port outside 1024..65535" >&2; exit 2
fi

owned_pid() {
  [[ -f "$PID_FILE" ]] || return 1
  local pid exe
  pid="$(cat "$PID_FILE")"
  [[ "$pid" =~ ^[0-9]+$ ]] || return 1
  [[ -d "/proc/$pid" ]] || return 1
  exe="$(readlink -f "/proc/$pid/exe" 2>/dev/null || true)"
  [[ "$exe" == "$(readlink -f "$BIN")" ]] || return 1
  echo "$pid"
}
health() { curl -fsS --max-time 2 "http://$ADDR/health" >/dev/null 2>&1; }
occupied() {
  if command -v ss >/dev/null 2>&1; then
    ss -H -ltn "( sport = :$PORT )" | grep -q .
  else
    # /dev/tcp can block indefinitely when WSL port forwarding is involved.
    timeout 2 bash -c 'echo >/dev/tcp/127.0.0.1/"$1"' _ "$PORT" >/dev/null 2>&1
  fi
}

case "${1:-start}" in
  check)
    if owned_pid >/dev/null && health; then echo "preview healthy on $ADDR"; exit 0; fi
    echo "preview not running on $ADDR"; exit 1 ;;
  stop)
    if pid="$(owned_pid)"; then
      kill -TERM "$pid"
      for _ in {1..25}; do kill -0 "$pid" 2>/dev/null || break; sleep 0.2; done
      rm -f "$PID_FILE"
      echo "Stopped preview PID $pid; dev :7780 untouched"
    else
      echo "No owned preview process. Nothing stopped."
    fi
    exit 0 ;;
  start)
    if pid="$(owned_pid)"; then
      if health; then echo "Preview already active on $ADDR (PID $pid)"; exit 0; fi
      echo "Preview PID $pid exists but is not healthy. Refusing duplicates." >&2
      exit 3
    fi
    if occupied; then
      echo "Port $PORT occupied by a different process. Refusing to use/stop it." >&2
      exit 3
    fi
    if [[ ! -x "$BIN" || ! -f "$UI/index.html" ]]; then
      echo "Preview snapshot missing. Build via dev/scripts/build-windows-preview.ps1." >&2
      exit 2
    fi
    mkdir -p "$DATA" "$STATE/pi-home" "$STATE/logs"
    export VESPER_ADDR="$ADDR"
    export VESPER_DATA_DIR="$DATA"
    export VESPER_UI_DIR="$UI"
    export VESPER_PI_EXTENSION="$RUNTIME/pi-extension/vesper-session-control.ts"
    export PI_CODING_AGENT_DIR="$STATE/pi-home"
    nohup setsid "$BIN" >"$STATE/logs/backend.log" 2>&1 </dev/null &
    pid=$!
    echo "$pid" >"$PID_FILE"
    for _ in {1..50}; do
      if health && owned_pid >/dev/null; then
        echo "Isolated preview ready on $ADDR (PID $pid). Dev :7780 untouched."
        exit 0
      fi
      if ! kill -0 "$pid" 2>/dev/null; then
        echo "Preview backend exited; see $STATE/logs/backend.log" >&2
        tail -25 "$STATE/logs/backend.log" >&2 || true
        rm -f "$PID_FILE"
        exit 1
      fi
      sleep 0.2
    done
    echo "Preview backend did not become healthy; see $STATE/logs/backend.log" >&2
    exit 1 ;;
  *) echo "Usage: $0 [start|check|stop]" >&2; exit 2 ;;
esac
