// Adapt the integrity-checked Emscripten glue for the single-page build. Keep dist/blender.js intact
// for the optional threaded build. Fail the build if an upstream edit changes
// an expected integration point.
export function pageRuntime(source) {
  function replace(before, after) {
    const start = source.indexOf(before)
    if (start < 0 || source.indexOf(before,start+1) !== -1)
      throw Error('Expected a unique Emscripten hook for '+before.slice(0,70))
    source = source.slice(0,start)+after+source.slice(start+before.length)
  }
  function block(start,end,after) {
    const a=source.indexOf(start), b=source.indexOf(end,a+start.length)
    if (a<0 || b<0) throw Error('Missing Emscripten block '+start)
    replace(source.slice(a,b),after)
  }

  // Both instances run in the page. Only the Blender instance has a
  // postMessage callback. A single task slot is sufficient on one CPU.
  replace('!!globalThis.window;', '!postMessage;')
  replace('!!globalThis.WorkerGlobalScope;', '!!postMessage;')
  replace('ENVIRONMENT_IS_WORKER && globalThis.name?.startsWith("em-pthread");','ENVIRONMENT_IS_WORKER;')
  block('var coreLimit = Math.max(', 'var startWorker;', 'var coreLimit = 1;\n')
  replace('var pthreadPoolSize = Math.min(10, coreLimit + 2);', 'var pthreadPoolSize = 1;')
  replace('!!globalThis.SharedArrayBuffer;', '!!wasmMemory;')
  replace('var worker = PThread.getNewWorker();','var worker = PThread.unusedWorkers.pop();')
  block('    var pthreadMainJs = _scriptName;', '    worker.workerID =', '    worker = new PageTask();\n')
  replace('new WebAssembly.Instance(wasmModule, getWasmImports())',
          'await WebAssembly.instantiate(wasmModule, getWasmImports())')
  replace('createWasm();\n        run();','createWasm().then(() => run()).catch(window.fail);')
  // Emscripten is scoped to a function. Do not install missing-library
  // getters on the shared Window, or bounce the common GPU shader map.
  block('function hookGlobalSymbolAccess(', 'function missingGlobal(', 'function hookGlobalSymbolAccess() {}\n')
  replace('globalThis.__WGSL_CACHE_PUT__ = (key,wgsl) => postMessage({cmd:"shader",key,wgsl});','')

  block('  // EM_ASM proxying is done', 'function _proc_exit(code)', `  return host.proxy(_pthread_self(), funcIndex, emAsmAddr, callArgs);
};\n`)
  replace('  // Begin ATMODULES hooks', `  if (!ENVIRONMENT_IS_PTHREAD) {
    host.flush = () => __emscripten_check_mailbox();
    host.proxy = (caller, index, address, args) => {
      const previous = PThread.currentProxiedOperationCallerThread;
      PThread.currentProxiedOperationCallerThread = caller;
      try {
        return (address ? ASM_CONSTS[address] : proxiedFunctionTable[index])(...args);
      } finally {
        PThread.currentProxiedOperationCallerThread = previous;
      }
    };
  }`)
  replace('  // prepare imports', `  wasmImports._wasmfs_jsimpl_set_size = (ptr, value, size) => {
    if (wasmFS$backends[ptr >>> 0]) return __wasmfs_jsimpl_set_size(ptr, value, size);
    growMemViews();
    return wait(HEAP32, ptr, value, size);
  };`)
  // The tar provider in src/boot.js returns data synchronously. Resolve
  // requests before returning to the instance which asked for the file.
  const first=source.indexOf('async function _provider_mkdir(')
  const last=source.indexOf('var initRandomFill',first)
  if (first<0 || last<0) throw Error('Missing WasmFS provider')
  const provider=source.slice(first,last)
  replace(provider,provider.replaceAll('async function _provider_', 'function _provider_')
    .replaceAll('await geckoProv','geckoProv').replaceAll('await prov.','prov.'))
  return source
}
