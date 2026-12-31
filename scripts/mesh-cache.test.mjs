import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'
import {runInNewContext} from 'node:vm'

// Exercise the actual Emscripten glue without starting a GPU or loading Wasm.
const glue = readFileSync(new URL('../dist/blender.js', import.meta.url), 'utf8')
function fixture(wasmMemory) {
  const source = glue.slice(glue.indexOf('class MeshUpload {'), glue.indexOf('  importJsAdapter:')) + '};\n' +
    glue.slice(glue.indexOf('function _emwgpuDelete('), glue.indexOf('function _emwgpuDeviceCreateBuffer(')) +
    '({MeshUpload, WebGPU, release: _emwgpuDelete})'
  const {MeshUpload, WebGPU, release} = runInNewContext(source, {assert, atob, wasmMemory})
  const device = {createBuffer: () => ({})}
  const writes = []
  const queue = {writeBuffer: (buffer, offset, words) => writes.push(words.slice())}
  function upload(words, gpu = device, usage = 172) {
    const record = new MeshUpload(gpu, {usage, size: words.byteLength})
    WebGPU.Internals.jsObjectInsert(1, record)
    record.upload(queue, words)
    return record
  }
  return {MeshUpload, WebGPU, release, upload, writes, device}
}

test('skip identical uploads but verify edits outside the sampled words', () => {
  const {release, upload, writes} = fixture()
  const data = new Uint32Array(1024)
  const first = upload(data)
  release(1)
  assert.equal(upload(data).buffer, first.buffer)
  release(1)
  assert.equal(writes.length, 1)
  data[781] = 0x80000000
  upload(data)
  assert.equal(writes.length, 2)
  assert.deepEqual([...writes[1]], [...data])
})

test('keep released buffers exclusive until all draws are submitted', () => {
  const {MeshUpload, release, upload} = fixture()
  const data = new Uint32Array(1024)
  const first = upload(data)
  const commands = [{}, {}]
  for (const command of commands) {
    MeshUpload.reads.set(command, new Set())
    for (let i=0; i<2; i++) assert.equal(MeshUpload.drawBuffer(command, 1), first.buffer)
  }
  release(1)
  MeshUpload.submitted([commands[0]])
  assert.notEqual(upload(data).buffer, first.buffer)
  MeshUpload.submitted([commands[1]])
  assert.equal(upload(data).buffer, first.buffer)
})

test('generic access invalidates snapshots and usage and device must match', () => {
  const {WebGPU, release, upload, device, writes} = fixture()
  const data = new Uint32Array(1024)
  const first = upload(data)
  assert.equal(WebGPU.getJsObject(1), first.buffer)
  release(1)
  const second = upload(data)
  assert.notEqual(second.buffer, first.buffer)
  release(1)
  assert.notEqual(upload(data, device, 156).buffer, second.buffer)
  release(1)
  assert.notEqual(upload(data, {...device}).buffer, second.buffer)
  assert.equal(writes.length, 4)
})

test('limit snapshots across active and free handles without changing live buffers', () => {
  const {MeshUpload, release, upload, WebGPU} = fixture()
  MeshUpload.budget = 4096
  const data = new Uint32Array(1024)
  const first = upload(data)
  WebGPU.Internals.jsObjectInsert(2, first)
  const second = upload(data)
  assert.equal(first.snapshot, null)
  assert.equal(WebGPU.getJsObject(2), first.buffer)
  release(1)
  data[0]++
  upload(data)
  assert.equal(second.snapshot, null)
  assert.equal(MeshUpload.bytes, 4096)
  assert.equal(MeshUpload.free.size, 0)
})

test('compare unaligned SIMD blocks, tails and edited words in a growing Wasm heap', t => {
  const heap = new WebAssembly.Memory({initial:1, maximum:4, shared:true})
  const {MeshUpload, upload, release, writes} = fixture(heap)
  const supported = WebAssembly.validate(Buffer.from(MeshUpload.comparator, 'base64'))
  if (!supported && Number(process.versions.node.split('.')[0]) < 22) {
    return t.skip('Node version lacks Wasm multi-memory')
  }
  let data = new Uint32Array(heap.buffer, 20, 1037)
  data.fill(0x7fc00001)
  MeshUpload.budget = data.byteLength
  const initial = upload(data)
  assert.ok(MeshUpload.kernel)
  assert.equal(initial.snapshot.buffer, MeshUpload.kernel.cache.buffer)
  release(1)
  heap.grow(1)
  data = new Uint32Array(heap.buffer, 20, 1037)
  for (let i = 0; i < data.length; ++i) {
    upload(data)
    release(1)
    assert.equal(writes.length, i + 1)
    data[i] ^= 1
    upload(data)
    release(1)
    assert.equal(writes.length, i + 2)
  }
  assert.equal(MeshUpload.bytes, data.byteLength)
})

test('merge released ranges, including isolated holes and both neighbors', () => {
  const heap = new WebAssembly.Memory({initial:1, maximum:2, shared:true})
  const {MeshUpload} = fixture(heap)
  const views = Array.from({length:6}, () => MeshUpload.allocate(1024))
  if (!MeshUpload.kernel) return
  assert.equal(views[5].byteOffset, 5*4096)
  for (const index of [3,5,1,4,0,2]) MeshUpload.releaseRange(views[index])
  assert.equal(MeshUpload.holes.length, 1)
  assert.deepEqual([...MeshUpload.holes[0]], [0, MeshUpload.budget])
  const full = MeshUpload.allocate(MeshUpload.budget/4)
  assert.equal(MeshUpload.allocate(1), null)
  MeshUpload.releaseRange(full)
  assert.equal(MeshUpload.allocate(1).byteOffset, 0)
})

test('evicting live snapshots never aliases a retained copy during reuse', () => {
  const heap = new WebAssembly.Memory({initial:1, maximum:2, shared:true})
  const {MeshUpload, upload, release} = fixture(heap)
  MeshUpload.budget = 3*4096
  const data = new Uint32Array(heap.buffer, 4, 1024)
  for (let i = 0; i < 120; i++) {
    data[0] = i
    upload(data)
    release(1)
    upload(data)
    release(1)
    const live = [...MeshUpload.retained]
    assert.equal(live.length, Math.min(i+1,3))
    live.forEach((item, j) => assert.equal(item.snapshot[0], i-live.length+j+1))
    assert.ok(MeshUpload.bytes <= MeshUpload.budget)
  }
})
