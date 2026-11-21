#!/usr/bin/env bash
set -euo pipefail
root="${1:?Usage: verify-native.sh jniLibs-directory}"
command -v readelf >/dev/null || { echo 'readelf is required to validate Android binaries' >&2; exit 1; }
found=0
for abi in arm64-v8a x86_64; do
  binary="$root/$abi/libvesper.so"
  [[ -f "$binary" ]] || continue
  found=1
  machine=$(LC_ALL=C readelf -h "$binary" | awk -F: '/Machine:/ {gsub(/^[[:space:]]+/, "", $2); print $2}')
  type=$(LC_ALL=C readelf -h "$binary" | awk -F: '/Type:/ {gsub(/^[[:space:]]+/, "", $2); print $2}')
  case "$abi:$machine" in
    'arm64-v8a:AArch64'|'x86_64:Advanced Micro Devices X86-64') ;;
    *) echo "Invalid Android ELF ABI: $binary ($machine)" >&2; exit 1;;
  esac
  [[ "$type" == DYN* ]] || { echo "Android binary must be PIE/ET_DYN: $binary ($type)" >&2; exit 1; }
  interpreter=$(LC_ALL=C readelf -l "$binary" | sed -n "s/.*Requesting program interpreter: \([^]]*\)].*/\1/p")
  [[ "$interpreter" == /system/bin/linker64 ]] || { echo "Not an Android dynamic executable: $binary (interpreter: $interpreter)" >&2; exit 1; }
  echo "Android ELF verified: $abi"
done
[[ "$found" == 1 ]] || { echo "No Android backend executable found under $root" >&2; exit 1; }
