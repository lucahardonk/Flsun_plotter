import { useStore } from '../store'
import { boundsOf, shapeToPolylines } from '../lib/geometry'
import { NumInput } from './ui'
import TextboxProps from './TextboxProps'

const FIELDS = {
  line: [['x1', 'X1'], ['y1', 'Y1'], ['x2', 'X2'], ['y2', 'Y2']],
  rect: [['x', 'X'], ['y', 'Y'], ['w', 'Larghezza'], ['h', 'Altezza'], ['angle', 'Rotazione °']],
  circle: [['cx', 'Centro X'], ['cy', 'Centro Y'], ['r', 'Raggio']],
  arc: [['cx', 'Centro X'], ['cy', 'Centro Y'], ['r', 'Raggio'], ['start', 'Inizio °'], ['end', 'Fine °']],
  regpoly: [['cx', 'Centro X'], ['cy', 'Centro Y'], ['r', 'Raggio'], ['n', 'Lati'], ['angle', 'Rotazione °']],
  point: [['x', 'X'], ['y', 'Y']],
  text: [['x', 'X'], ['y', 'Y'], ['size', 'Altezza']],
}
const NAMES = { textbox: 'Casella di testo', line: 'Linea', rect: 'Rettangolo', circle: 'Cerchio', arc: 'Arco', regpoly: 'Poligono regolare', point: 'Punto', spline: 'Spline', polyline: 'Polilinea', polygon: 'Poligono', multi: 'Gruppo (SVG)', text: 'Testo' }
const HAS_POINTS = new Set(['polyline', 'polygon', 'spline'])

export default function PropertiesPanel() {
  const { shapes, selected, updateShape, settings, setSettings, tool, toolOpts, setToolOpts } = useStore()
  const sel = shapes.filter((s) => selected.includes(s.id))
  const one = sel.length === 1 ? sel[0] : null
  const b = sel.length ? boundsOf(sel.flatMap(shapeToPolylines)) : null

  return (
    <div className="space-y-3 border-t border-line px-3 py-3 text-sm">
      <div className="flex items-center gap-3">
        <label className="flex items-center gap-1.5 text-xs text-gray-300">
          <input type="checkbox" checked={!!settings.snap} onChange={(e) => setSettings({ snap: e.target.checked })} /> Griglia
        </label>
        <label className="flex items-center gap-1.5 text-xs text-gray-300" title="Snap a estremi, punti medi e centri degli oggetti">
          <input type="checkbox" checked={settings.osnap !== false} onChange={(e) => setSettings({ osnap: e.target.checked })} /> Oggetti
        </label>
        <div className="flex items-center gap-1 text-xs text-gray-400">
          passo
          <select className="input w-20 py-0.5" value={settings.grid} onChange={(e) => setSettings({ grid: Number(e.target.value) })}>
            {[0.5, 1, 2, 5, 10].map((g) => <option key={g} value={g}>{g} mm</option>)}
          </select>
        </div>
      </div>
      {tool === 'text' && !one && <TextboxProps shape={null} />}
      {tool === 'regpoly' && (
        <label className="flex items-center gap-2 text-xs text-gray-300">Lati del poligono
          <input type="number" min={3} max={64} className="input w-20 py-0.5" value={toolOpts.sides}
            onChange={(e) => setToolOpts({ sides: Math.max(3, Math.min(64, Number(e.target.value) || 3)) })} />
        </label>
      )}
      {!sel.length && <p className="text-xs text-gray-500">Nessun oggetto selezionato.</p>}
      {sel.length > 1 && <p className="text-xs text-gray-400">{sel.length} oggetti selezionati</p>}
      {one?.type === 'textbox' && <TextboxProps shape={one} />}
      {one && one.type !== 'textbox' && (
        <div>
          <div className="label">{NAMES[one.type]}</div>
          {one.type === 'text' && (
            <textarea className="input mb-2 font-mono" rows={2} value={one.text} onChange={(e) => updateShape(one.id, { text: e.target.value })} />
          )}
          {FIELDS[one.type] && (
            <div className="grid grid-cols-2 gap-2">
              {FIELDS[one.type].map(([k, l]) => (
                <label key={k} className="text-[11px] text-gray-500">{l}
                  <NumInput value={Number((one[k] ?? 0).toFixed?.(3) ?? one[k])} onChange={(v) => v !== '' && updateShape(one.id, { [k]: v })} />
                </label>
              ))}
            </div>
          )}
          {HAS_POINTS.has(one.type) && (
            <div className="mt-2 space-y-1">
              {one.type !== 'polygon' && (
                <label className="flex items-center gap-1.5 text-xs text-gray-300">
                  <input type="checkbox" checked={!!one.closed} onChange={(e) => updateShape(one.id, { closed: e.target.checked })} /> Chiusa
                </label>
              )}
              <div className="text-[11px] text-gray-500">Vertici ({one.points.length})</div>
              <div className="max-h-48 space-y-1 overflow-y-auto pr-1">
                {one.points.slice(0, 200).map((pt, i) => (
                  <div key={i} className="grid grid-cols-[1.5rem_1fr_1fr] items-center gap-1">
                    <span className="text-[10px] text-gray-600">{i + 1}</span>
                    {[0, 1].map((k) => (
                      <NumInput key={k} className="input py-0.5 text-xs" value={Number(pt[k].toFixed(3))}
                        onChange={(v) => v !== '' && updateShape(one.id, { points: one.points.map((q, j) => (j === i ? (k ? [q[0], v] : [v, q[1]]) : q)) })} />
                    ))}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
      {b && isFinite(b.minX) && (
        <p className="font-mono text-[11px] text-gray-500">
          bbox: {b.w.toFixed(1)} × {b.h.toFixed(1)} mm · centro ({((b.minX + b.maxX) / 2).toFixed(1)}, {((b.minY + b.maxY) / 2).toFixed(1)})
        </p>
      )}
    </div>
  )
}
