#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
UNKERNEL_DIR="${UNKERNEL_SOURCE_DIR:-$ROOT_DIR/unkernel-source}"
CLI_DIR="${CLI_SOURCE_DIR:-$ROOT_DIR/cli-source}"
WORK_DIR="${RUNNER_TEMP:-$ROOT_DIR/.cache}/360os-guest-build"
APK_DIR="$WORK_DIR/cli-apks"
BASE_OUT="$WORK_DIR/base"
DISTRO_OUT="$WORK_DIR/distro"
BUILD_DIR="$WORK_DIR/build"
KERNEL_WASM="$ROOT_DIR/node_modules/unkernel/dist/unkernel.wasm"

for path in "$UNKERNEL_DIR/guest/distro/alpine/build.sh" "$CLI_DIR/360.sh" "$CLI_DIR/chat.py" "$CLI_DIR/LICENSE" "$KERNEL_WASM"; do
  if [[ ! -f "$path" ]]; then
    printf 'Required build input is missing: %s\n' "$path" >&2
    exit 1
  fi
done

command -v docker >/dev/null || { echo "Docker is required to fetch signed aarch64 Alpine packages." >&2; exit 1; }
command -v zig >/dev/null || { echo "Zig 0.16.0 is required to build the EROFS image." >&2; exit 1; }

mkdir -p "$APK_DIR" "$BASE_OUT" "$DISTRO_OUT" "$BUILD_DIR"
cp "$KERNEL_WASM" "$BASE_OUT/unkernel.wasm"

echo "Fetching the 360 CLI runtime packages for Alpine aarch64..."
docker run --rm \
  -v "$APK_DIR:/out" \
  alpine:3.24.4 \
  sh -euxc 'apk --arch aarch64 update && apk --arch aarch64 fetch --recursive --output /out bash curl python3'

echo "Preparing the pinned unkernel Alpine image builder..."
python3 - "$UNKERNEL_DIR/guest/distro/alpine/build.sh" <<'PY'
from pathlib import Path
import sys

build_file = Path(sys.argv[1])
source = build_file.read_text()

apk_marker = 'done <<< "$ALPINE_APKS"\n'
apk_addition = apk_marker + """  if [ -n "${KW_EXTRA_APK_DIR:-}" ]; then
    for package in "$KW_EXTRA_APK_DIR"/*.apk; do
      [ -f "$package" ] || continue
      cp -f "$package" "$stage/kw-apks/"
    done
  fi
"""
if source.count(apk_marker) != 1:
    raise SystemExit("Could not locate the pinned Alpine package staging point.")
source = source.replace(apk_marker, apk_addition, 1)

image_marker = 'distro_images alpine "$stage" "$ALPINE_TARBALL" "alpine-$ALPINE_VERSION" "${user_owner[@]}"\n'
image_addition = """# 360 CLI, copied into the guest image after the offline APK install.
if [ -n "${KW_360_CLI_DIR:-}" ]; then
  install -d "$stage/usr/share/360-cli/ui" "$stage/usr/bin"
  install -m 0755 "$KW_360_CLI_DIR/360.sh" "$stage/usr/share/360-cli/360.sh"
  install -m 0644 "$KW_360_CLI_DIR/chat.py" "$stage/usr/share/360-cli/chat.py"
  install -m 0644 "$KW_360_CLI_DIR/LICENSE" "$stage/usr/share/360-cli/LICENSE"
  install -m 0644 "$KW_360_CLI_DIR/README.md" "$stage/usr/share/360-cli/README.md"
  if [ -f "$KW_360_CLI_DIR/search.func" ]; then
    install -m 0644 "$KW_360_CLI_DIR/search.func" "$stage/usr/share/360-cli/search.func"
  fi
  if [ -f "$KW_360_CLI_DIR/ui/banner.txt" ]; then
    install -m 0644 "$KW_360_CLI_DIR/ui/banner.txt" "$stage/usr/share/360-cli/ui/banner.txt"
  fi
  cat > "$stage/usr/bin/360" <<'360CLI'
#!/usr/bin/env bash
exec /usr/share/360-cli/360.sh "$@"
360CLI
  chmod 0755 "$stage/usr/bin/360"
fi

""" + image_marker
if source.count(image_marker) != 1:
    raise SystemExit("Could not locate the final Alpine image creation point.")
source = source.replace(image_marker, image_addition, 1)
build_file.write_text(source)
PY

echo "Building Alpine with bash, curl, python3, sudo and the pinned 360 CLI..."
KW_BUILD="$BUILD_DIR" \
KW_BASE_OUT="$BASE_OUT" \
KW_DISTRO_OUT="$DISTRO_OUT" \
KW_DISTRO_FORMATS=erofs \
KW_EXTRA_APK_DIR="$APK_DIR" \
KW_360_CLI_DIR="$CLI_DIR" \
  bash "$UNKERNEL_DIR/guest/build.sh" distro alpine

IMAGE="$DISTRO_OUT/alpine.erofs"
if [[ ! -s "$IMAGE" ]]; then
  echo "The Alpine EROFS image was not produced." >&2
  exit 1
fi

mkdir -p "$ROOT_DIR/src-tauri/resources"
install -m 0644 "$IMAGE" "$ROOT_DIR/src-tauri/resources/alpine-cli.erofs"
printf 'Created %s (%s bytes)\n' \
  "$ROOT_DIR/src-tauri/resources/alpine-cli.erofs" "$(stat -c %s "$IMAGE")"
