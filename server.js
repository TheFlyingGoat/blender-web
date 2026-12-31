import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import {pipeline} from 'node:stream'
import {fileURLToPath} from 'node:url'

const root=fileURLToPath(new URL('dist/',import.meta.url))
const mime={'.html':'text/html','.css':'text/css','.js':'text/javascript','.json':'application/json','.svg':'image/svg+xml','.txt':'text/plain','.woff2':'font/woff2','.wasm':'application/wasm'}
const port=Number(process.env.PORT || 8175)
const headers={
  'Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp',
  'Cross-Origin-Resource-Policy':'same-origin','X-Frame-Options':'DENY',
  'Content-Security-Policy':"default-src 'self'; connect-src 'self' data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; img-src 'self' data: blob:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'"
}

// Keep the compressed distribution on disk. Feed a single Zstandard frame across
// the numbered parts, streaming the output so V8 can compile during the transfer.
const runtime=new Map()
if (typeof zlib.createZstdDecompress==='function') {
  const sizes=JSON.parse(fs.readFileSync(path.join(root,'manifest.json')))
  for (const name of ['blender.wasm','assets.tar']) {
    const prefix=name+'.zst.'
    const parts=fs.readdirSync(root).filter(p=>p.startsWith(prefix)).sort().map(p=>path.join(root,p))
    runtime.set('/'+name,{parts,size:sizes[name+'.zst']})
  }
}
async function* readParts(parts) {
  for (const part of parts) yield* fs.createReadStream(part,{highWaterMark:256*1024})
}

http.createServer((req,res)=>{
  if(!['127.0.0.1:'+port,'localhost:'+port].includes(req.headers.host)){
    res.writeHead(403).end();return
  }
  if(!['GET','HEAD'].includes(req.method)){res.writeHead(405).end();return}
  let name
  try {name=new URL(req.url,'http://localhost').pathname}
  catch {res.writeHead(400).end();return}
  const file=path.resolve(root,'.'+name+(name.endsWith('/')?'index.html':''))
  if(!file.startsWith(root)){res.writeHead(404).end();return}
  const bundle=runtime.get(name)
  const files=bundle?.parts??[file]
  const stats=files.map(f=>fs.statSync(f,{throwIfNoEntry:false}))
  if(!stats.length||stats.some(s=>!s?.isFile())){res.writeHead(404).end();return}
  const etag='"'+stats.map(s=>s.size+'-'+s.mtimeMs).join('_')+'"'
  const cache={...headers,ETag:etag,'Cache-Control':'private, no-cache'}
  if(req.headers['if-none-match']===etag){res.writeHead(304,cache).end();return}
  res.writeHead(200,{...cache,'Content-Type':mime[path.extname(file)]||'application/octet-stream',
    'Content-Length':bundle?.size??stats[0].size})
  if(req.method==='HEAD'){res.end();return}
  const done=err=>{if(err&&err.code!=='ERR_STREAM_PREMATURE_CLOSE')console.error(err.message)}
  if(bundle) pipeline(readParts(files),zlib.createZstdDecompress({chunkSize:256*1024}),res,done)
  else pipeline(fs.createReadStream(file),res,done)
}).listen(port,'127.0.0.1',()=>console.log('Blender running locally at http://127.0.0.1:'+port))
