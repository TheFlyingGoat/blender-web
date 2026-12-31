# Blender in the browser

This offline app boots Blender 5.3 Alpha directly into the standard Layout workspace. Blender itself draws the viewport, menus, outliner, properties and timeline. There is no replacement editor. This is an independent integration of Puter's open-source WebAssembly build.

## One-file distribution without a server

Open **[Blender.html](portable/Blender.html)** on GitHub and choose **Download raw file**. This is the only file you need to distribute. During setup, the launcher fetches about 62 MB directly from [this repository’s pinned runtime](https://github.com/TheFlyingGoat/blender-web/tree/c4fe662bb8a8d110dfe293dc2c0ed8ea949bef2e/dist). It verifies each file’s size and SHA-256 hash. You can run Blender offline afterward. No local server, GitHub account or desktop Blender installation is required.

Blender needs WebGPU and shared memory for its rendering workers. A plain file URL cannot supply the required isolation headers. The launcher uses an unpacked Chromium extension with [cross-origin isolation](https://developer.chrome.com/docs/extensions/reference/manifest/cross-origin-opener-policy). The extension requests no browser or host permissions. Its entry page is accessible from local files so the HTML can reopen it.

**Browser setup** requires a recent desktop Chrome or Chromium with WebGPU, folder selection and unpacked extensions enabled.

1. Open Blender.html. Click **Choose folder and download** and select a parent directory. Leave the new **Blender Web** folder in place after setup. The installer will not overwrite a nonempty folder.
2. In `chrome://extensions`, enable Developer mode and use **Load unpacked** to select Blender Web. Return to the HTML and click **Open Blender**.
3. Open the same HTML in that profile to launch offline. The extensions menu also has **Blender Web (Offline)**. Append `#setup` to the HTML file URL to see the instructions again.

**Automatic setup** uses Node.js 22+ and Chromium with unpacked extension support. Run `node Blender.html` in the download directory. The same HTML file works as a Node script. Node verifies the cache, downloads missing resources and opens a separate Chromium profile. No npm install or server is needed. Use `node Blender.html --offline` to forbid downloads or `node Blender.html --prepare-only` to prepare the folder for manual installation. If Chromium is not detected, set `BLENDER_CHROMIUM` to its executable or load the printed folder manually. On Linux the default cache is `~/.local/share/blender-web-portable`. The two launch methods use separate profiles. Save work as .blend files before switching.

To build from source, run `npm ci` and then `npm run build` to regenerate the single HTML from portable/ and the browser build. Run `node --test scripts/*.test.mjs` to check the package and renderer.

**Updating the runtime** — Each HTML launcher uses a fixed GitHub commit, so a change to main cannot silently change its downloads. When changing the engine, assets, shader cache or dist/blender.js, publish those files first. Set `runtimeURL` in scripts/build-portable.mjs to that commit’s dist directory, rebuild the matching checkout, and distribute the new HTML. Existing installations can keep using the cached version.

## Optional localhost mode

On Linux, run `./launch-local.sh` to use a loopback server and a dedicated Chromium profile. The script looks for a local Chromium installation and selects an AMD Vulkan driver when detected. Use `./launch-local.sh --performance` to select an NVIDIA GPU on compatible Linux systems. The two modes have separate browser profiles.

The server runs for this login session. To stop it after saving your work, run `systemctl --user stop blender-web-local.service`. To start the server without opening a window, run `./launch-local.sh --server-only`.

Alternatively, run `npm start` in a terminal when the port is free. Open http://127.0.0.1:8175 in a WebGPU-enabled desktop browser. The included server supplies COOP and COEP. Node.js is the only runtime dependency of the server.

WebGPU depends on the OS, browser and driver. Some Linux profiles have no WebGPU adapter or lose the GPU device during startup. If that happens, try the local desktop option below. Use Blender.html for file-based startup. The development entry point dist/index.html requires the local server.

### Performance

The local server streams the engine and assets directly to the browser when Node provides `zlib.createZstdDecompress` (tested with Node 22.22.3). Other versions send the compressed chunks for browser-side decoding. Engine compilation, asset loading and shader setup run concurrently. The browser's Performance panel records time to first content as **Blender startup**.

The web build reports up to eight logical CPUs to Blender by default to reduce worker creation. CPU-heavy jobs may benefit from more threads. Open [the local app with 16 threads](http://127.0.0.1:8175/?threads=16) or adjust the number up to the browser's hardware concurrency. Save before reloading or switching tabs to a new session.

The renderer reuses released vertex and index buffers after their draws have been submitted. It checks all the data before skipping an upload. Browsers with WebAssembly SIMD and multi-memory compare 64 bytes at a time. JavaScript checks any remaining bytes and handles the complete comparison on older engines. The cache allows up to 48 MiB of CPU snapshots plus the corresponding GPU buffers. Run `node --test scripts/mesh-cache.test.mjs` to check reuse, edits, submission ordering and eviction.

The optional `dist/python-startup.tar` contains bytecode for frequently imported modules. CPython checks each module against the bundled source. To rebuild it, install CPython 3.13 and the zstd command line tool, then run `PYTHONHASHSEED=0 python3 scripts/python-cache.py`. The list of modules is in `scripts/startup-modules.txt`. If the archive is absent, Blender compiles the source at startup.

### Files

* Use Blender's File menu and standard keyboard shortcuts. G X 2 Enter moves the selected object two meters along X. Tab toggles Edit Mode.
* Ctrl S downloads a .blend file. Verify the browser finished downloading it before closing the tab.
* Ctrl O opens a file picker. Choose the .blend file, then double-click it in Blender's file browser under /mnt/. Dropped files are also staged in /mnt/ for the current tab.
* The web filesystem is separate from your computer. Reloading discards unsaved changes. Downloads from this 5.3 build may not open in old Blender releases, including 4.3.2.
* Some browser and OS shortcuts take precedence. The upstream WebGPU renderer is experimental. The WebAssembly build excludes Cycles, Bullet, fluid simulation, USD and Alembic. Python is included but some modules, including multiprocessing, and extension tools are unavailable.

## Use installed Blender through a local browser

On Linux, `npm run desktop` prints a private loopback link. Open it in one browser tab. This runs the installed Blender in an isolated Xvfb display and sends losslessly compressed frames to the tab. Files and renders use the local Blender process and local filesystem. The display uses software OpenGL. Frame rate, cursor feedback, clipboard, window management and browser shortcuts can differ from the desktop. This mode requires no WebGPU.

The link gives access to a live local program with the current user's file permissions. Keep it private. Save work in Blender before stopping the terminal with Ctrl C. Closing or refreshing the tab leaves the session running. Reopen the printed link to reconnect. This option is local only.

Requires Blender on PATH, Xvfb, xauth, libX11, libXtst, Python 3, Pillow with XCB and websockets 15. For a different resolution run `BLENDER_SIZE=1920x1080 npm run desktop`. The default is 1440x900.

## Source

The editable browser loader is src/boot.js. Run `npm ci` and `npm run build` to rebuild the loader and embed the comparator from src/mesh-compare.wat into dist/blender.js. The build uses wabt locally. The prebuilt distribution includes the comparator and requires no package installation. The runtime, source revisions, build configuration, licenses and changes are documented in [notices.txt](dist/notices.txt). The engine is the precompiled blender6.tar.gz from HeyPuter/blender-wasm 1.0.0. See the [upstream build scripts](https://github.com/HeyPuter/blender-wasm/tree/60315a3001911bb947014e5e510d6bfcd0143bdb) and [Blender fork](https://github.com/HeyPuter/blender/tree/6b031d3d41c392883e3c495aa72343e10d15b43d). This project does not claim to have reproduced the binary from scratch. Original integration code in this project is available under GPL-2.0-or-later. See dist/LICENSE.txt.
