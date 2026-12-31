const status = document.querySelector('#status')
window.fail = e => {
  document.querySelector('progress').hidden = true
  status.textContent = e.message || String(e)
  document.querySelector('#retry').hidden = false
  document.querySelector('#splash').classList.remove('done')
}
try {
  if (!crossOriginIsolated) throw Error('This browser does not support isolated extension pages.')
  if (!await navigator.gpu?.requestAdapter({powerPreference:'low-power'})) throw Error('WebGPU is unavailable. Enable hardware acceleration and check your graphics driver.')
  await import('./boot.js')
} catch (e) { fail(e) }
