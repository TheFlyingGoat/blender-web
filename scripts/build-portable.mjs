import {readFileSync,writeFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {gzipSync} from 'node:zlib'
import {createHash} from 'node:crypto'
import {pageRuntime} from './page-runtime.mjs'

const runtimeURL='https://raw.githubusercontent.com/TheFlyingGoat/blender-web/c4fe662bb8a8d110dfe293dc2c0ed8ea949bef2e/dist/'
const file = path => new URL('../'+path,import.meta.url)
const read = path => readFileSync(file(path),'utf8')
const hash = bytes => createHash('sha256').update(bytes)
const template = read('portable/setup.html')
const icon = readFileSync(file('dist/favicon.svg')).toString('base64')
const sizes = JSON.parse(read('dist/manifest.json'))

// Both editions run exactly the same code. Check the Emscripten hooks at
// build time and carry the adapter in the HTML. The smaller file fetches
// the matching upstream glue from the same pinned revision as the engine.
pageRuntime(read('dist/blender.js'))
const script = `(function(){
${read('portable/single-thread.js')}
const bundle = window.__blenderFileRuntime
bundle.singleThread = singleThread
bundle.start = runOnPage
// zstddec asks fetch for its own base64 data URL. Resolve it in memory.
// No other request, even to a sibling local file, is needed or allowed.
function fetch(url) {
  const prefix='data:application/wasm;base64,'
  if (!url.startsWith(prefix)) throw Error('Unexpected file request '+url)
  return Promise.resolve(new Response(bundle.decode(url.slice(prefix.length))))
}
${read('dist/boot.js')}
})()
`
const notices = read('dist/notices.txt')+'\n'+read('dist/LICENSE.txt')
const shell = gzipSync(JSON.stringify({script,notices}),{level:9}).toString('base64')
const hashes = {}
const blocks = []
for(const [base,count] of [['blender.wasm.zst',3],['assets.tar.zst',5],['wgsl-cache.json',1],['blender.js',1]]) {
  for(let i=0;i<count;i++){
    const name=count===1 ? base : base+'.0'+i
    const bytes=readFileSync(file('dist/'+name))
    hashes[name]={size:bytes.length,sha256:hash(bytes).digest('hex')}
    blocks.push('<script type="application/octet-stream" id="'+name+'">'+bytes.toString('base64')+'</script>')
  }
}
// Embed only the reader for the chosen edition. The standalone edition
// has no network transport and its CSP also denies all connections.
function embeddedBytes(name) {
  const block=document.getElementById(name)
  if (!block) throw Error('Missing '+name+'. Download a complete copy of the standalone HTML.')
  return decode(block.textContent)
}
async function githubBytes(name,signal) {
  const response=await fetch(runtimeURL+name,{
    credentials:'omit', redirect:'error', cache:'no-store', referrerPolicy:'no-referrer',
    signal:AbortSignal.any([signal,AbortSignal.timeout(120000)])
  })
  if (!response.ok) throw Error('GitHub returned HTTP '+response.status+' for '+name)
  return new Uint8Array(await response.arrayBuffer())
}

export function buildPortable(offline) {
  const reader='const readBytes = '+(offline?embeddedBytes:githubBytes).toString()+'\n'
  const loader=(pageRuntime.toString()+'\n'+reader+read('portable/launch.js')+read('portable/start.js'))
    .replace('@@RUNTIME@@',offline?'':runtimeURL)
    .replace('@@SHELL@@',shell)
    .replace('@@HASHES@@',JSON.stringify(hashes))
    .replace('@@SIZES@@',JSON.stringify(sizes))
  if (loader.includes('</script>') || loader.includes('@@')) throw Error('Invalid embedded launcher')
  const html=template.replaceAll('@@ICON@@',icon)
    .replace('@@CONNECT@@',offline?"'none'":runtimeURL)
    .replace('@@EDITION@@',offline?'Standalone':'GitHub')
    .replace('@@CSP@@',hash(loader).digest('base64'))
    .replace('@@SCRIPT@@',()=>loader)
    .replace('@@DATA@@',()=>offline?blocks.join('\n'):'')
  return html
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  for(const offline of [false,true]) {
    const filename=offline?'Blender-Offline.html':'Blender.html'
    const html=buildPortable(offline)
    writeFileSync(file('portable/'+filename),html)
    console.log(filename+' is '+Buffer.byteLength(html)+' bytes')
  }
}
