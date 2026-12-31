// This script runs in a browser or as the entry point of a Node.js HTML polyglot.
// Fetch the exact runtime this launcher was built for, without credentials.
const runtimeURL = '@@RUNTIME@@'
const checks = @@HASHES@@
const shell = '@@SHELL@@'
const progressTotal = Object.values(checks).reduce((total,file)=>total+file.size,0)
async function digest(bytes) {
  const hash = await crypto.subtle.digest('SHA-256',bytes)
  return [...new Uint8Array(hash)].map(x=>x.toString(16).padStart(2,'0')).join('')
}
async function localFiles() {
  const payload = Uint8Array.from(atob(shell),c=>c.charCodeAt(0))
  const data = new Blob([payload]).stream().pipeThrough(new DecompressionStream('gzip'))
  return new Response(data).json()
}

async function downloadFile(name,signal) {
  const file = checks[name]
  const response = await fetch(runtimeURL+name,{
    credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
    signal:AbortSignal.any([signal,AbortSignal.timeout(120000)])
  })
  if (!response.ok) throw Error('GitHub returned HTTP '+response.status+' for '+name)
  const data = new Uint8Array(await response.arrayBuffer())
  if (data.length!==file.size || await digest(data)!==file.sha256)
    throw Error('Verification failed for '+name+'. No unverified data was installed.')
  return data
}

// Bound parallel transfers and stop the rest if any one fails. The caller can
// reuse verified parts on retry without trusting anything from the network.
async function downloadFiles(names,save) {
  const pending = names.values()
  const controller = new AbortController()
  async function worker() {
    for (const name of pending) {
      if (controller.signal.aborted) return
      const data = await downloadFile(name,controller.signal)
      if (controller.signal.aborted) return
      await save(name,data)
    }
  }
  try {
    await Promise.all(Array.from({length:Math.min(3,names.length)},worker))
  } finally {
    controller.abort()
  }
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
  const install = document.querySelector('#install')
  const progress = document.querySelector('progress')
  const verified = new Map()
  if (!window.showDirectoryPicker || !window.DecompressionStream || !window.AbortSignal?.any) {
    status.textContent='Open this file in a recent desktop Chrome or Chromium browser, or use the Node.js option below.'
    install.disabled=true
    return
  }
  function report() {
    progress.max=progressTotal
    progress.value=[...verified.values()].reduce((sum,part)=>sum+part.length,0)
    status.textContent='Verified '+(progress.value/1e6).toFixed(1)+' of '+(progressTotal/1e6).toFixed(1)+' MB from GitHub'
  }
  async function ensureEmpty(folder) {
    for await (const entry of folder.keys())
      throw Error('Blender Web already contains files. Choose a different location to avoid overwriting them.')
  }
  install.onclick=async()=>{
    install.disabled=true
    try {
      const parent=await showDirectoryPicker({mode:'readwrite'})
      const folder=await parent.getDirectoryHandle('Blender Web',{create:true})
      await ensureEmpty(folder)
      progress.hidden=false
      report()
      await downloadFiles(Object.keys(checks).filter(name=>!verified.has(name)),(name,data)=>{
        verified.set(name,data)
        report()
      })
      status.textContent='Writing the verified files…'
      const files=await localFiles()
      await ensureEmpty(folder)
      // Write the extension manifest last so an incomplete install cannot load.
      const manifest=files['manifest.json']
      delete files['manifest.json']
      for(const [name,data] of [...verified,...Object.entries(files),['manifest.json',manifest]]) {
        const target=await folder.getFileHandle(name,{create:true})
        const stream=await target.createWritable()
        await stream.write(data)
        await stream.close()
      }
      verified.clear()
      status.textContent='Ready. Select “'+parent.name+' / Blender Web” in Load unpacked below.'
      install.textContent='Installed'
      return
    } catch(e) {
      status.textContent=e.name==='AbortError'?'Folder selection cancelled.':e.message
      install.textContent='Try again'
    } finally { progress.hidden=true }
    install.disabled=false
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
  const missing=Object.keys(checks).filter(name=>!valid(name,checks[name].sha256))
  if(missing.length && process.argv.includes('--offline'))
    throw Error('The cached engine is missing or damaged. Run again without --offline to download it.')
  fs.mkdirSync(folder,{recursive:true,mode:0o700})
  function write(name,data) {
    const target=path.join(folder,name)
    const tmp=target+'.'+process.pid+'.tmp'
    fs.writeFileSync(tmp,data,{flag:'wx'})
    fs.renameSync(tmp,target)
  }
  if(missing.length) {
    console.log('Downloading '+missing.length+' verified files from TheFlyingGoat/blender-web…')
    await downloadFiles(missing,write)
  }
  for(const [name,data] of Object.entries(source)) {
    if(!valid(name,createHash('sha256').update(data).digest('hex'))) write(name,data)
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
