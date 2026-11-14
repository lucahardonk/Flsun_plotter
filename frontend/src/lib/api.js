async function req(method, url, body) {
  const r = await fetch(`/api${url}`, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const ct = r.headers.get('content-type') || ''
  const data = ct.includes('json') ? await r.json() : await r.text()
  if (!r.ok) throw new Error(data?.detail || data || `HTTP ${r.status}`)
  return data
}

export const api = {
  settings: () => req('GET', '/settings'),
  saveSettings: (s) => req('PUT', '/settings', s),
  projects: () => req('GET', '/projects'),
  project: (id) => req('GET', `/projects/${id}`),
  saveProject: (p) => req('POST', '/projects', p),
  deleteProject: (id) => req('DELETE', `/projects/${id}`),
  status: () => req('GET', '/machine/status'),
  gcode: (script) => req('POST', '/machine/gcode', { script }),
  jog: (x, y, z, feed) => req('POST', '/machine/jog', { x, y, z, feed }),
  home: () => req('POST', '/machine/home'),
  estop: () => req('POST', '/machine/emergency_stop'),
  firmwareRestart: () => req('POST', '/machine/firmware_restart'),
  restart: () => req('POST', '/machine/restart'),
  job: () => req('GET', '/job'),
  startJob: (gcode, name, mode, layerIds) => req('POST', '/job/start', { gcode, name, mode, layer_ids: layerIds?.length ? layerIds : undefined }),
  stopJob: () => req('POST', '/job/stop'),
  resumeJob: () => req('POST', '/job/resume'),
  resetJob: () => req('POST', '/job/reset'),
}

/** POST multipart (FormData): stessa gestione errori di req(). */
async function postForm(url, fd, signal) {
  const r = await fetch(`/api${url}`, { method: 'POST', body: fd, signal })
  const ct = r.headers.get('content-type') || ''
  const data = ct.includes('json') ? await r.json() : await r.text()
  if (!r.ok) throw new Error(data?.detail || data || `HTTP ${r.status}`)
  return data
}

const imageForm = (file, params) => {
  const fd = new FormData()
  fd.append('file', file)
  fd.append('params', JSON.stringify(params))
  return fd
}

/** Processa immagine con i filtri → { preview (PNG base64), width_px, height_px }. */
api.processImage = (file, params, signal) => postForm('/image/process', imageForm(file, params), signal)

/** Filtri + potrace → { svg, width_mm, height_mm, paths_count }. Una dimensione vuota = mantiene le proporzioni. */
api.vectorizeImage = (file, params, targetWidthMm, targetHeightMm) => {
  const fd = imageForm(file, params)
  if (targetWidthMm) fd.append('target_width_mm', targetWidthMm)
  if (targetHeightMm) fd.append('target_height_mm', targetHeightMm)
  return postForm('/image/vectorize', fd)
}

/** DXF → { svg, width_mm, height_mm, entity_count, layer_colors, skipped }. Una dimensione vuota = mantiene le proporzioni. */
api.convertDxf = (file, targetWidthMm, targetHeightMm) => {
  const fd = new FormData()
  fd.append('file', file)
  if (targetWidthMm) fd.append('target_width_mm', targetWidthMm)
  if (targetHeightMm) fd.append('target_height_mm', targetHeightMm)
  return postForm('/dxf/convert', fd)
}

export function downloadText(text, filename) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }))
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
