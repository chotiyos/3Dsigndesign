import * as THREE from 'three'
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { bounds, intersect, offset, rect, regionToShapes, type Region } from './geo2d'

/** Extrudes a region upward from `z` by `depth`. Non-indexed, position and normal only. */
export function extrude(region: Region, depth: number, z = 0): THREE.BufferGeometry {
  const shapes = regionToShapes(region)
  if (shapes.length === 0 || !Number.isFinite(depth) || !Number.isFinite(z) || depth <= 0) return new THREE.BufferGeometry()
  const geometry = new THREE.ExtrudeGeometry(shapes, { depth, bevelEnabled: false, curveSegments: 1 })
  geometry.deleteAttribute('uv')
  geometry.translate(0, 0, z)
  return capsClean(geometry, z) ? geometry : sealCaps(geometry)
}

/**
 * Quick test for the T-junctions sealCaps repairs: on the bottom cap every edge
 * must be either a wall's bottom edge (used once) or shared by two cap
 * triangles. Numbers only, so the common clean case stays cheap.
 */
function capsClean(geometry: THREE.BufferGeometry, z: number): boolean {
  const a = geometry.getAttribute('position')?.array as ArrayLike<number> | undefined
  if (!a) return true
  const OFF = 2 ** 24
  const ids = new Map<number, number>()
  const px: number[] = [], py: number[] = []
  const id = (i: number) => {
    const k = (Math.round(a[i] * 1e3) + OFF) * 2 ** 25 + (Math.round(a[i + 1] * 1e3) + OFF)
    let v = ids.get(k)
    if (v === undefined) { v = ids.size; ids.set(k, v); px.push(a[i]); py.push(a[i + 1]) }
    return v
  }
  const edge = (u: number, v: number) => (u < v ? u * 2 ** 26 + v : v * 2 ** 26 + u)
  const cap = new Map<number, number>()
  const wall = new Set<number>()
  const wallEdges: number[] = []
  for (let i = 0; i + 8 < a.length; i += 9) {
    // Positions are 32-bit floats: compare at that precision, not the exact double.
    const l0 = Math.abs(a[i + 2] - z) < 1e-4, l1 = Math.abs(a[i + 5] - z) < 1e-4, l2 = Math.abs(a[i + 8] - z) < 1e-4
    if (l0 && l1 && l2) {
      // A flat sliver can hide a T-junction even where every edge looks shared.
      const ux = a[i + 3] - a[i], uy = a[i + 4] - a[i + 1], vx = a[i + 6] - a[i], vy = a[i + 7] - a[i + 1]
      const cross = ux * vy - uy * vx
      if (cross * cross <= 1e-12 * (ux * ux + uy * uy) * (vx * vx + vy * vy)) return false
      const t0 = id(i), t1 = id(i + 3), t2 = id(i + 6)
      for (const [u, v] of [[t0, t1], [t1, t2], [t2, t0]]) if (u !== v) { const e = edge(u, v); cap.set(e, (cap.get(e) ?? 0) + 1) }
    } else if (+l0 + +l1 + +l2 === 2) {
      const [p, q] = l0 ? (l1 ? [i, i + 3] : [i, i + 6]) : [i + 3, i + 6]
      const u = id(p), v = id(q)
      if (u !== v && !wall.has(edge(u, v))) { wall.add(edge(u, v)); wallEdges.push(u, v) }
    }
  }
  if (ids.size >= 2 ** 26) return false
  // A hole whose edge runs along the outline (zero-width wall) leaves a wall corner on another wall edge.
  const CELL = 4
  const cellKey = (gx: number, gy: number) => (gx + 2 ** 22) * 2 ** 23 + (gy + 2 ** 22)
  const grid = new Map<number, number[]>()
  for (const v of new Set(wallEdges)) {
    const g = cellKey(Math.floor(px[v] / CELL), Math.floor(py[v] / CELL))
    const list = grid.get(g)
    if (list) list.push(v)
    else grid.set(g, [v])
  }
  for (let j = 0; j < wallEdges.length; j += 2) {
    const u = wallEdges[j], v = wallEdges[j + 1]
    const dx = px[v] - px[u], dy = py[v] - py[u], len2 = dx * dx + dy * dy
    for (let gx = Math.floor((Math.min(px[u], px[v]) - 1e-3) / CELL); gx <= Math.floor((Math.max(px[u], px[v]) + 1e-3) / CELL); gx++)
      for (let gy = Math.floor((Math.min(py[u], py[v]) - 1e-3) / CELL); gy <= Math.floor((Math.max(py[u], py[v]) + 1e-3) / CELL); gy++)
        for (const w of grid.get(cellKey(gx, gy)) ?? []) {
          if (w === u || w === v) continue
          const t = ((px[w] - px[u]) * dx + (py[w] - py[u]) * dy) / len2
          if (t <= 1e-6 || t >= 1 - 1e-6) continue
          const ex = px[u] + dx * t - px[w], ey = py[u] + dy * t - py[w]
          if (ex * ex + ey * ey < 1e-8) return false
        }
  }
  for (const [e, c] of cap) if (c === 1 ? !wall.has(e) : c !== 2) return false
  for (const e of wall) if (cap.get(e) !== 1) return false
  return true
}

/**
 * The cap triangulation leaves T-junctions where hole edges lie on one straight
 * line (a row of slots, letters on a baseline): a flat sliver triangle spans
 * the gap and its neighbour's edge passes a corner it never meets. Slicers
 * report these as open edges. Drop the slivers and split every edge that runs
 * past such a corner, so each edge is shared by exactly two triangles again.
 */
export function sealCaps(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const pos = geometry.getAttribute('position')
  if (!pos || geometry.index) return geometry
  // Weld to integer vertex ids (1 µm grid) so edges compare as numbers.
  const ids = new Map<number, Map<number, number>>()
  const xs: number[] = [], ys: number[] = [], zs: number[] = []
  let tri = new Int32Array(pos.count)
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i)
    const k = (Math.round(x * 1e3) + 2 ** 24) * 2 ** 25 + (Math.round(y * 1e3) + 2 ** 24), kz = Math.round(z * 1e3)
    // Keyed by height first: an extrusion has only two levels, so only two inner maps.
    let level = ids.get(kz)
    if (!level) ids.set(kz, (level = new Map()))
    let id = level.get(k)
    if (id === undefined) { id = xs.length; level.set(k, id); xs.push(x); ys.push(y); zs.push(z) }
    tri[i] = id
  }
  const N = xs.length
  const edgeKey = (a: number, b: number) => (a < b ? a * N + b : b * N + a)
  const m = new Map<number, number>()
  // Adds (or with d = -1 removes) one triangle's edges from the edge counts.
  const tally = (a: number, b: number, c: number, d: number) => {
    for (const [u, v] of [[a, b], [b, c], [c, a]]) if (u !== v) { const e = edgeKey(u, v); m.set(e, (m.get(e) ?? 0) + d) }
  }
  for (let i = 0; i < tri.length; i += 3) tally(tri[i], tri[i + 1], tri[i + 2], 1)
  let sealed = true
  for (const c of m.values()) if (c !== 2) { sealed = false; break }
  if (sealed) return geometry
  // Drop flat sliver triangles.
  const keep: number[] = []
  for (let i = 0; i < tri.length; i += 3) {
    const [a, b, c] = [tri[i], tri[i + 1], tri[i + 2]]
    const ux = xs[b] - xs[a], uy = ys[b] - ys[a], uz = zs[b] - zs[a]
    const vx = xs[c] - xs[a], vy = ys[c] - ys[a], vz = zs[c] - zs[a]
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx
    if (cx * cx + cy * cy + cz * cz > 1e-12 * (ux * ux + uy * uy + uz * uz) * (vx * vx + vy * vy + vz * vz)) keep.push(a, b, c)
    else tally(a, b, c, -1)
  }
  tri = Int32Array.from(keep)
  const CELL = 4
  const cell = (v: number) => Math.floor(v / CELL)
  const gridKey = (gx: number, gy: number) => (gx + 2 ** 22) * 2 ** 23 + (gy + 2 ** 22)
  for (let pass = 0; pass < 4; pass++) {
    const open = (a: number, b: number) => { const c = m.get(edgeKey(a, b)); return c !== undefined && c !== 2 && c !== 0 }
    // Corners of open edges, bucketed in a grid, are the only split candidates.
    const grid = new Map<number, number[]>()
    const seen = new Set<number>()
    for (const [e, c] of m) {
      if (c === 2 || c === 0) continue
      const a = Math.floor(e / N), b = e - a * N
      for (const v of [a, b]) {
        if (seen.has(v)) continue
        seen.add(v)
        const g = gridKey(cell(xs[v]), cell(ys[v]))
        const list = grid.get(g)
        if (list) list.push(v)
        else grid.set(g, [v])
      }
    }
    if (!seen.size) break
    let changed = false
    const next: number[] = []
    for (let i = 0; i < tri.length; i += 3) {
      let done = false
      for (let k = 0; k < 3 && !done; k++) {
        const a = tri[i + k], b = tri[i + ((k + 1) % 3)], c = tri[i + ((k + 2) % 3)]
        if (!open(a, b)) continue
        const dx = xs[b] - xs[a], dy = ys[b] - ys[a], dz = zs[b] - zs[a]
        const len2 = dx * dx + dy * dy + dz * dz
        if (len2 < 1e-12) continue
        const inner: [number, number][] = []
        // Visit only the cells the edge runs through (and their neighbours), not its whole bounding box:
        // a long diagonal cap edge would otherwise scan thousands of empty cells.
        const visited = new Set<number>()
        const steps = Math.ceil(Math.hypot(dx, dy) / CELL) + 1
        for (let st = 0; st <= steps; st++) {
          const cx0 = cell(xs[a] + (dx * st) / steps), cy0 = cell(ys[a] + (dy * st) / steps)
          for (let gx = cx0 - 1; gx <= cx0 + 1; gx++) for (let gy = cy0 - 1; gy <= cy0 + 1; gy++) {
            const g = gridKey(gx, gy)
            if (visited.has(g)) continue
            visited.add(g)
            for (const p of grid.get(g) ?? []) {
              if (p === a || p === b) continue
              const s = ((xs[p] - xs[a]) * dx + (ys[p] - ys[a]) * dy + (zs[p] - zs[a]) * dz) / len2
              if (s <= 1e-6 || s >= 1 - 1e-6) continue
              const ex = xs[a] + dx * s - xs[p], ey = ys[a] + dy * s - ys[p], ez = zs[a] + dz * s - zs[p]
              if (ex * ex + ey * ey + ez * ez < 1e-8) inner.push([s, p])
            }
          }
        }
        if (!inner.length) continue
        inner.sort((u, v) => u[0] - v[0])
        const chain = [a, ...inner.map(([, p]) => p), b]
        tally(a, b, c, -1)
        for (let j = 0; j + 1 < chain.length; j++) { next.push(chain[j], chain[j + 1], c); tally(chain[j], chain[j + 1], c, 1) }
        done = true
        changed = true
      }
      if (!done) next.push(tri[i], tri[i + 1], tri[i + 2])
    }
    tri = Int32Array.from(next)
    if (!changed) break
  }
  const flat = new Float32Array(tri.length * 3)
  tri.forEach((v, i) => { flat[i * 3] = xs[v]; flat[i * 3 + 1] = ys[v]; flat[i * 3 + 2] = zs[v] })
  const out = new THREE.BufferGeometry()
  out.setAttribute('position', new THREE.BufferAttribute(flat, 3))
  out.computeVertexNormals()
  geometry.dispose()
  return out
}

/** Merges solids into one geometry, skipping any that came out empty. */
export function merge(geometries: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const usable = geometries
    .filter((g) => g.getAttribute('position')?.count > 0)
    .map((g) => {
      const flat = g.index ? g.toNonIndexed() : g
      for (const name of Object.keys(flat.attributes)) {
        if (name !== 'position' && name !== 'normal') flat.deleteAttribute(name)
      }
      if (!flat.getAttribute('normal')) flat.computeVertexNormals()
      return flat
    })
  if (usable.length === 0) return new THREE.BufferGeometry()
  const merged = mergeGeometries(usable, false) ?? new THREE.BufferGeometry()
  // Where each source solid lies (vertex ranges, nested merges included), so
  // exporters can keep touching solids as separate shells.
  const shells: [number, number][] = []
  let at = 0
  for (const g of usable) {
    const inner = (g.userData.shells as [number, number][] | undefined) ?? [[0, g.getAttribute('position').count]]
    for (const [a, b] of inner) shells.push([at + a, at + b])
    at += g.getAttribute('position').count
  }
  merged.userData.shells = shells
  return merged
}

/** A stack of shrinking layers, which prints as a chamfer or rounded shoulder. */
export function chamfer(region: Region, depth: number, inset: number, z = 0, layers = 8): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = []
  const step = depth / layers
  for (let i = 0; i < layers; i++) {
    const t = (i + 0.5) / layers
    parts.push(extrude(offset(region, -inset * t), step, z + i * step))
  }
  return merge(parts)
}

/** Closed solid of revolution around Z. `profile` is [radius, z], axis to axis, bottom first. */
export function revolve(profile: [number, number][], segments = 64): THREE.BufferGeometry {
  const positions: number[] = []
  const indices: number[] = []
  profile.forEach(([r, z]) => {
    for (let j = 0; j < segments; j++) {
      const a = (j / segments) * Math.PI * 2
      positions.push(Math.cos(a) * r, Math.sin(a) * r, z)
    }
  })
  for (let i = 0; i < profile.length - 1; i++) {
    for (let j = 0; j < segments; j++) {
      const a = i * segments + j
      const b = i * segments + ((j + 1) % segments)
      const c = (i + 1) * segments + j
      const d = (i + 1) * segments + ((j + 1) % segments)
      if (profile[i][0] > 0) indices.push(a, b, d)
      if (profile[i + 1][0] > 0) indices.push(a, d, c)
    }
  }
  return finish(positions, indices)
}

/**
 * Solid swept around Z with a radius that depends on angle and height, which
 * is how threads, knurls, and hexagonal nuts are made. `inner` makes it a tube.
 */
export function radial(
  height: number,
  rows: number,
  segments: number,
  outer: (theta: number, z: number) => number,
  inner?: (theta: number, z: number) => number,
  z0 = 0,
): THREE.BufferGeometry {
  const positions: number[] = []
  const indices: number[] = []
  const pushGrid = (fn: (theta: number, z: number) => number) => {
    const start = positions.length / 3
    for (let i = 0; i <= rows; i++) {
      const z = (i / rows) * height
      for (let j = 0; j < segments; j++) {
        const a = (j / segments) * Math.PI * 2
        const r = fn(a, z)
        positions.push(Math.cos(a) * r, Math.sin(a) * r, z + z0)
      }
    }
    return start
  }
  const outerStart = pushGrid(outer)
  const at = (start: number, i: number, j: number) => start + i * segments + ((j + segments) % segments)
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < segments; j++) {
      const a = at(outerStart, i, j)
      const b = at(outerStart, i, j + 1)
      const c = at(outerStart, i + 1, j)
      const d = at(outerStart, i + 1, j + 1)
      indices.push(a, b, d, a, d, c)
    }
  }
  if (inner) {
    const innerStart = pushGrid(inner)
    for (let i = 0; i < rows; i++) {
      for (let j = 0; j < segments; j++) {
        const a = at(innerStart, i, j)
        const b = at(innerStart, i, j + 1)
        const c = at(innerStart, i + 1, j)
        const d = at(innerStart, i + 1, j + 1)
        indices.push(a, d, b, a, c, d)
      }
    }
    for (let j = 0; j < segments; j++) {
      const oTop = at(outerStart, rows, j)
      const oTop2 = at(outerStart, rows, j + 1)
      const iTop = at(innerStart, rows, j)
      const iTop2 = at(innerStart, rows, j + 1)
      indices.push(oTop, oTop2, iTop2, oTop, iTop2, iTop)
      const oBot = at(outerStart, 0, j)
      const oBot2 = at(outerStart, 0, j + 1)
      const iBot = at(innerStart, 0, j)
      const iBot2 = at(innerStart, 0, j + 1)
      indices.push(oBot, iBot2, oBot2, oBot, iBot, iBot2)
    }
  } else {
    const bottom = positions.length / 3
    positions.push(0, 0, z0, 0, 0, z0 + height)
    for (let j = 0; j < segments; j++) {
      indices.push(bottom, at(outerStart, 0, j + 1), at(outerStart, 0, j))
      indices.push(bottom + 1, at(outerStart, rows, j), at(outerStart, rows, j + 1))
    }
  }
  return finish(positions, indices)
}

/** The radius of an ISO-like thread at a given angle and height. */
export function threadRadius(major: number, minor: number, pitch: number) {
  return (theta: number, z: number) => {
    const phase = (z / pitch - theta / (Math.PI * 2)) % 1
    const t = phase < 0 ? phase + 1 : phase
    const tri = t < 0.5 ? t * 2 : (1 - t) * 2
    return minor + (major - minor) * tri
  }
}

export function threaded(major: number, minor: number, pitch: number, length: number, z0 = 0) {
  const rows = Math.max(8, Math.ceil((length / pitch) * 16))
  return radial(length, rows, 48, threadRadius(major, minor, pitch), undefined, z0)
}

/** The distance from the centre to the edge of a regular hexagon at `theta`. */
export function hexRadius(flatToFlat: number) {
  const apothem = flatToFlat / 2
  return (theta: number) => {
    const sector = Math.PI / 3
    const t = ((theta % sector) + sector) % sector
    return apothem / Math.cos(t - sector / 2)
  }
}

function finish(positions: number[], indices: number[]): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

/** Closed tube following a closed curve. Used for chain links. */
export function tube(curve: THREE.Curve<THREE.Vector3>, radius: number, segments = 72): THREE.BufferGeometry {
  const geometry = new THREE.TubeGeometry(curve, segments, radius, 16, true)
  geometry.deleteAttribute('uv')
  return geometry
}

/**
 * Extrudes in thin slats across one axis so the solid has enough vertices to
 * bend. Each slat is its own closed solid, so a bend never tears a surface.
 */
export function slats(region: Region, depth: number, z: number, axis: 'x' | 'y', step: number) {
  const b = bounds(region)
  const span = axis === 'x' ? b.w : b.h
  const start = axis === 'x' ? b.minX : b.minY
  const count = Math.min(240, Math.max(1, Math.ceil(span / step)))
  const size = span / count
  const parts: THREE.BufferGeometry[] = []
  for (let i = 0; i < count; i++) {
    const mid = start + (i + 0.5) * size
    const window =
      axis === 'x' ? rect(mid, b.cy, size, b.h + 2) : rect(b.cx, mid, b.w + 2, size)
    parts.push(extrude(intersect(region, window), depth, z))
  }
  return merge(parts)
}

/** Wraps a flat solid around a cylinder, keeping true length along the surface. */
export function bend(geometry: THREE.BufferGeometry, radius: number, axis: 'x' | 'y') {
  const pos = geometry.getAttribute('position')
  if (!pos || radius === 0) return geometry
  for (let i = 0; i < pos.count; i++) {
    const s = axis === 'x' ? pos.getX(i) : pos.getY(i)
    const z = pos.getZ(i)
    const a = s / radius
    const along = (radius + z) * Math.sin(a)
    const up = (radius + z) * Math.cos(a) - radius
    if (axis === 'x') pos.setX(i, along)
    else pos.setY(i, along)
    pos.setZ(i, up)
  }
  pos.needsUpdate = true
  geometry.computeVertexNormals()
  return geometry
}

/** Signed volume in mm³ and whether every edge is shared by exactly two faces. */
export function analyse(geometry: THREE.BufferGeometry): { volume: number; watertight: boolean } {
  const pos = geometry.getAttribute('position')
  if (!pos || pos.count === 0) return { volume: 0, watertight: false }
  const bare = new THREE.BufferGeometry()
  bare.setAttribute('position', pos)
  if (geometry.index) bare.setIndex(geometry.index)
  const welded = mergeVertices(bare, 1e-3)
  const p = welded.getAttribute('position')
  const index = welded.index
  if (!index) return { volume: 0, watertight: false }
  let volume = 0
  const edges = new Map<string, number>()
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const c = new THREE.Vector3()
  for (let i = 0; i < index.count; i += 3) {
    const ia = index.getX(i)
    const ib = index.getX(i + 1)
    const ic = index.getX(i + 2)
    if (ia === ib || ib === ic || ia === ic) continue
    a.fromBufferAttribute(p, ia)
    b.fromBufferAttribute(p, ib)
    c.fromBufferAttribute(p, ic)
    volume += a.dot(b.clone().cross(c)) / 6
    for (const [u, v] of [[ia, ib], [ib, ic], [ic, ia]]) {
      const key = u < v ? `${u}_${v}` : `${v}_${u}`
      edges.set(key, (edges.get(key) ?? 0) + 1)
    }
  }
  let watertight = edges.size > 0
  for (const count of edges.values()) {
    if (count !== 2) {
      watertight = false
      break
    }
  }
  welded.dispose()
  bare.dispose()
  return { volume, watertight }
}
