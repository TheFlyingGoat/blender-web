#!/bin/bash
set -eu
cd "$(dirname "$0")"
for name in python3 Xvfb xvfb-run blender xauth; do
  command -v "$name" >/dev/null || { echo "Missing $name"; exit 1; }
done
runtime=$(mktemp -d)
trap 'rm -rf -- "$runtime"' EXIT
export XDG_RUNTIME_DIR="$runtime" XDG_SESSION_TYPE=x11 WAYLAND_DISPLAY=absent
export LIBGL_ALWAYS_SOFTWARE=1
exec_server() {
 xvfb-run -a -s "-screen 0 ${BLENDER_SIZE:-1440x900}x24 -nolisten tcp" sh -c 'echo "$DISPLAY" > "$XDG_RUNTIME_DIR/xvfb-display"; exec python3 -u desktop.py'
}
exec_server
