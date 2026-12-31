# Blender in one HTML file

**[Download Blender-Offline.html](https://github.com/TheFlyingGoat/blender-web/releases/download/standalone-1/Blender-Offline.html)** (83.2 MB) and open it in a desktop browser with a working WebGPU adapter. The file includes Blender 5.3 Alpha, Python, shaders, the application scripts and the startup resources. You can copy it to another computer and open it offline, including on the first run.

The standalone file runs directly from `file://`. It needs no server, HTTPS, certificates, desktop Blender, Node.js, Electron, browser extension or DevTools. Its content policy blocks network connections. The browser must support WebGPU, WebAssembly with shared memory, OffscreenCanvas and gzip decompression. Some browsers, GPUs and drivers lack these features. WebGPU availability on Linux varies by browser and graphics backend.

This independent integration runs Puter's WebAssembly build of Blender. Blender draws the viewport, menus, outliner, properties and timeline. The web build has limitations. It excludes Cycles, OpenSubdiv, Bullet, fluid simulation, USD and Alembic. Some Python modules, including multiprocessing, are unavailable.

## Working with projects

- Save before reloading or closing the tab. Ctrl S downloads a .blend file using the browser's normal download settings. Check that it finished before closing.
- Ctrl O opens a file picker. Choose a .blend file, then double-click it under /mnt/ inside Blender. Dropping files into the window also makes them available under /mnt/.
- Temporary files, preferences, shader caches and unsaved work stay in memory. A new session starts with Blender's factory settings. The application never asks for a folder installation or uploads your work.
- To try a basic edit, dismiss Quick Setup, move the pointer over the cube and press G, X, 2, Enter. Tab toggles Edit Mode. Some keyboard shortcuts belong to the browser or OS.

## Smaller download with internet access

The optional **[Blender.html](https://raw.githubusercontent.com/TheFlyingGoat/blender-web/main/portable/Blender.html)** launcher is about 66 KB. Save that link as an HTML file. Each launch fetches about 62.3 MB over HTTPS from [a pinned GitHub revision](https://github.com/TheFlyingGoat/blender-web/tree/c4fe662bb8a8d110dfe293dc2c0ed8ea949bef2e/dist). The loader verifies sizes and SHA-256 before use. It reuses verified parts in memory when you retry a failed download. Use the standalone file for offline operation.

## How the file build works

A normal file URL cannot pass shared WebAssembly memory between workers. The file build places the Emscripten host and Blender instances on one browser event loop. They share a memory object inside the page. The loader selects Blender's synchronous background task pools and OpenEXR's zero-thread mode, services the in-memory asset provider synchronously and uses the browser's animation frames for pacing. Large operations can temporarily block the interface.

The loader checks the pinned engine before changing its instructions in RAM. The instruction offsets in [single-thread.js](portable/single-thread.js) and the Emscripten adapter in [page-runtime.mjs](scripts/page-runtime.mjs) are specific to this build. Recheck both when changing engine versions.

### Rebuilding

Run `node scripts/build-portable.mjs` in a checkout to package the prebuilt runtime as portable/Blender-Offline.html and portable/Blender.html. The large file is distributed as a release asset. Run `npm ci` and `npm run build` to also rebuild the browser loader and mesh comparator. Run `node --test scripts/*.test.mjs` to verify the packages and renderer. Node 22.15 or newer can also validate the decoded Wasm in the tests.

When changing the engine, assets, shaders or dist/blender.js, publish the new runtime files first, then update runtimeURL in scripts/build-portable.mjs to that commit's dist path and rebuild.

## Optional threaded development mode

For development, `npm start` runs the multi-worker version at http://127.0.0.1:8175. Its development page dist/index.html relies on isolation headers. Both HTML downloads above work independently of this mode.

### Performance

The local server streams the engine and assets directly to the browser when Node provides `zlib.createZstdDecompress` (tested with Node 22.22.3). Other versions send the compressed chunks for browser-side decoding. Engine compilation, asset loading and shader setup run concurrently. The browser's Performance panel records time to first content as **Blender startup**.

The web build reports up to eight logical CPUs to Blender by default to reduce worker creation. CPU-heavy jobs may benefit from more threads. Open [the local app with 16 threads](http://127.0.0.1:8175/?threads=16) or adjust the number up to the browser's hardware concurrency. Save before reloading or switching tabs to a new session.

The renderer reuses released vertex and index buffers after their draws have been submitted. It checks all the data before skipping an upload. Browsers with WebAssembly SIMD and multi-memory compare 64 bytes at a time. JavaScript checks any remaining bytes and handles the complete comparison on older engines. The cache allows up to 48 MiB of CPU snapshots plus the corresponding GPU buffers. Run `node --test scripts/mesh-cache.test.mjs` to check reuse, edits, submission ordering and eviction.

The optional `dist/python-startup.tar` contains bytecode for frequently imported modules. CPython checks each module against the bundled source. To rebuild it, install CPython 3.13 and the zstd command line tool, then run `PYTHONHASHSEED=0 python3 scripts/python-cache.py`. The list of modules is in `scripts/startup-modules.txt`. If the archive is absent, Blender compiles the source at startup.

## Use installed Blender through a local browser

On Linux, `npm run desktop` prints a private loopback link. Open it in one browser tab. This runs the installed Blender in an isolated Xvfb display and sends losslessly compressed frames to the tab. Files and renders use the local Blender process and local filesystem. The display uses software OpenGL. Frame rate, cursor feedback, clipboard, window management and browser shortcuts can differ from the desktop. This mode requires no WebGPU.

The link gives access to a live local program with the current user's file permissions. Keep it private. Save work in Blender before stopping the terminal with Ctrl C. Closing or refreshing the tab leaves the session running. Reopen the printed link to reconnect. This option is local only.

Requires Blender on PATH, Xvfb, xauth, libX11, libXtst, Python 3, Pillow with XCB and websockets 15. For a different resolution run `BLENDER_SIZE=1920x1080 npm run desktop`. The default is 1440x900.

## Source

The editable browser loader is src/boot.js. Run `npm ci` and `npm run build` to rebuild the loader and embed the comparator from src/mesh-compare.wat into dist/blender.js. The build uses wabt locally. The prebuilt distribution includes the comparator and requires no package installation. The runtime, source revisions, build configuration, licenses and changes are documented in [notices.txt](dist/notices.txt). The engine is the precompiled blender6.tar.gz from HeyPuter/blender-wasm 1.0.0. See the [upstream build scripts](https://github.com/HeyPuter/blender-wasm/tree/60315a3001911bb947014e5e510d6bfcd0143bdb) and [Blender fork](https://github.com/HeyPuter/blender/tree/6b031d3d41c392883e3c495aa72343e10d15b43d). This project does not claim to have reproduced the binary from scratch. Original integration code in this project is available under GPL-2.0-or-later. See dist/LICENSE.txt.
