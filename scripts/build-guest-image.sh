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

for path in "$UNKERNEL_DIR/guest/distro/debian/build.sh" "$CLI_DIR/360.sh" "$CLI_DIR/chat.py" "$CLI_DIR/LICENSE" "$KERNEL_WASM"; do
  if [[ ! -f "$path" ]]; then
    printf 'Required build input is missing: %s\n' "$path" >&2
    exit 1
  fi
done

command -v zig >/dev/null || { echo "Zig 0.16.0 is required to build the Debian guest and EROFS image." >&2; exit 1; }
command -v zstd >/dev/null || { echo "zstd is required to report and verify the EROFS image." >&2; exit 1; }
command -v xz >/dev/null || { echo "xz-utils is required to verify Debian's pinned package lists." >&2; exit 1; }
command -v node >/dev/null || { echo "Node.js 24.20 or newer is required to smoke-test the guest." >&2; exit 1; }

mkdir -p "$BASE_OUT" "$DISTRO_OUT" "$BUILD_DIR"
cp "$KERNEL_WASM" "$BASE_OUT/unkernel.wasm"

echo "Preparing the pinned unkernel Debian image builder..."
python3 - "$UNKERNEL_DIR/guest/distro/debian/build.sh" <<'PY'
from pathlib import Path
import sys

build_file = Path(sys.argv[1])
source = build_file.read_text()

packages = 'DEBIAN_PACKAGES="curl wget ca-certificates unzip procps less vim-tiny xz-utils zstd iproute2 htop tmux sudo libatomic1 sysv-rc dbus-daemon libxcb-cursor0 libfontconfig1"'
with_python = 'DEBIAN_PACKAGES="curl wget ca-certificates unzip procps less vim-tiny xz-utils zstd iproute2 htop tmux sudo python3 libatomic1 sysv-rc dbus-daemon libxcb-cursor0 libfontconfig1"'
if source.count(packages) != 1:
    raise SystemExit("Could not find the pinned Debian package list; review upstream changes.")
source = source.replace(packages, with_python, 1)

image_marker = 'distro_images debian "$stage" "$DEBIAN_TARBALL" "debian-$DEBIAN_VERSION" "${mktree_opts[@]}" "${user_owner[@]}"\n'
image_addition = """# Install the 360 CLI after Debian's package scripts and default user are ready.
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
    raise SystemExit("Could not locate the final Debian image creation point.")
source = source.replace(image_marker, image_addition, 1)
build_file.write_text(source)
PY

echo "Building Debian with apt, sudo and the pinned 360 CLI..."
KW_BUILD="$BUILD_DIR" \
KW_BASE_OUT="$BASE_OUT" \
KW_DISTRO_OUT="$DISTRO_OUT" \
KW_DISTRO_FORMATS=erofs \
KW_360_CLI_DIR="$CLI_DIR" \
  bash "$UNKERNEL_DIR/guest/build.sh" distro debian

IMAGE="$DISTRO_OUT/debian.erofs"
if [[ ! -s "$IMAGE" ]]; then
  echo "The Debian EROFS image was not produced." >&2
  exit 1
fi

echo "Smoke-testing the Debian guest, apt, sudo and 360 CLI..."
node "$UNKERNEL_DIR/guest/tools/vm-run.ts" \
  "$BASE_OUT/unkernel.wasm" "$IMAGE" --timeout 240 '
    set -eu
    test -x /usr/bin/360
    command -v bash >/dev/null
    command -v curl >/dev/null
    command -v python3 >/dev/null
    command -v apt-get >/dev/null
    su -s /bin/bash user -c "test \"\$(id -un)\" = user && test \"\$(sudo -n id -un)\" = root && 360 --help >/dev/null"
  '

mkdir -p "$ROOT_DIR/src-tauri/resources"
install -m 0644 "$IMAGE" "$ROOT_DIR/src-tauri/resources/debian-cli.erofs"
printf 'Created %s (%s bytes)\n' \
  "$ROOT_DIR/src-tauri/resources/alpine-cli.erofs" "$(stat -c %s "$IMAGE")"
