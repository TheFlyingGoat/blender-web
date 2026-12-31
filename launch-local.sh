#!/usr/bin/env bash
set -eu
cd -- "$(dirname -- "$(readlink -f -- "$0")")"
export PATH="$HOME/.local/bin:$PATH"
url=http://127.0.0.1:8175
unit=blender-web-local
if ! systemctl --user is-active --quiet "$unit.service"; then
    systemd-run --user --quiet --collect --unit="$unit" --working-directory="$PWD" \
        --setenv=PORT=8175 "$(command -v node)" "$PWD/server.js"
fi
for attempt in {1..50}; do
    if curl --noproxy '*' --silent --fail "$url/manifest.json" | cmp --silent - dist/manifest.json; then
        break
    fi
    sleep .1
done
if ! systemctl --user is-active --quiet "$unit.service" || ! curl --noproxy '*' --silent --fail "$url/" | cmp --silent - dist/index.html; then
    message="Blender could not start on 127.0.0.1:8175. Check the local service and port."
    echo "$message" >&2
    if command -v notify-send >/dev/null; then notify-send "Blender Web (Local)" "$message"; fi
    exit 1
fi
if [[ ${1-} == --server-only ]]; then exit 0; fi
# Use a separate Chromium profile so the Linux GPU choice applies only to Blender.
chromium="$HOME/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome"
if [[ ! -x "$chromium" ]]; then
    chromium=$(command -v chromium || command -v google-chrome || true)
fi
if [[ -z "$chromium" ]]; then exec xdg-open "$url/"; fi
profile=profile
gpu_flags=()
if [[ ${1-} == --performance ]]; then
    driver=/usr/share/vulkan/icd.d/nvidia_icd.json
    if [[ ! -r $driver ]] || ! grep -qsx 0x10de /sys/class/drm/card*/device/vendor; then
        echo "The performance profile needs the NVIDIA Vulkan driver and GPU. Run ./launch-local.sh for the standard profile." >&2
        exit 1
    fi
    # Chromium only applies GPU options on the first launch of each profile.
    # Keep this profile independent even if the normal app is already open.
    profile=profile-nvidia
    export VK_DRIVER_FILES="$driver"
    gpu_flags=(--use-angle=vulkan --disable-vulkan-surface)
    # This Chromium build needs X11 or XWayland for Vulkan presentation.
    if [[ -n ${DISPLAY-} ]]; then gpu_flags+=(--ozone-platform=x11); fi
elif [[ -r /usr/share/vulkan/icd.d/radeon_icd.json ]] && grep -qsx 0x1002 /sys/class/drm/card*/device/vendor; then
    export VK_DRIVER_FILES=/usr/share/vulkan/icd.d/radeon_icd.json
fi
exec "$chromium" --no-first-run --no-default-browser-check --disable-background-networking \
    --user-data-dir="${XDG_DATA_HOME:-$HOME/.local/share}/blender-web-local/$profile" \
    --enable-features=Vulkan "${gpu_flags[@]}" --window-size=1440,900 --app="$url/"
