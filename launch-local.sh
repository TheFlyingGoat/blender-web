#!/usr/bin/env bash
# Optional Linux browser selection for systems where WebGPU needs Vulkan.
# Opening the standalone HTML from a WebGPU-capable browser works by itself.
set -eu
cd -- "$(dirname -- "$(readlink -f -- "$0")")"
file="$PWD/portable/Blender-Offline.html"
performance=false
for argument in "$@"; do
  case "$argument" in
    --performance) performance=true ;;
    --github) file="$PWD/portable/Blender.html" ;;
    --server-only) exec node server.js ;;
    *) printf 'Unknown argument %s\n' "$argument" >&2; exit 2 ;;
  esac
done
if [[ ! -f $file ]]; then
  echo 'Download Blender-Offline.html into portable/ or run node scripts/build-portable.mjs to build it.' >&2
  exit 1
fi
browser=$(command -v chromium || command -v google-chrome || true)
if [[ -z $browser ]]; then
  for candidate in "$HOME"/.cache/ms-playwright/chromium-*/chrome-linux64/chrome; do
    if [[ -x $candidate ]]; then browser="$candidate"; fi
  done
fi
if [[ -z $browser || -z ${XDG_RUNTIME_DIR:-} ]]; then exec xdg-open "$file"; fi
gpu=default
if [[ $performance == true && -r /usr/share/vulkan/icd.d/nvidia_icd.json ]]; then
  gpu=nvidia
elif [[ -r /usr/share/vulkan/icd.d/radeon_icd.json ]] && grep -qsx 0x1002 /sys/class/drm/card*/device/vendor; then
  gpu=radeon
fi
if [[ $gpu != default ]]; then export VK_DRIVER_FILES="/usr/share/vulkan/icd.d/${gpu}_icd.json"; fi
flags=(--enable-features=Vulkan)
if [[ -n ${DISPLAY:-} ]]; then
  flags+=(--ozone-platform=x11 --use-angle=vulkan --disable-vulkan-surface)
fi
export MESA_SHADER_CACHE_DISABLE=true __GL_SHADER_DISK_CACHE=0
exec "$browser" --no-first-run --no-default-browser-check --disable-background-networking \
  --disable-gpu-shader-disk-cache --user-data-dir="$XDG_RUNTIME_DIR/blender-file-$gpu" \
  --window-size=1440,980 "${flags[@]}" "$file"
