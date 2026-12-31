const label=document.querySelector('#status')
const bar=document.querySelector('progress')
const retry=document.querySelector('#retry')
const license=document.querySelector('#license')
const splash=document.querySelector('#splash')
let started=false
window.fail=error=>{
  console.error(error)
  label.textContent=error?.message||String(error)
  bar.hidden=true
  retry.hidden=false
  splash.classList.remove('done')
}

async function launch() {
  if(started) return location.reload()
  retry.hidden=true
  bar.hidden=false
  bar.removeAttribute('value')
  label.textContent='Checking graphics support…'
  if (!globalThis.crypto?.subtle)
    throw Error('This browser cannot verify the Blender files. Open the HTML directly in a current desktop browser.')
  if (!navigator.gpu || !await navigator.gpu.requestAdapter({powerPreference:'low-power'}))
    throw Error('This browser has no usable WebGPU adapter. Open this file in a WebGPU-capable browser with graphics acceleration enabled.')
  if (!HTMLCanvasElement.prototype.transferControlToOffscreen || !window.DecompressionStream)
    throw Error('This browser lacks OffscreenCanvas or gzip support. Try a current desktop browser.')
  const action=runtimeURL ? 'Downloading from GitHub' : 'Reading embedded files'
  label.textContent=action+'…'
  await loadParts((done,total)=>{
    bar.value=done/total*100
    label.textContent=action+' · '+(done/1e6).toFixed(1)+' / '+(total/1e6).toFixed(1)+' MB'
  })
  started=true
  window.__blenderFileRuntime={take,sizes:@@SIZES@@,decode}
  const {script}=await app
  const glue=new TextDecoder().decode(take('blender.js'))
  const runtime=script.replace('/* EMBED_RUNTIME */',()=>pageRuntime(glue))
  const code=document.createElement('script')
  const url=URL.createObjectURL(new Blob([runtime],{type:'text/javascript'}))
  code.src=url
  code.onload=()=>URL.revokeObjectURL(url)
  code.onerror=()=>{URL.revokeObjectURL(url);fail('The embedded Blender runtime could not start.')}
  document.head.appendChild(code)
}
window.addEventListener('unhandledrejection',e=>{
  if(!window.__BGUI__?.window) fail(e.reason)
})
const app=unpackShell()
app.then(({notices})=>{
  license.href=URL.createObjectURL(new Blob([notices],{type:'text/plain;charset=utf-8'}))
},fail)
retry.addEventListener('click',()=>launch().catch(fail))
launch().catch(fail)
