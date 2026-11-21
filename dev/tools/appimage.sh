#!/bin/bash
# Vesper's AppImage from the current tree: the backend (release, LTO,
# stripped), the built UI, Pi's extension and packaging/ (AppRun, desktop
# entry, icon), squashed behind the AppImage type-2 runtime. The version is
# crate/Cargo.toml's. Output: <vesper>/Vesper-<version>-x86_64.AppImage.
# Guide: dev/APPIMAGE.md.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
VERSION=$(sed -n 's/^version = "\(.*\)"/\1/p' "$ROOT/app/crate/Cargo.toml" | head -1)
BUILD=$ROOT/tmp/build/appimage
OUT=$ROOT/Vesper-$VERSION-x86_64.AppImage
RUNTIME=${APPIMAGE_RUNTIME:-$BUILD/runtime-x86_64}
mkdir -p "$BUILD"

# The runtime: taken once from an existing Vesper AppImage, else fetched.
if [ ! -s "$RUNTIME" ]; then
  previous=$(ls -t "$ROOT"/Vesper*.AppImage 2>/dev/null | head -1 || true)
  if [ -n "$previous" ] && offset=$("$previous" --appimage-offset 2>/dev/null); then
    head -c "$offset" "$previous" > "$RUNTIME"
  else
    curl -fL -o "$RUNTIME" https://github.com/AppImage/type2-runtime/releases/download/continuous/runtime-x86_64
  fi
fi

(cd "$ROOT/app/crate" && CARGO_PROFILE_RELEASE_LTO=fat CARGO_PROFILE_RELEASE_CODEGEN_UNITS=1 CARGO_PROFILE_RELEASE_STRIP=symbols \
  cargo build --release --target-dir "${CARGO_TARGET_DIR:-$ROOT/tmp/build/rust}")
(cd "$ROOT/dev" && npx vite build --config ./vite.config.ts --outDir "$BUILD/dist" --emptyOutDir)

APPDIR=$BUILD/Vesper.AppDir
rm -rf "$APPDIR"
mkdir -p "$APPDIR/usr/bin" "$APPDIR/usr/share/vesper/pi-extension"
cp "${CARGO_TARGET_DIR:-$ROOT/tmp/build/rust}/release/vesper" "$APPDIR/usr/bin/"
cp -r "$BUILD/dist" "$APPDIR/usr/share/vesper/dist"
find "$ROOT/app/pi-extension" -maxdepth 1 -name '*.ts' ! -name '*.test.ts' -exec cp {} "$APPDIR/usr/share/vesper/pi-extension/" \;
cp "$ROOT/dev/packaging/window.py" "$APPDIR/usr/share/vesper/"
cp "$ROOT/dev/packaging/AppRun" "$ROOT/dev/packaging/vesper.png" "$APPDIR/"
{ cat "$ROOT/dev/packaging/vesper.desktop"; echo "X-AppImage-Version=$VERSION"; } > "$APPDIR/vesper.desktop"
chmod +x "$APPDIR/AppRun"
ln -s vesper.png "$APPDIR/.DirIcon"

mksquashfs "$APPDIR" "$BUILD/vesper.squashfs" -all-root -noappend -comp zstd -Xcompression-level 19 -quiet
cat "$RUNTIME" "$BUILD/vesper.squashfs" > "$OUT.tmp"
chmod +x "$OUT.tmp"
mv "$OUT.tmp" "$OUT"
echo "$OUT ($(du -h "$OUT" | cut -f1))"
