#!/bin/bash
# Development loop: Vite on :1420 (proxies /api to the backend) + cargo watch
# rebuilding the backend on :7780. Dev convenience only (bash).
set -e
ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT/dev"
if [ ! -d node_modules ]; then npm install; fi
npx vite --config ./vite.config.ts &
VITE_PID=$!
cd "$ROOT/app/crate"
# Only what the build reads: a restart ends every Pi (the backend's children),
# so a file Pi writes elsewhere in crate/ (icons, tauri.conf.json) must not
# restart it mid-turn.
cargo watch -w src -w Cargo.toml -w Cargo.lock -w migrations -x run &
CARGO_PID=$!
trap "kill $VITE_PID $CARGO_PID" EXIT
wait
