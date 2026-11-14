import { MousePointer2, Slash, Square, Circle, Spline, Type, Undo2, Redo2, Copy, Trash2, Maximize, Hexagon, Pentagon } from 'lucide-react'
import { useStore } from '../store'

// Icone semplici (stile lucide) per le varianti senza icona dedicata — come nel CAD del main
const ico = (children) => function Ico({ size = 18 }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">{children}</svg>
}
const Dot = ({ x, y }) => <circle cx={x} cy={y} r={1.6} fill="currentColor" stroke="none" />
const I = {
  rectCenter: ico(<><rect x="3" y="5" width="18" height="14" rx="1" /><Dot x={12} y={12} /></>),
  rect3: ico(<><path d="M4 15 13 4l7 6-9 11z" /><Dot x={4} y={15} /><Dot x={13} y={4} /><Dot x={20} y={10} /></>),
  circle2: ico(<><circle cx="12" cy="12" r="9" /><path d="M3 12h18" strokeDasharray="2 2" /><Dot x={3} y={12} /><Dot x={21} y={12} /></>),
  circle3: ico(<><circle cx="12" cy="12" r="9" /><Dot x={3.5} y={9} /><Dot x={18} y={5} /><Dot x={15} y={20.5} /></>),
  arc3: ico(<><path d="M4 18A9 9 0 0 1 20 18" /><Dot x={4} y={18} /><Dot x={12} y={9} /><Dot x={20} y={18} /></>),
  arcC: ico(<><path d="M4 18A9 9 0 0 1 20 18" /><path d="M12 18 4 18M12 18 20 18" strokeDasharray="2 2" /><Dot x={12} y={18} /></>),
  spline: ico(<><path d="M3 17c3-8 6-8 9-4s6 4 9-4" /><Dot x={3} y={17} /><Dot x={12} y={13} /><Dot x={21} y={9} /></>),
  point: ico(<><circle cx="12" cy="12" r="3.5" /><path d="M12 4v4M12 16v4M4 12h4M16 12h4" /></>),
}

const T = (id, icon, label) => ({ id, icon, label })
/** Gruppi di strumenti: un tasto per gruppo, premendolo di nuovo si cicla tra le varianti. */
export const TOOL_GROUPS = [
  { id: 'select', key: 'V', items: [T('select', MousePointer2, 'Seleziona / sposta – click, Shift = aggiungi, trascina = box')] },
  { id: 'point', key: 'I', items: [T('point', I.point, 'Punto (marker) – click; la penna fa un tocco')] },
  { id: 'line', key: 'L', items: [T('line', Slash, 'Linea 2 punti – click inizio, click fine (concatena, Esc per finire)')] },
  { id: 'rect', key: 'R', label: 'Rettangolo', items: [
    T('rect', Square, 'Rettangolo da 2 vertici opposti'),
    T('rect_center', I.rectCenter, 'Rettangolo da centro + vertice'),
    T('rect_3pt', I.rect3, 'Rettangolo 3 punti – inizio lato, fine lato, altezza (anche ruotato)'),
  ] },
  { id: 'circle', key: 'C', label: 'Cerchio', items: [
    T('circle', Circle, 'Cerchio centro + raggio'),
    T('circle_2pt', I.circle2, 'Cerchio 2 punti (diametro)'),
    T('circle_3pt', I.circle3, 'Cerchio 3 punti sulla circonferenza'),
  ] },
  { id: 'arc', key: 'A', label: 'Arco', items: [
    T('arc_3pt', I.arc3, 'Arco 3 punti – inizio, punto intermedio, fine'),
    T('arc', I.arcC, 'Arco centro – inizio – fine (antiorario)'),
  ] },
  { id: 'regpoly', key: 'N', items: [T('regpoly', Hexagon, 'Poligono regolare – click centro, click vertice (n lati nel pannello)')] },
  { id: 'polyline', key: 'P', label: 'Polilinea', items: [
    T('polyline', Spline, 'Polilinea – click multipli, doppio click/Invio per finire, click sul primo punto per chiudere'),
    T('polygon', Pentagon, 'Poligono chiuso – click multipli, doppio click/Invio chiude'),
  ] },
  { id: 'spline', key: 'S', items: [T('spline', I.spline, 'Spline (Catmull-Rom) – click multipli, doppio click/Invio per finire, click sul primo punto per chiudere')] },
  { id: 'text', key: 'T', items: [T('text', Type, 'Casella di testo – click sul foglio per inserirla')] },
]
export const TOOL_KEYS = Object.fromEntries(TOOL_GROUPS.map((g) => [g.key.toLowerCase(), g]))
export const groupOf = (tool) => TOOL_GROUPS.find((g) => g.items.some((i) => i.id === tool))

/** Seleziona il gruppo: se già attivo passa alla variante successiva. */
export function pickGroup(g, tool, setTool) {
  const idx = g.items.findIndex((i) => i.id === tool)
  setTool(idx >= 0 ? g.items[(idx + 1) % g.items.length].id : (g.last || g.items[0].id))
}

export default function Toolbar() {
  const { tool, setTool, undo, redo, duplicateSelected, deleteSelected, selected, history, future, preview } = useStore()
  const b = 'flex h-9 w-9 items-center justify-center rounded-md transition'
  const active = groupOf(tool)
  const choose = (id) => { const g = groupOf(id); if (g) g.last = id; setTool(id) }
  return (
    <div className="relative flex w-12 flex-col items-center gap-1 overflow-visible border-r border-line bg-bg-panel py-2">
      {TOOL_GROUPS.map((g) => {
        const cur = g.items.find((i) => i.id === tool) || g.items.find((i) => i.id === g.last) || g.items[0]
        const Icon = cur.icon
        const on = active?.id === g.id
        return (
          <button key={g.id} title={`${cur.label} (${g.key})${g.items.length > 1 ? ' – premi di nuovo per le varianti' : ''}`} disabled={preview}
            onClick={() => (on && g.items.length > 1 ? pickGroup(g, tool, choose) : choose(cur.id))}
            className={`${b} relative ${on ? 'bg-accent-dark text-white' : 'text-gray-400 hover:bg-bg-hover hover:text-white'} disabled:opacity-30`}>
            <Icon size={18} />
            {g.items.length > 1 && <span className="absolute bottom-0.5 right-0.5 h-0 w-0 border-l-[4px] border-t-[4px] border-l-transparent border-t-current opacity-60" />}
          </button>
        )
      })}
      <div className="my-1 h-px w-8 bg-line" />
      <button title="Annulla (Ctrl+Z)" disabled={!history.length} onClick={undo} className={`${b} text-gray-400 hover:bg-bg-hover disabled:opacity-30`}><Undo2 size={17} /></button>
      <button title="Ripeti (Ctrl+Y)" disabled={!future.length} onClick={redo} className={`${b} text-gray-400 hover:bg-bg-hover disabled:opacity-30`}><Redo2 size={17} /></button>
      <button title="Duplica (Ctrl+D)" disabled={!selected.length} onClick={duplicateSelected} className={`${b} text-gray-400 hover:bg-bg-hover disabled:opacity-30`}><Copy size={17} /></button>
      <button title="Elimina (Canc)" disabled={!selected.length} onClick={deleteSelected} className={`${b} text-gray-400 hover:bg-bg-hover disabled:opacity-30`}><Trash2 size={17} /></button>
      <div className="my-1 h-px w-8 bg-line" />
      <button title="Adatta vista (F)" onClick={() => window.dispatchEvent(new Event('plotter:fit'))} className={`${b} text-gray-400 hover:bg-bg-hover`}><Maximize size={17} /></button>

      {/* varianti del gruppo attivo */}
      {active && active.items.length > 1 && !preview && (
        <div className="absolute left-[calc(100%+16rem)] top-10 z-20 ml-2 flex gap-1 rounded-md border border-line bg-bg-panel/95 p-1 shadow-lg">
          {active.items.map((it) => (
            <button key={it.id} title={it.label} onClick={() => choose(it.id)}
              className={`flex items-center gap-1 whitespace-nowrap rounded px-1.5 py-1 text-[11px] ${tool === it.id ? 'bg-accent-dark text-white' : 'text-gray-400 hover:bg-bg-hover hover:text-white'}`}>
              <it.icon size={15} /><span>{it.label.split(' – ')[0]}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
