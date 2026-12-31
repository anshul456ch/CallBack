// Thin localStorage persistence bridge for Blood ui.web M0 spike.
// Copies Wasm exports onto a plain object so Blood's own ui.web JS modules
// stay completely unmodified while open_surface/step_surface sync localStorage.
const KEY = 'callback.m3.tracker.v1'
const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { ignoreBOM: true })

const origInstantiate = WebAssembly.instantiate.bind(WebAssembly)

function setStatus(text) {
  const el = document.getElementById('storage-status')
  if (el) el.textContent = text
}

WebAssembly.instantiate = async function (source, imports) {
  const result = await origInstantiate(source, imports)
  const inst = result.instance || result
  const raw = inst.exports
  if (!raw || typeof raw.open_surface !== 'function' || typeof raw.set_saved !== 'function') {
    return result
  }

  let lastSaved = ''
  let lastNowS = 0
  let activeHandle = 0n

  function syncNow(handle) {
    if (!handle || typeof raw.set_now_s !== 'function') return
    const nowS = Math.floor(Date.now() / 1000)
    if (nowS !== lastNowS && nowS > 0) {
      lastNowS = nowS
      raw.set_now_s(handle, BigInt(nowS))
    }
  }

  function syncOut(handle) {
    if (!handle) return
    const n = raw.read_saved_len(handle) >>> 0
    let text = ''
    if (n > 0) {
      const ptr = raw.blood_alloc(n, 1) >>> 0
      try {
        const wrote = raw.read_saved(handle, ptr, n) >>> 0
        text = decoder.decode(new Uint8Array(raw.memory.buffer, ptr, wrote))
      } finally {
        raw.blood_free(ptr, n, 1)
      }
    }
    if (text !== lastSaved) {
      lastSaved = text
      try {
        localStorage.setItem(KEY, text)
        setStatus(`localStorage saved (${text.length} chars)`)
      } catch (err) {
        setStatus(`localStorage error: ${err?.message || err}`)
      }
    }
  }

  const wrappedExports = Object.create(null)
  for (const key of Object.keys(raw)) {
    wrappedExports[key] = raw[key]
  }
  wrappedExports.open_surface = function (width, height, reduced) {
    const handle = raw.open_surface(width, height, reduced)
    activeHandle = handle
    lastNowS = 0
    syncNow(handle)
    let stored = ''
    try {
      stored = localStorage.getItem(KEY) ?? ''
    } catch (err) {
      setStatus(`localStorage read error: ${err?.message || err}`)
    }
    lastSaved = stored
    if (stored.length > 0) {
      const bytes = encoder.encode(stored)
      const ptr = raw.blood_alloc(bytes.length, 1) >>> 0
      try {
        new Uint8Array(raw.memory.buffer, ptr, bytes.length).set(bytes)
        raw.set_saved(handle, ptr, bytes.length)
      } finally {
        raw.blood_free(ptr, bytes.length, 1)
      }
      setStatus(`Restored from localStorage (${stored.length} chars)`)
    } else {
      setStatus('localStorage empty (nothing saved yet)')
    }
    return handle
  }
  wrappedExports.step_surface = function (...args) {
    if (args[0] === activeHandle) syncNow(activeHandle)
    const rc = raw.step_surface(...args)
    if (args[0] === activeHandle) syncOut(activeHandle)
    return rc
  }
  wrappedExports.close_surface = function (handle) {
    if (handle === activeHandle) activeHandle = 0n
    return raw.close_surface(handle)
  }

  const wrappedInstance = { exports: wrappedExports }
  return result.instance ? { module: result.module, instance: wrappedInstance } : wrappedInstance
}
