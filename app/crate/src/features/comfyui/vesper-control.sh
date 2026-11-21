#!/usr/bin/env bash
# Controlled ComfyUI lifecycle actions for Vesper's configured LAN connection.
# Invoked via authenticated SSH; a start request must never stop an active job.
set -euo pipefail

action="${1:-}"
[[ "$action" == start || "$action" == restart || "$action" == shutdown ]] || {
  echo "Unsupported control action" >&2
  exit 2
}

main=/home/deml/models/comfyui
launcher="$main/start_comfy.sh"
pidfile=/tmp/vesper-comfy-launch.pid
[[ -f "$launcher" ]] || { echo "ComfyUI launch script is missing" >&2; exit 3; }

# Serialize lifecycle actions across browser tabs and API clients.
exec 9>/tmp/vesper-comfy-control.lock
flock -w 12 9 || { echo "ComfyUI is already being controlled" >&2; exit 5; }

running_pids() {
  pgrep -f '^/home/deml/models/comfyui/.venv/bin/python main.py --listen 0.0.0.0 --port 8188' || true
}

launcher_pending() {
  [[ -s "$pidfile" ]] || return 1
  local pid command
  pid=$(cat "$pidfile")
  [[ "$pid" =~ ^[0-9]+$ ]] || return 1
  command=$(ps -p "$pid" -o args= 2>/dev/null || true)
  [[ "$command" == *start_comfy.sh* ]]
}

start_comfy() {
  if [[ -n "$(running_pids)" ]]; then
    echo "ALREADY_RUNNING"
    return 0
  fi
  if launcher_pending; then
    echo "START_ALREADY_IN_PROGRESS"
    return 0
  fi
  cd "$main"
  # Close the flock descriptor in the child so later operations can use it.
  nohup env COMFY_PROFILE=stable bash "$launcher" \
    > /tmp/vesper-comfy-control.log 2>&1 < /dev/null 9>&- &
  local pid=$!
  printf '%s\n' "$pid" > "$pidfile"
  sleep 0.25
  if ! kill -0 "$pid" 2>/dev/null && [[ -z "$(running_pids)" ]]; then
    echo "ComfyUI launcher exited immediately; check /tmp/vesper-comfy-control.log" >&2
    exit 6
  fi
  echo "START_LAUNCHED"
}

stop_comfy() {
  local pids
  pids=$(running_pids)
  if [[ -n "$pids" ]]; then
    while read -r pid; do
      [[ -n "$pid" ]] && kill -TERM "$pid"
    done <<< "$pids"
  fi
  for _ in {1..35}; do
    [[ -z "$(running_pids)" ]] && break
    sleep 0.4
  done
  if [[ -n "$(running_pids)" ]]; then
    echo "ComfyUI failed to stop" >&2
    exit 4
  fi
  if launcher_pending; then
    local pid
    pid=$(cat "$pidfile")
    kill -TERM "$pid" 2>/dev/null || true
  fi
  rm -f "$pidfile"
}

case "$action" in
  start)
    start_comfy
    ;;
  restart)
    stop_comfy
    start_comfy
    ;;
  shutdown)
    stop_comfy
    echo "COMFYUI_SHUTDOWN"
    ;;
esac
