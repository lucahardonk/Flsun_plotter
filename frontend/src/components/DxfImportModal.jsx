import { useMemo, useState } from 'react'
import { Upload, Loader2, RefreshCw, Check, FileCode2, ImageUp, DraftingCompass } from 'lucide-react'
import { useStore } from '../store'
import { api } from '../lib/api'
import { parseSvg, placeGroups } from '../lib/svg'
import { A4 } from '../lib/geometry'
import { Btn, Modal, NumInput } from './ui'

const EXT_RE = /\.dxf$/i

/** Tab "Import DXF": DXF → (backend ezdxf) SVG → stessa logica dell'import SVG → nuovo layer. */
export default function DxfImportModal({ onClose, onSwitchToSvg, onSwitchToImage }) {
  const { addLayer, addShapes, notify, snapshot } = useStore()
  const [file, setFile] = useState(null)
  const [result, setResult] = useState(null)   // { svg, width_mm, height_mm, entity_count, layer_colors, skipped }
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [drag, setDrag] = useState(false)
  const [tw, setTw] = useState(100)
  const [th, setTh] = useState('')
  const [cx, setCx] = useState(0)
  const [cy, setCy] = useState(0)
  const [splitColors, setSplitColors] = useState(true)

  const convert = async (f = file, w = tw, h = th) => {
    if (!f) return
    setBusy(true); setError(null)
    try {
      const r = await api.convertDxf(f, w || null, h || null)
      setResult(r)
    } catch (e) { setResult(null); setError(e.message) } finally { setBusy(false) }
  }

  const pick = (f) => {
    if (!f) return
    if (!EXT_RE.test(f.name)) { setError('Formato non supportato: seleziona un file .dxf'); return }
    setFile(f); setResult(null)
    convert(f)
  }

  const placed = useMemo(() => {
    if (!result?.svg) return null
    try {
      return placeGroups(parseSvg(result.svg), result.width_mm, result.height_mm, cx, cy, 0.02)
    } catch (e) { return { error: e.message } }
  }, [result, cx, cy])
  const polyCount = Array.isArray(placed) ? placed.reduce((n, g) => n + g.polylines.length, 0) : 0
  const outOfSheet = result && (result.width_mm > A4.w || result.height_mm > A4.h)

  const doImport = () => {
    if (!Array.isArray(placed) || !polyCount) return notify(placed?.error || 'Niente da importare', 'warn')
    const base = file.name.replace(EXT_RE, '')
    snapshot()
    const groups = splitColors && placed.length > 1 ? placed : [{ color: '#e5e7eb', polylines: placed.flatMap((g) => g.polylines) }]
    groups.forEach((g, i) => {
      const name = groups.length > 1 ? `${base} (DXF ${i + 1})` : `${base} (DXF)`
      const layer = addLayer({ name, color: g.color === '#ffffff' ? '#e5e7eb' : g.color })
      addShapes([{ type: 'multi', layerId: layer.id, paths: g.polylines, source: file.name }])
    })
    notify(`Importati ${polyCount} tracciati da ${file.name} in ${groups.length} layer`, 'ok')
    onClose()
  }

  const svgUrl = useMemo(() => (result?.svg ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(result.svg)}` : null), [result])
  const tab = 'flex items-center gap-1.5 border-b-2 px-3 py-1.5 text-sm'

  return (
    <Modal title="Importa nel progetto" onClose={onClose} wide>
      <div className="-mt-1 mb-3 flex gap-1 border-b border-line">
        <button onClick={onSwitchToSvg} className={`${tab} border-transparent text-gray-400 hover:text-white`}><FileCode2 size={15} /> Import SVG</button>
        <button onClick={onSwitchToImage} className={`${tab} border-transparent text-gray-400 hover:text-white`}><ImageUp size={15} /> Import Immagine</button>
        <button className={`${tab} border-accent text-white`}><DraftingCompass size={15} /> Import DXF</button>
      </div>

      <div className="grid gap-4 md:grid-cols-[300px_1fr]">
        <div className="space-y-3 text-sm">
          <label
            onDragOver={(e) => { e.preventDefault(); setDrag(true) }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => { e.preventDefault(); setDrag(false); pick(e.dataTransfer.files[0]) }}
            className={`flex cursor-pointer flex-col items-center justify-center gap-1 rounded-md border border-dashed py-5 text-center text-gray-300 transition ${drag ? 'border-accent bg-accent/10' : 'border-line hover:border-accent'}`}>
            <Upload size={18} />
            <span className="max-w-full truncate px-2">{file ? file.name : 'Trascina un file .dxf o clicca per sceglierlo'}</span>
            <span className="text-[10px] text-gray-500">DXF R12–R2018 · linee, archi, cerchi, polilinee, spline, ellissi, blocchi, testi</span>
            <input type="file" accept=".dxf" className="hidden" onChange={(e) => { pick(e.target.files[0]); e.target.value = '' }} />
          </label>

          <div className={file ? '' : 'pointer-events-none opacity-40'}>
            <div className="label">Dimensioni target (mm)</div>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-[11px] text-gray-500">Larghezza
                <NumInput value={tw} step={1} min={1} placeholder="auto" onChange={(v) => { setTw(v); if (v !== '') setTh('') }} />
              </label>
              <label className="text-[11px] text-gray-500">Altezza
                <NumInput value={th} step={1} min={1} placeholder="auto" onChange={(v) => { setTh(v); if (v !== '') setTw('') }} />
              </label>
              <label className="text-[11px] text-gray-500">Centro X<NumInput value={cx} step={1} onChange={(v) => setCx(v === '' ? 0 : v)} /></label>
              <label className="text-[11px] text-gray-500">Centro Y<NumInput value={cy} step={1} onChange={(v) => setCy(v === '' ? 0 : v)} /></label>
            </div>
            <p className="mt-1 text-[10px] text-gray-500">Lascia vuota una dimensione per mantenere le proporzioni; entrambe vuote = dimensioni reali del DXF.</p>
            <label className="mt-2 flex items-center gap-2 text-xs text-gray-300">
              <input type="checkbox" checked={splitColors} onChange={(e) => setSplitColors(e.target.checked)} /> Un layer per ogni colore DXF
            </label>

            <div className="mt-3 space-y-1.5">
              <Btn className="w-full" disabled={!file || busy} onClick={() => convert()}>
                {busy ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />} Converti DXF
              </Btn>
              <Btn variant="primary" className="w-full" disabled={!result || !polyCount || busy} onClick={doImport}>
                <Check size={15} /> Approva e importa nel canvas
              </Btn>
            </div>
          </div>
          {error && <p className="whitespace-pre-line text-xs text-red-400">{error}</p>}
        </div>

        <div className="flex min-h-[420px] flex-col">
          <div className="relative flex flex-1 items-center justify-center overflow-hidden rounded border border-line bg-[#111] p-2">
            {!file && <span className="text-sm text-gray-500">Nessun DXF caricato</span>}
            {svgUrl && <img src={svgUrl} alt="anteprima DXF" className="max-h-[560px] max-w-full object-contain" />}
            {busy && (
              <div className="absolute inset-0 flex items-center justify-center bg-black/40">
                <Loader2 size={28} className="animate-spin text-accent" />
                <span className="ml-2 text-xs text-gray-200">Conversione…</span>
              </div>
            )}
          </div>
          {result && (
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-gray-400">
              <span>Entità: <b className="text-gray-200">{result.entity_count}</b>{result.skipped ? ` (${result.skipped} ignorate)` : ''}</span>
              <span className="flex items-center gap-1">Layer/colori: <b className="text-gray-200">{result.layer_colors.length}</b>
                {result.layer_colors.map((c) => <span key={c} className="inline-block h-3 w-3 rounded-sm border border-line" style={{ background: c }} title={c} />)}
              </span>
              <span>Dim: <b className="text-gray-200">{result.width_mm.toFixed(1)}×{result.height_mm.toFixed(1)} mm</b></span>
              <span>Tracciati: <b className="text-gray-200">{polyCount}</b></span>
            </div>
          )}
          {outOfSheet && <p className="mt-1 text-[11px] text-amber-400">⚠ Più grande del foglio A4 (210×297 mm).</p>}
          {placed?.error && <p className="mt-1 text-[11px] text-red-400">SVG non interpretabile: {placed.error}</p>}
        </div>
      </div>
    </Modal>
  )
}
