# Convenience targets. Packaging (.exe, AppImage, macOS app) is porting phase 8.
build:
	cargo build --release --manifest-path app/crate/Cargo.toml
	@echo "Binary: tmp/build/rust/release/vesper (vesper.exe on Windows)"

CARGO ?= $(HOME)/.cargo/bin/cargo

test:
	$(CARGO) test --manifest-path app/crate/Cargo.toml

# The Rust tests in their own target dir (the running backend's is left alone): make test-rust T=nsfw
test-rust:
	cd app/crate && CARGO_TARGET_DIR=../../tmp/build/rust-tests $(CARGO) test $(T)

# What breaks the UI at runtime, and CSS classes leaking between modules.
check-code:
	node dev/check-code.mjs

check-ui:
	node dev/check-ui.mjs
	node dev/css-roots.mjs

# Docs nothing links to, and the tab table disagreeing with the repo.
check-docs:
	node dev/check-docs.mjs

dev:
	./dev/start.sh

appimage:
	./dev/tools/appimage.sh

# The portable Windows .exe (backend + window + UI inside). Needs PowerShell.
windows:
	powershell -NoProfile -ExecutionPolicy Bypass -File dev/tools/windows.ps1
