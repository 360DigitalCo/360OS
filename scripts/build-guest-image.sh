#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
UNKERNEL_COMMIT="8c60aa603a3e57e385b2abc7217702faf9a6cf81"
CLI_COMMIT="ae41046b4b61b098f64f5b088cab31def8539afa"
APK_KEY_NAME="alpine-devel@lists.alpinelinux.org-616ae350.rsa.pub"
APK_KEY="$ROOT_DIR/scripts/keys/$APK_KEY_NAME"
APK_KEY_SHA512="51a5ec21283fe218809b2325202e1f8c9b2551705db48254b9d48a04f4ed0075de51e9886c4704647ffb309fd32d9850d14013848a53038039e85011251fe1cc"
UNKERNEL_DIR="${UNKERNEL_SOURCE_DIR:-$ROOT_DIR/unkernel-source}"
CLI_DIR="${CLI_SOURCE_DIR:-$ROOT_DIR/cli-source}"
WORK_DIR="${RUNNER_TEMP:-$ROOT_DIR/.cache}/360os-guest-build"
APK_DIR="$WORK_DIR/cli-apks"
BASE_OUT="$WORK_DIR/base"
DISTRO_OUT="$WORK_DIR/distro"
BUILD_DIR="$WORK_DIR/build"
KERNEL_WASM="$ROOT_DIR/node_modules/unkernel/dist/unkernel.wasm"

checkout_source() {
  local repository="$1"
  local commit="$2"
  local directory="$3"

  if [[ ! -d "$directory/.git" ]]; then
    mkdir -p "$(dirname "$directory")"
    git clone --no-checkout --filter=blob:none "$repository" "$directory"
  fi

  git -C "$directory" fetch --depth 1 origin "$commit"
  git -C "$directory" checkout --detach "$commit"

  local actual
  actual="$(git -C "$directory" rev-parse HEAD)"
  if [[ "$actual" != "$commit" ]]; then
    printf 'Expected %s at %s, got %s\n' "$repository" "$commit" "$actual" >&2
    exit 1
  fi
}

checkout_source "https://github.com/pithings/unkernel.git" "$UNKERNEL_COMMIT" "$UNKERNEL_DIR"
checkout_source "https://github.com/360DigitalCo/360-CLI.git" "$CLI_COMMIT" "$CLI_DIR"

for path in "$UNKERNEL_DIR/guest/distro/alpine/build.sh" "$CLI_DIR/360.sh" "$CLI_DIR/chat.py" "$CLI_DIR/LICENSE" "$KERNEL_WASM"; do
  if [[ ! -f "$path" ]]; then
    printf 'Required build input is missing: %s\n' "$path" >&2
    exit 1
  fi
done

command -v docker >/dev/null || { echo "Docker is required to fetch signed aarch64 Alpine packages." >&2; exit 1; }
docker info >/dev/null 2>&1 || { echo "The Docker daemon is not available." >&2; exit 1; }
command -v zig >/dev/null || { echo "Zig 0.16.0 is required to build the EROFS image." >&2; exit 1; }
command -v zstd >/dev/null || { echo "zstd is required to report and verify the EROFS image." >&2; exit 1; }
command -v node >/dev/null || { echo "Node.js 24.20 or newer is required to smoke-test the guest." >&2; exit 1; }
if [[ ! -f "$APK_KEY" ]]; then
  printf 'Missing Alpine package-signing key: %s\n' "$APK_KEY" >&2
  exit 1
fi
printf '%s  %s\n' "$APK_KEY_SHA512" "$APK_KEY" | sha512sum --check --status || {
  echo "The Alpine package-signing key checksum does not match the pinned upstream key." >&2
  exit 1
}

mkdir -p "$APK_DIR" "$BASE_OUT" "$DISTRO_OUT" "$BUILD_DIR"
cp "$KERNEL_WASM" "$BASE_OUT/unkernel.wasm"

echo "Fetching the 360 CLI runtime packages for Alpine aarch64..."
docker run --rm --platform linux/amd64 \
  -v "$APK_DIR:/out" \
  -v "$ROOT_DIR/scripts/keys:/tmp/alpine-keys:ro" \
  alpine:3.24.4 \
  sh -euxc 'install -m 0644 "/tmp/alpine-keys/alpine-devel@lists.alpinelinux.org-616ae350.rsa.pub" "/etc/apk/keys/alpine-devel@lists.alpinelinux.org-616ae350.rsa.pub" && apk --arch aarch64 update && apk --arch aarch64 fetch --recursive --output /out bash curl python3'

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
  if [ -n "${KW_APK_SIGNING_KEY:-}" ]; then
    install -D -m 0644 "$KW_APK_SIGNING_KEY" "$stage/etc/apk/keys/alpine-devel@lists.alpinelinux.org-616ae350.rsa.pub"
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
  cat > "$stage/usr/share/360-cli/SOURCE.txt" <<'360SOURCE'
360 CLI
Source repository: https://github.com/360DigitalCo/360-CLI
Exact source commit: ae41046b4b61b098f64f5b088cab31def8539afa
License: GNU Affero General Public License version 3.0.
See LICENSE and README.md in this directory.
360SOURCE
  chmod 0644 "$stage/usr/share/360-cli/SOURCE.txt"
  if [ -f "$KW_360_CLI_DIR/search.func" ]; then
    install -m 0644 "$KW_360_CLI_DIR/search.func" "$stage/usr/share/360-cli/search.func"
  fi
  if [ -f "$KW_360_CLI_DIR/ui/banner.txt" ]; then
    install -m 0644 "$KW_360_CLI_DIR/ui/banner.txt" "$stage/usr/share/360-cli/ui/banner.txt"
  fi
  if [ -f "$KW_360_CLI_DIR/ui/whoami.txt" ]; then
    install -m 0644 "$KW_360_CLI_DIR/ui/whoami.txt" "$stage/usr/share/360-cli/ui/whoami.txt"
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
KW_APK_SIGNING_KEY="$APK_KEY" \
  bash "$UNKERNEL_DIR/guest/build.sh" distro alpine

IMAGE="$DISTRO_OUT/alpine.erofs"
if [[ ! -s "$IMAGE" ]]; then
  echo "The Alpine EROFS image was not produced." >&2
  exit 1
fi

echo "Smoke-testing the guest, sudo and 360 CLI..."
node "$UNKERNEL_DIR/guest/tools/vm-run.ts" \
  "$BASE_OUT/unkernel.wasm" "$IMAGE" --timeout 180 '
    set -eu
    test -x /usr/bin/360
    command -v bash >/dev/null
    command -v curl >/dev/null
    command -v python3 >/dev/null
    su -s /bin/sh user -c "test \"\$(id -un)\" = user && test \"\$(sudo -n id -un)\" = root && 360 --help >/dev/null"
  '

mkdir -p "$ROOT_DIR/src-tauri/resources"
install -m 0644 "$IMAGE" "$ROOT_DIR/src-tauri/resources/alpine-cli.erofs"
printf 'Created %s (%s bytes)\n' \
  "$ROOT_DIR/src-tauri/resources/alpine-cli.erofs" "$(stat -c %s "$IMAGE")"
