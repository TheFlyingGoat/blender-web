// Derived from HeyPuter/blender-wasm demo/src/main.js (GPL). See notices.txt.
// Changed asset transport, startup, project import, saving and error handling.
const splashEl=document.querySelector('#splash'), bar=document.querySelector('progress')
const status=message=>document.querySelector('#status').textContent=message
const log=message=>{if (!message.includes('WGPU_') || message.includes('FIRST_CONTENT')) console.debug(message)}
window.addEventListener('error',e=>{if(!window.__BGUI__?.window)fail(e.message||'Blender could not start on this GPU.')})
import { ZSTDDecoder } from "zstddec";

const fileRuntime = window.__blenderFileRuntime;

// Older Node versions have no built-in Zstandard decoder. Keep the original
// compressed files usable, without retaining big decoder buffers on the fast path.
async function unpack(name, count) {
  const decoder = new ZSTDDecoder();
  const [sizes, buffers] = await Promise.all([
    fileRuntime ? fileRuntime.sizes : fetch("manifest.json").then(r => r.json()),
    Promise.all(Array.from({length:count}, async (_,i) => {
      if (fileRuntime) return fileRuntime.take(name+".0"+i);
      const part = await fetch(name+".0"+i);
      if (!part.ok) throw Error("Cannot load "+name);
      return new Uint8Array(await part.arrayBuffer());
    })),
    decoder.init()
  ]);
  const packed = new Uint8Array(buffers.reduce((n,b)=>n+b.length,0));
  let offset=0;
  for (const b of buffers) { packed.set(b,offset); offset+=b.length; }
  const bytes=decoder.decode(packed,sizes[name]);
  if (bytes.length !== sizes[name]) throw Error("Incomplete file "+name);
  return bytes;
}

async function loadEngine() {
  if (fileRuntime) return WebAssembly.compile(fileRuntime.singleThread(await unpack("blender.wasm.zst",3)));
  const response = await fetch("blender.wasm");
  if (response.status===404) return WebAssembly.compile(await unpack("blender.wasm.zst",3));
  if (!response.ok) throw Error("Failed to load Blender");
  return WebAssembly.compileStreaming(response);
}

async function loadAssets() {
  // CPython validates this optional overlay against the original source.
  const overlay=fileRuntime ? null : fetch("python-startup.tar").then(r=>r.ok ? r.arrayBuffer() : null).catch(()=>null);
  const response=fileRuntime ? null : await fetch("assets.tar");
  if (response && !response.ok && response.status!==404) throw Error("Failed to load Blender assets");
  const bytes=response?.ok ? new Uint8Array(await response.arrayBuffer()) : await unpack("assets.tar.zst",5);
  const index=indexTar(bytes);
  const cache=await overlay;
  if (cache) {
    try {
      const compiled=indexTar(new Uint8Array(cache));
      for (const [path, data] of compiled.files) {
        if (!path.endsWith(".pyc") || !path.includes("/__pycache__/")) continue;
        index.files.set(path,data);
        addToTree(index.dirs,path.split("/"),false);
      }
    } catch (err) { log("Python cache unavailable: "+err); }
  }
  return makeAssetProvider(index);
}

/* ---- In-memory tar FsProvider (pattern + code from gecko-wasm chrome-fs.ts).
 * The tar is indexed as path -> Uint8Array VIEWS into the one decompressed
 * buffer (zero-copy) plus a directory tree; makeProvider() exposes it as the
 * {stat, readdir, readFile} FsProvider that the WasmFS ProviderBackend
 * (demo/provider_backend.cpp + provider-fs.js) reads, provider-first, for
 * /assets. Paths are mount-relative. ---- */
const textDecoder = new TextDecoder();
function parseTarString(bytes, start, length) {
  let end = start;
  const max = start + length;
  while (end < max && bytes[end] !== 0) end++;
  return textDecoder.decode(bytes.subarray(start, end));
}
function parseTarSize(bytes, start) {
  const first = bytes[start];
  if (first & 0x80) {
    let size = first & 0x7f;
    for (let i = start + 1; i < start + 12; i++) size = (size * 256) + bytes[i];
    return size;
  }
  const raw = parseTarString(bytes, start, 12).trim();
  return raw ? Number.parseInt(raw, 8) : 0;
}
function parsePax(data) {
  const text = textDecoder.decode(data);
  const out = {};
  let i = 0;
  while (i < text.length) {
    const space = text.indexOf(" ", i);
    if (space < 0) break;
    const length = Number.parseInt(text.slice(i, space), 10);
    if (!Number.isFinite(length) || length <= 0) break;
    const record = text.slice(space + 1, i + length - 1);
    const eq = record.indexOf("=");
    if (eq >= 0) out[record.slice(0, eq)] = record.slice(eq + 1);
    i += length;
  }
  return out;
}
function tarEntryName(bytes, offset) {
  const name = parseTarString(bytes, offset, 100);
  const prefix = parseTarString(bytes, offset + 345, 155);
  return prefix ? `${prefix}/${name}` : name;
}
function isEmptyBlock(bytes, offset) {
  for (let i = offset; i < offset + 512; i++) if (bytes[i] !== 0) return false;
  return true;
}
// Register a file/dir path into the directory tree, creating implicit parents.
function addToTree(dirs, parts, isDir) {
  let dir = "";
  for (let i = 0; i < parts.length; i++) {
    const isLast = i === parts.length - 1;
    let children = dirs.get(dir);
    if (!children) { children = new Set(); dirs.set(dir, children); }
    children.add(parts[i]);
    if (isLast && !isDir) break;
    dir = dir ? `${dir}/${parts[i]}` : parts[i];
    if (isLast && !dirs.has(dir)) dirs.set(dir, new Set());
  }
}
function indexTar(bytes) {
  const files = new Map();          // path -> Uint8Array view (zero-copy)
  const dirs = new Map([["", new Set()]]);
  let offset = 0;
  let pax, longName;
  while (offset + 512 <= bytes.length && !isEmptyBlock(bytes, offset)) {
    const type = String.fromCharCode(bytes[offset + 156] || 0);
    const size = parseTarSize(bytes, offset + 124);
    const dataStart = offset + 512;
    const dataEnd = dataStart + size;
    if (dataEnd > bytes.length) throw new Error("asset-fs: truncated tar");
    const data = bytes.subarray(dataStart, dataEnd);
    const name = (pax?.path ?? longName ?? tarEntryName(bytes, offset)).replace(/^\.\//, "");
    pax = undefined; longName = undefined;
    const parts = name.split("/").filter(Boolean);
    if (name.startsWith("/") || parts.includes("..")) throw new Error(`asset-fs: unsafe path ${name}`);
    if (type === "x") {
      pax = parsePax(data);
    } else if (type === "L") {
      longName = parseTarString(data, 0, data.length);
    } else if (parts.length && (type === "0" || type === "\0" || type === "")) {
      files.set(parts.join("/"), data);
      addToTree(dirs, parts, false);
    } else if (parts.length && type === "5") {
      addToTree(dirs, parts, true);
    }
    offset = dataStart + Math.ceil(size / 512) * 512;
  }
  return { files, dirs };
}
const normalizeAssetPath = (p) => p.split("/").filter(Boolean).join("/");
function makeAssetProvider(index) {
  return {
    stat(path) {
      const p = normalizeAssetPath(path);
      const file = index.files.get(p);
      if (file) return { size: file.byteLength, isDir: false };
      if (index.dirs.has(p)) return { size: 0, isDir: true };
      return null;
    },
    readdir(path) {
      const children = index.dirs.get(normalizeAssetPath(path));
      if (!children) throw new Error(`asset-fs: no such directory ${path}`);
      return [...children];
    },
    readFile(path) {
      const file = index.files.get(normalizeAssetPath(path));
      if (!file) throw new Error(`asset-fs: no such file ${path}`);
      return file; // zero-copy view into the one decompressed buffer
    },
  };
}

/* ---- WGSL translation cache (IndexedDB + shipped seed) ---- */
const idbOpen = () => new Promise((res, rej) => {
  const rq = indexedDB.open("blender-fs", 2);
  rq.onupgradeneeded = () => {
    const db = rq.result;
    if (!db.objectStoreNames.contains("files")) db.createObjectStore("files", { keyPath: "path" });
    if (!db.objectStoreNames.contains("wgsl")) db.createObjectStore("wgsl", { keyPath: "key" });
  };
  rq.onsuccess = () => res(rq.result);
  rq.onerror = () => rej(rq.error);
});

async function prepareShaders() {
  if (fileRuntime) {
    const seed = new TextDecoder().decode(fileRuntime.take("wgsl-cache.json"));
    globalThis.__WGSL_CACHE__ = new Map(JSON.parse(seed));
    return;
  }
  const seed = fetch("wgsl-cache.json").then(r => r.ok ? r.json() : []).catch(()=>[]);
  const stored = idbOpen().then(async db => {
    const rows = await new Promise((resolve,reject) => {
      const req=db.transaction("wgsl").objectStore("wgsl").getAll();
      req.onsuccess=()=>resolve(req.result);
      req.onerror=()=>reject(req.error);
    });
    // Group writes for shaders first encountered in a new workspace.
    const pending = new Map();
    function flush() {
      try {
        const store = db.transaction("wgsl","readwrite").objectStore("wgsl");
        for (const entry of pending.values()) store.put(entry);
      } catch (e) { log("Shader cache: "+e); }
      pending.clear();
    }
    globalThis.__WGSL_CACHE_PUT__ = (key,wgsl) => {
      if (!pending.size) setTimeout(flush,100);
      pending.set(key,{key,wgsl});
    };
    return rows;
  }).catch(()=>[]);
  const [shipped,rows]=await Promise.all([seed,stored]);
  const cache=new Map(shipped);
  for (const {key,wgsl} of rows) if (typeof wgsl==="string" && !cache.has(key)) cache.set(key,wgsl);
  globalThis.__WGSL_CACHE__=cache;
}

/* ---- boot ---- */
window.__BGUI__ = { booted: false, device: false, window: false };
const scan = (t) => {
  if (t.includes("DEVICE_LOST")) {window.__BGUI__.window=true;fail("The browser lost the graphics device. Try another GPU or a different WebGPU browser.");return}
  if (t.includes("WEBGPU_CONTEXT") && t.includes("real device acquired")) window.__BGUI__.device = true;
  /* First frame that actually drew something (not the black startup clear):
   * swap the splash/console for the live canvas. */
  if (t.includes("WGPU_FIRST_CONTENT") && !window.__BGUI__.window) {
    performance.mark("blender-first-frame");
    performance.measure("Blender startup", {start:0, end:"blender-first-frame"});
    window.__BGUI__.window = true;
    splashEl.classList.add("done");
    canvas.classList.add("ready"); canvas.focus();
  }
};
const canvas = document.getElementById("canvas");
const fitCanvas = () => {
  // After transfer, WebGPU resizes the OffscreenCanvas on Blender's resize
  // callback. Writing to the DOM canvas at that point throws InvalidStateError.
  if (canvas.controlTransferredOffscreen) return;
  if (canvas.width !== window.innerWidth || canvas.height !== window.innerHeight) {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
  }
};
fitCanvas();
window.addEventListener("resize", fitCanvas);
window.addEventListener("contextmenu", (e) => e.preventDefault());

/* Keep pinch-to-zoom inside Blender instead of zooming the browser page.
 * Under PROXY_TO_PTHREAD emscripten forwards wheel events to the Blender render
 * thread ASYNChronously and, on that proxied path, never calls preventDefault
 * (libhtml5 skips it when a targetThread is set) — so GHOST returning "handled"
 * can't cancel the browser's default in time and a trackpad pinch (ctrl+wheel)
 * zooms the page. We cancel the default here on the main thread, synchronously;
 * the event still reaches emscripten's listener, so Blender receives the wheel
 * and zooms its viewport. `passive:false` is required for preventDefault on
 * wheel to take effect. touch-action:none (CSS) covers touchscreen pinch/pan;
 * gesture* covers Safari's trackpad pinch. */
const eatGesture = (e) => e.preventDefault();
canvas.addEventListener("wheel", eatGesture, { passive: false });
canvas.addEventListener("gesturestart", eatGesture);
canvas.addEventListener("gesturechange", eatGesture);
canvas.addEventListener("gestureend", eatGesture);
/* Middle-mouse over the canvas triggers the browser's autoscroll widget, which
 * steals MMB (Blender's orbit/pan). Same proxied-event reason emscripten can't
 * cancel it; do it here. dragstart would otherwise start a browser drag during
 * a Blender click-drag. Both still propagate to emscripten -> Blender. */
canvas.addEventListener("mousedown", (e) => { if (e.button === 1) e.preventDefault(); });
canvas.addEventListener("dragstart", eatGesture);

/* Route keyboard shortcuts to Blender, not the browser. Same PROXY_TO_PTHREAD
 * problem as the wheel above: emscripten forwards keydown to the render thread
 * asynchronously and never calls preventDefault on that proxied path, so a
 * Ctrl/Cmd shortcut that Blender handles (Ctrl+S save, Ctrl+O open, Ctrl+A
 * select-all, Ctrl+Z undo, …) ALSO triggers the browser default (the "save
 * webpage" dialog for Ctrl+S, etc.). We cancel the default here on the main
 * thread, synchronously, once Blender is running and focus isn't in a form
 * field; preventDefault doesn't stop propagation, so the key still reaches
 * emscripten's listener and Blender receives the shortcut. Plain (unmodified)
 * keys have no meaningful browser default over the canvas, so they're left
 * alone. Browser-reserved combos (Ctrl+W/T/N, Ctrl+Shift+I) ignore
 * preventDefault anyway, so eating them is a harmless no-op. */
const isEditableTarget = (el) =>
  !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" ||
           el.tagName === "SELECT" || el.isContentEditable);
/* Keys whose STANDALONE (no-modifier) browser default we must also cancel:
 * Tab moves focus off the canvas (after which no key reaches Blender at all),
 * the whitespace/navigation keys scroll the page, Backspace navigates back. */
const NAV_KEYS = new Set([
  "Tab", " ", "Spacebar", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight",
  "PageUp", "PageDown", "Home", "End", "Backspace", "/",
]);
window.addEventListener(
  "keydown",
  (e) => {
    if (!window.Module) return; /* Blender not started yet — leave the browser alone. */
    if (isEditableTarget(document.activeElement)) return;
    /* Ctrl/Cmd shortcuts (save/open/undo/…) + focus/scroll/history keys. Plain
     * character keys have no page default over the canvas, so leave them be. */
    if (e.ctrlKey || e.metaKey || NAV_KEYS.has(e.key)) e.preventDefault();
  },
  { capture: true },
);

const MOUNT_ROOT = "/mnt";
window.__blenderSaveDownload = (path) => {
  try {
    const data = window.Module.FS.readFile(path); // Uint8Array
    const name = path.split("/").pop() || "untitled.blend";
    const blob = new Blob([data], { type: "application/octet-stream" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    notice("Downloading " + name + ". Check Downloads before closing.");
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 15000);
    try { window.Module.FS.unlink(path); } catch (e) {}
    log("downloaded " + name + " (" + data.length + " bytes)");
  } catch (e) {
    notice("Save download failed. " + (e && e.message || e));
  }
};
let timer
function notice(message){
  const n=document.querySelector('#notice')
  n.hidden=false;n.textContent=message
  clearTimeout(timer);timer=setTimeout(()=>{n.hidden=true},4800)
}
async function importFiles(files){
  for(const file of files){
    if(!file.name || file.name.includes('/') || ['.','..'].includes(file.name)) continue
    window.Module.FS.writeFile('/mnt/'+file.name,new Uint8Array(await file.arrayBuffer()))
  }
}
window.__blenderFileOpenHook=()=>{
  const picker=document.createElement('input')
  picker.type='file';picker.multiple=true
  picker.onchange=async()=>{
    try{
      await importFiles(picker.files)
      window.Module.ccall('blender_web_file_open_at',null,['string'],['/mnt/'])
    }catch(e){notice(e.message)}
  }
  picker.click()
}
window.addEventListener('dragover',e=>e.preventDefault())
window.addEventListener('drop',async e=>{
  e.preventDefault()
  if(!window.__BGUI__.window)return
  try{
    await importFiles(Array.from(e.dataTransfer.files))
    window.Module.ccall('blender_web_file_open_at',null,['string'],['/mnt/'])
    notice('Files added to /mnt/ in Blender')
  }catch(e){notice(e.message)}
})
const args=["--factory-startup","--disable-autoexec"]
status("Loading Blender…");
bar.value=8;
let assetProvider;
const ready = Promise.all([
  loadEngine().then(module=>{ bar.value+=42; return module; }),
  loadAssets().then(provider=>{ bar.value+=24; assetProvider=provider; }),
  prepareShaders().then(()=>{bar.value+=6;})
]).then(([module])=>{
  performance.mark("blender-runtime-ready");
  status("Starting Blender…");
  return module;
}).catch(e=>{window.fail(e); return null;});
window.Module = {
  arguments: args,
  canvas,
  print: (t) => { log(t); scan(t); },
  printErr: (t) => { log("[err] " + t); scan(t); },
  instantiateWasm: (imports, cb) => {
    ready.then(async module => {
      if (module) cb(await WebAssembly.instantiate(module,imports),module);
    }).catch(window.fail);
    return {};
  },
  preRun: [function () {
    const ENV = window.Module.ENV;
    try {
      if (fileRuntime) {
        // Keep preferences, autosaves and temporary imports in WasmFS only.
        ENV.HOME = "/tmp";
      } else {
        ENV.BLENDER_WEB_OPFS = "1";
        ENV.HOME = "/opfs/home";
      }
      /* Assets are mounted zero-copy at /assets (provider backend), not
       * extracted to OPFS. BLENDER_SYSTEM_RESOURCES holds scripts/ + datafiles/;
       * BLENDER_SYSTEM_PYTHON expects <dir>/lib/python3.13. */
      ENV.BLENDER_SYSTEM_RESOURCES = "/assets/5.3";
      ENV.BLENDER_SYSTEM_PYTHON = "/assets";
      ENV.PYTHONHOME = "/assets";
      if (window.__CAPENV) for (const k in window.__CAPENV) ENV[k] = window.__CAPENV[k];
    } catch (e) { log("preRun ENV: " + e); }

    /* Register the in-memory tar FsProvider for the WasmFS ProviderBackend
     * (demo/provider_backend.cpp + provider-fs.js). Its hooks run on the
     * runtime main thread and read Module.geckoProviders[mountId] here. The
     * mount itself is done in C (creator.cc) once the runtime is up, gated on
     * BLENDER_WEB_ASSET_PROVIDER — mirrors gecko's embed-init.cpp. mountId 0. */
    Module.geckoProviders = { 0: assetProvider };
    ENV.BLENDER_WEB_ASSET_PROVIDER = "1";

  }],
  onRuntimeInitialized: () => {
    /* Parent of the local-folder mount points (wm_open_mainfile also creates
     * it wasm-side; this covers sessions where the dialog never opened). */
    try { window.Module.FS.mkdir(MOUNT_ROOT); } catch (e) { /* exists */ }
    bar.value=94; status("Preparing the 3D viewport…");
    /* Tell the wasm side whether the File System Access API is available, so
     * Save can pick a folder (Chromium) or fall back to a blob download
     * (Firefox/Safari). */
    try {
      window.Module.ccall("blender_web_set_has_fsaccess", null, ["number"],
                          [0]);
    } catch (e) { log("set_has_fsaccess: " + e); }
  },
  onAbort: (w) => { log("ABORT: " + w); fail("Failed to start: " + w); },
};

log("loading Blender…");
if (fileRuntime) {
  fileRuntime.start(window.Module);
} else {
  const s = document.createElement("script");
  s.src = "blender.js";
  s.onerror=()=>fail("The Blender runtime could not be loaded.")
  document.body.appendChild(s);
}
