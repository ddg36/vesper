#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/android-sdk}}"
MODE="${1:-all}"
OUT="$ROOT/dev/mobile/android/app/src/main"
case "$MODE" in all|ui|backend|apk) ;; *) echo "Usage: mobile/build.sh [ui|backend|apk]" >&2; exit 2;; esac
build_ui() {
  mkdir -p "$ROOT/tmp/build/mobile" "$OUT/assets"
  (cd "$ROOT/dev" && ./node_modules/.bin/vite build --config vite.config.ts --outDir "$ROOT/tmp/build/mobile/ui" --emptyOutDir)
  python -c 'import pathlib,sys,zipfile; root=pathlib.Path(sys.argv[1]); out=sys.argv[2]; z=zipfile.ZipFile(out,"w",zipfile.ZIP_DEFLATED); [z.write(p,p.relative_to(root).as_posix()) for p in sorted(root.rglob("*")) if p.is_file()]; z.close()' "$ROOT/tmp/build/mobile/ui" "$OUT/assets/ui.zip"
}
build_backend() {
  command -v cargo >/dev/null || { echo 'Rust toolchain required' >&2; exit 1; }
  NDK="$SDK/ndk"
  if [[ ! -d "$NDK" ]]; then echo "Android NDK missing: $NDK" >&2; exit 1; fi
  NDK_VERSION="$(find "$NDK" -mindepth 1 -maxdepth 1 -type d | sort -V | tail -1)"
  TOOLCHAIN="$NDK_VERSION/toolchains/llvm/prebuilt/linux-x86_64/bin"
  [[ -x "$TOOLCHAIN/clang" ]] || { echo "NDK clang unavailable: $TOOLCHAIN" >&2; exit 1; }
  for pair in 'aarch64-linux-android arm64-v8a aarch64-linux-android35-clang' 'x86_64-linux-android x86_64 x86_64-linux-android35-clang'; do
    read -r target abi compiler <<< "$pair"
    if [[ -n "${ONLY_ABI:-}" && "$ONLY_ABI" != "$abi" ]]; then continue; fi
    linker_var="CARGO_TARGET_${target^^}_LINKER"
    linker_var="${linker_var//-/_}"
    export "${linker_var}=$TOOLCHAIN/$compiler"
    export CC="$TOOLCHAIN/$compiler"
    export AR="$TOOLCHAIN/llvm-ar"
    (cd "$ROOT/app/crate" && cargo build --release --target "$target")
    mkdir -p "$OUT/jniLibs/$abi"
    cp "$ROOT/app/crate/target/$target/release/vesper" "$OUT/jniLibs/$abi/libvesper.so"
    bash "$ROOT/dev/mobile/verify-native.sh" "$OUT/jniLibs"
  done
}
build_apk() {
  [[ -f "$OUT/assets/ui.zip" ]] || { echo 'Missing UI bundle; run mobile/build.sh ui' >&2; exit 1; }
  [[ -d "$OUT/jniLibs" ]] || { echo 'Missing Android Rust binaries; run mobile/build.sh backend' >&2; exit 1; }
  bash "$ROOT/dev/mobile/verify-native.sh" "$OUT/jniLibs"
  command -v java >/dev/null || { echo 'Java JDK required for APK build' >&2; exit 1; }
  [[ -d "$SDK/platforms/android-35" ]] || { echo "Android SDK platform 35 missing: $SDK" >&2; exit 1; }
  (cd "$ROOT/dev/mobile/android" && ./gradlew --no-daemon assembleDebug)
}
case "$MODE" in
 all) build_ui; build_backend; build_apk;;
 ui) build_ui;;
 backend) build_backend;;
 apk) build_apk;;
esac
