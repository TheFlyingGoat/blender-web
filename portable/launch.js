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

async function downloadFile(name,signal,offlineDir) {
  const file = checks[name]
  let data
  if (offlineDir) {
    data = await require('node:fs/promises').readFile(require('node:path').join(offlineDir,name))
  } else {
    const response = await fetch(runtimeURL+name,{
      credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
      signal:AbortSignal.any([signal,AbortSignal.timeout(120000)])
    })
    if (!response.ok) throw Error('GitHub returned HTTP '+response.status+' for '+name)
    data = new Uint8Array(await response.arrayBuffer())
  }
  if (data.length!==file.size || await digest(data)!==file.sha256)
    throw Error('Verification failed for '+name+'. Discarded the unverified data.')
  return data
}

// Bound parallel transfers and stop the rest if any one fails. The caller can
// reuse verified parts on retry without trusting anything from the network.
async function downloadFiles(names,save,offlineDir) {
  const pending = names.values()
  const controller = new AbortController()
  async function worker() {
    for (const name of pending) {
      if (controller.signal.aborted) return
      const data = await downloadFile(name,controller.signal,offlineDir)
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

// An in-process protocol supplies isolation headers. There is no TCP listener,
// disk-backed HTTP cache or Node access in the document that runs Blender.
async function openWindow() {
  const {app,BrowserWindow,session,protocol}=require('electron')
  const fs=require('node:fs')
  const path=require('node:path')
  const origin='blender://local/'
  protocol.registerSchemesAsPrivileged([{
    scheme:'blender',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true}
  }])
  app.enableSandbox()
  app.setName('Blender Web')
  app.commandLine.appendSwitch('disable-gpu-shader-disk-cache')
  app.commandLine.appendSwitch('disable-http-cache')
  await app.whenReady()
  const files=new Map(Object.entries(await localFiles()))
  const offlineDir=process.env.BLENDER_OFFLINE_DIR
  const progress={done:0,total:progressTotal,offline:!!offlineDir,error:''}
  let loading=false
  async function prepare() {
    if (loading || progress.done===progress.total) return
    loading=true
    progress.error=''
    try {
      await downloadFiles(Object.keys(checks).filter(name=>!files.has(name)),(name,data)=>{
        files.set(name,data)
        progress.done+=data.byteLength
      },offlineDir)
    } catch (e) {
      progress.error=(offlineDir?'Local runtime unavailable. ':'Cannot load Blender from GitHub. ')+e.message
    } finally {loading=false}
  }
  const ses=session.fromPartition('blender-memory',{cache:false})
  ses.setPermissionRequestHandler((_contents,_permission,callback)=>callback(false))
  ses.setPermissionCheckHandler(()=>false)
  const headers={
    'Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp',
    'Cross-Origin-Resource-Policy':'same-origin','Cache-Control':'no-store',
    'Content-Security-Policy':"default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' data:; worker-src 'self'; style-src 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'"
  }
  const types={html:'text/html; charset=utf-8',js:'text/javascript',json:'application/json',svg:'image/svg+xml',txt:'text/plain; charset=utf-8'}
  ses.protocol.handle('blender', request=>{
    if (!request.url.startsWith(origin) || request.method!=='GET') return new Response(null,{status:403})
    const name=new URL(request.url).pathname.slice(1)
    if(name==='index.html') progress.error=''
    if(name==='progress.json' && !progress.error) void prepare()
    const data=name==='progress.json' ? JSON.stringify(progress) : files.get(name)
    if (data===undefined) return new Response(null,{status:404})
    return new Response(data,{headers:{...headers,'Content-Type':types[name.split('.').pop()] || 'application/octet-stream'}})
  })
  const win=new BrowserWindow({
    width:1440,height:900,backgroundColor:'#272727',title:'Blender Web',
    webPreferences:{session:ses,contextIsolation:true,sandbox:true,nodeIntegration:false,devTools:false}
  })
  win.setMenu(null)
  win.webContents.setWindowOpenHandler(({url})=>({
    action:url===origin+'notices.txt'?'allow':'deny'
  }))
  win.webContents.on('will-navigate',(e,url)=>{if(!url.startsWith(origin)) e.preventDefault()})
  win.on('closed',()=>app.quit())
  const pendingSaves=new Set()
  function notify(message) {
    if(!win.isDestroyed()) {
      win.webContents.executeJavaScript('window.__blenderNotify?.('+JSON.stringify(message)+')').catch(()=>{})
    }
  }
  win.on('close',event=>{
    if(pendingSaves.size) {
      event.preventDefault()
      notify('Finishing your save. Close the window after it completes.')
    }
  })
  ses.on('will-download',(event,item)=>{
    if(!item.getURL().startsWith('blob:'+origin)) return event.preventDefault()
    const name=path.basename(item.getFilename()).replace(/[\\/:*?"<>|]/g,'_')
    if(!name || name.startsWith('.')) return event.preventDefault()
    try {
      const dir=app.getPath('downloads')
      fs.mkdirSync(dir,{recursive:true})
      const {ext,name:base}=path.parse(name)
      let dest=path.join(dir,name)
      for(let i=1;pendingSaves.has(dest)||fs.lstatSync(dest,{throwIfNoEntry:false});++i)
        dest=path.join(dir,base+' ('+i+')'+ext)
      item.setSavePath(dest)
      pendingSaves.add(dest)
      item.once('done',(_event,state)=>{
        pendingSaves.delete(dest)
        notify(state==='completed'?'Saved '+dest:'Save failed. Please export again before closing.')
      })
    } catch(error) {
      event.preventDefault()
      notify('Cannot save to Downloads. '+error.message)
    }
  })
  await win.loadURL(origin+'index.html')
}

async function launch() {
  const fs=require('node:fs')
  const path=require('node:path')
  const os=require('node:os')
  const {spawn}=require('node:child_process')
  const args=process.argv.slice(2)
  const perf=args.includes('--performance')
  const env={...process.env}
  if(args.includes('--offline')) {
    env.BLENDER_OFFLINE_DIR=path.resolve(env.BLENDER_WEB_DIST||path.join(__dirname,'../dist'))
  } else delete env.BLENDER_OFFLINE_DIR
  const linux=process.platform==='linux'
  const exe=process.platform==='win32'?'electron.exe':'electron'
  const candidates=[
    env.BLENDER_ELECTRON,
    path.join(os.homedir(),'.local/opt/blender-web/electron',exe),
    '/Applications/Electron.app/Contents/MacOS/Electron',
    ...(env.PATH||'').split(path.delimiter).filter(Boolean).map(dir=>path.join(dir,exe))
  ]
  let binary=candidates.find(f=>f && fs.existsSync(f))
  if(!binary) {
    try {binary=require('electron')} catch {}
  }
  if(!binary) throw Error('Install Electron or set BLENDER_ELECTRON to its executable.')
  // Electron treats .html as a plain web page. Give it a temporary CommonJS
  // entry point. All runtime bytes stay in the main process, never in this file.
  const temp=linux && fs.existsSync('/dev/shm')?'/dev/shm':os.tmpdir()
  const profile=fs.mkdtempSync(path.join(temp,'blender-web-'))
  try {
    const main=path.join(profile,'launcher.cjs')
    fs.writeFileSync(main,'require('+JSON.stringify(__filename)+')\n',{mode:0o600})
    const flags=['--user-data-dir='+profile,'--disable-background-networking']
    if(linux) {
      env.XDG_CACHE_HOME=path.join(profile,'cache')
      env.XDG_CONFIG_HOME=path.join(profile,'config')
      env.XDG_STATE_HOME=path.join(profile,'state')
      env.MESA_SHADER_CACHE_DISABLE='true'
      env.__GL_SHADER_DISK_CACHE='0'
      env.TMPDIR=profile
      flags.push('--enable-features=Vulkan')
      if(env.DISPLAY) flags.push('--ozone-platform=x11','--use-angle=vulkan','--disable-vulkan-surface')
      const nvidia='/usr/share/vulkan/icd.d/nvidia_icd.json'
      if(perf && fs.existsSync(nvidia)) env.VK_DRIVER_FILES=nvidia
    }
    const child=spawn(binary,[...flags,main],{env,stdio:'inherit'})
    await new Promise((resolve,reject)=>{
      child.once('error',reject)
      child.once('exit',code=>{process.exitCode=code??1;resolve()})
    })
  } finally {
    await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:6,retryDelay:100})
  }
}

if(typeof document==='undefined') {
  if(process.versions.electron) {
    openWindow().catch(error=>{console.error(error);require('electron').app.exit(1)})
  } else {
    launch().catch(error=>{console.error(error.message);process.exitCode=1})
  }
}
