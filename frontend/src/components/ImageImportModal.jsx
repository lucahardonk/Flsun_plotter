import { useEffect, useMemo, useRef, useState } from 'react'
import { Upload, Loader2, Wand2, Check, RotateCcw, ImageUp, FileCode2 } from 'lucide-react'
import { useStore } from '../store'
import { api } from '../lib/api'
import { parseSvg, placeGroups } from '../lib/svg'
import { A4 } from '../lib/geometry'
import { Btn, Modal, NumInput } from './ui'

const ACCEPT = '.png,.jpg,.jpeg,.bmp,.tif,.tiff,.pdf'
const EXT_RE = /\.(png|jpe?g|bmp|tiff?|pdf)$/i
const DEFAULTS = { brightness: 1, contrast: 1, blur: 0, threshold: 128, invert: false, edge_mode: 'none', dilation: 0, turdsize: 2 }
const SLIDERS = [
  ['brightness', 'Luminosità', 0.5, 2, 0.05],
  ['contrast', 'Contrasto', 0.5, 3, 0.05],
  ['blur', 'Blur', 0, 8, 1],
  ['threshold', 'Soglia', 0, 255, 1],
  ['dilation', 'Dilation (ingrossa tratti)', 0, 5, 1],
  ['turdsize', 'Rimuovi puntini (px²)', 0, 50, 1],
]

/** Tab "Import Immagine": raster/PDF → filtri (anteprima live) → potrace → nuovo layer. */
export default function ImageImportModal({ onClose, onSwitchToSvg }) {
  const { addLayer, addShapes, notify, snapshot } = useStore()
  const [file, setFile] = useState(null)
  const [params, setParams] = useState(DEFAULTS)
  const [preview, setPreview] = useState(null)        // { preview, width_px, height_px }
  const [vector, setVector] = useState(null)          // { svg, width_mm, height_mm, paths_count }
  const [busy, setBusy] = useState(null)              // 'process' | 'vectorize' | null
  const [error, setError] = useState(null)
  const [drag, setDrag] = useState(false)
  const [tw, setTw] = useState(100)
  const [th, setTh] = useState('')
  const [cx, setCx] = useState(0)
  const [cy, setCy] = useState(0)
  const [showRaster, setShowRaster] = useState(true)
  const reqId = useRef(0)
  const abortRef = useRef(null)

  const pick = (f) => {
    if (!f) return
    if (!EXT_RE.test(f.name)) { setError('Formato non supportato: usa PNG, JPG, BMP, TIFF o PDF'); return }
    setError(null); setVector(null); setPreview(null); setFile(f)
  }

  // anteprima real-time: debounce 400 ms; le risposte vecchie vengono scartate/annullate
  useEffect(() => {
    if (!file) return
    setVector(null)
    const id = ++reqId.current
    const t = setTimeout(async () => {
      abortRef.current?.abort()
      const ac = new AbortController()
      abortRef.current = ac
      setBusy('process')
      try {
        const r = await api.processImage(file, params, ac.signal)
        if (id === reqId.current) { setPreview(r); setError(null) }
      } catch (e) {
        if (e.name !== 'AbortError' && id === reqId.current) setError(e.message)
      } finally {
        if (id === reqId.current) setBusy(null)
      }
    }, preview ? 400 : 0)
    return () => clearTimeout(t)
  }, [file, params]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => abortRef.current?.abort(), [])

  const ratio = preview ? preview.height_px / preview.width_px : null
  const autoH = ratio && tw ? +(tw * ratio).toFixed(1) : null
  const autoW = ratio && th && !tw ? +(th / ratio).toFixed(1) : null

  const set = (k, v) => setParams((p) => ({ ...p, [k]: v }))

  const doVectorize = async () => {
    if (!file) return
    setBusy('vectorize'); setError(null)
    try {
      const r = await api.vectorizeImage(file, params, tw || null, th || null)
      setVector(r)
      if (!r.paths_count) notify('Nessun tracciato trovato: regola soglia/inversione', 'warn')
    } catch (e) { setError(e.message) } finally { setBusy(null) }
  }

  // tracciati pronti per il canvas (stessa logica dell'import SVG: parseSvg + placeGroups)
  const placed = useMemo(() => {
    if (!vector?.svg) return null
    try {
      const parsed = parseSvg(vector.svg)
      return placeGroups(parsed, vector.width_mm, vector.height_mm, cx, cy, 0.05)
    } catch (e) { return { error: e.message } }
  }, [vector, cx, cy])
  const polyCount = Array.isArray(placed) ? placed.reduce((n, g) => n + g.polylines.length, 0) : 0
  const outOfSheet = vector && (vector.width_mm > A4.w || vector.height_mm > A4.h)

  const doImport = () => {
    if (!Array.isArray(placed) || !polyCount) return notify(placed?.error || 'Niente da importare', 'warn')
    const base = file.name.replace(EXT_RE, '')
    snapshot()
    const layer = addLayer({ name: `${base} (immagine)`, color: '#e5e7eb' })
    addShapes([{ type: 'multi', layerId: layer.id, paths: placed.flatMap((g) => g.polylines), source: file.name }])
    notify(`Importati ${polyCount} tracciati da ${file.name} nel layer "${layer.name}"`, 'ok')
    onClose()
  }

  const svgUrl = useMemo(() => (vector?.svg ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(vector.svg)}` : null), [vector])

  return (
    <Modal title="Importa nel progetto" onClose={onClose} wide>
      {/* tab */}
      <div className="-mt-1 mb-3 flex gap-1 border-b border-line">
        <button onClick={onSwitchToSvg} className="flex items-center gap-1.5 border-b-2 border-transparent px-3 py-1.5 text-sm text-gray-400 hover:text-white">
          <FileCode2 size={15} /> Import SVG
        </button>
        <button className="flex items-center gap-1.5 border-b-2 border-accent px-3 py-1.5 text-sm text-white">
          <ImageUp size={15} /> Import Immagine
        </button>
      </div>

      <div className="grid gap-4 md:grid-cols-[300px_1fr]">
        {/* colonna controlli */}
        <div className="space-y-3 text-sm">
          <label
            onDragOver={(e) => { e.preventDefault(); setDrag(true) }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => { e.preventDefault(); setDrag(false); pick(e.dataTransfer.files[0]) }}
            className={`flex cursor-pointer flex-col items-center justify-center gap-1 rounded-md border border-dashed py-5 text-center text-gray-300 transition ${drag ? 'border-accent bg-accent/10' : 'border-line hover:border-accent'}`}>
            <Upload size={18} />
            <span className="max-w-full truncate px-2">{file ? file.name : 'Trascina qui o scegli un file'}</span>
            <span className="text-[10px] text-gray-500">PNG · JPG · BMP · TIFF · PDF (1ª pagina)</span>
            <input type="file" accept={ACCEPT} className="hidden" onChange={(e) => { pick(e.target.files[0]); e.target.value = '' }} />
          </label>

          <div className={file ? '' : 'pointer-events-none opacity-40'}>
            <div className="mb-1 flex items-center justify-between">
              <span className="label mb-0">Filtri</span>
              <button className="flex items-center gap-1 text-[11px] text-gray-500 hover:text-gray-300" onClick={() => setParams(DEFAULTS)}><RotateCcw size={11} /> reset</button>
            </div>
            <div className="space-y-1.5">
              {SLIDERS.map(([k, label, min, max, step]) => (
                <label key={k} className="block text-[11px] text-gray-400">
                  <span className="flex justify-between"><span>{label}</span><span className="font-mono text-gray-200">{step < 1 ? Number(params[k]).toFixed(2) : params[k]}</span></span>
                  <input type="range" min={min} max={max} step={step} value={params[k]} onChange={(e) => set(k, Number(e.target.value))} className="w-full accent-green-500" />
                </label>
              ))}
              <label className="flex items-center gap-2 text-xs text-gray-300">
                <input type="checkbox" checked={params.invert} onChange={(e) => set('invert', e.target.checked)} /> Inversione
              </label>
              <label className="flex items-center gap-2 text-xs text-gray-300">Bordi
                <select className="input flex-1 py-0.5" value={params.edge_mode} onChange={(e) => set('edge_mode', e.target.value)}>
                  <option value="none">nessuno</option>
                  <option value="edges">bordi + immagine</option>
                  <option value="edges_only">solo bordi</option>
                </select>
              </label>
            </div>

            <div className="label mt-3">Output (mm)</div>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-[11px] text-gray-500">Larghezza
                <NumInput value={tw} step={1} min={1} placeholder={autoW ? `auto ${autoW}` : 'auto'} onChange={(v) => { setTw(v); if (v !== '') setTh(''); setVector(null) }} />
              </label>
              <label className="text-[11px] text-gray-500">Altezza
                <NumInput value={th} step={1} min={1} placeholder={autoH ? `auto ${autoH}` : 'auto'} onChange={(v) => { setTh(v); if (v !== '') setTw(''); setVector(null) }} />
              </label>
              <label className="text-[11px] text-gray-500">Centro X<NumInput value={cx} step={1} onChange={(v) => setCx(v === '' ? 0 : v)} /></label>
              <label className="text-[11px] text-gray-500">Centro Y<NumInput value={cy} step={1} onChange={(v) => setCy(v === '' ? 0 : v)} /></label>
            </div>
            <p className="mt-1 text-[10px] text-gray-500">Lascia vuota una delle due dimensioni per mantenere le proporzioni.</p>

            <div className="mt-3 space-y-1.5">
              <Btn className="w-full" disabled={!preview || !!busy} onClick={doVectorize}>
                {busy === 'vectorize' ? <Loader2 size={15} className="animate-spin" /> : <Wand2 size={15} />} Vettorizza
              </Btn>
              <Btn variant="primary" className="w-full" disabled={!vector || !polyCount || !!busy} onClick={doImport}>
                <Check size={15} /> Approva e importa nel canvas
              </Btn>
            </div>
          </div>
          {error && <p className="whitespace-pre-line text-xs text-red-400">{error}</p>}
        </div>

        {/* anteprima */}
        <div className="flex min-h-[420px] flex-col">
          <div className="relative flex flex-1 items-center justify-center overflow-hidden rounded border border-line bg-[repeating-conic-gradient(#1f1f1f_0%_25%,#171717_0%_50%)] bg-[length:16px_16px] p-2">
            {!file && <span className="text-sm text-gray-500">Nessuna immagine caricata</span>}
            {preview && (!vector || showRaster) && (
              <img src={`data:image/png;base64,${preview.preview}`} alt="anteprima filtri"
                className={`max-h-[560px] max-w-full bg-white object-contain ${vector ? 'opacity-30' : ''}`} style={{ imageRendering: 'pixelated' }} />
            )}
            {svgUrl && (
              <img src={svgUrl} alt="anteprima vettoriale"
                className={`max-h-[560px] max-w-full object-contain ${showRaster ? 'absolute inset-2 m-auto h-[calc(100%-1rem)] w-[calc(100%-1rem)]' : 'bg-white'}`}
                style={showRaster ? { filter: 'invert(48%) sepia(90%) saturate(600%) hue-rotate(90deg)' } : undefined} />
            )}
            {busy && (
              <div className="absolute inset-0 flex items-center justify-center bg-black/40">
                <Loader2 size={28} className="animate-spin text-accent" />
                <span className="ml-2 text-xs text-gray-200">{busy === 'vectorize' ? 'Vettorizzazione…' : 'Elaborazione…'}</span>
              </div>
            )}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-gray-400">
            {preview && <span>bitmap: {preview.width_px}×{preview.height_px} px</span>}
            {vector && <span>Dimensioni: <b className="text-gray-200">{vector.width_mm.toFixed(1)}×{vector.height_mm.toFixed(1)} mm</b></span>}
            {vector && <span>Percorsi: <b className="text-gray-200">{vector.paths_count}</b> ({polyCount} tracciati)</span>}
            {vector && (
              <label className="flex items-center gap-1 font-sans">
                <input type="checkbox" checked={showRaster} onChange={(e) => setShowRaster(e.target.checked)} /> sovrapponi al raster
              </label>
            )}
            {!vector && preview && <span className="font-sans text-gray-500">Nero = verrà tracciato. Premi "Vettorizza" per vedere i percorsi.</span>}
          </div>
          {outOfSheet && <p className="mt-1 text-[11px] text-amber-400">⚠ Più grande del foglio A4 (210×297 mm).</p>}
          {placed?.error && <p className="mt-1 text-[11px] text-red-400">SVG non interpretabile: {placed.error}</p>}
        </div>
      </div>
    </Modal>
  )
}
