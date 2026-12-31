import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'

const read = file => readFileSync(new URL('../'+file, import.meta.url))
const html = read('portable/Blender.html').toString()
function launcher(fetch) {
  return runInNewContext(html.slice(0,html.indexOf("if(typeof document==='undefined')"))+
    '({runtimeURL, checks, downloadFiles, localFiles, digest})',
    {Blob, Response, DecompressionStream, Uint8Array, atob, crypto, fetch, AbortController, AbortSignal})
}

test('single HTML includes the current shell and resolves its local extension ID', async () => {
  assert.ok(Buffer.byteLength(html)<100000)
  const files = await launcher().localFiles()
  for (const name of ['boot.js','notices.txt','LICENSE.txt'])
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

test('browser and Node use only the pinned GitHub runtime for downloads',async () => {
  const {checks,runtimeURL,digest}=launcher()
  assert.match(runtimeURL,/^https:\/\/raw\.githubusercontent\.com\/TheFlyingGoat\/blender-web\/[0-9a-f]{40}\/dist\/$/)
  assert.ok(html.match(/<meta http-equiv="Content-Security-Policy"[^>]+>/)[0].includes(runtimeURL))
  assert.ok(!html.includes('blender6.tar.gz'))
  assert.equal(Object.keys(checks).length,10)
  assert.ok(checks['blender.js'])
  for(const [name,file] of Object.entries(checks)) {
    const bytes=read('dist/'+name)
    assert.equal(file.size,bytes.length)
    assert.equal(file.sha256,await digest(bytes),name)
  }
})

test('retrieve just the requested parts and save verified bytes',async () => {
  const names=['blender.js','wgsl-cache.json']
  const seen=[]
  const api=launcher(async(url,options)=>{
    const name=names[seen.length]
    assert.equal(url,api.runtimeURL+name)
    assert.equal(options.credentials,'omit')
    assert.equal(options.redirect,'error')
    seen.push(name)
    return new Response(read('dist/'+name))
  })
  const saved = []
  await api.downloadFiles(names,(name,data)=>{
    assert.deepEqual(Buffer.from(data),read('dist/'+name))
    saved.push(name)
  })
  assert.deepEqual(seen,names)
  assert.deepEqual(saved.sort(),names)
})

test('reject HTTP errors and tampering before writing a part',async () => {
  const altered=read('dist/blender.js')
  altered[42]^=1
  for(const [response,error] of [
    [new Response('',{status:404}),/HTTP 404/],
    [new Response(altered),/Verification failed/],
    [new Response(altered.subarray(1)),/Verification failed/]
  ]) {
    const api=launcher(async()=>response)
    await assert.rejects(api.downloadFiles(['blender.js'],()=>assert.fail('bad data was saved')),error)
  }
})
