#!/usr/bin/env bash
set -Eeuo pipefail

error() {
  printf 'ERROR: %s\n' "$*" >&2
  exit 1
}

on_error() {
  local exit_code=$?
  printf '\nAurora no pudo iniciar (línea %s, código %s).\n' "${BASH_LINENO[0]:-?}" "$exit_code" >&2
  exit "$exit_code"
}
trap on_error ERR

command -v python3 >/dev/null 2>&1 || error "No se encontró python3 en PATH."

_prepend_path() {
  local directory="$1"
  [[ -d "$directory" ]] || return 1
  case ":${PATH:-}:" in
    *":$directory:"*) return 0 ;;
  esac
  export PATH="$directory${PATH:+:$PATH}"
}

_node_is_supported() {
  local runtime="$1" version major minor
  version="$("$runtime" --version 2>/dev/null)" || return 1
  version="${version#v}"
  IFS=. read -r major minor _ <<< "$version"
  [[ "$major" =~ ^[0-9]+$ && "$minor" =~ ^[0-9]+$ ]] || return 1
  (( major > 20 || (major == 20 && minor >= 10) ))
}

_activate_fnm() {
  local fnm_bin="" fnm_dir=""
  if [[ -n "${FNM_DIR:-}" && -x "$FNM_DIR/fnm" ]]; then
    fnm_bin="$FNM_DIR/fnm"
    fnm_dir="$FNM_DIR"
  elif [[ -x "$HOME/.local/share/fnm/fnm" ]]; then
    fnm_bin="$HOME/.local/share/fnm/fnm"
    fnm_dir="$HOME/.local/share/fnm"
  elif [[ -x "$HOME/.fnm/fnm" ]]; then
    fnm_bin="$HOME/.fnm/fnm"
    fnm_dir="$HOME/.fnm"
  elif command -v fnm >/dev/null 2>&1; then
    fnm_bin="$(command -v fnm)"
    fnm_dir="$(dirname "$fnm_bin")"
  fi
  [[ -n "$fnm_bin" ]] || return 1
  export FNM_DIR="$fnm_dir"
  _prepend_path "$fnm_dir" || true
  local env_output
  env_output="$("$fnm_bin" env --shell bash 2>/dev/null)" || return 1
  eval "$env_output"
  command -v node >/dev/null 2>&1
}

_activate_fnm_installations() {
  local base install_dir node_bin
  for base in "$HOME/.local/share/fnm/node-versions" "$HOME/.fnm/node-versions"; do
    [[ -d "$base" ]] || continue
    for install_dir in "$base"/*/installation; do
      [[ -d "$install_dir" ]] || continue
      node_bin="$install_dir/bin/node"
      if [[ -x "$node_bin" ]] && _node_is_supported "$node_bin" && [[ -x "$install_dir/bin/pi" ]]; then
        _prepend_path "$install_dir/bin"
        return 0
      fi
    done
  done
  return 1
}

_activate_node() {
  local candidate
  if _activate_fnm_installations; then
    return 0
  fi
  if _activate_fnm; then
    candidate="$(command -v node 2>/dev/null || true)"
    if [[ -n "$candidate" ]] && _node_is_supported "$candidate"; then
      return 0
    fi
  fi
  if [[ -s "$HOME/.nvm/nvm.sh" ]]; then
    # shellcheck disable=SC1091
    . "$HOME/.nvm/nvm.sh" --no-use 2>/dev/null || true
    candidate="$(command -v node 2>/dev/null || true)"
    if [[ -n "$candidate" ]] && _node_is_supported "$candidate"; then
      return 0
    fi
  fi
  if [[ -f "$HOME/.asdf/asdf.sh" ]]; then
    # shellcheck disable=SC1091
    . "$HOME/.asdf/asdf.sh" 2>/dev/null || true
    candidate="$(command -v node 2>/dev/null || true)"
    if [[ -n "$candidate" ]] && _node_is_supported "$candidate"; then
      return 0
    fi
  fi
  if [[ -d "$HOME/.volta/bin" ]]; then
    _prepend_path "$HOME/.volta/bin" || true
    candidate="$(command -v node 2>/dev/null || true)"
    if [[ -n "$candidate" ]] && _node_is_supported "$candidate"; then
      return 0
    fi
  fi
  candidate="$(command -v node 2>/dev/null || true)"
  if [[ -n "$candidate" ]] && _node_is_supported "$candidate"; then
    return 0
  fi
  candidate="$(command -v bun 2>/dev/null || true)"
  [[ -n "$candidate" ]] && return 0
  candidate="$(command -v nodejs 2>/dev/null || true)"
  if [[ -n "$candidate" ]]; then
    _prepend_path "$(dirname "$candidate")" || true
    candidate="$(command -v node 2>/dev/null || true)"
    [[ -n "$candidate" ]] && _node_is_supported "$candidate" && return 0
  fi
  return 1
}

_activate_pi() {
  local base install_dir pi_bin
  if command -v pi >/dev/null 2>&1; then
    return 0
  fi
  for base in "$HOME/.local/share/fnm/node-versions" "$HOME/.fnm/node-versions"; do
    [[ -d "$base" ]] || continue
    for install_dir in "$base"/*/installation; do
      [[ -d "$install_dir" ]] || continue
      pi_bin="$install_dir/bin/pi"
      if [[ -x "$pi_bin" ]]; then
        _prepend_path "$install_dir/bin"
        return 0
      fi
    done
  done
  return 1
}

if _activate_pi; then
  _PI_BIN="$(command -v pi 2>/dev/null || true)"
  printf '✓ Pi encontrado: %s\n' "$_PI_BIN"
else
  printf '⚠  Pi no encontrado en PATH ni en las instalaciones conocidas de fnm.\n'
  printf '   Las tools de Pi no estarán disponibles.\n\n'
fi

if _activate_node; then
  _NODE_BIN="$(command -v bun 2>/dev/null || command -v node 2>/dev/null || command -v nodejs 2>/dev/null)"
  printf '✓ Runtime encontrado: %s\n' "$_NODE_BIN"
else
  printf '⚠  Node.js compatible no encontrado en PATH.\n'
  printf '   Las tools de Pi no estarán disponibles.\n'
  printf '   Instalá Node.js 20.10 o superior desde https://nodejs.org y reiniciá.\n\n'
fi

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"

# Permite guardar el script tanto en la raíz de Aurora como en aurora/scripts/.
if [[ -f "$SCRIPT_DIR/requirements.txt" && -d "$SCRIPT_DIR/src" ]]; then
  AURORA_DIR="$SCRIPT_DIR"
elif [[ -f "$SCRIPT_DIR/../requirements.txt" && -d "$SCRIPT_DIR/../src" ]]; then
  AURORA_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd -P)"
else
  error "No se encontró la raíz de Aurora. Coloca este archivo en aurora/start.sh o aurora/scripts/start.sh."
fi

REQUIREMENTS_FILE="$AURORA_DIR/requirements.txt"
MAIN_FILE="$AURORA_DIR/src/main.py"
VENV_DIR="${AURORA_VENV:-$AURORA_DIR/.venv-linux}"
VENV_PYTHON="$VENV_DIR/bin/python"
REQUIREMENTS_STAMP="$VENV_DIR/.requirements.sha256"
HOST="${AURORA_HOST:-127.0.0.1}"
PORT="${AURORA_PORT:-7779}"
RELOAD="${AURORA_RELOAD:-1}"
APP="${AURORA_APP:-main:app}"

[[ -f "$REQUIREMENTS_FILE" ]] || error "Falta $REQUIREMENTS_FILE"
[[ -f "$MAIN_FILE" ]] || error "Falta $MAIN_FILE; se esperaba que main:app estuviera dentro de src/main.py."
[[ "$PORT" =~ ^[0-9]+$ ]] && (( PORT >= 1 && PORT <= 65535 )) \
  || error "AURORA_PORT debe ser un número entre 1 y 65535."
[[ "$RELOAD" == "0" || "$RELOAD" == "1" ]] \
  || error "AURORA_RELOAD solo acepta 0 o 1."

cd -- "$AURORA_DIR"

if [[ ! -d "$VENV_DIR" ]]; then
  echo "Creando entorno virtual en: $VENV_DIR"
  python3 -m venv "$VENV_DIR"
elif [[ ! -x "$VENV_PYTHON" ]] || ! "$VENV_PYTHON" -m pip --version >/dev/null 2>&1; then
  echo "El entorno virtual está dañado. Recreando en: $VENV_DIR"
  rm -rf "$VENV_DIR"
  python3 -m venv "$VENV_DIR"
fi

hash_file() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print $1}'
  else
    cksum "$1" | awk '{print $1 ":" $2}'
  fi
}

CURRENT_REQUIREMENTS_HASH="$(hash_file "$REQUIREMENTS_FILE")"
INSTALLED_REQUIREMENTS_HASH=""
[[ -f "$REQUIREMENTS_STAMP" ]] && INSTALLED_REQUIREMENTS_HASH="$(<"$REQUIREMENTS_STAMP")"

if [[ "$CURRENT_REQUIREMENTS_HASH" != "$INSTALLED_REQUIREMENTS_HASH" ]]; then
  echo "Instalando o actualizando dependencias..."
  "$VENV_PYTHON" -m pip install --upgrade pip
  "$VENV_PYTHON" -m pip install -r "$REQUIREMENTS_FILE"
  printf '%s\n' "$CURRENT_REQUIREMENTS_HASH" > "$REQUIREMENTS_STAMP"
else
  echo "Dependencias verificadas; requirements.txt no cambió."
fi

"$VENV_PYTHON" -c 'import uvicorn' >/dev/null 2>&1 \
  || error "Uvicorn no está instalado en el entorno virtual. Revisa requirements.txt."

export PYTHONPATH="$AURORA_DIR/src${PYTHONPATH:+:$PYTHONPATH}"

UVICORN_ARGS=(
  --host "$HOST"
  --port "$PORT"
  # Sin esto, un reload (o Ctrl+C) espera a que terminen los requests en vuelo:
  # una llamada del relay al LLM de la nube puede tardar minutos y dejaba el
  # server sin aceptar conexiones todo ese rato. Con el tope, tras 10s el
  # worker se fuerza y arranca uno nuevo.
  --timeout-graceful-shutdown "${AURORA_GRACEFUL_TIMEOUT:-10}"
)

if [[ "$RELOAD" == "1" ]]; then
  UVICORN_ARGS+=(--reload --reload-dir "$AURORA_DIR/src")
fi

SERVER_URL="http://$HOST:$PORT/ui"
printf '\n'
printf '╔══════════════════════════════════════════════════════╗\n'
printf '║ %-52.52s ║\n' "Aurora Server"
printf '║ %-52.52s ║\n' "URL: $SERVER_URL"
printf '║ %-52.52s ║\n' "Proyecto: $(basename "$AURORA_DIR")"
printf '╚══════════════════════════════════════════════════════╝\n'
printf 'Pulsa Ctrl+C para detenerlo.\n\n'

# exec reemplaza el shell por Uvicorn: el proceso mostrado por el sistema sí será el servidor.
exec "$VENV_PYTHON" -m uvicorn "$APP" "${UVICORN_ARGS[@]}"
