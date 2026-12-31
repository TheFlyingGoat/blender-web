// This script runs in a browser or as the entry point of a Node.js HTML polyglot.
const release = 'https://github.com/HeyPuter/blender-wasm/releases/download/1.0.0/blender6.tar.gz'
const archiveHash = '4e26d44734d7838300c9849c0f1d673d6fd0460e826af04e72879afac0cbf0f1'
const checks = @@HASHES@@
const shell = '@@SHELL@@'
const decode = data => new TextDecoder().decode(data)
const inflate = async data => new Uint8Array(await new Response(
  new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))
).arrayBuffer())
async function digest(bytes) {
  const hash = await crypto.subtle.digest('SHA-256',bytes)
  return [...new Uint8Array(hash)].map(x=>x.toString(16).padStart(2,'0')).join('')
}
async function localFiles() {
  const payload = Uint8Array.from(atob(shell),c=>c.charCodeAt(0))
  return JSON.parse(decode(await inflate(payload)))
}
async function unpack(archive) {
  if (await digest(archive) !== archiveHash) throw Error('File verification failed. Use the original blender6.tar.gz from the download link.')
  const tar = await inflate(archive)
  const files = {}
  // Never use a tar path as a filesystem path. Only read the three pinned resources.
  for (let offset=0; offset+512<=tar.length && tar[offset];) {
    const name = decode(tar.subarray(offset,offset+100)).split('\0')[0]
    const size = parseInt(decode(tar.subarray(offset+124,offset+136)),8)
    offset+=512
    if (name==='dist/wgsl-cache.json') files['wgsl-cache.json']=tar.subarray(offset,offset+size)
    if (name==='dist/assets.tar.zst' || name==='dist/blender.wasm.zst') {
      const step=8*1024*1024
      for (let i=0;i*step<size;i++) files[name.slice(5)+'.0'+i]=tar.subarray(offset+i*step,offset+Math.min(size,(i+1)*step))
    }
    offset+=Math.ceil(size/512)*512
  }
  for(const [name,hash] of Object.entries(checks)) {
    if (!files[name] || await digest(files[name])!==hash) throw Error('Invalid release component '+name)
  }
  return {...files, ...await localFiles()}
}

// Only the local extension entry page is visible to file URLs. It has no
// access to the source file, other sites, or arbitrary files on the device.
async function openInstalled(retries = 0) {
  const target='chrome-extension://@@ID@@/index.html'
  for(let attempt=0; attempt<=retries; attempt++) {
    try {
      if ((await fetch(target,{cache:'no-store'})).ok) {
        location.replace(target)
        return true
      }
    } catch { /* Not yet installed in this browser profile. */ }
    if(attempt<retries) await new Promise(resolve=>setTimeout(resolve,250))
  }
  return false
}

async function setup() {
  const status = document.querySelector('#status')
  const auto = location.hash==='#launch'
  if(location.protocol==='file:' && location.hash!=='#setup' && await openInstalled(auto ? 16 : 0)) return
  document.querySelector('main').hidden=false
  document.querySelector('#waiting').hidden=true
  document.querySelector('#open').onclick=async()=>{
    if(!await openInstalled()) document.querySelector('#missing').textContent='Load the folder in this browser profile first, or choose Blender Web (Offline) in the extensions menu.'
  }
  if(auto) status.textContent='This browser did not load the local extension. Use Load unpacked with the app folder printed in the terminal.'
  const input = document.querySelector('#archive')
  const choose = document.querySelector('#choose')
  const save = document.querySelector('#save')
  let files
  if (!window.showDirectoryPicker || !window.DecompressionStream) {
    status.textContent='Open this file in a recent desktop Chrome or Chromium browser, or use the Node.js option below.'
    choose.disabled=true
    return
  }
  choose.onclick=()=>input.click()
  input.onchange=async()=>{
    const file=input.files[0]
    if (!file) return
    input.value=''
    save.disabled=choose.disabled=true
    status.textContent='Verifying the GitHub release…'
    try {
      if (file.size!==60396850) throw Error('Expected the original 60 MB blender6.tar.gz archive.')
      files=await unpack(await file.arrayBuffer())
      save.disabled=false
      status.textContent='Verified. Choose a location for the new folder.'
    } catch(e) { status.textContent=e.message }
    finally { choose.disabled=false }
  }
  save.onclick=async()=>{
    choose.disabled=save.disabled=true
    try {
      const parent=await showDirectoryPicker({mode:'readwrite'})
      const folder=await parent.getDirectoryHandle('Blender Web',{create:true})
      for await (const entry of folder.keys()) throw Error('Blender Web already contains files. Pick a different location to avoid overwriting them.')
      status.textContent='Writing the verified files…'
      for(const [name,data] of Object.entries(files)) {
        const target=await folder.getFileHandle(name,{create:true})
        const stream=await target.createWritable()
        await stream.write(data)
        await stream.close()
      }
      status.textContent='Ready. Select “'+parent.name+' / Blender Web” in Load unpacked below.'
    } catch(e) { status.textContent=e.name==='AbortError'?'Folder selection cancelled.':e.message }
    finally { choose.disabled=save.disabled=false }
  }
}

async function launch() {
  const fs=require('node:fs')
  const path=require('node:path')
  const os=require('node:os')
  const {spawn}=require('node:child_process')
  const {createHash}=require('node:crypto')
  const home=os.homedir()
  const base=process.env.XDG_DATA_HOME || process.env.LOCALAPPDATA || path.join(home,'.local/share')
  const root=path.resolve(base,'blender-web-portable')
  const folder=path.join(root,'app')
  fs.mkdirSync(root,{recursive:true,mode:0o700})
  const source=await localFiles()
  const valid=(name,hash)=>{
    try {return createHash('sha256').update(fs.readFileSync(path.join(folder,name))).digest('hex')===hash}
    catch {return false}
  }
  const intact=Object.entries(checks).every(([name,hash])=>valid(name,hash))
  let files=source
  if(!intact) {
    if(process.argv.includes('--offline')) throw Error('The cached engine is missing or damaged. Run again without --offline to download it.')
    console.log('Downloading Blender from GitHub (60 MB)…')
    const response=await fetch(release,{credentials:'omit',signal:AbortSignal.timeout(300000)})
    if(!response.ok) throw Error('GitHub download failed (HTTP '+response.status+')')
    console.log('Checking the release…')
    files=await unpack(await response.arrayBuffer())
  }
  fs.mkdirSync(folder,{recursive:true,mode:0o700})
  for(const [name,data] of Object.entries(files)) {
    if(intact && valid(name,createHash('sha256').update(data).digest('hex'))) continue
    const target=path.join(folder,name)
    const tmp=target+'.'+process.pid+'.tmp'
    fs.writeFileSync(tmp,data,{flag:'wx'})
    fs.renameSync(tmp,target)
  }
  const dir=fs.realpathSync(folder)
  console.log('Offline app ready at '+dir)
  if(process.argv.includes('--prepare-only')) return
  const candidates=[
    process.env.BLENDER_CHROMIUM,
    path.join(home,'.cache/ms-playwright/chromium-1254/chrome-linux64/chrome'),
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ...process.env.PATH.split(path.delimiter).flatMap(p=>['chromium','chromium-browser','chromium.exe'].map(bin=>path.join(p,bin)))
  ]
  const chrome=candidates.find(p=>p && fs.existsSync(p))
  if(!chrome) {
    console.log('Open chrome://extensions, enable Developer mode and Load unpacked using the folder above.')
    return
  }
  const url=require('node:url').pathToFileURL(__filename).href+'#launch'
  const args=['--no-first-run','--no-default-browser-check','--disable-background-networking',
    '--user-data-dir='+path.join(root,'profile'),'--load-extension='+dir,
    '--app='+url,'--window-size=1440,900']
  const env={...process.env}
  if(process.platform==='linux') {
    args.push('--enable-features=Vulkan')
    if(env.DISPLAY) args.push('--ozone-platform=x11','--use-angle=vulkan','--disable-vulkan-surface')
    if(process.argv.includes('--performance')) env.VK_DRIVER_FILES='/usr/share/vulkan/icd.d/nvidia_icd.json'
  }
  console.log('Launching Chromium…')
  const child=spawn(chrome,args,{env,detached:true,stdio:'ignore'})
  child.on('error',e=>{console.error(e.message);process.exitCode=1})
  child.unref()
}

if(typeof document==='undefined') launch().catch(e=>{console.error(e.message);process.exitCode=1})
else setup()
