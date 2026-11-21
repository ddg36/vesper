#!/usr/bin/env bash
# Blindaje de Aurora: verifica que ningún .js del frontend ni de la extensión
# tenga un error de sintaxis (un solo archivo roto tira TODA la UI al bootear —
# ej. List.js), y corre la batería de tests .mjs de la extensión.
#
#   scripts/aurora-check.sh            # todo el árbol
#   scripts/aurora-check.sh --staged   # solo archivos .js en git stage (hook)
#   scripts/aurora-check.sh --syntax   # solo sintaxis, sin tests
set -u
cd "$(dirname "$0")/.."

MODE="${1:-full}"
RED=$'\e[31m'; GRN=$'\e[32m'; YEL=$'\e[33m'; NC=$'\e[0m'
syntax_fail=0
checked=0

check_one() {
  local f="$1"
  [ -f "$f" ] || return 0
  case "$f" in
    */vendor/*|*/node_modules/*|*.min.js) return 0 ;;
  esac
  checked=$((checked + 1))
  # --input-type=module: parser ESM estricto, IGUAL que el navegador. El
  # `node --check` por defecto es laxo y deja pasar cosas que el navegador
  # rechaza (fue exactamente el caso de List.js y su backtick de más).
  if ! err=$(node --input-type=module --check < "$f" 2>&1); then
    echo "${RED}SINTAXIS ROTA${NC} $f"
    echo "$err" | grep -vE '^\s+at |^Node\.js v' | sed 's/^/    /' | head -6
    syntax_fail=$((syntax_fail + 1))
  fi
}

if [ "$MODE" = "--staged" ]; then
  while IFS= read -r f; do check_one "$f"; done < <(
    git diff --cached --name-only --diff-filter=ACM -- '*.js'
  )
else
  while IFS= read -r f; do check_one "$f"; done < <(
    find ui extensions/aihub -name '*.js' -not -path '*/vendor/*' -not -path '*/node_modules/*'
  )
fi

echo "sintaxis: ${checked} archivos, ${syntax_fail} rotos"
if [ "$syntax_fail" -ne 0 ]; then
  echo "${RED}FALLO: hay .js con sintaxis inválida. NO commitear — rompe Aurora entera.${NC}"
  exit 1
fi

if [ "$MODE" = "--syntax" ] || [ "$MODE" = "--staged" ]; then
  echo "${GRN}sintaxis OK${NC}"
  exit 0
fi

echo "--- tests extensión (.mjs) ---"
test_fail=0
for t in extensions/aihub/tests/test-*.mjs; do
  [ -f "$t" ] || continue
  if ! out=$(node "$t" 2>&1); then
    echo "${YEL}FAIL${NC} $(basename "$t")"
    test_fail=$((test_fail + 1))
  fi
done
echo "tests: ${test_fail} fallando"
[ "$test_fail" -eq 0 ] && echo "${GRN}todo verde${NC}" || echo "${YEL}revisar fallos (algunos son pre-existentes / requieren navegador)${NC}"
exit 0
