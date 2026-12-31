# Blender in a local web window

This independent project runs Puter's WebAssembly build of Blender 5.3 Alpha. Blender draws its own viewport, menus, outliner, properties and timeline. You do not need desktop Blender, a GitHub account, a browser extension, Developer Mode, DevTools or a local server.

## One-file launcher

Open **[Blender.html](portable/Blender.html)** on GitHub and choose **Download raw file**. The launcher is about 68 KB. It needs a desktop with a working WebGPU adapter, Node.js 22 or newer, and Electron. Tested on Linux with Node.js 22 and Electron 40.9.3.

In the folder containing the download, run the following command.

```sh
node Blender.html
```

The launcher looks for Electron on PATH, in a local Electron package or at the path set in `BLENDER_ELECTRON`. Opening the HTML in a regular browser displays instructions. A file URL cannot supply the cross-origin isolation headers required by Blender's shared memory workers. Electron supplies them through an in-process protocol in a sandboxed window. No network port is opened.

Each fresh start downloads about 62.3 MB directly from [the pinned GitHub revision](https://github.com/TheFlyingGoat/blender-web/tree/c4fe662bb8a8d110dfe293dc2c0ed8ea949bef2e/dist). The launcher verifies file sizes and SHA-256 hashes before use. It keeps verified files in memory for retries and reloads. The browser session is ephemeral. On Linux with /dev/shm the temporary profile also lives in RAM. Other systems use the OS temporary directory for the profile. The launcher removes it on normal exit.

**Save before closing or reloading.** Temporary files, preferences and unsaved edits disappear with the session. Ctrl S writes a .blend file to Downloads and shows its path when complete. Existing files are preserved under their original names. Ctrl O lets you choose files. Double-click the project in Blender under /mnt/ to open it. Dragging files into the window also stages them there. The launcher never needs access to an entire project folder or uploads your files.

For offline use with a complete checkout, run `node portable/Blender.html --offline` from the repository root. A standalone HTML can use `--offline` with `BLENDER_WEB_DIST` set to the matching dist directory. Offline mode checks the same hashes and never falls back to downloading.

Run `npm ci` and `npm run build` to regenerate the HTML. Run `node --test scripts/*.test.mjs` to check the launcher and renderer. When updating the engine, assets, shader cache or dist/blender.js, publish those files first. Set runtimeURL in scripts/build-portable.mjs to that commit's dist directory and rebuild the matching checkout.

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
