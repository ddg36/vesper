#!/bin/bash
# Vesper git dashboard - estado rápido
set -e
ROOT=$(cd "$(dirname "$0")/../../.." && pwd)
cd "$ROOT"
C_RESET="\033[0m"
C_BOLD="\033[1m"
C_GREEN="\033[32m"
C_YELLOW="\033[33m"
C_RED="\033[31m"
C_CYAN="\033[36m"
C_DIM="\033[2m"

clear
 echo -e "${C_BOLD}╔════════════════════════════════════════════╗${C_RESET}"
 echo -e "${C_BOLD}║  VESPER - Git Dashboard                    ║${C_RESET}"
 echo -e "${C_BOLD}╚════════════════════════════════════════════╝${C_RESET}"
 echo ""
 echo -e "${C_CYAN}📍 Repo:${C_RESET} $ROOT"
 echo -e "${C_CYAN}📦 Version (Cargo.toml):${C_RESET} $(sed -n 's/^version = "\(.*\)"/\1/p' crate/Cargo.toml | head -1)"
 echo ""
 echo -e "${C_BOLD}── Branch ──${C_RESET}"
 git status --short --branch | head -n 1
 git log --oneline -5 --decorate --graph
 echo ""
 echo -e "${C_BOLD}── Cambios sin commit (${C_YELLOW}M modificados, ?? nuevos${C_RESET}${C_BOLD}) ──${C_RESET}"
 git status --short | head -n 60
 COUNT_M=$(git status --short | grep "^ M" | wc -l)
 COUNT_U=$(git status --short | grep "^??" | wc -l)
 echo -e "${C_DIM}$COUNT_M modificados, $COUNT_U sin trackear${C_RESET}"
 echo ""
 echo -e "${C_BOLD}── Que falta / TODO real (fuera de node_modules) ──${C_RESET}"
 grep -R -n --exclude-dir=node_modules --exclude-dir=target --exclude-dir=.git "TODO\|FIXME\|WIP\|porting phase" crate/ dev/*.md docs/ ui/src/ 2>/dev/null | head -n 80 || echo "No TODOs en código propio"
 echo ""
 echo -e "${C_BOLD}── Diff stat ──${C_RESET}"
 git diff --stat | tail -n 20
 echo ""
 echo -e "${C_BOLD}── Último AppImage ──${C_RESET}"
 ls -lh Vesper*.AppImage 2>/dev/null | tail -n 3 || echo "No hay AppImage built"
 echo ""
 echo -e "${C_BOLD}── Comandos útiles ──${C_RESET}"
 echo "  make appimage                              # build AppImage"
 echo "  python3 dev/scripts/create-appimage/build.py --run # build & run"
 echo "  git add -A && git commit -m 'msg'         # commitear"
 echo "  git push                                 # push (ahead 1 ahora)"
 echo ""
 read -p "Presiona Enter para cerrar..."
