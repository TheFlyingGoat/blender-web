// Keep the small comparison module in the worker script, avoiding an async fetch.
import {readFileSync, writeFileSync} from 'node:fs'
import wabt from 'wabt'

const wat = new URL('../src/mesh-compare.wat', import.meta.url)
const glue = new URL('../dist/blender.js', import.meta.url)
const features = {threads:true, multi_memory:true, simd:true}
const mod = (await wabt()).parseWat(wat.pathname, readFileSync(wat, 'utf8'), features)
mod.validate(features)
const encoded = Buffer.from(mod.toBinary({}).buffer).toString('base64')
const js = readFileSync(glue, 'utf8')
const slot = /static comparator = "[^"]*";/
if (!slot.test(js)) throw Error('Mesh comparator missing from blender.js')
writeFileSync(glue, js.replace(slot, 'static comparator = "'+encoded+'";'))
