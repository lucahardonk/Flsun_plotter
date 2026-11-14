// Geometria 2D in mm. Origine = centro del foglio, Y verso l'alto.
import { textToPolylines } from './font'
import { layoutTextbox } from './textbox'

export const A4 = { w: 210, h: 297 }
export const uid = () => Math.random().toString(36).slice(2, 10)

export function circlePoints(cx, cy, r, segs) {
  const n = segs || Math.max(24, Math.min(360, Math.ceil(2 * Math.PI * r / 0.8)))
  const pts = []
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)])
  }
  return pts
}

const D2R = Math.PI / 180
const rot = (x, y, a) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]

/** Punti di un arco antiorario da start a end (gradi). */
export function arcPoints(cx, cy, r, start, end, segDeg = 3) {
  let sweep = (((end - start) % 360) + 360) % 360
  if (sweep < 1e-9) sweep = 360
  const n = Math.max(2, Math.ceil(sweep / segDeg), Math.ceil((sweep * D2R * r) / 0.8))
  const pts = []
  for (let i = 0; i <= n; i++) {
    const a = (start + (sweep * i) / n) * D2R
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)])
  }
  return pts
}

/** Vertici di un rettangolo (eventualmente ruotato di `angle` gradi attorno all'angolo x,y). */
export function rectCorners(s) {
  const a = (s.angle || 0) * D2R
  return [[0, 0], [s.w, 0], [s.w, s.h], [0, s.h]].map(([x, y]) => { const [u, v] = rot(x, y, a); return [s.x + u, s.y + v] })
}

/** Vertici di un poligono regolare (primo vertice a `angle` gradi). */
export function regpolyPoints(s) {
  const n = Math.max(3, Math.round(s.n || 6))
  return Array.from({ length: n }, (_, i) => {
    const a = ((s.angle || 0) + (360 * i) / n) * D2R
    return [s.cx + s.r * Math.cos(a), s.cy + s.r * Math.sin(a)]
  })
}

/** Catmull-Rom uniforme con estremi ripetuti (stessa formula del CAD del main). */
export function catmullRom(points, closed = false, samples = 16) {
  if (!points || points.length < 2) return points ? points.map((p) => [p[0], p[1]]) : []
  const pts = closed ? [...points, points[0]] : points
  const n = pts.length
  const P = (i) => (closed ? pts[((i % (n - 1)) + (n - 1)) % (n - 1)] : pts[Math.max(0, Math.min(n - 1, i))])
  const out = [[pts[0][0], pts[0][1]]]
  for (let i = 0; i < n - 1; i++) {
    const p0 = P(i - 1), p1 = pts[i], p2 = pts[i + 1], p3 = P(i + 2)
    for (let k = 1; k <= samples; k++) {
      const t = k / samples, t2 = t * t, t3 = t2 * t
      const f = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3)
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])])
    }
  }
  return out
}

/** Cerchio per 3 punti (null se collineari). */
export function circumcircle(p1, p2, p3) {
  const D = 2 * (p1[0] * (p2[1] - p3[1]) + p2[0] * (p3[1] - p1[1]) + p3[0] * (p1[1] - p2[1]))
  if (Math.abs(D) < 1e-9) return null
  const s1 = p1[0] ** 2 + p1[1] ** 2, s2 = p2[0] ** 2 + p2[1] ** 2, s3 = p3[0] ** 2 + p3[1] ** 2
  const cx = (s1 * (p2[1] - p3[1]) + s2 * (p3[1] - p1[1]) + s3 * (p1[1] - p2[1])) / D
  const cy = (s1 * (p3[0] - p2[0]) + s2 * (p1[0] - p3[0]) + s3 * (p2[0] - p1[0])) / D
  return { cx, cy, r: Math.hypot(p1[0] - cx, p1[1] - cy) }
}

const angDeg = (c, p) => Math.atan2(p[1] - c[1], p[0] - c[0]) / D2R
const n360 = (a) => ((a % 360) + 360) % 360

/** Arco per inizio, punto intermedio, fine. */
export function arcFrom3(p1, p2, p3) {
  const cc = circumcircle(p1, p2, p3)
  if (!cc) return null
  const c = [cc.cx, cc.cy]
  const a = angDeg(c, p1), m = angDeg(c, p2), b = angDeg(c, p3)
  const ccw = n360(m - a) <= n360(b - a)
  return { cx: cc.cx, cy: cc.cy, r: cc.r, start: ccw ? a : b, end: ccw ? b : a }
}

/** Arco centro-inizio-fine (antiorario). */
export function arcCenter(c, p1, p2) {
  return { cx: c[0], cy: c[1], r: Math.hypot(p1[0] - c[0], p1[1] - c[1]), start: angDeg(c, p1), end: angDeg(c, p2) }
}

/** Converte una forma in una lista di polilinee [[x,y],...] in mm. Un punto = polilinea di 1 punto. */
export function shapeToPolylines(s) {
  switch (s.type) {
    case 'line': return [[[s.x1, s.y1], [s.x2, s.y2]]]
    case 'rect': { const c = rectCorners(s); return [[...c, c[0]]] }
    case 'circle': return s.r > 0 ? [circlePoints(s.cx, s.cy, s.r)] : []
    case 'arc': return s.r > 0 ? [arcPoints(s.cx, s.cy, s.r, s.start, s.end)] : []
    case 'regpoly': { const p = regpolyPoints(s); return [[...p, p[0]]] }
    case 'point': return [[[s.x, s.y]]]
    case 'spline': return s.points?.length >= 2 ? [catmullRom(s.points, !!s.closed)] : []
    case 'polygon':
    case 'polyline': {
      if (!s.points?.length) return []
      const pts = s.points.map((p) => [p[0], p[1]])
      if (s.type === 'polygon' || s.closed) pts.push([...pts[0]])
      return [pts]
    }
    case 'multi': return s.paths.map((p) => p.map((q) => [q[0], q[1]]))
    case 'text': return textToPolylines(s.text, s.x, s.y, s.size)
    case 'textbox': return layoutTextbox(s).polylines
    default: return []
  }
}

/** Punti notevoli per lo snap agli oggetti: kind = vtx (estremo/vertice) | mid (punto medio) | ctr (centro) | pt (punto). */
export function keyPoints(s) {
  const K = (x, y, kind = 'vtx') => ({ x, y, kind })
  const segs = (pts, closed) => {
    const out = pts.map(([x, y]) => K(x, y))
    const n = closed ? pts.length : pts.length - 1
    for (let i = 0; i < n; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; out.push(K((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 'mid')) }
    return out
  }
  switch (s.type) {
    case 'line': return segs([[s.x1, s.y1], [s.x2, s.y2]], false)
    case 'rect': {
      const c = rectCorners(s)
      return [...segs(c, true), K((c[0][0] + c[2][0]) / 2, (c[0][1] + c[2][1]) / 2, 'ctr')]
    }
    case 'circle': return [K(s.cx, s.cy, 'ctr'), ...[0, 90, 180, 270].map((a) => K(s.cx + s.r * Math.cos(a * D2R), s.cy + s.r * Math.sin(a * D2R)))]
    case 'arc': {
      const sw = n360(s.end - s.start) || 360
      const P = (a) => K(s.cx + s.r * Math.cos(a * D2R), s.cy + s.r * Math.sin(a * D2R))
      return [K(s.cx, s.cy, 'ctr'), P(s.start), P(s.end), { ...P(s.start + sw / 2), kind: 'mid' }]
    }
    case 'regpoly': return [K(s.cx, s.cy, 'ctr'), ...segs(regpolyPoints(s), true)]
    case 'point': return [K(s.x, s.y, 'pt')]
    case 'spline': return (s.points || []).map(([x, y]) => K(x, y))
    case 'polygon': case 'polyline': return segs(s.points || [], s.type === 'polygon' || !!s.closed)
    case 'textbox': case 'text': return [K(s.x, s.y, 'ctr')]
    default: return []
  }
}

export function translateShape(s, dx, dy) {
  const mv = (pts) => pts.map(([x, y]) => [x + dx, y + dy])
  switch (s.type) {
    case 'line': return { ...s, x1: s.x1 + dx, y1: s.y1 + dy, x2: s.x2 + dx, y2: s.y2 + dy }
    case 'rect': case 'text': case 'textbox': case 'point': return { ...s, x: s.x + dx, y: s.y + dy }
    case 'circle': case 'arc': case 'regpoly': return { ...s, cx: s.cx + dx, cy: s.cy + dy }
    case 'polygon': case 'polyline': case 'spline': return { ...s, points: mv(s.points) }
    case 'multi': return { ...s, paths: s.paths.map(mv) }
    default: return s
  }
}

export function boundsOf(polylines) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const pl of polylines) for (const [x, y] of pl) {
    if (x < minX) minX = x; if (y < minY) minY = y; if (x > maxX) maxX = x; if (y > maxY) maxY = y
  }
  return { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY }
}

function distToSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay
  const l2 = dx * dx + dy * dy
  let t = l2 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0
  t = Math.max(0, Math.min(1, t))
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}

function pointInPoly(x, y, pts) {
  let inside = false
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j]
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

export function hitShape(s, x, y, tol) {
  if (s.type === 'textbox' && pointInPoly(x, y, layoutTextbox(s).corners)) return true
  for (const pl of shapeToPolylines(s)) {
    for (let i = 1; i < pl.length; i++) if (distToSeg(x, y, pl[i - 1][0], pl[i - 1][1], pl[i][0], pl[i][1]) <= tol) return true
    if (pl.length === 1 && Math.hypot(x - pl[0][0], y - pl[0][1]) <= tol) return true
  }
  return false
}

/** Ramer–Douglas–Peucker. */
export function simplify(pts, tol) {
  if (pts.length < 3) return pts
  const keep = new Uint8Array(pts.length)
  keep[0] = keep[pts.length - 1] = 1
  const stack = [[0, pts.length - 1]]
  while (stack.length) {
    const [a, b] = stack.pop()
    let maxD = 0, idx = -1
    for (let i = a + 1; i < b; i++) {
      const d = distToSeg(pts[i][0], pts[i][1], pts[a][0], pts[a][1], pts[b][0], pts[b][1])
      if (d > maxD) { maxD = d; idx = i }
    }
    if (maxD > tol && idx > 0) { keep[idx] = 1; stack.push([a, idx], [idx, b]) }
  }
  return pts.filter((_, i) => keep[i])
}

export const snapVal = (v, g) => (g > 0 ? Math.round(v / g) * g : v)

export function polylineLength(pl) {
  let l = 0
  for (let i = 1; i < pl.length; i++) l += Math.hypot(pl[i][0] - pl[i - 1][0], pl[i][1] - pl[i - 1][1])
  return l
}
