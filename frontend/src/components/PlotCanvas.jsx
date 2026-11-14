import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '../store'
import {
  A4, boundsOf, hitShape, shapeToPolylines, snapVal, circlePoints, keyPoints, circumcircle, arcFrom3, arcCenter,
} from '../lib/geometry'
import { layoutTextbox } from '../lib/textbox'
import { TOOL_KEYS, groupOf, pickGroup } from './Toolbar'

// Punti richiesti da ogni strumento (gli strumenti "multi" finiscono con doppio click / Invio)
const NEED = { point: 1, line: 2, rect: 2, rect_center: 2, rect_3pt: 3, circle: 2, circle_2pt: 2, circle_3pt: 3, arc: 3, arc_3pt: 3, regpoly: 2 }
const MULTI = new Set(['polyline', 'polygon', 'spline'])
const STEP_HINT = {
  point: ['posizione'],
  line: ['inizio', 'fine (Esc per terminare la catena)'],
  rect: ['primo vertice', 'vertice opposto'],
  rect_center: ['centro', 'vertice'],
  rect_3pt: ['inizio lato', 'fine lato', 'altezza'],
  circle: ['centro', 'punto sul raggio'],
  circle_2pt: ['primo estremo del diametro', 'secondo estremo'],
  circle_3pt: ['1° punto', '2° punto', '3° punto'],
  arc: ['centro', 'inizio', 'fine (antiorario)'],
  arc_3pt: ['inizio', 'punto intermedio', 'fine'],
  regpoly: ['centro', 'vertice'],
}
const SNAP_COLOR = { vtx: '#facc15', mid: '#38bdf8', ctr: '#f472b6', pt: '#a3e635', grid: '#fbbf24' }
const SNAP_LABEL = { vtx: 'estremo', mid: 'medio', ctr: 'centro', pt: 'punto' }
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])

/** Costruisce la forma dello strumento dai punti cliccati (null se incompleta/degenere). */
export function buildShape(tool, P, opts = {}) {
  const [a, b, c] = P
  const ok = (v) => v > 1e-3
  switch (tool) {
    case 'point': return a ? { type: 'point', x: a[0], y: a[1] } : null
    case 'line': return b && ok(dist(a, b)) ? { type: 'line', x1: a[0], y1: a[1], x2: b[0], y2: b[1] } : null
    case 'rect': {
      if (!b) return null
      const w = Math.abs(b[0] - a[0]), h = Math.abs(b[1] - a[1])
      return ok(w) && ok(h) ? { type: 'rect', x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w, h } : null
    }
    case 'rect_center': {
      if (!b) return null
      const dx = Math.abs(b[0] - a[0]), dy = Math.abs(b[1] - a[1])
      return ok(dx) && ok(dy) ? { type: 'rect', x: a[0] - dx, y: a[1] - dy, w: 2 * dx, h: 2 * dy } : null
    }
    case 'rect_3pt': {
      if (!c) return null
      const w = dist(a, b)
      if (!ok(w)) return null
      const ux = (b[0] - a[0]) / w, uy = (b[1] - a[1]) / w
      const h = (c[0] - b[0]) * -uy + (c[1] - b[1]) * ux
      if (!ok(Math.abs(h))) return null
      return { type: 'rect', x: a[0], y: a[1], w, h, angle: (Math.atan2(uy, ux) * 180) / Math.PI }
    }
    case 'circle': return b && ok(dist(a, b)) ? { type: 'circle', cx: a[0], cy: a[1], r: dist(a, b) } : null
    case 'circle_2pt': return b && ok(dist(a, b)) ? { type: 'circle', cx: (a[0] + b[0]) / 2, cy: (a[1] + b[1]) / 2, r: dist(a, b) / 2 } : null
    case 'circle_3pt': { const cc = c && circumcircle(a, b, c); return cc && ok(cc.r) ? { type: 'circle', ...cc } : null }
    case 'arc': { if (!c || !ok(dist(a, b))) return null; return { type: 'arc', ...arcCenter(a, b, c) } }
    case 'arc_3pt': { const ar = c && arcFrom3(a, b, c); return ar && ok(ar.r) ? { type: 'arc', ...ar } : null }
    case 'regpoly': return b && ok(dist(a, b))
      ? { type: 'regpoly', cx: a[0], cy: a[1], r: dist(a, b), n: Math.max(3, Math.round(opts.sides || 6)), angle: (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI }
      : null
    default: return null
  }
}

/** Canvas 2D: foglio A4 (mm), griglia, forme per layer, strumenti CAD, snap e anteprima percorso. */
export default function PlotCanvas({ plan, machinePos }) {
  const wrapRef = useRef(null)
  const canvasRef = useRef(null)
  const view = useRef({ scale: 2, ox: 0, oy: 0 })
  const drag = useRef(null)
  const space = useRef(false)
  const [draft, setDraft] = useState(null)       // { pts:[...], hover, closed? } strumento in corso
  const [box, setBox] = useState(null)           // rettangolo di selezione
  const [cursor, setCursor] = useState(null)     // { p:[x,y], snap }
  const [, force] = useState(0)
  const redraw = () => force((n) => n + 1)

  const st = useStore()
  const { layers, shapes, selected, tool, settings, preview, activeLayerId, textStyle, fontsVersion, toolOpts } = st
  const grid = Number(settings.grid) || 1

  const toMm = (sx, sy) => {
    const v = view.current
    return [(sx - v.ox) / v.scale, -(sy - v.oy) / v.scale]
  }
  const evPos = (e) => {
    const r = canvasRef.current.getBoundingClientRect()
    return [e.clientX - r.left, e.clientY - r.top]
  }

  // punti notevoli per lo snap agli oggetti (solo layer visibili) + origine
  const snapPoints = useMemo(() => {
    const vis = new Set(layers.filter((l) => l.visible).map((l) => l.id))
    const out = [{ x: 0, y: 0, kind: 'ctr' }]
    for (const s of shapes) if (vis.has(s.layerId) && s.type !== 'multi') out.push(...keyPoints(s))
    return out
  }, [layers, shapes, fontsVersion])

  /** Snap: oggetti (estremi, medi, centri) entro 8 px, poi griglia. Alt = nessuno snap. */
  const snapPt = (raw, e, objects = true) => {
    if (e?.altKey) return { p: raw, snap: null }
    if (objects && settings.osnap !== false) {
      const tol = 8 / view.current.scale
      let best = null, bd = tol
      const cands = draft?.pts ? [...snapPoints, ...draft.pts.map(([x, y]) => ({ x, y, kind: 'vtx' }))] : snapPoints
      for (const k of cands) { const d = Math.hypot(k.x - raw[0], k.y - raw[1]); if (d < bd) { bd = d; best = k } }
      if (best) return { p: [best.x, best.y], snap: best }
    }
    if (settings.snap) return { p: [snapVal(raw[0], grid), snapVal(raw[1], grid)], snap: null }
    return { p: raw, snap: null }
  }

  const fit = useCallback(() => {
    const el = wrapRef.current
    if (!el) return
    const w = el.clientWidth, h = el.clientHeight
    const R = Math.max(A4.h / 2, Number(settings.print_radius) || 0) + 10
    const scale = Math.min(w, h) / (2 * R)
    view.current = { scale, ox: w / 2, oy: h / 2, init: true }
    redraw()
  }, [settings.print_radius])

  useEffect(() => {
    const el = wrapRef.current
    const ro = new ResizeObserver(() => {
      const c = canvasRef.current
      const dpr = window.devicePixelRatio || 1
      c.width = el.clientWidth * dpr
      c.height = el.clientHeight * dpr
      c.style.width = `${el.clientWidth}px`
      c.style.height = `${el.clientHeight}px`
      if (!view.current.init) fit(); else redraw()
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [fit])

  useEffect(() => {
    const h = () => fit()
    window.addEventListener('plotter:fit', h)
    return () => window.removeEventListener('plotter:fit', h)
  }, [fit])

  // ---------------------------------------------------------------- render
  useEffect(() => {
    const c = canvasRef.current
    if (!c) return
    const ctx = c.getContext('2d')
    const dpr = window.devicePixelRatio || 1
    const { scale, ox, oy } = view.current
    const W = c.width / dpr, H = c.height / dpr
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.fillStyle = '#0f0f0f'
    ctx.fillRect(0, 0, W, H)
    const X = (x) => ox + x * scale
    const Y = (y) => oy - y * scale
    const poly = (pts, close) => {
      ctx.beginPath()
      pts.forEach(([x, y], i) => (i ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y))))
      if (close) ctx.closePath()
    }
    const marker = (x, y, r = 4) => {
      ctx.beginPath(); ctx.moveTo(X(x) - r, Y(y)); ctx.lineTo(X(x) + r, Y(y)); ctx.moveTo(X(x), Y(y) - r); ctx.lineTo(X(x), Y(y) + r); ctx.stroke()
      ctx.beginPath(); ctx.arc(X(x), Y(y), 1.6, 0, Math.PI * 2); ctx.fill()
    }
    const drawShape = (s) => {
      if (s.type === 'point') { ctx.fillStyle = ctx.strokeStyle; marker(s.x, s.y); return }
      for (const pl of shapeToPolylines(s)) { poly(pl); ctx.stroke() }
    }

    // area raggiungibile della Delta
    const bedCx = -Number(settings.offset_x || 0), bedCy = -Number(settings.offset_y || 0)
    const R = Number(settings.print_radius) || 0
    if (R > 0) {
      poly(circlePoints(bedCx, bedCy, R, 180))
      ctx.fillStyle = '#141a14'; ctx.fill()
      ctx.setLineDash([6, 4]); ctx.strokeStyle = '#2f4f2f'; ctx.lineWidth = 1; ctx.stroke(); ctx.setLineDash([])
    }
    // foglio A4 + griglia
    ctx.fillStyle = '#1c1c1c'
    ctx.fillRect(X(-A4.w / 2), Y(A4.h / 2), A4.w * scale, A4.h * scale)
    const [x0, y1] = toMm(0, 0), [x1, y0] = toMm(W, H)
    const drawGrid = (step, color) => {
      if (step * scale < 4) return
      ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.beginPath()
      for (let x = Math.ceil(Math.max(x0, -A4.w / 2) / step) * step; x <= Math.min(x1, A4.w / 2); x += step) { ctx.moveTo(X(x) + 0.5, Y(A4.h / 2)); ctx.lineTo(X(x) + 0.5, Y(-A4.h / 2)) }
      for (let y = Math.ceil(Math.max(y0, -A4.h / 2) / step) * step; y <= Math.min(y1, A4.h / 2); y += step) { ctx.moveTo(X(-A4.w / 2), Y(y) + 0.5); ctx.lineTo(X(A4.w / 2), Y(y) + 0.5) }
      ctx.stroke()
    }
    drawGrid(grid, '#232323')
    drawGrid(10, '#2c2c2c')
    ctx.strokeStyle = '#6b7280'; ctx.lineWidth = 1.5
    ctx.strokeRect(X(-A4.w / 2), Y(A4.h / 2), A4.w * scale, A4.h * scale)
    ctx.strokeStyle = '#3f3f46'; ctx.lineWidth = 1; ctx.beginPath()
    ctx.moveTo(X(-A4.w / 2), Y(0)); ctx.lineTo(X(A4.w / 2), Y(0)); ctx.moveTo(X(0), Y(A4.h / 2)); ctx.lineTo(X(0), Y(-A4.h / 2)); ctx.stroke()
    ctx.fillStyle = '#6b7280'; ctx.font = '11px Inter, sans-serif'
    ctx.fillText('A4 210×297 mm · origine al centro', X(-A4.w / 2), Y(A4.h / 2) - 6)

    const layerMap = Object.fromEntries(layers.map((l) => [l.id, l]))
    const sel = new Set(selected)
    if (!preview) {
      for (const l of layers) {
        if (!l.visible) continue
        for (const s of shapes) {
          if (s.layerId !== l.id) continue
          const isSel = sel.has(s.id)
          ctx.strokeStyle = isSel ? '#ffffff' : l.color
          ctx.lineWidth = isSel ? 2 : 1.4
          drawShape(s)
        }
      }
      // punti notevoli degli oggetti selezionati
      if (sel.size && sel.size < 30) {
        for (const s of shapes) {
          if (!sel.has(s.id) || s.type === 'multi' || s.type === 'textbox') continue
          for (const k of keyPoints(s)) { ctx.fillStyle = SNAP_COLOR[k.kind] || '#cbd5e1'; ctx.fillRect(X(k.x) - 2, Y(k.y) - 2, 4, 4) }
        }
      }
      for (const s of shapes) {
        if (s.type !== 'textbox' || !sel.has(s.id)) continue
        const { corners } = layoutTextbox(s)
        ctx.setLineDash([2, 3]); ctx.strokeStyle = '#60a5fa'; ctx.lineWidth = 1
        poly(corners); ctx.stroke(); ctx.setLineDash([])
        ctx.fillStyle = '#60a5fa'; ctx.beginPath(); ctx.arc(X(s.x), Y(s.y), 3.5, 0, Math.PI * 2); ctx.fill()
      }
      if (sel.size) {
        const b = boundsOf(shapes.filter((s) => sel.has(s.id)).flatMap(shapeToPolylines))
        if (isFinite(b.minX)) {
          ctx.setLineDash([4, 3]); ctx.strokeStyle = '#a3a3a3'; ctx.lineWidth = 1
          ctx.strokeRect(X(b.minX) - 4, Y(b.maxY) - 4, b.w * scale + 8, b.h * scale + 8); ctx.setLineDash([])
        }
      }
    } else if (plan) {
      ctx.setLineDash([3, 4]); ctx.strokeStyle = 'rgba(248,113,113,.45)'; ctx.lineWidth = 1
      for (const [a, b] of plan.travels) { ctx.beginPath(); ctx.moveTo(X(a[0]), Y(a[1])); ctx.lineTo(X(b[0]), Y(b[1])); ctx.stroke() }
      ctx.setLineDash([])
      plan.paths.forEach((p, i) => {
        ctx.strokeStyle = layerMap[p.layerId]?.color || p.color
        ctx.lineWidth = 1.6
        poly(p.pts); ctx.stroke()
        ctx.fillStyle = ctx.strokeStyle
        ctx.beginPath(); ctx.arc(X(p.pts[0][0]), Y(p.pts[0][1]), 2.2, 0, Math.PI * 2); ctx.fill()
        if (plan.paths.length < 200 && scale > 1.5) { ctx.fillStyle = '#9ca3af'; ctx.fillText(String(i + 1), X(p.pts[0][0]) + 3, Y(p.pts[0][1]) - 3) }
      })
    }

    // strumento in corso
    if (draft) {
      const P = [...draft.pts, draft.hover].filter(Boolean)
      ctx.strokeStyle = '#fbbf24'; ctx.lineWidth = 1.5; ctx.setLineDash([5, 3])
      if (MULTI.has(tool)) {
        const sh = tool === 'spline' ? { type: 'spline', points: P } : { type: 'polyline', points: P, closed: tool === 'polygon' }
        for (const pl of shapeToPolylines(sh)) { poly(pl); ctx.stroke() }
        if (tool === 'spline' && P.length > 1) { ctx.strokeStyle = 'rgba(251,191,36,.3)'; poly(P); ctx.stroke() }
      } else {
        const sh = buildShape(tool, P, toolOpts)
        if (sh) drawShape(sh)
        // linee guida quando la forma non è ancora determinata
        ctx.strokeStyle = 'rgba(251,191,36,.45)'
        if (P.length >= 2) { poly(P); ctx.stroke() }
        if (['circle', 'regpoly', 'arc'].includes(tool) && P.length >= 2) {
          poly(circlePoints(P[0][0], P[0][1], dist(P[0], P[1]), 90)); ctx.stroke()
        }
      }
      ctx.setLineDash([])
      ctx.fillStyle = '#fbbf24'
      for (const [x, y] of draft.pts) { ctx.beginPath(); ctx.arc(X(x), Y(y), 3, 0, Math.PI * 2); ctx.fill() }
    }
    if (box) {
      ctx.strokeStyle = '#60a5fa'; ctx.setLineDash([4, 3]); ctx.lineWidth = 1
      ctx.strokeRect(X(Math.min(box.a[0], box.b[0])), Y(Math.max(box.a[1], box.b[1])), Math.abs(box.b[0] - box.a[0]) * scale, Math.abs(box.b[1] - box.a[1]) * scale)
      ctx.setLineDash([])
    }
    // posizione penna reale
    if (machinePos) {
      const mx = machinePos[0] - Number(settings.offset_x || 0), my = machinePos[1] - Number(settings.offset_y || 0)
      ctx.strokeStyle = '#f43f5e'; ctx.lineWidth = 1.5
      ctx.beginPath(); ctx.arc(X(mx), Y(my), 6, 0, Math.PI * 2); ctx.moveTo(X(mx) - 10, Y(my)); ctx.lineTo(X(mx) + 10, Y(my)); ctx.moveTo(X(mx), Y(my) - 10); ctx.lineTo(X(mx), Y(my) + 10); ctx.stroke()
    }
    // cursore + indicatore snap
    if (cursor && (tool !== 'select' || drag.current?.mode === 'move')) {
      const [cx, cy] = cursor.p
      if (cursor.snap) {
        const col = SNAP_COLOR[cursor.snap.kind] || SNAP_COLOR.vtx
        ctx.strokeStyle = col; ctx.lineWidth = 1.5
        ctx.strokeRect(X(cx) - 5, Y(cy) - 5, 10, 10)
        ctx.fillStyle = col; ctx.font = '10px Inter, sans-serif'
        ctx.fillText(SNAP_LABEL[cursor.snap.kind] || '', X(cx) + 8, Y(cy) - 8)
      } else {
        ctx.fillStyle = SNAP_COLOR.grid; ctx.beginPath(); ctx.arc(X(cx), Y(cy), 2.5, 0, Math.PI * 2); ctx.fill()
      }
    }
  })

  // ---------------------------------------------------------------- creazione forme
  const commit = (pts) => {
    const sh = buildShape(tool, pts, toolOpts)
    if (sh) st.addShape(sh)
    // la linea si concatena dall'ultimo punto (come nel CAD del main)
    if (tool === 'line' && sh) setDraft({ pts: [pts[1]], hover: pts[1] })
    else setDraft(null)
  }

  const finishMulti = (closed = false) => {
    if (!draft || !MULTI.has(tool)) return
    const pts = draft.pts
    if (tool === 'polygon') { if (pts.length >= 3) st.addShape({ type: 'polygon', points: pts }) }
    else if (pts.length >= 2) {
      const close = closed && pts.length >= 3
      st.addShape(tool === 'spline' ? { type: 'spline', points: pts, closed: close } : { type: 'polyline', points: pts, closed: close })
    }
    setDraft(null)
  }

  const onMouseDown = (e) => {
    const sp = evPos(e)
    if (e.button === 1 || e.button === 2 || (e.button === 0 && space.current)) {
      e.preventDefault()
      drag.current = { mode: 'pan', sp, ox: view.current.ox, oy: view.current.oy }
      return
    }
    if (e.button !== 0 || preview) return
    const raw = toMm(...sp)
    if (tool === 'select') {
      const tol = 5 / view.current.scale
      const hit = [...shapes].reverse().find((s) => layers.find((l) => l.id === s.layerId)?.visible && hitShape(s, raw[0], raw[1], tol))
      if (hit) {
        const already = selected.includes(hit.id)
        if (e.shiftKey) st.setSelected(already ? selected.filter((i) => i !== hit.id) : [...selected, hit.id])
        else if (!already) st.setSelected([hit.id])
        st.snapshot()
        drag.current = { mode: 'move', last: snapPt(raw, e, false).p }
      } else {
        if (!e.shiftKey) st.setSelected([])
        drag.current = { mode: 'box', a: raw }
        setBox({ a: raw, b: raw })
      }
      return
    }
    const { p } = snapPt(raw, e)
    if (tool === 'text') {
      const s = st.addShape({ type: 'textbox', ...textStyle, x: p[0], y: p[1] })
      st.setTool('select')
      st.setFocusText(s.id)
      return
    }
    if (MULTI.has(tool)) {
      if (draft?.pts?.length) {
        const first = draft.pts[0], last = draft.pts[draft.pts.length - 1]
        if (draft.pts.length >= 3 && dist(p, first) * view.current.scale < 8) return finishMulti(true)
        if (dist(p, last) > 1e-6) setDraft({ pts: [...draft.pts, p], hover: p })
      } else setDraft({ pts: [p], hover: p })
      return
    }
    const need = NEED[tool]
    if (!need) return
    const pts = [...(draft?.pts || []), p]
    if (pts.length >= need) commit(pts)
    else { setDraft({ pts, hover: p }); drag.current = { mode: 'draw', sp } }
  }

  const onMouseMove = (e) => {
    const sp = evPos(e)
    const raw = toMm(...sp)
    const d = drag.current
    if (d?.mode === 'pan') {
      view.current.ox = d.ox + sp[0] - d.sp[0]
      view.current.oy = d.oy + sp[1] - d.sp[1]
      return redraw()
    }
    const sn = snapPt(raw, e, d?.mode !== 'move' && tool !== 'select')
    setCursor(sn)
    if (d?.mode === 'move') {
      const dx = sn.p[0] - d.last[0], dy = sn.p[1] - d.last[1]
      if (dx || dy) { st.moveSelected(dx, dy, false); d.last = sn.p }
    } else if (d?.mode === 'box') {
      setBox({ a: d.a, b: raw })
    } else if (draft) {
      setDraft({ ...draft, hover: sn.p })
    }
  }

  const onMouseUp = (e) => {
    const d = drag.current
    drag.current = null
    if (!d) return
    if (d.mode === 'box' && box) {
      const minX = Math.min(box.a[0], box.b[0]), maxX = Math.max(box.a[0], box.b[0])
      const minY = Math.min(box.a[1], box.b[1]), maxY = Math.max(box.a[1], box.b[1])
      if (maxX - minX > 0.5 || maxY - minY > 0.5) {
        const inside = shapes.filter((s) => {
          if (!layers.find((l) => l.id === s.layerId)?.visible) return false
          const b = boundsOf(shapeToPolylines(s))
          return b.minX >= minX && b.maxX <= maxX && b.minY >= minY && b.maxY <= maxY
        }).map((s) => s.id)
        st.setSelected([...new Set([...selected, ...inside])])
      }
      setBox(null)
    } else if (d.mode === 'draw' && e && draft?.pts?.length === 1 && NEED[tool] === 2) {
      // supporto "trascina e rilascia" per gli strumenti a 2 punti
      const sp = evPos(e)
      if (Math.hypot(sp[0] - d.sp[0], sp[1] - d.sp[1]) > 6) commit([draft.pts[0], snapPt(toMm(...sp), e).p])
    }
  }

  const onWheel = (e) => {
    const [sx, sy] = evPos(e)
    const v = view.current
    const k = Math.exp(-e.deltaY * 0.0015)
    const ns = Math.max(0.3, Math.min(80, v.scale * k))
    v.ox = sx - (sx - v.ox) * (ns / v.scale)
    v.oy = sy - (sy - v.oy) * (ns / v.scale)
    v.scale = ns
    redraw()
  }

  useEffect(() => {
    const c = canvasRef.current
    const h = (e) => { e.preventDefault(); onWheel(e) }
    c.addEventListener('wheel', h, { passive: false })
    return () => c.removeEventListener('wheel', h)
  })

  // tastiera
  useEffect(() => {
    const typing = () => ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)
    const onKey = (e) => {
      if (typing()) return
      const s = useStore.getState()
      const step = e.shiftKey ? 10 : grid
      if (e.key === ' ') { e.preventDefault(); if (!space.current) { space.current = true; redraw() } return }
      if (e.key === 'Escape') { setDraft(null); setBox(null); s.setSelected([]) }
      else if (e.key === 'Enter') finishMulti(false)
      else if (e.key === 'Delete' || e.key === 'Backspace') s.deleteSelected()
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? s.redo() : s.undo() }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); s.redo() }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') { e.preventDefault(); s.duplicateSelected() }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') { e.preventDefault(); s.setSelected(s.shapes.map((x) => x.id)) }
      else if (e.key.startsWith('Arrow') && s.selected.length) {
        e.preventDefault()
        const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key]
        s.moveSelected(d[0], d[1])
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        const k = e.key.toLowerCase()
        if (k === 'f') return fit()
        if (k === 'g') { setDraft(null); return s.setTool('polygon') }
        const g = TOOL_KEYS[k]
        if (g) {
          setDraft(null)
          if (groupOf(s.tool)?.id === g.id && g.items.length > 1) pickGroup(g, s.tool, s.setTool)
          else s.setTool(g.last || g.items[0].id)
        }
      }
    }
    const onKeyUp = (e) => { if (e.key === ' ') { space.current = false; redraw() } }
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKeyUp)
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('keyup', onKeyUp) }
  })

  useEffect(() => { setDraft(null) }, [tool])
  useEffect(() => { redraw() }, [fontsVersion])

  const hint = (() => {
    if (preview || tool === 'select' || tool === 'text') return null
    if (MULTI.has(tool)) return `${draft?.pts?.length || 0} punti · doppio click/Invio = fine${tool !== 'polygon' ? ' · click sul 1° punto = chiudi' : ''} · Esc = annulla`
    const steps = STEP_HINT[tool]
    if (!steps) return null
    const i = Math.min(draft?.pts?.length || 0, steps.length - 1)
    return `Punto ${i + 1}/${steps.length}: ${steps[i]}`
  })()

  return (
    <div ref={wrapRef} className="relative h-full w-full overflow-hidden">
      <canvas
        ref={canvasRef}
        style={{ cursor: drag.current?.mode === 'pan' ? 'grabbing' : space.current ? 'grab' : tool === 'select' ? 'default' : 'crosshair' }}
        onMouseDown={onMouseDown}
        onMouseMove={onMouseMove}
        onMouseUp={onMouseUp}
        onMouseLeave={() => { setCursor(null); if (drag.current?.mode === 'draw') drag.current = null; else onMouseUp() }}
        onDoubleClick={() => finishMulti(false)}
        onContextMenu={(e) => e.preventDefault()}
      />
      {hint && (
        <div className="pointer-events-none absolute left-1/2 top-2 -translate-x-1/2 rounded bg-black/70 px-2.5 py-1 text-[11px] text-amber-300">{hint}</div>
      )}
      <div className="pointer-events-none absolute bottom-2 left-2 rounded bg-black/60 px-2 py-1 font-mono text-[11px] text-gray-300">
        {cursor ? `X ${cursor.p[0].toFixed(2)}  Y ${cursor.p[1].toFixed(2)} mm` : '—'} · layer attivo: {layers.find((l) => l.id === activeLayerId)?.name}
      </div>
      <div className="pointer-events-none absolute bottom-2 right-2 rounded bg-black/60 px-2 py-1 text-[11px] text-gray-400">
        rotella = zoom · centrale/destro o Spazio+trascina = pan · F = adatta · Alt = no snap
      </div>
    </div>
  )
}
