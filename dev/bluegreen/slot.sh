#!/usr/bin/env bash
# Private release runner. No cargo, no :7780, no kill of unknown PIDs.
set -Eeuo pipefail
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd -P)"
RT="$ROOT/tmp/dev-runtime/bluegreen"
A="${1:-}" ID="${2:-}" PORT="${3:-}" MODE="${4:-production}"
[[ "$ID" =~ ^[a-zA-Z0-9_-]{1,80}$ && "$PORT" =~ ^[0-9]{4,5}$ ]] || exit 2
(( PORT>=1024 && PORT<=65535 )) && [[ "$PORT" != 7780 && "$PORT" != 1420 && "$PORT" != 7781 ]] || exit 2
[[ "$MODE" == production || "$MODE" == sandbox ]] || exit 2
BIN="$RT/releases/$ID/vesper"
PID="$RT/pids/$ID-$MODE.pid"
LOG="$RT/logs/$ID-$MODE.log"
if [[ "$MODE" == sandbox ]]; then DATA="$RT/validation/$ID/data"; ROLE="$RT/validation/$ID/active.txt"; else DATA="$ROOT/users"; ROLE="$RT/active.txt"; fi
health() { curl -fsS --max-time 2 "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; }
owned() {
 [[ -f "$PID" ]] || return 1
 local p="$(cat "$PID")"
 [[ "$p" =~ ^[0-9]+$ && -d "/proc/$p" ]] || return 1
 [[ "$(readlink -f "/proc/$p/exe" 2>/dev/null || true)" == "$(readlink -f "$BIN")" ]] || return 1
 echo "$p"
}
case "$A" in
 check) owned >/dev/null && health ;;
 stop)
  if p="$(owned)"; then kill -TERM "$p"; for _ in {1..40}; do owned >/dev/null || break; sleep .25; done
    owned >/dev/null && { echo "Still stopping; never SIGKILL" >&2; exit 3; }
  fi
  rm -f "$PID" ;;
 start)
  if p="$(owned)"; then health && exit 0; echo "Owned process still exists; refusing duplicate" >&2; exit 3; fi
  if command -v ss >/dev/null && ss -H -ltn "( sport = :$PORT )" | grep -q .; then echo "Port occupied" >&2; exit 3; fi
  [[ -x "$BIN" && -f "$RT/releases/$ID/ui/index.html" && -f "$RT/releases/$ID/pi-extension/vesper-session-control.ts" ]] || exit 2
  [[ "$MODE" == sandbox || -f "$ROLE" ]] || exit 2
  mkdir -p "$DATA" "$RT/logs" "$RT/pids"
  if [[ "$MODE" == sandbox ]]; then
    mkdir -p "$RT/validation/$ID/pi-home"; printf '%s\n' "$ID" > "$ROLE"
    export PI_CODING_AGENT_DIR="$RT/validation/$ID/pi-home"
  fi
  export VESPER_ADDR="127.0.0.1:$PORT" VESPER_DATA_DIR="$DATA"
  export VESPER_UI_DIR="$RT/releases/$ID/ui" VESPER_PI_EXTENSION="$RT/releases/$ID/pi-extension/vesper-session-control.ts"
  export VESPER_DEPLOY_ROLE_FILE="$ROLE" VESPER_DEPLOY_RELEASE="$ID"
  cd "$ROOT/app/crate"
  nohup setsid "$BIN" >"$LOG" 2>&1 </dev/null & p=$!
  echo "$p" > "$PID"
  for _ in {1..80}; do
    if health && owned >/dev/null; then echo "Healthy $ID on $PORT ($MODE)"; exit 0; fi
    if ! kill -0 "$p" 2>/dev/null; then echo "Failed: $LOG" >&2; tail -15 "$LOG" >&2; rm -f "$PID"; exit 1; fi
    sleep .25
  done
  if owned >/dev/null; then kill -TERM "$p"; fi
  echo "Health timeout: $LOG" >&2; exit 1 ;;
 *) echo "Usage: slot.sh start|check|stop id port [production|sandbox]" >&2; exit 2 ;;
esac
