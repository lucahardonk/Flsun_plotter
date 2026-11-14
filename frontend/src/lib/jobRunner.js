// Avvio job condiviso tra JobPanel (tutti / selezionati) e LayerPanel (▶ singolo layer).
import { useStore } from '../store'
import { api } from './api'
import { generateGcode, fmtTime } from './gcode'

/** layerIds vuoto/null = tutti i layer visibili. Ritorna true se il job è partito. */
export async function runLayers(layerIds = null) {
  const st = useStore.getState()
  const { layers, shapes, settings, projectName, notify, setJob } = st
  const ids = layerIds?.length ? layerIds : null
  const plan = generateGcode({ layers, shapes, settings, name: projectName, layerIds: ids })
  const s = plan.stats
  if (!plan.paths.length) { notify(ids ? 'I layer scelti sono vuoti' : 'Niente da disegnare', 'warn'); return false }
  const names = ids ? layers.filter((l) => ids.includes(l.id)).map((l) => l.name).join(', ') : 'tutti i layer visibili'
  const warn = s.outOfReach ? `\n⚠ ${s.outOfReach} tratti escono dall'area raggiungibile (raggio ${settings.print_radius} mm)!` : ''
  if (!confirm(`Inviare "${projectName}" alla FLSUN?\nLayer: ${names}\n${s.paths} tratti · ${(s.drawLen / 1000).toFixed(2)} m · ~${fmtTime(s.estSec)}\nPenna giù Z=${s.zDown.toFixed(3)} · su Z=${s.zUp.toFixed(3)}${warn}`)) return false
  try {
    const suffix = ids && ids.length === 1 ? `_${layers.find((l) => l.id === ids[0])?.name || 'layer'}` : ids ? '_selezione' : ''
    setJob(await api.startJob(plan.gcode, `${projectName}${suffix}`, undefined, ids))
    notify(ids ? `Disegno avviato: ${names}` : 'Disegno avviato', 'ok')
    return true
  } catch (e) {
    notify(e.message, 'error')
    return false
  }
}
