import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'

const read = file => readFileSync(new URL('../'+file, import.meta.url))
const html = read('portable/Blender.html').toString()
const api = runInNewContext(html.slice(0,html.indexOf("if(typeof document==='undefined')"))+
  '({checks, unpack, localFiles, digest})',
  {Blob, Response, DecompressionStream, TextDecoder, Uint8Array, atob, crypto})

test('single HTML includes the current shell and resolves its local extension ID', async () => {
  assert.ok(Buffer.byteLength(html)<250000)
  const files = await api.localFiles()
  for (const name of ['blender.js','boot.js','notices.txt','LICENSE.txt'])
    assert.equal(files[name],read('dist/'+name).toString())
  const manifest = JSON.parse(files['manifest.json'])
  const id = createHash('sha256').update(Buffer.from(manifest.key,'base64')).digest('hex')
    .slice(0,32).replace(/./g,c=>String.fromCharCode(97+parseInt(c,16)))
  assert.ok(html.includes('chrome-extension://'+id+'/index.html'))
  assert.equal(manifest.cross_origin_opener_policy.value,'same-origin')
  assert.equal(manifest.cross_origin_embedder_policy.value,'require-corp')
  assert.equal(manifest.host_permissions,undefined)
  assert.equal(manifest.permissions,undefined)
})

test('all compressed runtime chunks and the shader cache are pinned',async () => {
  assert.equal(Object.keys(api.checks).length,9)
  for(const [name,hash] of Object.entries(api.checks))
    assert.equal(await api.digest(read('dist/'+name)),hash,name)
})

test('reject a different download before unpacking', async () => {
  await assert.rejects(api.unpack(new Uint8Array(16)), /verification failed/)
})
