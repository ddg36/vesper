#!/usr/bin/env bash
# Entrada única del backend desde Windows/WSL. No depende del cwd heredado,
# de perfiles interactivos ni de la ruta particular de una cuenta.
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
ROOT="$(cd -- "$SCRIPT_DIR/.." && pwd -P)"
CARGO_HOME="${CARGO_HOME:-$HOME/.cargo}"
export CARGO_HOME
export PATH="$CARGO_HOME/bin:$PATH"

if ! command -v cargo >/dev/null 2>&1; then
  printf 'ERROR: cargo no está disponible en Debian WSL. PATH=%s\n' "$PATH" >&2
  exit 127
fi
if [[ ! -f "$ROOT/app/crate/Cargo.toml" ]]; then
  printf 'ERROR: no se encontró %s/crate/Cargo.toml\n' "$ROOT" >&2
  exit 2
fi
if [[ "${1:-}" != "--check" && -f "$ROOT/tmp/dev-runtime/bluegreen/state.json" ]]; then
  printf 'ERROR: managed blue/green deployment exists. Refusing legacy cargo run on port 7780.\n' >&2
  exit 3
fi
if [[ "${1:-}" == "--check" ]]; then
  printf 'VESPER_BACKEND_CHECK_OK cargo=%s root=%s\n' "$(command -v cargo)" "$ROOT"
  cargo --version
  exit 0
fi

cd "$ROOT/app/crate"
mkdir -p "$ROOT/users/development/logs"
LOG="$ROOT/users/development/logs/backend.stdout.log"
STATUS="$ROOT/users/development/logs/backend-exit.status"
rm -f "$STATUS"
printf '[Vesper] Debian backend: %s\n' "$PWD"
printf '[Vesper] cargo: %s\n' "$(command -v cargo)"
printf '[Vesper] output log: %s\n' "$LOG"

set +e
cargo run 2>&1 | tee "$LOG"
result=${PIPESTATUS[0]}
set -e
printf 'exit=%s\n' "$result" > "$STATUS"
if (( result != 0 )); then
  printf '[Vesper] ERROR: cargo run terminó con código %s. Revisa %s\n' "$result" "$LOG" >&2
fi
exit "$result"
