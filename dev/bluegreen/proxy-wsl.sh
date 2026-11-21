#!/usr/bin/env bash
# Owns only the dedicated WSL proxy process. The Windows WSL localhost bridge
# forwards 127.0.0.1:7780 to this listener, avoiding Windows port reservation.
set -Eeuo pipefail
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd -P)"
RT="$ROOT/tmp/dev-runtime/bluegreen"
SCRIPT="$ROOT/dev/bluegreen/proxy.mjs"
PID="$RT/proxy-wsl.pid"
LOG="$RT/proxy.log"
PORT="${VESPER_BG_PORT:-7780}"
owned() {
  [[ -f "$PID" ]] || return 1
  local p
  p="$(cat "$PID")"
  [[ "$p" =~ ^[0-9]+$ && -r "/proc/$p/cmdline" ]] || return 1
  [[ "$(tr '\0' ' ' </proc/"$p"/cmdline)" == *"$SCRIPT"* ]] || return 1
  echo "$p"
}
check() {
  owned >/dev/null && curl -fsS --max-time 3 "http://127.0.0.1:$PORT/__vesper/deploy/status" | grep -q '"active"'
}
case "${1:-}" in
  start)
    mkdir -p "$RT"
    if check; then exit 0; fi
    if owned >/dev/null; then echo 'Proxy process is alive but not healthy' >&2; exit 1; fi
    if command -v ss >/dev/null && ss -H -ltn "( sport = :$PORT )" | grep -q .; then echo 'Proxy port already occupied' >&2; exit 1; fi
    export VESPER_BG_STATE="$RT/state.json" VESPER_BG_PORT="$PORT"
    nohup setsid node "$SCRIPT" >>"$LOG" 2>&1 </dev/null & echo "$!" > "$PID"
    for i in {1..50}; do
      if check; then echo "Proxy ready on $PORT"; exit 0; fi
      sleep .2
    done
    echo 'Proxy did not become healthy' >&2
    exit 1 ;;
  check) check ;;
  stop)
    if p="$(owned)"; then kill -TERM "$p"; fi ;;
  *) echo 'Usage: proxy-wsl.sh start|check|stop' >&2; exit 2 ;;
esac
