// Bundle the web shell only. GitHub supplies the pinned engine and resources.
import {readFileSync,writeFileSync} from 'node:fs'
import {gzipSync} from 'node:zlib'
import {createHash} from 'node:crypto'
// Pin a published revision. Update it when publishing new dist runtime files.
const runtimeURL='https://raw.githubusercontent.com/TheFlyingGoat/blender-web/c4fe662bb8a8d110dfe293dc2c0ed8ea949bef2e/dist/'
const read = path => readFileSync(path,'utf8')
const shell = {}
for (const name of ['boot.js','boot-source.txt','LICENSE.txt','notices.txt','favicon.svg']) shell[name]=read('dist/'+name)
for (const name of ['open.js','manifest.json','start.js']) shell[name]=read('portable/'+name)
shell['sizes.json']=read('dist/manifest.json')
shell['mesh-compare.wat']=read('src/mesh-compare.wat')
shell['index.html']=read('dist/index.html')
  .replace(/<script type="module">[\s\S]*?<\/script>/,'<script type="module" src="start.js"></script>')
  .replace('href="./" onclick="location.reload();return false"','href="index.html"')
const payload = gzipSync(JSON.stringify(shell),{level:9}).toString('base64')
const hashes = {}
for(const [base, count] of [['assets.tar.zst',5],['blender.wasm.zst',3],['wgsl-cache.json',1],['blender.js',1]]) {
  for(let i=0;i<count;i++){
    const file = count===1 ? base : base+'.0'+i
    const bytes=readFileSync('dist/'+file)
    hashes[file]={size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')}
  }
}
const key=Buffer.from(JSON.parse(shell['manifest.json']).key,'base64')
const id=createHash('sha256').update(key).digest('hex').slice(0,32).replace(/./g,c=>String.fromCharCode(97+parseInt(c,16)))
const html=read('portable/setup.html').replace('@@ICON@@',shell['favicon.svg'])
  .replace('@@LAUNCHER@@',()=>read('portable/launch.js').replace('@@HASHES@@',JSON.stringify(hashes)).replace('@@SHELL@@',payload))
  .replaceAll('@@ID@@',id)
  .replaceAll('@@RUNTIME@@',runtimeURL)
if (html.indexOf('@@')!==-1) throw Error('Incomplete portable build')
writeFileSync('portable/Blender.html',html)
console.log('Blender.html is '+Buffer.byteLength(html)+' bytes')
