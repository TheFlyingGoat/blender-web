import assert from 'node:assert/strict'
import {test} from 'node:test'
import {fileURLToPath} from 'node:url'
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'

const read = file => readFileSync(new URL('../'+file, import.meta.url))
const html = read('portable/Blender.html').toString()
function launcher(fetch, overrides={}) {
  return runInNewContext(html.slice(0,html.indexOf("if(typeof document==='undefined')"))+
    '({runtimeURL, checks, downloadFiles, localFiles, digest, openWindow})',
    {Blob, Response, DecompressionStream, Uint8Array, atob, crypto, fetch, AbortController, AbortSignal, URL, require:createRequire(import.meta.url), ...overrides})
}

test('single HTML contains the current shell and no extension installer', async () => {
  assert.ok(Buffer.byteLength(html)<100000)
  const files = await launcher().localFiles()
  for (const name of ['boot.js','notices.txt','LICENSE.txt'])
    assert.equal(files[name],read('dist/'+name).toString())
  assert.equal(files['manifest.json'],read('dist/manifest.json').toString())
  assert.equal(files['start.js'],read('portable/start.js').toString())
  assert.match(files['index.html'],/src="start.js"/)
  assert.doesNotMatch(html,/chrome-extension:|chrome:\/\/extensions|--load-extension|--no-sandbox|--disable-web-security|--remote-debugging|showDirectoryPicker/)
})

test('the only downloads are pinned GitHub runtime files',async () => {
  const {checks,runtimeURL,digest}=launcher()
  assert.match(runtimeURL,/^https:\/\/raw\.githubusercontent\.com\/TheFlyingGoat\/blender-web\/[0-9a-f]{40}\/dist\/$/)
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

test('offline loads verify local files without network access', async () => {
  const api=launcher(()=>assert.fail('unexpected fetch'))
  const dir=new URL('../dist/',import.meta.url)
  await api.downloadFiles(['blender.js'],(name,bytes)=>{
    assert.deepEqual(bytes,read('dist/'+name))
  },fileURLToPath(dir))
})

test('the isolated window reuses verified parts in RAM across reloads', async () => {
  let handle,windowOptions,sandbox=false
  const noop=()=>{}
  const ses={
    setPermissionRequestHandler:noop,setPermissionCheckHandler:noop,on:noop,
    protocol:{handle(scheme,callback){assert.equal(scheme,'blender');handle=callback}}
  }
  const electron={
    protocol:{registerSchemesAsPrivileged([entry]){assert.equal(entry.privileges.secure,true)}},
    app:{enableSandbox(){sandbox=true},setName:noop,commandLine:{appendSwitch:noop},whenReady:noop},
    session:{fromPartition(name,options){
      assert.doesNotMatch(name,/^persist:/)
      assert.equal(options.cache,false)
      return ses
    }},
    BrowserWindow:class {
      constructor(options){windowOptions=options;this.webContents={setWindowOpenHandler:noop,on:noop}}
      setMenu(){} on(){} loadURL(url){assert.equal(url,'blender://local/index.html')}
    }
  }
  let requests=0
  const api=launcher(async url=>{
    requests++
    return new Response(read('dist/'+new URL(url).pathname.split('/').pop()))
  },{require:id=>id==='electron'?electron:createRequire(import.meta.url)(id),process:{env:{}}})
  await api.openWindow()
  assert.ok(sandbox)
  const prefs=windowOptions.webPreferences
  assert.equal(prefs.sandbox,true)
  assert.equal(prefs.contextIsolation,true)
  assert.equal(prefs.nodeIntegration,false)
  assert.equal(prefs.devTools,false)
  assert.equal(prefs.session,ses)
  const get=name=>handle({url:'blender://local/'+name,method:'GET'})
  const index=get('index.html')
  assert.equal(index.headers.get('Cross-Origin-Opener-Policy'),'same-origin')
  assert.equal(index.headers.get('Cross-Origin-Embedder-Policy'),'require-corp')
  assert.equal(index.headers.get('Cache-Control'),'no-store')
  assert.equal(handle({url:'blender://other/index.html',method:'GET'}).status,403)
  assert.equal(get('missing').status,404)
  const progress=()=>get('progress.json').json()
  const first=await progress()
  assert.equal(first.done,0)
  assert.ok(first.total>0)
  let result=first
  for(let i=0;i<500 && result.done<result.total;i++){
    await new Promise(resolve=>setTimeout(resolve,10))
    result=await progress()
    assert.equal(result.error,'')
  }
  assert.equal(result.done,first.total)
  assert.deepEqual(Buffer.from(await get('blender.js').arrayBuffer()),read('dist/blender.js'))
  get('index.html')
  assert.deepEqual(await progress(),result)
  assert.equal(requests,Object.keys(api.checks).length)
})
