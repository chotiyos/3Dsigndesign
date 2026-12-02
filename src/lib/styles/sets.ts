import * as THREE from 'three'
import { bridgeArt } from '../bridges'
import { bounds, circle, diff, intersect, islands, offset, rect, regionArea, ring, roundRect, union, type Poly, type Region } from '../geo2d'
import { extrude, merge, revolve } from '../solid'
import { common, p, Parts, silhouette } from './kit'
import { stack, type Level } from './sleeve'
import type { ParamDef, StyleDef } from './types'

const choice = (key: string, label: string, value: number, choices: string[], hint?: string): ParamDef => ({
  ...p(key, label, value, 0, choices.length - 1, 1, '', hint), kind: 'choice', choices,
})
const toggle = (key: string, label: string, value: number, hint?: string): ParamDef => ({ ...p(key, label, value, 0, 1, 1, '', hint), kind: 'toggle' })
const preset = (name: string, values: Record<string, number>) => ({ name, values })

/** Where a level line at height `y` runs through the shape: sorted [from, to] pairs. */
function runs(region: Region, y: number): [number, number][] {
  const xs: number[] = []
  for (const poly of region) {
    poly.forEach(([x1, y1], i) => {
      const [x2, y2] = poly[(i + 1) % poly.length]
      if (y1 > y !== y2 > y) xs.push(x1 + ((y - y1) * (x2 - x1)) / (y2 - y1))
    })
  }
  xs.sort((a, b) => a - b)
  const out: [number, number][] = []
  for (let i = 0; i + 1 < xs.length; i += 2) out.push([xs[i], xs[i + 1]])
  return out
}

/**
 * Posts for letters standing on a board: one under each foot of each piece,
 * reaching from `bottom` up into the letter.
 */
export function posts(art: Region, bottom: number, width: number): Region[] {
  const whole = bounds(art)
  const all = islands(art)
  return all.flatMap((piece) => {
    const b = bounds(piece)
    // A piece above another one cannot have a post of its own through it.
    const below = rect(b.cx, (bottom + b.minY) / 2, Math.min(b.w, width), Math.max(0.1, b.minY - bottom))
    if (all.some((other) => other !== piece && Math.abs(regionArea(intersect(other, below))) > 0.5)) return []
    const feet = runs(piece, b.minY + Math.max(0.3, b.h * 0.04)).filter(([x1, x2]) => x2 - x1 >= Math.min(3, b.w * 0.2))
    // Every foot gets a post, unless the last one is already close by.
    const picked: [number, number][] = []
    for (const foot of feet) {
      const last = picked[picked.length - 1]
      if (!last || (foot[0] + foot[1] - last[0] - last[1]) / 2 > width * 1.5) picked.push(foot)
    }
    return picked.map(([x1, x2]) => {
      const w = Math.max(1.6, Math.min(width, (x2 - x1) * 0.8))
      const x = (x1 + x2) / 2
      // Up to the first height where the letter covers the whole post.
      let top = b.minY + Math.max(0.3, b.h * 0.04)
      for (let y = top; y < b.minY + whole.h * 0.25; y += Math.max(0.2, whole.h / 200)) {
        if (runs(piece, y).some(([p1, p2]) => p1 <= x - w / 2 && p2 >= x + w / 2)) {
          top = y
          break
        }
      }
      return rect(x, (bottom + top) / 2, w, top - bottom)
    })
  })
}

const STANDING: StyleDef = {
  id: 'standing-letters',
  code: 'C04',
  group: 'desk',
  name: 'อักษรหนาตั้งพื้นบนฐาน',
  blurb: 'ตัวอักษรหนายืนบนแผ่นฐาน ทุกตัวมีขาเสียบทะลุฐาน ยกลอยจากฐานได้ เลือกตัวตัน กล่องไฟ หรือสองหน้า',
  make: 'mixed',
  usesArt: true,
  presets: [
    preset('ตัวตัน', { kind: 0, lift: 0, baseShape: 0, backing: 0 }),
    preset('ตัวตันยกลอย', { kind: 0, lift: 40, baseShape: 0, backing: 0 }),
    preset('กล่องไฟหน้าอะคริลิก', { kind: 1, lift: 0, baseShape: 0, backing: 0 }),
    preset('กล่องไฟยกลอย', { kind: 1, lift: 40, baseShape: 0, backing: 0 }),
    preset('สองหน้า', { kind: 2, lift: 0, baseShape: 0, backing: 0 }),
    preset('ฐานโค้งออก', { kind: 0, lift: 30, baseShape: 1, backing: 0 }),
    preset('ฐานโค้งเข้า', { kind: 0, lift: 30, baseShape: 2, backing: 0 }),
    preset('มีแผ่นใสรองหลัง', { kind: 0, lift: 0, baseShape: 0, backing: 1 }),
  ],
  params: [
    choice('kind', 'ชนิดตัวอักษร', 0, ['ตัวตัน', 'กล่องไฟ หน้าอะคริลิก', 'กล่องไฟสองหน้า']),
    common.depth(60),
    common.wall(2.4),
    common.front(3),
    common.gap(),
    p('lift', 'ยกลอยจากฐาน', 0, 0, 300, 1),
    p('postW', 'ความกว้างขาเสียบ', 10, 2, 60, 0.5),
    p('postT', 'ความหนาขาเสียบ', 12, 2, 200, 0.5, 'มม.', 'ไม่เกินความลึกตัวอักษร'),
    p('bar', 'ความหนาแท่งเชื่อมชิ้นลอย', 4, 1, 20, 0.5, 'มม.', 'เชื่อมสระ วรรณยุกต์ และจุด ให้ติดกับตัวอักษร'),
    choice('baseShape', 'ทรงฐาน', 0, ['ตรง', 'โค้งออก', 'โค้งเข้า']),
    p('baseT', 'ความหนาฐาน', 10, 3, 60, 0.5),
    p('baseD', 'ความลึกฐาน', 140, 20, 1000, 1),
    p('margin', 'ฐานยื่นพ้นตัวอักษร', 20, 0, 300, 1),
    p('corner', 'มุมมนฐาน', 10, 0, 100, 1),
    p('slot', 'ช่องเสียบกว้างกว่าขา ข้างละ', 0.2, 0, 1, 0.05),
    { ...choice('backing', 'แผ่นรองหลัง', 0, ['ไม่มี', 'อะคริลิกใส']) },
    { ...p('backT', 'ความหนาแผ่นรองหลัง', 3, 1, 20, 0.5), when: 'backing' },
  ],
  build: ({ art: text, v }) => {
    const notes: string[] = []
    let art = bridgeArt(text, 1, v.bar).region
    // Marks tied only to each other still hang in the air: tie everything then.
    const held = (shape: Region) => {
      const under = posts(shape, bounds(shape).minY - 20, v.postW)
      return islands(shape).every((piece) => under.some((leg) => Math.abs(regionArea(intersect(leg, piece))) > 0.01))
    }
    if (!held(art)) art = bridgeArt(art, 2, v.bar).region
    const b = bounds(art)
    const top = b.minY - v.lift
    const bottom = top - v.baseT
    const postT = Math.min(v.postT, v.depth)
    const legs = posts(art, bottom, v.postW)
    // Posts stand in the middle of the letters' depth.
    const postZ = v.depth / 2 - postT / 2
    const depth = v.baseD
    // The board's plan: x along the text, y towards the back.
    const w = b.w + v.margin * 2
    const sag = v.baseShape ? Math.min(depth * 0.25, w * 0.12) : 0
    const front: Poly = []
    for (let i = 0; i <= 32; i++) {
      const t = -1 + i / 16
      front.push([b.cx + (t * w) / 2, -depth / 2 + (v.baseShape === 1 ? -sag * (1 - t * t) : sag * (1 - t * t))])
    }
    const board: Region = v.baseShape ? [[...front, [b.cx + w / 2, depth / 2], [b.cx - w / 2, depth / 2]]] : rect(b.cx, 0, w, depth)
    const r = Math.min(v.corner, w / 2 - 0.1, depth / 2 - sag - 0.1)
    const rounded = r > 0.1 ? offset(offset(board, -r), r) : board
    const slots = union(...legs.map((leg) => {
      const l = bounds(leg)
      return rect(l.cx, 0, l.w + v.slot * 2, postT + v.slot * 2)
    }))
    const plan = diff(rounded, slots)
    const base = extrude(plan, v.baseT)
    // Lay it flat: plan y runs to the back (-z), thickness up from `bottom`.
    base.rotateX(-Math.PI / 2).translate(0, bottom, v.depth / 2)
    const parts = new Parts()
    const legRegion = union(...legs)
    const wallLeg = v.kind ? diff(legRegion, offset(art, -v.wall)) : legRegion
    if (v.kind === 0) {
      parts.solid('ตัวอักษร', 'accent', stack([
        { region: art, z0: 0, z1: postZ },
        { region: union(art, legRegion), z0: postZ, z1: postZ + postT },
        { region: art, z0: postZ + postT, z1: v.depth },
      ]), 0.3)
    } else {
      const rim = ring(art, v.wall)
      const floor = v.kind === 1 ? Math.min(3, v.depth / 4) : 0
      const levels: Level[] = []
      if (floor) levels.push({ region: art, z0: 0, z1: floor })
      const from = Math.max(postZ, floor)
      levels.push(
        { region: rim, z0: floor, z1: from },
        { region: union(rim, wallLeg), z0: from, z1: Math.max(from, postZ + postT) },
        { region: rim, z0: Math.max(from, postZ + postT), z1: v.depth },
      )
      parts.solid('ตัวอักษร', 'print', stack(levels), 0)
      const face = offset(art, -v.wall - v.gap)
      if (!face.length) notes.push('เส้นตัวอักษรแคบเกินจะใส่แผ่นอะคริลิก เพิ่มขนาดตัวอักษรหรือลดผนัง')
      parts.slab('อะคริลิกหน้า', 'opal', face, v.front, v.depth - v.front, 1)
      if (v.kind === 2) parts.slab('อะคริลิกหลัง', 'opal', face, v.front, 0, -1)
      else parts.skip()
      parts.slab('แถบไฟ LED', 'led', diff(offset(art, -v.wall - 1), offset(art, -v.wall - 4)), 2, v.depth / 2 - 1, 0)
    }
    parts.solid('แผ่นฐาน', 'plaswood', base, 0, plan)
    if (v.backing) {
      const sheet = intersect(silhouette(art, Math.max(4, b.h * 0.08)), rect(b.cx, top + 5000, b.w + 1000, 10000))
      // The sheet's lower edge reaches the board so that it stands on it.
      const s = bounds(sheet)
      const stand = union(sheet, rect(s.cx, (top + b.minY + b.h * 0.1) / 2, s.w * 0.8, b.minY + b.h * 0.1 - top))
      parts.slab('แผ่นใสรองหลัง', 'acrylic', stand, v.backT, -v.backT - 0.2, -1)
    }
    const list = parts.done()
    if (depth < v.depth) notes.push('ฐานตื้นกว่าความลึกตัวอักษร ล้มง่าย เพิ่มความลึกฐาน')
    if (!legs.length) notes.push('หาจุดตั้งขาเสียบไม่ได้')
    const loose = islands(art).filter((piece) => !legs.some((leg) => Math.abs(regionArea(intersect(leg, piece))) > 0.01)).length
    if (loose) notes.push(`มี ${loose} ชิ้นลอยที่ไม่มีขา เปิด "เชื่อมชิ้นลอยเข้ากับตัวอักษร" แบบทุกชิ้นเป็นชิ้นเดียว`)
    if (notes.length && list[0]) list[0].warning = notes.join(' · ')
    return list
  },
}

/** Moulding cross-sections on a unit square: x out from the wall, y up from the floor. */
const arc = (cx: number, cy: number, rx: number, ry: number, from: number, to: number, n = 10): Poly =>
  Array.from({ length: n + 1 }, (_, i) => {
    const a = ((from + ((to - from) * i) / n) * Math.PI) / 180
    return [cx + Math.cos(a) * rx, cy + Math.sin(a) * ry] as [number, number]
  })
/** Each profile is the front edge from the floor up; the wall side closes it. */
export const MOULDINGS: { name: string; edge: Poly }[] = [
  { name: 'สี่เหลี่ยม', edge: [[1, 0], [1, 1]] },
  { name: 'ลบมุมบน', edge: [[1, 0], [1, 0.75], [0.3, 1]] },
  { name: 'ลาดหน้า', edge: [[1, 0], [0.35, 1]] },
  { name: 'โค้งมน', edge: [[1, 0], [1, 0.55], ...arc(0.3, 0.55, 0.7, 0.45, 8, 90)] },
  { name: 'เว้าท้องช้าง', edge: [[1, 0], [1, 0.25], ...arc(1, 0.9, 0.6, 0.6, 268, 182)] },
  { name: 'บัวชั้นเดียว', edge: [[1, 0], [1, 0.5], [0.8, 0.54], ...arc(0.4, 0.54, 0.4, 0.34, 2, 88), [0.4, 1]] },
  { name: 'บัวสองชั้น', edge: [[1, 0], [1, 0.35], [0.8, 0.39], ...arc(0.6, 0.5, 0.2, 0.11, -80, 80), [0.5, 0.65], ...arc(0.3, 0.65, 0.2, 0.22, 2, 88), [0.3, 1]] },
  { name: 'ลูกแก้ว', edge: [[0.7, 0], [0.7, 0.3], ...arc(0.7, 0.5, 0.3, 0.18, -88, 88), [0.7, 0.7], [0.5, 1]] },
  { name: 'ขั้นบันได', edge: [[1, 0], [1, 0.4], [0.7, 0.42], [0.7, 0.7], [0.4, 0.72], [0.4, 1]] },
  { name: 'ร่องคู่', edge: [[1, 0], [1, 0.3], [0.8, 0.35], [0.8, 0.4], [1, 0.45], [1, 0.6], [0.8, 0.65], [0.8, 0.7], [1, 0.75], [1, 0.9], [0.85, 1]] },
]

/**
 * A cross-section carried along a floor path with mitred corners. Profile x
 * goes to the left of the direction of travel, profile y goes up.
 */
export function sweep(profile: Poly, path: Poly, closed: boolean): THREE.BufferGeometry {
  const n = path.length
  const m = profile.length
  const rings = path.map((at, i) => {
    const dirs: [number, number][] = []
    for (const [a, b] of [[path[(i + n - 1) % n], at], [at, path[(i + 1) % n]]]) {
      const len = Math.hypot(b[0] - a[0], b[1] - a[1])
      dirs.push([(b[0] - a[0]) / len, (b[1] - a[1]) / len])
    }
    const first = !closed && i === 0 ? dirs[1] : dirs[0]
    const second = !closed && i === n - 1 ? dirs[0] : dirs[1]
    // Left normals of both sides meet on the mitre line.
    const nx = -first[1] - second[1]
    const ny = first[0] + second[0]
    const k = 2 / (nx * nx + ny * ny)
    return profile.map(([d, h]) => [at[0] + nx * k * d, at[1] + ny * k * d, h])
  })
  const positions = rings.flat(2)
  const indices: number[] = []
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    for (let j = 0; j < m; j++) {
      const a = i * m + j
      const b = i * m + ((j + 1) % m)
      const c = ((i + 1) % n) * m + j
      const d = ((i + 1) % n) * m + ((j + 1) % m)
      indices.push(a, b, c, b, d, c)
    }
  }
  if (!closed) {
    const faces = THREE.ShapeUtils.triangulateShape(profile.map(([x, y]) => new THREE.Vector2(x, y)), [])
    const end = (n - 1) * m
    for (const [a, b, c] of faces) indices.push(a, c, b, end + a, end + b, end + c)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  g.setIndex(indices)
  g.computeVertexNormals()
  return g
}

const CORNICE: StyleDef = {
  id: 'cornice',
  code: 'G13',
  group: 'hardware',
  name: 'กรอบบัวเชิงผนัง',
  blurb: 'บัวเชิงผนังเข้ามุมในตัว มุมห้อง มุมเสา รอบห้องหรือกล่อง และรอบเสากลม เลือกหน้าตัดได้ 10 แบบ',
  make: 'print',
  usesArt: false,
  presets: [
    preset('มุมห้อง บัว 10 ซม.', { form: 0, sideA: 200, sideB: 200, high: 100, out: 15, shape: 6 }),
    preset('มุมเสา', { form: 1, sideA: 120, sideB: 120, high: 80, out: 15, shape: 5 }),
    preset('ในกล่อง', { form: 2, sideA: 240, sideB: 180, high: 40, out: 12, shape: 3 }),
    preset('รอบกล่อง', { form: 3, sideA: 180, sideB: 180, high: 40, out: 12, shape: 7 }),
    preset('รอบเสากลม', { form: 4, sideA: 200, high: 50, out: 15, shape: 8 }),
  ],
  params: [
    choice('form', 'รูปแบบ', 0, ['มุมห้อง', 'มุมเสา', 'รอบด้านใน', 'รอบด้านนอก', 'รอบเสากลม']),
    p('sideA', 'ด้านกว้าง หรือเส้นผ่านศูนย์กลาง', 200, 30, 1000, 1),
    p('sideB', 'ด้านลึก', 200, 30, 1000, 1, 'มม.', 'เสากลมไม่ใช้ค่านี้'),
    p('high', 'ความสูงบัว', 100, 10, 300, 1),
    p('out', 'บัวยื่นจากผนัง', 15, 3, 80, 0.5),
    choice('shape', 'หน้าตัดบัว', 6, MOULDINGS.map((s) => s.name)),
    toggle('flip', 'กลับหัวหน้าตัด', 0, 'ใช้เป็นบัวเพดานหรือบัวฐาน'),
  ],
  build: ({ v }) => {
    const notes: string[] = []
    const [A, B] = [v.sideA, v.sideB]
    let out = v.out
    if (v.form === 2 && out > Math.min(A, B) / 2 - 2) out = Math.min(A, B) / 2 - 2
    if (v.form === 0 && out > Math.min(A, B) - 2) out = Math.min(A, B) - 2
    if (out < v.out) notes.push(`ลดระยะยื่นเหลือ ${out.toFixed(1)} มม. ไม่ให้บัวชนกันเอง`)
    const edge = MOULDINGS[v.shape].edge.map(([x, y]) => [x * out, (v.flip ? 1 - y : y) * v.high] as [number, number])
    if (v.flip) edge.reverse()
    const profile: Poly = [[0, 0], ...edge, [0, v.high]]
    // Travel with the wall on the right, so the moulding goes out on the left.
    const box: Poly = [[-A / 2, -B / 2], [A / 2, -B / 2], [A / 2, B / 2], [-A / 2, B / 2]]
    const path: Poly =
      v.form === 0 ? [[-A / 2, B / 2], [-A / 2, -B / 2], [A / 2, -B / 2]]
        : v.form === 1 ? [[A / 2, -B / 2], [-A / 2, -B / 2], [-A / 2, B / 2]]
          : v.form === 2 ? box
            : v.form === 3 ? [...box].reverse()
              : Array.from({ length: 96 }, (_, i) => [Math.cos((-i / 96) * Math.PI * 2) * A / 2, Math.sin((-i / 96) * Math.PI * 2) * A / 2] as [number, number])
    const g = sweep(profile, path, v.form >= 2)
    g.computeBoundingBox()
    const s = g.boundingBox!
    if (Math.max(s.max.x - s.min.x, s.max.y - s.min.y) > 256) notes.push('ใหญ่กว่าแท่นพิมพ์ 256 มม. ตัดแบ่งในโปรแกรมพิมพ์แล้วต่อด้วยกาว')
    const list = new Parts().solid('บัวเชิงผนัง', 'print', g).done()
    if (notes.length && list[0]) list[0].warning = notes.join(' · ')
    return list
  },
}

/** Levels of a photo pocket frame that lies on its back. */
export function staffFrame(v: Record<string, number>) {
  const wall = v.wall
  const c = v.clear
  const pocketT = v.acrylic + v.paper + c
  const magnet = v.mount === 2
  const floor = magnet ? Math.max(v.floor, v.magT + 0.8) : v.floor
  const W = v.photoW + c * 2
  const H = v.photoH + c
  const rail = v.kind === 2
  const named = v.kind === 1
  const nameH = v.nameH + c * 2
  const outerW = rail ? v.photoW : W + wall * 2
  const photoH = rail ? nameH + wall * 2 : H + wall
  const totalH = photoH + (named ? nameH + wall : 0)
  const base = -totalH / 2
  const outer = rect(0, 0, outerW, totalH)
  const pockets: { hole: Region; window: (lip: number) => Region }[] = []
  // The name pocket takes its card from either side, the photo from the top.
  if (rail || named) {
    const y = base + wall + nameH / 2
    pockets.push({ hole: rect(0, y, outerW + 2, nameH), window: (lip) => rect(0, y, outerW + 2, Math.max(1, nameH - lip * 2)) })
  }
  if (!rail) {
    const y0 = base + wall + (named ? nameH + wall : 0)
    const up = totalH / 2 + 1
    pockets.push({
      hole: rect(0, (y0 + up) / 2, W, up - y0),
      window: (lip) => rect(0, (y0 + lip + up) / 2, Math.max(1, W - lip * 2), Math.max(1, up - y0 - lip)),
    })
  }
  const lip = Math.min(v.lip, (rail || named ? nameH : W) / 2 - 1, W / 2 - 1)
  const area = rail ? rect(0, 0, outerW, nameH) : pockets[pockets.length - 1].hole
  const ab = bounds(intersect(area, outer))
  const spots: [number, number][] = magnet
    ? [-1, 1].flatMap((i) => [-1, 1].map((j) => [ab.cx + i * Math.max(0, ab.w / 2 - v.magD / 2 - 2), ab.cy + j * Math.max(0, ab.h / 2 - v.magD / 2 - 2)] as [number, number]))
    : v.mount === 1 ? [[ab.cx + (rail ? -ab.w * 0.35 : 0), ab.cy + (rail ? 0 : ab.h * 0.3)], [ab.cx + (rail ? ab.w * 0.35 : 0), ab.cy - (rail ? 0 : ab.h * 0.3)]] : []
  const levels: Level[] = []
  if (magnet) {
    levels.push({ region: diff(outer, union(...spots.map(([x, y]) => circle(x, y, v.magD / 2 + 0.1, 40)))), z0: 0, z1: v.magT }, { region: outer, z0: v.magT, z1: floor })
  } else if (v.mount === 1) {
    // Countersunk: wide at the photo side so the head sits flush.
    const n = 4
    const sink = Math.min(v.screw / 2, floor * 0.7)
    levels.push({ region: diff(outer, union(...spots.map(([x, y]) => circle(x, y, v.screw / 2 + 0.2, 32)))), z0: 0, z1: floor - sink })
    for (let i = 0; i < n; i++) levels.push({ region: diff(outer, union(...spots.map(([x, y]) => circle(x, y, v.screw / 2 + 0.2 + (sink * (i + 1)) / n, 32)))), z0: floor - sink + (sink * i) / n, z1: floor - sink + (sink * (i + 1)) / n })
  } else levels.push({ region: outer, z0: 0, z1: floor })
  const hollow = union(...pockets.map((k) => k.hole))
  let z = floor
  levels.push({ region: diff(outer, hollow), z0: z, z1: z + pocketT })
  z += pocketT
  const n = 6
  // The front lip leans in at 45 degrees, so it prints without support.
  for (let i = 0; i < n; i++) levels.push({ region: diff(outer, union(...pockets.map((k) => k.window((lip * (i + 1)) / n)))), z0: z + (lip * i) / n, z1: z + (lip * (i + 1)) / n })
  z += lip
  const open = union(...pockets.map((k) => k.window(lip)))
  const edge = v.face ? Math.min(1.5, wall * 0.8) : 0
  levels.push({ region: diff(outer, open), z0: z, z1: z + 0.8 })
  z += 0.8
  for (let i = 0; i < (edge ? 4 : 0); i++) {
    const t = (i + 1) / 4
    const inset = v.face === 1 ? edge * t : edge * (1 - Math.sqrt(1 - t * t * 0.9))
    levels.push({ region: diff(offset(outer, -inset), open), z0: z + (edge * i) / 4, z1: z + (edge * (i + 1)) / 4 })
  }
  return { levels, outer, floor, pocketT, hollow, lip, spots }
}

const STAFF_FRAME: StyleDef = {
  id: 'staff-frame',
  code: 'F07',
  group: 'gift',
  name: 'กรอบใส่รูปผังบุคลากร',
  blurb: 'กรอบติดบอร์ดสำหรับผังบุคลากร เสียบรูปกับอะคริลิกจากขอบบน เปลี่ยนรูปได้ มีช่องป้ายชื่อและรางป้ายชื่อ',
  make: 'print',
  usesArt: false,
  presets: [
    preset('กรอบเดี่ยว', { kind: 0 }),
    preset('กรอบรูปกับชื่อ', { kind: 1 }),
    preset('รางป้ายชื่อ', { kind: 2 }),
  ],
  params: [
    choice('kind', 'แบบกรอบ', 0, ['กรอบเดี่ยว', 'กรอบรูปกับชื่อ', 'รางป้ายชื่อ']),
    p('photoW', 'ความกว้างรูป หรือความยาวราง', 50, 10, 300, 1),
    p('photoH', 'ความสูงรูป', 60, 10, 300, 1, 'มม.', 'รางป้ายชื่อไม่ใช้ค่านี้'),
    p('nameH', 'ความสูงป้ายชื่อ', 15, 8, 80, 1),
    p('lip', 'ความกว้างบ่าหน้า', 3, 1, 15, 0.5),
    choice('face', 'ขอบหน้ากรอบ', 0, ['เรียบ', 'ลบมุม', 'มน']),
    choice('mount', 'ติดกับบอร์ด', 0, ['เทปกาว', 'รูสกรู', 'แม่เหล็ก 4 มุม']),
    p('screw', 'ขนาดสกรู', 3, 2, 6, 0.5),
    p('magD', 'เส้นผ่านศูนย์กลางแม่เหล็ก', 8, 4, 20, 0.5),
    p('magT', 'ความหนาแม่เหล็ก', 2, 1, 5, 0.5),
    p('acrylic', 'ความหนาอะคริลิก', 2.1, 0.5, 6, 0.1),
    p('paper', 'ความหนากระดาษรูป', 0.3, 0, 2, 0.1),
    p('floor', 'ความหนาพื้นหลัง', 1.6, 0.6, 6, 0.1),
    p('wall', 'ความหนาผนังข้าง', 2, 0.8, 10, 0.1),
    p('clear', 'ระยะเผื่อหลวม', 0.3, 0.1, 1, 0.05),
  ],
  build: ({ v }) => {
    const plan = staffFrame(v)
    const list = new Parts().solid('กรอบรูป', 'print', stack(plan.levels)).done()
    if (plan.lip < v.lip && list[0]) list[0].warning = `ลดบ่าหน้าเหลือ ${plan.lip.toFixed(1)} มม. ให้เห็นรูป`
    return list
  },
}

/** Every measure of the plug-in bracket, shared by its parts and the tests. */
export function bracketPlan(v: Record<string, number>) {
  const flat = v.kind === 1
  const head = v.screw
  const armT = flat ? 0 : v.armT
  const plateW = Math.max(v.plateW, armT + (head * 2 + 3) * 2, v.tongueW + v.flare * 2 + 2)
  const reachH = flat ? v.tongueH : v.armH
  const tongueH = flat ? v.tongueH : Math.min(v.tongueH, v.armH)
  const plateH = Math.max(v.plateH, reachH + 2, head * 4 + 8)
  const armL = flat ? 0 : v.arm
  const x0 = v.plateT + armL
  const neck = v.tongueW
  /** Half width of the tongue at depth t (0 at the arm, 1 at the tip). */
  const half = (t: number, grow = 0) => neck / 2 + v.flare * t + grow
  return { flat, head, armT, plateW, plateH, tongueH, armL, x0, neck, half }
}

const BRACKET: StyleDef = {
  id: 'plug-bracket',
  code: 'G14',
  group: 'hardware',
  name: 'ขาป้ายแบบเสียบ',
  blurb: 'ขายึดผนังมีลิ้นหางเหยี่ยว เสียบลงในตัวรับที่ขันติดหลังป้าย ติดตัวรับให้ด้านปิดอยู่บน ยกป้ายขึ้นเพื่อถอด มีจุกปิดหัวสกรู',
  make: 'print',
  usesArt: false,
  presets: [
    preset('ป้ายเล็ก', { kind: 0, arm: 40, armH: 30, armT: 6, plateW: 50, plateH: 50, tongueW: 14, tongueH: 24 }),
    preset('ป้ายทั่วไป', { kind: 0, arm: 60, armH: 40, armT: 8, plateW: 60, plateH: 65, tongueW: 20, tongueH: 30 }),
    preset('ป้ายใหญ่', { kind: 0, arm: 100, armH: 70, armT: 12, plateW: 80, plateH: 110, tongueW: 30, tongueH: 60 }),
    preset('ขาโค้ง', { kind: 0, brace: 2, arm: 80, armH: 50, armT: 8, plateW: 60, plateH: 90, tongueW: 20, tongueH: 35 }),
    preset('แบน เล็ก', { kind: 1, plateW: 35, plateH: 35, tongueW: 14, tongueH: 24 }),
    preset('แบน ใหญ่', { kind: 1, plateW: 70, plateH: 70, tongueW: 30, tongueH: 50 }),
  ],
  params: [
    choice('kind', 'แบบ', 0, ['มีแขนยื่น', 'แบนแนบผนัง']),
    p('arm', 'ยื่นจากผนัง', 60, 15, 400, 1),
    p('armH', 'ความสูงแขน', 40, 12, 200, 1),
    p('armT', 'ความหนาแขน', 8, 3, 30, 0.5),
    choice('brace', 'ค้ำใต้แขน', 1, ['ไม่มี', 'เหลี่ยม', 'โค้ง']),
    p('plateW', 'ความกว้างแผ่นยึด', 60, 20, 300, 1),
    p('plateH', 'ความสูงแผ่นยึด', 65, 20, 400, 1),
    p('plateT', 'ความหนาแผ่นยึด', 6, 3, 20, 0.5),
    p('screw', 'ขนาดสกรู', 4, 3, 8, 0.5),
    p('tongueW', 'ความกว้างลิ้นที่โคน', 20, 6, 80, 0.5),
    p('tongueH', 'ความสูงลิ้น', 30, 8, 150, 1),
    p('tongueD', 'ความลึกลิ้น', 5, 2.5, 20, 0.5),
    p('flare', 'หางเหยี่ยวบานข้างละ', 2.5, 0.5, 8, 0.1),
    common.gap(0.3),
    p('backT', 'ความหนาแผ่นหลังตัวรับ', 4, 2, 15, 0.5),
    p('rim', 'ขอบตัวรับ', 4, 2, 30, 0.5),
    toggle('caps', 'จุกปิดหัวสกรู', 1),
    p('capFit', 'จุกเล็กกว่ารู ข้างละ', 0.1, 0, 0.6, 0.05),
  ],
  build: ({ v }) => {
    const b = bracketPlan(v)
    const r = v.screw / 2 + 0.25
    const R = b.head + 0.25
    const ex = b.plateW / 2 - R - 1
    const ey = b.plateH / 2 - R - 1
    const spots: [number, number][] = [-1, 1].flatMap((i) => [-1, 1].map((j) => [i * ex, j * ey] as [number, number]))
    const holes = (radius: number, at = spots) => union(...at.map(([x, y]) => circle(x, y, radius, 32)))
    // Countersunk screw holes, wide on the far side.
    const drilled = (plate: Region, thick: number, at = spots): Level[] => {
      const sink = Math.min(R - r, thick * 0.6)
      const levels: Level[] = [{ region: diff(plate, holes(r, at)), z0: 0, z1: thick - sink }]
      for (let i = 0; i < 6; i++) levels.push({ region: diff(plate, holes(r + ((R - r) * (i + 1)) / 6, at)), z0: thick - sink + (sink * i) / 6, z1: thick - sink + (sink * (i + 1)) / 6 })
      return levels
    }
    // Drawn facing the wall plate: x across, y up, z away from the wall.
    const plate = stack(drilled(roundRect(0, 0, b.plateW, b.plateH, 4), v.plateT))
    const solids = [plate]
    const top = b.flat ? b.tongueH / 2 : b.plateH / 2 - 1
    if (!b.flat) {
      // The arm is drawn from the side (away from the wall, up) and turned in.
      const side: Region[] = [rect((v.plateT - 0.5 + b.x0) / 2, top - v.armH / 2, b.x0 - v.plateT + 0.5, v.armH)]
      const drop = Math.max(0, b.plateH - v.armH - 4)
      const run = b.armL * 0.75
      if (v.brace && drop > 2) {
        const y = top - v.armH + 0.5
        const pts: Poly = [[v.plateT - 0.5, y]]
        if (v.brace === 1) pts.push([v.plateT - 0.5, y - drop], [v.plateT + run, y])
        else for (let i = 0; i <= 16; i++) {
          const a = (i / 16) * (Math.PI / 2)
          pts.push([v.plateT - 0.5 + (run + 0.5) * (1 - Math.cos(a)), y - drop * (1 - Math.sin(a))])
        }
        side.push(union([pts]))
      }
      const arm = extrude(union(...side), v.armT, -v.armT / 2)
      arm.rotateY(-Math.PI / 2)
      solids.push(arm)
    }
    // The tongue, seen from above, then stood up.
    const tongueAt = (grow: number, d: number): Poly => [[-b.half(0, grow), 0], [b.half(0, grow), 0], [b.half(1, grow), d], [-b.half(1, grow), d]]
    const tongue = extrude([tongueAt(0, v.tongueD + 0.5)], b.tongueH)
    tongue.rotateX(Math.PI / 2).translate(0, top, b.x0 - 0.5)
    solids.push(tongue)
    // A block behind the tongue carries it when it is wider than the arm.
    if (!b.flat && b.neck > v.armT) {
      const block = extrude(rect(0, top - b.tongueH / 2, b.neck, b.tongueH), 4, b.x0 - 4)
      solids.push(block)
    }
    // The receiver lies with its sign side down, its groove facing up.
    const c = v.gap
    const depth = v.tongueD + c
    const rw = b.half(1, c) * 2 + (v.rim + R * 2) * 2
    const rh = b.tongueH + v.rim
    const body = roundRect(0, 0, rw, rh, Math.min(3, rh / 4))
    const rx = rw / 2 - v.rim / 2 - R
    const rspots: [number, number][] = [-1, 1].flatMap((i) => (rh > R * 5 ? [-1, 1] : [0]).map((j) => [i * rx, j * (rh / 2 - R - 1.5)] as [number, number]))
    const total = v.backT + depth
    const groove: Level[] = []
    const n = 12
    for (let i = 0; i < n; i++) {
      const z0 = v.backT + (depth * i) / n
      const z1 = v.backT + (depth * (i + 1)) / n
      // Wide at the bottom; each step uses its widest point, so the tongue always clears it.
      const w = b.half(Math.min(1, 1 - i / n), c) * 2
      groove.push({ region: diff(body, union(rect(0, v.rim / 2 + 0.5, w, b.tongueH + 1), holes(r, rspots))), z0, z1 })
    }
    // Screw heads sink into the top face.
    const sink = Math.min(R - r, depth * 0.6)
    const cut = groove.map((l) => {
      const above = Math.max(0, l.z1 - (total - sink))
      return above > 0 ? { ...l, region: diff(l.region, holes(r + Math.min(R - r, above * ((R - r) / sink)), rspots)) } : l
    })
    const receiver = stack([{ region: diff(body, holes(r, rspots)), z0: 0, z1: v.backT }, ...cut])
    receiver.translate(b.plateW / 2 + rw / 2 + 15, 0, 0)
    const parts = new Parts().solid('ขาป้าย', 'print', merge(solids)).solid('ตัวรับหลังป้าย', 'accent', receiver)
    if (v.caps) {
      const peg = Math.max(0.8, R - v.capFit)
      const cap = revolve([[0, 0], [Math.max(0.4, r - v.capFit), 0], [peg, Math.min(R - r, v.plateT * 0.6)], [peg + 0.8, Math.min(R - r, v.plateT * 0.6)], [peg + 0.8, Math.min(R - r, v.plateT * 0.6) + 0.8], [peg * 0.6, Math.min(R - r, v.plateT * 0.6) + 1.8], [0, Math.min(R - r, v.plateT * 0.6) + 2]], 40)
      const set = spots.map((_, i) => cap.clone().translate((i - 1.5) * (peg * 2 + 5), -Math.max(b.plateH, rh) / 2 - peg - 8, 0))
      parts.solid('จุกปิดหัวสกรู', 'accent', merge(set))
    }
    const list = parts.done()
    const notes: string[] = []
    if (b.plateW > v.plateW + 0.05 || b.plateH > v.plateH + 0.05) notes.push(`ขยายแผ่นยึดเป็น ${b.plateW.toFixed(0)} × ${b.plateH.toFixed(0)} มม. ให้พอรูสกรูและแขน`)
    if (b.tongueH < v.tongueH) notes.push('ลดความสูงลิ้นให้เท่าแขน')
    if (notes.length && list[0]) list[0].warning = notes.join(' · ')
    return list
  },
}

const LAYERS = ['ว่าง', 'ฐาน', 'บัวหงาย', 'บัวคว่ำ', 'ลูกแก้ว', 'วงแหวน', 'ชั้นเจดีย์', 'คอ', 'ยอดปลี', 'กลีบบัว', 'โดม']

/** Outline of one finial layer: [height 0..1, radius 0..1 of the widest] from bottom to top. */
function layerShape(kind: number): [number, number][] {
  const curve = (f: (t: number) => number, n = 12): [number, number][] => Array.from({ length: n + 1 }, (_, i) => [i / n, f(i / n)])
  switch (kind) {
    case 1: return [[0, 0.9], [1, 0.9]]
    case 2: return curve((t) => 0.6 + 0.4 * Math.sin((t * Math.PI) / 2))
    case 3: return curve((t) => 0.6 + 0.4 * Math.cos((t * Math.PI) / 2))
    case 4: return curve((t) => 0.45 + 0.5 * Math.sin(t * Math.PI))
    case 5: return curve((t) => 0.62 + 0.14 * Math.sin(t * Math.PI))
    case 6: return curve((t) => (0.72 - 0.25 * t) + 0.06 * Math.abs(Math.sin(t * Math.PI * 3)), 30)
    case 7: return [[0, 0.5], [0.5, 0.45], [1, 0.5]]
    case 8: return curve((t) => 0.5 * (1 - t) ** 1.4 + 0.02, 20)
    case 9: return curve((t) => 0.5 + 0.5 * Math.sin(Math.PI * Math.min(1, t * 0.9 + 0.05)), 18)
    case 10: return curve((t) => 0.85 * Math.sqrt(Math.max(0, 1 - t * t)) + 0.01, 20)
    default: return []
  }
}

const finialLayers = (kinds: number[], parts: number[]) => Object.fromEntries(kinds.flatMap((k, i) => [[`l${i + 1}`, k], [`h${i + 1}`, parts[i]]]))

const FINIAL: StyleDef = {
  id: 'finial',
  code: 'G15',
  group: 'hardware',
  name: 'หัวบัวปิดหัวเสา',
  blurb: 'หัวบัวสวมหัวเสากลมหรือเหลี่ยม เรียงชั้นบัวได้ 6 ชั้น มีครีบกันหลุด เลือกสวมนอกหรือเสียบใน',
  make: 'print',
  usesArt: false,
  presets: [
    preset('บัวไทย', { ...finialLayers([5, 9, 5, 6, 8, 0], [8, 30, 6, 22, 34, 0]), body: 0 }),
    preset('ยอดเจดีย์', { ...finialLayers([1, 3, 6, 7, 8, 0], [10, 18, 30, 6, 36, 0]), body: 0 }),
    preset('ดอกบัวตูม', { ...finialLayers([5, 9, 8, 0, 0, 0], [10, 55, 35, 0, 0, 0]), body: 0 }),
    preset('บัวเหลี่ยม', { ...finialLayers([1, 2, 3, 5, 8, 0], [10, 25, 20, 10, 35, 0]), body: 1 }),
    preset('ลูกแก้ว', { ...finialLayers([5, 7, 4, 0, 0, 0], [12, 10, 78, 0, 0, 0]), body: 0 }),
    preset('พีระมิด', { ...finialLayers([1, 8, 0, 0, 0, 0], [20, 80, 0, 0, 0, 0]), body: 1 }),
    preset('โดมเรียบ', { ...finialLayers([1, 10, 0, 0, 0, 0], [20, 80, 0, 0, 0, 0]), body: 0 }),
    preset('หัวเสาแบน', { ...finialLayers([3, 1, 0, 0, 0, 0], [40, 60, 0, 0, 0, 0]), body: 1 }),
  ],
  params: [
    choice('fit', 'วิธีสวมเสา', 0, ['สวมนอก', 'เสียบใน']),
    choice('pole', 'หน้าตัดเสา', 0, ['กลม', 'เหลี่ยม']),
    p('size', 'ขนาดเสา', 38, 8, 300, 0.5, 'มม.', 'สวมนอกใช้ขนาดนอกเสา เสียบในใช้ขนาดในเสา'),
    p('deep', 'ความลึกที่สวม', 22, 4, 150, 1),
    p('wall', 'ความหนาผนังปลอก', 2.4, 1, 12, 0.1),
    p('ribs', 'จำนวนครีบกันหลุด', 6, 0, 16, 1, 'อัน'),
    p('rib', 'ครีบยื่น', 0.5, 0, 2, 0.1),
    p('clear', 'ระยะเผื่อประกอบ', 0.3, 0.05, 1, 0.05),
    choice('body', 'รูปตัวบัว', 0, ['กลม', 'เหลี่ยม']),
    p('wide', 'ความกว้างสุดของหัวบัว', 70, 10, 400, 1),
    p('tall', 'ความสูงตัวบัว', 95, 15, 500, 1),
    ...[1, 2, 3, 4, 5, 6].flatMap((i) => [
      choice(`l${i}`, `ชั้นที่ ${i}${i === 1 ? ' (ล่างสุด)' : i === 6 ? ' (บนสุด)' : ''}`, [5, 9, 5, 6, 8, 0][i - 1], LAYERS),
      { ...p(`h${i}`, `สัดส่วนความสูงชั้นที่ ${i}`, [8, 30, 6, 22, 34, 0][i - 1], 0, 100, 1, 'ส่วน'), when: `l${i}` },
    ]),
    p('petals', 'จำนวนกลีบ', 8, 3, 16, 1, 'กลีบ', 'ใช้กับชั้นกลีบบัว'),
    p('groove', 'ความลึกร่องกลีบ', 10, 0, 35, 1, '%'),
  ],
  build: ({ v }) => {
    const layers = [1, 2, 3, 4, 5, 6].map((i) => ({ kind: v[`l${i}`], part: v[`h${i}`] })).filter((l) => l.kind > 0 && l.part > 0)
    if (!layers.length) layers.push({ kind: 10, part: 1 })
    const sum = layers.reduce((s, l) => s + l.part, 0)
    const inside = v.fit === 0
    const half = v.size / 2 + (inside ? v.clear : -v.clear)
    const sleeve = inside ? half + v.wall : half
    const wide = Math.max(v.wide / 2, inside ? 0 : half + 2)
    // Rows from the bottom: the sleeve (or peg), a solid collar, then every layer.
    const rows: { z: number; r: number; petal: boolean; pole: boolean }[] = [
      { z: 0, r: sleeve, petal: false, pole: true },
      { z: v.deep + 3, r: sleeve, petal: false, pole: true },
    ]
    let z = v.deep + 3
    for (const l of layers) {
      const h = (l.part / sum) * v.tall
      for (const [t, r] of layerShape(l.kind)) rows.push({ z: z + t * h, r: Math.max(0.6, r * wide), petal: l.kind === 9, pole: false })
      z += h
    }
    const seg = 96
    const square = (a: number) => 1 / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)))
    const positions: number[] = []
    const indices: number[] = []
    const push = (zz: number, radius: (a: number) => number) => {
      const start = positions.length / 3
      for (let j = 0; j < seg; j++) {
        const a = ((j + 0.5) / seg) * Math.PI * 2
        const r = radius(a)
        positions.push(Math.cos(a) * r, Math.sin(a) * r, zz)
      }
      return start
    }
    const outer = rows.map((row) => push(row.z, (a) => {
      const flat = (row.pole ? v.pole : v.body) === 1
      const petal = row.petal ? 1 - (v.groove / 100) * (1 - Math.abs(Math.cos((v.petals * a) / 2))) : 1
      const grip = row.pole && !inside && v.rib > 0 && onRib(a, v.ribs) ? v.rib : 0
      return row.r * (flat ? square(a) : 1) * petal + grip
    }))
    const band = (lo: number, hi: number, out: boolean) => {
      for (let j = 0; j < seg; j++) {
        const k = (j + 1) % seg
        if (out) indices.push(lo + j, lo + k, hi + k, lo + j, hi + k, hi + j)
        else indices.push(lo + j, hi + k, lo + k, lo + j, hi + j, hi + k)
      }
    }
    for (let i = 0; i + 1 < outer.length; i++) band(outer[i], outer[i + 1], true)
    const disc = (ringStart: number, zz: number, up: boolean) => {
      const c = positions.length / 3
      positions.push(0, 0, zz)
      for (let j = 0; j < seg; j++) {
        const k = (j + 1) % seg
        if (up) indices.push(c, ringStart + j, ringStart + k)
        else indices.push(c, ringStart + k, ringStart + j)
      }
    }
    disc(outer[outer.length - 1], rows[rows.length - 1].z, true)
    if (inside) {
      const bore = (a: number) => (v.pole === 1 ? half * square(a) : half) - (onRib(a, v.ribs) ? Math.min(v.rib, half * 0.3) : 0)
      const low = push(0, bore)
      const high = push(v.deep, bore)
      band(low, high, false)
      disc(high, v.deep, false)
      for (let j = 0; j < seg; j++) {
        const k = (j + 1) % seg
        indices.push(outer[0] + j, low + k, outer[0] + k, outer[0] + j, low + j, low + k)
      }
    } else disc(outer[0], 0, false)
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    g.setIndex(indices)
    g.computeVertexNormals()
    const list = new Parts().solid('หัวบัว', 'print', g).done()
    if (wide < sleeve && list[0]) list[0].warning = 'หัวบัวแคบกว่าปลอกสวมเสา เพิ่มความกว้างหัวบัว'
    return list
  },
}

/** Whether angle `a` falls on one of `n` narrow ribs. */
function onRib(a: number, n: number) {
  if (n < 1) return false
  const step = (Math.PI * 2) / n
  const off = ((a % step) + step) % step
  return Math.min(off, step - off) < (Math.PI * 2) / 96
}

export const STANDING_STYLES = [STANDING]
export const FRAME_STYLES = [STAFF_FRAME]
export const FITTING_STYLES = [CORNICE, BRACKET, FINIAL]
