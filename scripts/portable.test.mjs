import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {Script,runInNewContext} from 'node:vm'
import zlib from 'node:zlib'
import {buildPortable} from './build-portable.mjs'
import {pageRuntime} from './page-runtime.mjs'

const read=file=>readFileSync(new URL('../'+file,import.meta.url))
const html=read('portable/Blender.html').toString()

function loader(page,overrides={}) {
  const script=page.slice(page.lastIndexOf('<script>')+8,page.lastIndexOf('</script>'))
  const sha=createHash('sha256').update(script).digest('base64')
  assert.ok(page.includes("'sha256-"+sha+"'"))
  new Script(script)
  const context={Blob,Response,DecompressionStream,Uint8Array,atob,crypto,AbortSignal,AbortController,...overrides}
  return runInNewContext(script.slice(0,script.indexOf('const label='))+
    '({runtimeURL,checks,digest,readPart,loadParts,files,take,unpackShell})',context)
}

test('the small browser launcher is current, self-booting and under 100 KB',async()=>{
  assert.ok(Buffer.byteLength(html)<100000)
  assert.ok(html===buildPortable(false),'Rebuild portable/Blender.html')
  assert.doesNotMatch(html,/require\(|chrome-extension:|showDirectoryPicker|--disable-web-security|--no-sandbox|nodeIntegration|localhost|127\.0\.0\.1/)
  const {script,notices}=await loader(html).unpackShell()
  assert.ok(script.includes(read('dist/boot.js').toString()))
  assert.ok(script.includes(read('portable/single-thread.js').toString()))
  assert.ok(notices.includes(read('dist/LICENSE.txt').toString()))
  const glue=pageRuntime(read('dist/blender.js').toString())
  assert.doesNotMatch(glue,/new Worker\(|!!globalThis\.SharedArrayBuffer/)
  assert.match(glue,/new PageTask\(/)
  assert.match(glue,/await WebAssembly\.instantiate\(wasmModule/)
  new Script(script.replace('/* EMBED_RUNTIME */',()=>glue))
  assert.throws(()=>pageRuntime('mismatched glue'),/Emscripten/)
})

test('the standalone HTML verifies and consumes every embedded part with no network',async()=>{
  const offline=buildPortable(true)
  assert.ok(offline.includes("connect-src 'none'"))
  assert.ok(!offline.includes('raw.githubusercontent.com'))
  assert.ok(!offline.includes('await fetch('))
  const blocks=new Map()
  for(const [,name,textContent] of offline.matchAll(/<script type="application\/octet-stream" id="([^"]+)">([^<]+)<\/script>/g)){
    blocks.set(name,{textContent,remove:()=>blocks.delete(name)})
  }
  assert.equal(blocks.size,10)
  const api=loader(offline,{
    document:{getElementById:name=>blocks.get(name)},
    fetch:()=>assert.fail('unexpected network request')
  })
  assert.equal(api.runtimeURL,'')
  let loaded=0
  await api.loadParts((done,total)=>{
    assert.ok(done>loaded && done<=total)
    loaded=done
  })
  assert.equal(blocks.size,0)
  assert.equal(loaded,Object.values(api.checks).reduce((n,part)=>n+part.size,0))
  for(const name of Object.keys(api.checks)){
    assert.ok(Buffer.from(api.take(name)).equals(read('dist/'+name)),name)
  }
  assert.equal(api.files.size,0)
  await assert.rejects(api.readPart('blender.js'),/Missing/)
})

test('browser downloads use a pinned revision and no credentials or disk cache',async()=>{
  const seen=[]
  const api=loader(html,{fetch:async(url,options)=>{
    assert.equal(options.credentials,'omit')
    assert.equal(options.redirect,'error')
    assert.equal(options.cache,'no-store')
    assert.ok(url.startsWith(api.runtimeURL))
    const name=url.slice(api.runtimeURL.length)
    seen.push(name)
    return new Response(read('dist/'+name))
  }})
  assert.match(api.runtimeURL,/^https:\/\/raw\.githubusercontent\.com\/TheFlyingGoat\/blender-web\/[0-9a-f]{40}\/dist\/$/)
  assert.ok(html.includes('connect-src '+api.runtimeURL))
  await api.loadParts(()=>{})
  await api.loadParts(()=>assert.fail('verified parts were fetched twice'))
  assert.equal(seen.length,10)
  assert.deepEqual(seen.sort(),Object.keys(api.checks).sort())
  assert.ok(Buffer.from(api.take('blender.js')).equals(read('dist/blender.js')))
})

test('network failures and mismatched files cannot start Blender',async()=>{
  const changed=read('dist/blender.js')
  changed[42]^=1
  for(const [response,error] of [
    [new Response('',{status:404}),/HTTP 404/],
    [new Response(changed),/Verification failed/],
    [new Response(changed.subarray(1)),/Verification failed/]
  ]){
    const api=loader(html,{fetch:async()=>response})
    await assert.rejects(api.readPart('blender.js',new AbortController().signal),error)
    assert.equal(api.files.size,0)
  }
})

test('single-thread changes are guarded and yield a valid Blender Wasm module',t=>{
  const apply=runInNewContext(read('portable/single-thread.js')+';singleThread')
  assert.throws(()=>apply(new Uint8Array(0)),/does not match/)
  if(!zlib.zstdDecompressSync) return t.skip('Use Node 22.15+ for native zstd')
  const engine=zlib.zstdDecompressSync(Buffer.concat([0,1,2].map(i=>read('dist/blender.wasm.zst.0'+i))))
  const original=engine[82936964]
  engine[82936964]=0
  assert.throws(()=>apply(engine),/does not match/)
  assert.equal(engine[8932843],3,'no edits may be applied to an unknown build')
  engine[82936964]=original
  const adapted=apply(engine)
  assert.equal(adapted[8932843],2)
  assert.equal(adapted[8933008],2)
  assert.equal(adapted[80607070],65)
  assert.deepEqual([...adapted.subarray(82936964,82936968)],[16,188,4,1])
  assert.equal(WebAssembly.validate(adapted),true)
})
