# Convenience targets. Packaging (.exe, AppImage, macOS app) is porting phase 8.
build:
	cargo build --release --manifest-path crate/Cargo.toml
	@echo "Binary: crate/target/release/vesper (vesper.exe on Windows)"

test:
	cargo test --manifest-path crate/Cargo.toml

dev:
	./dev/start.sh
