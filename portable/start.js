const label = document.querySelector('#status')
const bar = document.querySelector('progress')
window.fail = error => {
  bar.hidden = true
  label.textContent = error.message || String(error)
  document.querySelector('#retry').hidden = false
  document.querySelector('#splash').classList.remove('done')
}
try {
  if (!crossOriginIsolated) throw Error('Unable to start isolated workers in this runtime.')
  if (!await navigator.gpu?.requestAdapter({powerPreference:'low-power'}))
    throw Error('WebGPU is unavailable. Check graphics acceleration and drivers.')
  for (;;) {
    const {done,total,offline,error} = await fetch('progress.json').then(r=>r.json())
    if (error) throw Error(error)
    if (done === total) break
    bar.value=done/total*100
    label.textContent=(offline ? 'Loading locally' : 'Downloading from GitHub')+' · '+(done/1e6).toFixed(1)+' / '+(total/1e6).toFixed(1)+' MB'
    await new Promise(resolve=>setTimeout(resolve,250))
  }
  await import('./boot.js')
} catch (error) { fail(error) }
