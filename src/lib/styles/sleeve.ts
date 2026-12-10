import { bounds, circle, diff, islands, offset, regionArea, union, type Region } from '../geo2d'
import { extrude, merge } from '../solid'
import { common, p, Parts } from './kit'
import { rearHoles } from './rear'
import type { ParamDef, StyleDef } from './types'

/** Front looks, in the order of the `face` choice. */
const FLAT = 0
const LEDGE = 1
const THIN = 2
const BROW = 3
const ROUND = 4
const BEVEL = 5
/** Back looks, in the order of the `rearType` choice; 3 is open. */
const CLOSED = 0
const RIDGE = 1
const REAR_BROW = 2

export interface Level { region: Region; z0: number; z1: number }

/**
 * A solid from levels stacked bottom to top. Neighbours overlap by a hair and
 * alternate levels are a hair smaller, so each stays a clean closed shell.
 */
export function stack(levels: Level[]) {
  const pieces = levels
    .filter((l) => l.region.length && l.z1 - l.z0 > 0.005)
    .map((l, i) => extrude(i % 2 ? offset(l.region, -0.01) : l.region, l.z1 - l.z0 + (i ? 0.02 : 0), l.z0 - (i ? 0.02 : 0)))
  const result = merge(pieces)
  pieces.forEach((piece) => piece.dispose())
  return result
}

/** Discs of radius `r` on every vertex of `art` that turns more than `deg`. */
function sharpCorners(art: Region, deg: number, r: number): Region {
  const limit = Math.cos((deg * Math.PI) / 180)
  const discs: Region[] = []
  for (const poly of art) {
    poly.forEach((v, i) => {
      const a = poly[(i + poly.length - 1) % poly.length]
      const b = poly[(i + 1) % poly.length]
      const u = [v[0] - a[0], v[1] - a[1]]
      const w = [b[0] - v[0], b[1] - v[1]]
      const len = Math.hypot(u[0], u[1]) * Math.hypot(w[0], w[1])
      if (len > 1e-9 && (u[0] * w[0] + u[1] * w[1]) / len < limit) discs.push(circle(v[0], v[1], r, 24))
    })
  }
  return union(...discs)
}

const tan = (deg: number) => Math.tan((deg * Math.PI) / 180)
const clamp = (n: number, lo: number, hi: number) => Math.min(Math.max(n, lo), Math.max(lo, hi))

const choice = (key: string, label: string, value: number, choices: string[], hint: string): ParamDef => ({
  ...p(key, label, value, 0, choices.length - 1, 1, '', hint), kind: 'choice', choices,
})

/** Front and back looks picked together with one press. */
const PRESETS: { name: string; values: Record<string, number> }[] = [
  ['หน้าเรียบ', FLAT, CLOSED],
  ['หน้าอะคริลิกมีบ่า', LEDGE, CLOSED],
  ['หน้าอะคริลิกขอบบาง', THIN, CLOSED],
  ['หน้าอะคริลิกมีคิ้ว', BROW, CLOSED],
  ['หน้ามน', ROUND, CLOSED],
  ['หน้าลบมุม', BEVEL, CLOSED],
  ['บ่าหน้า + บ่าหลัง', LEDGE, RIDGE],
  ['ขอบบาง + บ่าหลัง', THIN, RIDGE],
  ['คิ้วหน้า + บ่าหลัง', BROW, RIDGE],
  ['บ่าหน้า + คิ้วหลัง', LEDGE, REAR_BROW],
  ['ขอบบาง + คิ้วหลัง', THIN, REAR_BROW],
  ['คิ้วหน้า + คิ้วหลัง', BROW, REAR_BROW],
].map(([name, face, rearType]) => ({ name: name as string, values: { face: face as number, rearType: rearType as number } }))

/** Every level of both shells and both sheets, before they become solids. */
export function sleevePlan(text: Region, v: Record<string, number>) {
  const art = v.grow > 0 ? offset(text, v.grow) : text
  const notes: string[] = []
  const { wall, gap, tongue } = v
  const cavity = offset(art, -wall)
  // The tongue stands `gap` inside the front wall.
  const tongueOut = offset(art, -wall - gap)
  const tongueIn = offset(art, -wall - gap - tongue)
  const solidFace = v.face === FLAT || v.face === ROUND || v.face === BEVEL
  const slope = v.lip * tan(v.lipDeg)
  const cap = v.face === FLAT ? v.front : Math.max(v.front, v.edge)
  // How much of the front shell the face uses up, measured from the very front.
  const faceUse = solidFace ? cap : v.face === BROW ? v.lipT + v.front : v.front + v.lipT + slope
  const ridge = v.rearLip + 0.8
  const backUse = v.rearType === CLOSED ? v.back : v.rearType === RIDGE ? v.back + ridge : v.rearType === REAR_BROW ? 1.6 + v.back : 0
  // The back wall thickens towards the tongue at 45 degrees.
  const shoulder = gap + tongue
  const least = backUse + shoulder + 0.2 + faceUse + 3
  const D = Math.max(v.depth, least)
  if (D > v.depth) notes.push(`เพิ่มความลึกเป็น ${D.toFixed(1)} มม. ให้หน้า หลัง และลิ้นเสียบไม่ชนกัน`)
  const F = clamp(v.frontH, faceUse + 3, D - backUse - shoulder - 0.2)
  if (Math.abs(F - v.frontH) > 0.05) notes.push(`ปรับความสูงฝาหน้าเป็น ${F.toFixed(1)} มม.`)
  const zs = D - F
  const J = Math.min(v.joint, F - faceUse - 0.3)
  if (J < v.joint - 0.05) notes.push(`ลดความสูงลิ้นเสียบเหลือ ${J.toFixed(1)} มม. ไม่ให้ชนหน้า`)
  const pieces = islands(art)
  const noTongue = pieces.filter((piece) => !offset(piece, -wall - gap - tongue).length).length
  if (noTongue) notes.push(`มี ${noTongue} ชิ้นที่เส้นแคบเกินจะมีช่องด้านใน ลดความหนาผนังหรือลิ้น หรือเพิ่ม "ขยายขอบออกนอก"`)

  // Lock bead on the tongue, and the groove it clicks into.
  const room = wall - 0.5 + gap - 0.1
  let bead = Math.min(v.bead, Math.max(0, room))
  if (bead < v.bead - 0.01) notes.push(`ลดสันล็อกเหลือ ${bead.toFixed(1)} มม. ให้ผนังหน้าเหลือเนื้อ 0.5 มม.`)
  if (bead > 0 && J < 2 * bead + 1) {
    bead = 0
    notes.push('ลิ้นเสียบเตี้ยเกินจะมีสันล็อก ใช้กาวแทน หรือเพิ่มความสูงฝาหน้า')
  }
  if (bead <= gap + 0.05) bead = 0
  const beadMid = zs + J * 0.6
  const near = bead ? sharpCorners(art, v.cornerDeg, v.cornerGap + wall + gap) : []
  // The groove reaches a little further into the corners than the bead does.
  const nearGroove = bead ? sharpCorners(art, v.cornerDeg, Math.max(0.1, v.cornerGap + wall + gap - 1)) : []

  // Back shell, tongue up.
  const base: Level[] = []
  const ringFrom = (inset: number) => diff(art, offset(art, -inset))
  const holes = v.rearType === CLOSED ? rearHoles(offset(art, -wall - 1), v) : { holes: [] as Region, notes: [] as string[] }
  notes.push(...holes.notes)
  let z = 0
  if (v.rearType === CLOSED) {
    base.push({ region: diff(art, holes.holes), z0: 0, z1: v.back })
    z = v.back
  } else if (v.rearType === RIDGE) {
    base.push({ region: ringFrom(wall), z0: 0, z1: v.back })
    // The ridge leans in at 45 degrees, so it prints without support.
    const n = 5
    for (let i = 0; i < n; i++) base.push({ region: ringFrom(wall + (v.rearLip * (i + 1)) / n), z0: v.back + (v.rearLip * i) / n, z1: v.back + (v.rearLip * (i + 1)) / n })
    base.push({ region: ringFrom(wall + v.rearLip), z0: v.back + v.rearLip, z1: v.back + ridge })
    z = v.back + ridge
  } else if (v.rearType === REAR_BROW) {
    // Wide enough to catch a sheet that fits down through the tongue.
    base.push({ region: ringFrom(wall + 2 * gap + tongue + v.rearLip), z0: 0, z1: 1.6 })
    z = 1.6
  }
  base.push({ region: ringFrom(wall), z0: z, z1: zs - shoulder })
  const steps = 5
  for (let i = 0; i < steps; i++) base.push({ region: ringFrom(wall + (shoulder * (i + 1)) / steps), z0: zs - shoulder + (shoulder * i) / steps, z1: zs - shoulder + (shoulder * (i + 1)) / steps })
  const tongueRing = diff(tongueOut, tongueIn)
  if (bead) {
    base.push({ region: tongueRing, z0: zs, z1: beadMid - bead })
    const shape = [0.35, 0.75, 1, 0.75, 0.35]
    shape.forEach((k, i) => {
      const bump = diff(offset(tongueOut, bead * k), near)
      base.push({ region: diff(union(tongueOut, bump), tongueIn), z0: beadMid - bead + (2 * bead * i) / shape.length, z1: beadMid - bead + (2 * bead * (i + 1)) / shape.length })
    })
    base.push({ region: tongueRing, z0: beadMid + bead, z1: zs + J })
  } else base.push({ region: tongueRing, z0: zs, z1: zs + J })

  // Front shell, from the seam up to the face.
  const lid: Level[] = []
  const wallRing = diff(art, cavity)
  const faceFrom = D - faceUse
  if (bead) {
    const lo = beadMid - bead - 0.2
    const hi = Math.min(beadMid + bead + 0.2, zs + J + 0.1)
    const groove = union(cavity, diff(offset(cavity, bead - gap + 0.1), nearGroove))
    lid.push({ region: wallRing, z0: zs, z1: lo }, { region: diff(art, groove), z0: lo, z1: hi }, { region: wallRing, z0: hi, z1: faceFrom })
  } else lid.push({ region: wallRing, z0: zs, z1: faceFrom })
  let panel: Region = []
  let panelZ = D - v.front
  if (v.face === FLAT) lid.push({ region: art, z0: faceFrom, z1: D })
  else if (v.face === ROUND || v.face === BEVEL) {
    if (cap > v.edge) lid.push({ region: art, z0: faceFrom, z1: D - v.edge })
    const n = 8
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n
      const inset = v.face === BEVEL ? v.edge * t : v.edge * (1 - Math.sqrt(1 - t * t))
      lid.push({ region: offset(art, -inset), z0: D - v.edge + (v.edge * i) / n, z1: D - v.edge + (v.edge * (i + 1)) / n })
    }
    if (!offset(art, -v.edge).length) notes.push('เส้นตัวอักษรแคบกว่ามุมมนหรือลบมุม ลดขนาดมุม')
  } else if (v.face === BROW) {
    // The panel is dropped in from inside and rests against the brow.
    lid.push({ region: wallRing, z0: faceFrom, z1: D - v.lipT }, { region: ringFrom(wall + v.lip), z0: D - v.lipT, z1: D })
    panel = offset(art, -wall - gap)
    panelZ = D - v.lipT - v.front
  } else {
    const n = 5
    for (let i = 0; i < n; i++) lid.push({ region: ringFrom(wall + (v.lip * (i + 1)) / n), z0: faceFrom + (slope * i) / n, z1: faceFrom + (slope * (i + 1)) / n })
    lid.push({ region: ringFrom(wall + v.lip), z0: faceFrom + slope, z1: D - v.front })
    // A thin rim leaves only a line of plastic round the panel.
    const rim = v.face === THIN ? Math.min(0.8, wall) : wall
    lid.push({ region: ringFrom(rim), z0: D - v.front, z1: D })
    panel = offset(art, -rim - gap)
  }

  const sheet = v.rearType === RIDGE ? offset(art, -wall - gap) : offset(art, -wall - 2 * gap - tongue)
  return { art, base, lid, panel, panelZ, sheet, sheetZ: v.rearType === REAR_BROW ? 1.6 : 0, notes, backUse, shoulder, D, zs, J, bead, cavity }
}

/**
 * Two printed shells in two colours: the front one slides over a tongue on the
 * back one and clicks onto a bead, so no glue or screws are needed.
 */
export const SLEEVE_STYLE: StyleDef = {
  id: 'front-sleeve',
  code: 'A17',
  group: 'lit',
  name: 'ฝาหน้าสวมฝาหลัง แยกสี',
  blurb: 'ตัวอักษรสองสีต่อกันกลางตัว ฝาหน้าสวมครอบลิ้นของฝาหลังแล้วล็อกด้วยสัน เลือกหน้าและหลังได้หลายแบบ ถอดซ่อมไฟได้',
  make: 'mixed',
  usesArt: true,
  presets: PRESETS,
  params: [
    common.depth(40),
    p('frontH', 'ความสูงฝาหน้า', 20, 2, 400, 1, 'มม.', 'ส่วนสีหน้า ที่เหลือเป็นฝาหลัง'),
    common.wall(2),
    p('grow', 'ขยายขอบออกนอก', 0, 0, 20, 0.5, 'มม.', 'ทำตัวอักษรหนาขึ้นเมื่อเส้นแคบเกินจะใส่ลิ้น'),
    p('joint', 'ความสูงลิ้นเสียบ', 10, 1, 60, 0.5),
    p('tongue', 'ความหนาลิ้นเสียบ', 1.6, 0.6, 6, 0.1),
    common.gap(),
    p('bead', 'ความนูนของสันล็อก', 0.8, 0, 1.5, 0.1, 'มม.', 'ใส่ 0 ถ้าไม่ต้องการสันล็อก'),
    p('cornerDeg', 'มุมที่นับว่าหัก', 35, 10, 90, 1, '°', 'สันล็อกเว้นที่มุมหัก จะได้กดสวมง่ายและไม่แตก'),
    p('cornerGap', 'ระยะเว้นสันล็อกที่มุม', 10, 0, 20, 0.5),
    choice('face', 'แบบด้านหน้า', LEDGE, ['เรียบ', 'อะคริลิกมีบ่า', 'อะคริลิกขอบบาง', 'อะคริลิกมีคิ้ว', 'มน', 'ลบมุม'], 'เรียบ มน และลบมุม พิมพ์หน้าทึบติดกับฝาหน้า'),
    common.front(2.5),
    p('lip', 'ความกว้างบ่าหรือคิ้วหน้า', 1.5, 0.5, 100, 0.1),
    p('lipT', 'ความหนาบ่าหรือคิ้วหน้า', 2, 0.8, 20, 0.1),
    p('lipDeg', 'มุมลาดใต้บ่า', 45, 30, 75, 1, '°', '45° ขึ้นไปพิมพ์ได้โดยไม่ต้องใช้ซัพพอร์ต'),
    p('edge', 'ขนาดมุมมนหรือลบมุม', 3, 0.5, 20, 0.5),
    choice('rearType', 'แบบด้านหลัง', RIDGE, ['ปิดทึบ', 'บ่ารับแผ่น', 'คิ้วรับแผ่น', 'เปิดโล่ง'], 'บ่ารับแผ่น ใส่แผ่นจากด้านหลัง ส่วนคิ้วรับแผ่น ใส่แผ่นจากด้านใน'),
    common.back(5),
    p('rearLip', 'ระยะยื่นบ่าหรือคิ้วหลัง', 1, 0.4, 5, 0.1),
    ...common.rear(),
  ],
  build: ({ art: text, v }) => {
    const { art, base, lid, panel, panelZ, sheet, sheetZ, notes, backUse, shoulder, cavity } = sleevePlan(text, v)
    const { wall, gap, tongue } = v
    const parts = new Parts()
      .solid('ฝาหลัง', 'print', stack(base), -0.6)
      .solid('ฝาหน้า', 'accent', stack(lid), 0.4)
    if (panel.length) parts.slab('แผ่นหน้าอะคริลิก', 'opal', panel, v.front, panelZ, 1)
    else parts.skip()
    if (v.rearType === RIDGE) parts.back('แผ่นปิดหลัง', 'plaswood', sheet, v.back, sheetZ, -1, offset(art, -wall - v.rearLip - 1))
    else if (v.rearType === REAR_BROW) parts.back('แผ่นปิดหลัง', 'plaswood', sheet, v.back, sheetZ, -0.3, offset(art, -wall - 2 * gap - tongue - v.rearLip - 1))
    else parts.skip()
    // Lights only make sense behind a panel that lets them through.
    const ledIn = wall + shoulder + 1.5
    if (panel.length) parts.slab('แถบไฟ LED', 'led', diff(offset(art, -ledIn), offset(art, -ledIn - 5)), 2, backUse + 0.05, -0.4)
    const list = parts.done()
    if (notes.length && list[0]) list[0].warning = notes.join(' · ')
    // Nothing usable at all: thinner than its own walls everywhere.
    if (!regionArea(cavity) && bounds(art).w > 0 && list[0]) list[0].warning = 'เส้นตัวอักษรบางกว่าผนังสองด้าน เพิ่มขนาดตัวอักษร'
    return list
  },
}
