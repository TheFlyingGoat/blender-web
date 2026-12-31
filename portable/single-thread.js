// The portable page runs the Emscripten host and Blender in separate Wasm
// instances on ONE event loop. No other agent can see this memory. Never send
// a shared buffer via structured clone or depend on cross-origin isolation.
function singleThread(bytes) {
  // These are instruction offsets for the pinned Blender 5.3 Alpha engine.
  // Reject a mismatched binary before changing any of the instructions.
  const edits = [
    // BLI_task_pool_create_background / background_serial. Use the same
    // TaskPoolType::NoThreads (2) as BLI_task_pool_create_no_threads.
    [8932842, [65,3,32,1,32,0], [65,2]],
    [8933007, [65,4,32,1,32,0], [65,2]],
    // Imf::setGlobalThreadCount uses OpenEXR's synchronous mode at zero.
    [80607070, [32,0,16,169,207,137], [65,0]],
    // _do_futex_wait: replace memory.atomic.wait32 with call 572 + nop.
    // Slot 572 already has the exact (i32,i32,i64)->i32 signature. The
    // adapter distinguishes registered WasmFS backends from wait addresses.
    [82936964, [254,1,2,0,33,5], [16,188,4,1]]
  ]
  if (bytes.length !== 145498307 ||
      edits.some(([offset,original])=>original.some((value,i)=>bytes[offset+i]!==value)))
    throw Error('The WebAssembly engine does not match this single-thread build.')
  for (const [offset,,replacement] of edits) bytes.set(replacement,offset)
  return bytes
}

function runOnPage(Module) {
  const host = {}
  // The generated runtime uses a message interface for startup, print hooks
  // and events. A microtask queues those calls without a Worker or a port.
  class PageTask {
    constructor() {
      this.scope = {location}
      runtime({},this.scope,data => queueMicrotask(()=>this.onmessage({data})))
    }
    postMessage(data) {
      queueMicrotask(()=>this.scope.onmessage({data}))
    }
    terminate() {
      this.scope.onmessage = ()=>{}
    }
  }
  function wait(memory,address,expected,nanoseconds) {
    // The memory-backed file provider completes its requests synchronously.
    // Flush its host mailbox before continuing. The WebAssembly wait result
    // codes are 0 for wake, 1 for mismatch and 2 for a timeout. Browser
    // animation frames provide the pacing for Blender's short idle sleeps.
    const index = address >>> 2
    if (Atomics.load(memory,index)!==expected) return 1
    host.flush()
    if (Atomics.load(memory,index)!==expected) return 0
    if (nanoseconds>=0n) return 2
    throw Error('A Blender operation requires another thread and cannot finish in this file.')
  }
  function runtime(Module,self,postMessage) {
    /* EMBED_RUNTIME */
  }
  runtime(Module,window,null)
}
