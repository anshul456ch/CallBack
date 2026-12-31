// Thin browser bridge for Blood ui.web:
// - Syncs live UTC epoch clock (`set_now_s`, throttled to 1 Hz)
// - Persists Tracker JSON snapshot in `localStorage`
// - Handles US-16 Export JSON download and atomic Import JSON file picker
// Leaves Blood's own ui.web JS modules completely unmodified.
const KEY = 'callback.m3.tracker.v1'
const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { ignoreBOM: true })

const origInstantiate = WebAssembly.instantiate.bind(WebAssembly)

function setStatus(text) {
  const el = document.getElementById('storage-status')
  if (el) el.textContent = text
}

function downloadFile(filename, content, mime) {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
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
  let lastExportSeq = 0
  let lastImportSeq = 0
  let lastIcsSeq = 0
  let activeHandle = 0n
  let fileInput = null

  function readWasmString(lenFn, readFn, handle) {
    if (typeof lenFn !== 'function' || typeof readFn !== 'function') return ''
    const n = lenFn(handle) >>> 0
    if (n === 0) return ''
    const ptr = raw.blood_alloc(n, 1) >>> 0
    try {
      const wrote = readFn(handle, ptr, n) >>> 0
      return decoder.decode(new Uint8Array(raw.memory.buffer, ptr, wrote))
    } finally {
      raw.blood_free(ptr, n, 1)
    }
  }

  function syncNow(handle) {
    if (!handle || typeof raw.set_now_s !== 'function') return
    const nowS = Math.floor(Date.now() / 1000)
    if (nowS !== lastNowS && nowS > 0) {
      lastNowS = nowS
      raw.set_now_s(handle, BigInt(nowS))
    }
  }

  function readSavedText(handle) {
    return readWasmString(raw.read_saved_len, raw.read_saved, handle)
  }

  function syncOut(handle) {
    if (!handle) return
    const text = readSavedText(handle)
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

  function ensureFileInput() {
    if (fileInput) return fileInput
    fileInput = document.createElement('input')
    fileInput.type = 'file'
    fileInput.accept = '.json,application/json'
    fileInput.style.display = 'none'
    fileInput.id = 'callback-import-file'
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files && fileInput.files[0]
      fileInput.value = ''
      if (!file || !activeHandle || typeof raw.import_backup_json !== 'function') return
      try {
        const text = await file.text()
        const bytes = encoder.encode(text)
        const ptr = raw.blood_alloc(bytes.length || 1, 1) >>> 0
        let ok = false
        try {
          if (bytes.length > 0) {
            new Uint8Array(raw.memory.buffer, ptr, bytes.length).set(bytes)
          }
          ok = !!raw.import_backup_json(activeHandle, ptr, bytes.length)
        } finally {
          raw.blood_free(ptr, bytes.length || 1, 1)
        }
        if (ok) {
          syncOut(activeHandle)
          setStatus(`Backup imported (${bytes.length} bytes)`)
        } else {
          setStatus('Import rejected: invalid backup file')
        }
      } catch (err) {
        setStatus(`Import error: ${err?.message || err}`)
      }
    })
    document.body.appendChild(fileInput)
    return fileInput
  }

  function checkActions(handle) {
    if (!handle) return
    if (typeof raw.poll_export_seq === 'function') {
      const seq = raw.poll_export_seq(handle) >>> 0
      if (seq !== lastExportSeq) {
        lastExportSeq = seq
        const text = readSavedText(handle)
        const day = new Date().toISOString().slice(0, 10)
        downloadFile(`callback-backup-${day}.json`, text, 'application/json')
        setStatus(`Exported callback-backup-${day}.json`)
      }
    }
    if (typeof raw.poll_import_seq === 'function') {
      const seq = raw.poll_import_seq(handle) >>> 0
      if (seq !== lastImportSeq) {
        lastImportSeq = seq
        ensureFileInput().click()
      }
    }
    if (typeof raw.poll_ics_seq === 'function') {
      const seq = raw.poll_ics_seq(handle) >>> 0
      if (seq !== lastIcsSeq) {
        lastIcsSeq = seq
        const content = readWasmString(raw.read_ics_len, raw.read_ics, handle)
        const name = readWasmString(raw.read_ics_name_len, raw.read_ics_name, handle) || 'callback-event.ics'
        if (content.length > 0) {
          downloadFile(name, content, 'text/calendar;charset=utf-8')
          setStatus(`Exported ${name}`)
        }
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
    lastExportSeq = 0
    lastImportSeq = 0
    lastIcsSeq = 0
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
    if (args[0] === activeHandle) {
      syncOut(activeHandle)
      checkActions(activeHandle)
    }
    return rc
  }
  wrappedExports.close_surface = function (handle) {
    if (handle === activeHandle) activeHandle = 0n
    return raw.close_surface(handle)
  }

  const wrappedInstance = { exports: wrappedExports }
  return result.instance ? { module: result.module, instance: wrappedInstance } : wrappedInstance
}
