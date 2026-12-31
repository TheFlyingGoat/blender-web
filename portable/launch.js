// The loader is a browser script in both editions. One reads embedded data
// blocks, the other reads the same bytes from a fixed GitHub commit.
const runtimeURL = '@@RUNTIME@@'
const checks = @@HASHES@@
const shell = '@@SHELL@@'
const files = new Map()
const total = Object.values(checks).reduce((sum,part)=>sum+part.size,0)

function decode(data) {
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(data)
  const binary=atob(data), bytes=new Uint8Array(binary.length)
  for (let i=0;i<binary.length;i++) bytes[i]=binary.charCodeAt(i)
  return bytes
}
async function digest(bytes) {
  const hash=await crypto.subtle.digest('SHA-256',bytes)
  return [...new Uint8Array(hash)].map(x=>x.toString(16).padStart(2,'0')).join('')
}
async function readPart(name,signal) {
  const file=checks[name]
  const data=await readBytes(name,signal)
  if (data.length!==file.size || await digest(data)!==file.sha256)
    throw Error('Verification failed for '+name+'. The file may be incomplete.')
  if(!runtimeURL) document.getElementById(name).remove()
  return data
}
async function loadParts(progress) {
  const names=Object.keys(checks)
  const pending=names.filter(name=>!files.has(name)).values()
  const controller=new AbortController()
  let done=[...files.values()].reduce((sum,bytes)=>sum+bytes.length,0)
  async function readNext() {
    for (const name of pending) {
      if (controller.signal.aborted) return
      const bytes=await readPart(name,controller.signal)
      if (controller.signal.aborted) return
      files.set(name,bytes)
      done+=bytes.length
      progress(done,total)
    }
  }
  try {
    await Promise.all([readNext(),readNext(),readNext()])
  } finally {
    controller.abort()
  }
}
function take(name) {
  const part=files.get(name)
  if(!part) throw Error('Missing verified file '+name)
  files.delete(name)
  return part
}

async function unpackShell() {
  const stream=new Blob([decode(shell)]).stream().pipeThrough(new DecompressionStream('gzip'))
  return new Response(stream).json()
}
