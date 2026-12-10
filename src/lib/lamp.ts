import * as THREE from 'three'
import { circle, diff, offset, rect, union, type Poly, type Region } from './geo2d'
import { extrude, merge, radial } from './solid'
import { Parts } from './styles/kit'
import { stack } from './styles/sleeve'
import type { SignPart } from './styles/types'

/**
 * LED lamps: a shade that glows and a base that holds a round USB LED puck
 * (the common Ø59.4 × 8 mm kit). Shades are surfaces around a vertical axis:
 * a smooth inside, and an outside that only ever adds material to it, so the
 * wall is never thinner than set and nothing leans past 45 degrees.
 */

export type LampStyle = 'fins' | 'spiral' | 'basket' | 'layers' | 'cube' | 'crystal' | 'spotlight' | 'upload'
export type Silhouette = 'straight' | 'vase' | 'hourglass' | 'bulb' | 'taper'
export type Footprint = 'round' | 'soft-square' | 'hexagon'

export interface LampOptions {
  style: LampStyle
  height: number
  width: number
  wall: number
  silhouette: Silhouette
  footprint: Footprint
  /** Style controls; each style reads the ones it needs. */
  count: number
  depth: number
  twist: number
  wave: number
  /** Basket opening and layered organic edges, 0..1. */
  amount: number
  stagger: boolean
  /** Base. */
  baseH: number
  baseShape: 'follow' | 'round'
  baseMargin: number
  ledD: number
  ledH: number
  diffuser: boolean
  /** Uploaded models: which axis points up, and whether overhangs are capped at 45 degrees. */
  upAxis: 'z' | 'y'
  cap45: boolean
}

export const DEFAULT_LAMP: LampOptions = {
  style: 'fins', height: 200, width: 110, wall: 1.6, silhouette: 'hourglass', footprint: 'round',
  count: 36, depth: 6, twist: 0.6, wave: 0.5, amount: 0.5, stagger: true,
  baseH: 14, baseShape: 'follow', baseMargin: 3, ledD: 59.4, ledH: 8, diffuser: false, upAxis: 'z', cap45: true,
}

export const LAMP_STYLES: { id: LampStyle; name: string; note: string; controls: (keyof LampOptions)[] }[] = [
  { id: 'fins', name: 'ครีบคลื่น', note: 'ครีบตั้งเรียงรอบตัว บิดเป็นคลื่น', controls: ['count', 'depth', 'twist', 'wave', 'silhouette', 'footprint'] },
  { id: 'spiral', name: 'ร่องเกลียว', note: 'ร่องนูนวนรอบตัวโคม', controls: ['count', 'depth', 'twist', 'silhouette', 'footprint'] },
  { id: 'basket', name: 'ตะกร้าสาน', note: 'ลายข้าวหลามตัด ช่องบางให้แสงลอด', controls: ['count', 'depth', 'amount', 'twist', 'footprint'] },
  { id: 'layers', name: 'แผ่นซ้อนชั้น', note: 'แผ่นวงซ้อนกันเป็นชั้น ขอบเป็นคลื่นธรรมชาติได้', controls: ['count', 'depth', 'amount', 'silhouette', 'footprint'] },
  { id: 'cube', name: 'ก้อนลูกบาศก์', note: 'กล่องเหลี่ยมแบ่งเป็นบล็อก รอยต่อเรืองแสง', controls: ['count', 'depth', 'stagger'] },
  { id: 'crystal', name: 'ยอดคริสตัล', note: 'ทรงภูเขาสันเหลี่ยม ร่องบางเรืองแสง', controls: ['count', 'depth', 'twist'] },
  { id: 'spotlight', name: 'ขาสปอตไลต์', note: 'ไฟส่องจากด้านบนลงบนกลุ่มคริสตัล', controls: ['count'] },
  { id: 'upload', name: 'อัปโหลดโมเดล', note: 'ไฟล์ STL หรือ OBJ ของคุณ ทำเป็นโคมกลวง', controls: ['upAxis', 'cap45'] },
]

/** Ranges per numeric option: [min, max, step]. */
export const LAMP_RANGES: Record<'height' | 'width' | 'wall' | 'count' | 'depth' | 'twist' | 'wave' | 'amount' | 'baseH' | 'baseMargin' | 'ledD' | 'ledH', [number, number, number]> = {
  height: [80, 300, 1], width: [72, 220, 1], wall: [1.2, 3, 0.1], count: [3, 72, 1], depth: [0, 20, 0.5],
  twist: [-1, 1, 0.05], wave: [0, 1, 0.05], amount: [0, 1, 0.05], baseH: [12, 40, 0.5], baseMargin: [0, 20, 0.5],
  ledD: [30, 120, 0.1], ledH: [4, 25, 0.1],
}

/** How far the base pocket is bigger than the puck, all round and in depth. */
const POCKET = { radial: 0.5, deep: 0.6 }
const CABLE = 5.2
const PILOT = { d: 2.6, deep: 6, apart: 28 }
const RING = { wall: 1.6, tall: 4, step: 0.4, fit: 0.1 }
/** The inside of a shade's foot must clear the ring round the pocket. */
export const minFootRadius = (o: Pick<LampOptions, 'ledD'>) => o.ledD / 2 + POCKET.radial + 0.3 + RING.wall + RING.fit + 0.6

const TAU = Math.PI * 2
/**
 * Outward lean allowed per mm of height. The body may use half of the 45 degree
 * budget, and features that grow outwards (plates, ridges) the rest.
 */
const LEAN = 0.5
const GROW = 0.45

/** Silhouette: radius multiplier at height fraction t, 1 at its widest. */
function profile(s: Silhouette, t: number) {
  switch (s) {
    case 'vase': return 0.82 + 0.18 * Math.sin(Math.PI * Math.min(1, t * 1.15))
    case 'hourglass': return 0.84 + 0.16 * Math.cos(TAU * t)
    case 'bulb': return 0.78 + 0.22 * Math.sin(Math.PI * Math.pow(t, 0.8))
    case 'taper': return 1 - 0.28 * t
    default: return 1
  }
}

/** Footprint: radius multiplier at angle a, 1 across the flats. */
function footprint(f: Footprint, a: number) {
  if (f === 'soft-square') return 1 / Math.pow(Math.pow(Math.abs(Math.cos(a)), 5) + Math.pow(Math.abs(Math.sin(a)), 5), 1 / 5)
  if (f === 'hexagon') {
    const s = Math.PI / 3
    const t = ((a % s) + s) % s
    // A hexagon with softened corners.
    return Math.min(1 / Math.cos(t - s / 2), 1.1)
  }
  return 1
}

const frac = (x: number) => x - Math.floor(x)
/** Smooth deterministic noise from a whole number. */
const hash = (n: number) => frac(Math.sin(n * 127.1) * 43758.5453)

export interface Shell {
  /** Inside radius at (angle, height above the base). */
  inner: (a: number, z: number) => number
  /** Outside radius; always at least inner + 0.8. */
  outer: (a: number, z: number) => number
  height: number
  rows: number
  segments: number
  /** Changes made to keep the lamp printable, for the user. */
  notes: string[]
}

/**
 * The smooth inside of a shade: silhouette times footprint, scaled so its foot
 * clears the LED ring, and kept from leaning outwards past 45 degrees.
 */
function body(o: LampOptions, notes: string[]) {
  const H = o.height
  const foot = minFootRadius(o)
  // The smallest footprint radius at the foot sets the scale.
  let minK = Infinity
  for (let i = 0; i < 360; i++) minK = Math.min(minK, footprint(o.footprint, (i / 360) * TAU))
  let R = o.width / 2 - o.wall - o.depth
  const lowest = R * minK * profile(o.silhouette, 0)
  if (lowest < foot) {
    R *= foot / lowest
    notes.push(`ขยายความกว้างให้ฐานโคมครอบวงไฟ LED ได้ (ด้านในต้องกว้างอย่างน้อย ${(foot * 2).toFixed(0)} มม.)`)
  }
  // Steepest outward lean of the silhouette, per mm of height.
  let lean = 0
  for (let i = 0; i < 200; i++) lean = Math.max(lean, ((profile(o.silhouette, (i + 1) / 200) - profile(o.silhouette, i / 200)) * R * 1.1) / (H / 200))
  const soften = lean > LEAN ? LEAN / lean : 1
  if (soften < 1) notes.push('ลดความโค้งของทรงลง ไม่ให้ผนังยื่นออกเกิน 45° (พิมพ์ได้โดยไม่ต้องใช้ซัพพอร์ต)')
  const p = (t: number) => 1 + (profile(o.silhouette, t) - 1) * soften
  // Keep the foot wide enough even after softening.
  const k = Math.max(1, foot / (R * minK * p(0)))
  return (a: number, z: number) => R * k * p(z / H) * footprint(o.footprint, a)
}

export function buildShell(o: LampOptions, notes: string[] = []): Shell {
  const H = o.height
  const rows = Math.max(80, Math.min(320, Math.round(H)))
  const inside = body(o, notes)
  const d = o.depth
  const w = o.wall
  // Basket cells at least 8 mm wide, so the weave keeps its shape.
  const N = Math.max(1, Math.round(o.style === 'basket' ? Math.min(o.count, (TAU * inside(0, H / 2)) / 8) : o.count))
  if (N < Math.round(o.count)) notes.push(`ลดจำนวนช่องเหลือ ${N} ช่องให้ลายชัด`)
  // Enough steps round for every fin or rib to keep its shape as it turns.
  const segments = Math.max(240, Math.min(960, N * (o.style === 'basket' ? 24 : 14)))
  // The steepest a feature may travel sideways per mm of height (45 degrees).
  const R0 = inside(0, H / 2)
  let Rmax = 0
  for (let i = 0; i <= 40; i++) for (let j = 0; j < 24; j++) Rmax = Math.max(Rmax, inside((j / 24) * TAU, (i / 40) * H))
  // Twist turns a feature's tip sideways; at most 0.7 mm per mm of height,
  // which with the body's own lean stays inside 45 degrees.
  const maxTurn = (0.7 * H) / Math.max(Rmax + w + d, 1)
  let inner = inside
  let outer: (a: number, z: number) => number
  switch (o.style) {
    case 'fins': {
      const waves = 2
      // Twist and sway share the sideways budget.
      const turn = Math.max(-1, Math.min(1, o.twist)) * maxTurn * (1 - 0.6 * o.wave)
      const sway = (0.6 * o.wave * maxTurn) / (TAU * waves)
      outer = (a, z) => {
        const t = z / H
        const phase = a - turn * t - sway * Math.sin(TAU * waves * t)
        const fin = Math.max(0, Math.cos(N * phase)) ** 6
        return inside(a, z) + w + d * fin
      }
      break
    }
    case 'spiral': {
      const turn = Math.max(-1, Math.min(1, o.twist)) * maxTurn
      outer = (a, z) => inside(a, z) + w + d * 0.5 * (1 + Math.cos(N * (a - (turn * z) / H)))
      break
    }
    case 'basket': {
      // Diamonds at least as tall as wide keep every edge steeper than 45 degrees.
      const cellW = (TAU * R0) / N
      // Ribs no deeper than a third of a cell, so the weave stays printable.
      const dr = Math.min(d, cellW / 3)
      // Ribs run up at most 0.62 sideways per mm; twist adds no more than 0.21.
      const cellH = cellW * 1.6
      const turn = Math.max(-1, Math.min(1, o.twist)) * maxTurn * 0.3
      const rib = 0.18
      outer = (a, z) => {
        const u = (N * (a - (turn * z) / H)) / TAU
        const v = z / cellH
        const e = Math.min(Math.abs(frac(u + v) - 0.5), Math.abs(frac(u - v) - 0.5))
        // Near a diagonal: full rib. Cell centres: thinned to a glowing membrane.
        const onRib = e > 0.5 - rib ? 1 : Math.max(0, (e - (0.5 - rib - 0.12)) / 0.12)
        const membrane = 0.8 + (w - 0.8) * (1 - o.amount)
        const ramp = (w - membrane + dr) / GROW
        const band = z < 6 ? 1 : Math.max(0, Math.min(1, (z - (H - 6 - ramp)) / ramp))
        return inside(a, z) + membrane + (w - membrane + dr) * Math.min(1, Math.max(onRib, band))
      }
      break
    }
    case 'layers': {
      const plates = N
      const h = H / plates
      outer = (a, z) => {
        const i = Math.min(plates - 1, Math.floor(z / h))
        const t = z - i * h
        const organic = 1 + o.amount * 0.6 * (Math.sin(a * 3 + hash(i) * TAU) * 0.6 + Math.sin(a * 5 + hash(i + 7) * TAU) * 0.4)
        const reach = Math.max(0, d * organic)
        // A 45 degree underside, then a level top.
        const grow = Math.min(reach, t * GROW, Math.max(0, h - t) * 4)
        return inside(a, z) + w + grow
      }
      break
    }
    case 'cube': {
      inner = (a) => {
        const k = 1 / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)))
        return Math.max(minFootRadius(o) * 1.42, o.width / 2 - w - d) * k
      }
      const half = Math.max(minFootRadius(o) * 1.42, o.width / 2 - w - d)
      const rowsN = Math.max(2, Math.round((H / (2 * half)) * N))
      const bh = H / rowsN
      const bw = (2 * half) / N
      const seam = Math.max(1, d * 0.4)
      outer = (a, z) => {
        const c = Math.cos(a)
        const s = Math.sin(a)
        const along = Math.abs(c) > Math.abs(s) ? (s / Math.abs(c)) * half : (c / Math.abs(s)) * half
        const row = Math.min(rowsN - 1, Math.floor(z / bh))
        const shift = o.stagger && row % 2 ? bw / 2 : 0
        const dx = Math.abs(frac((along + half + shift) / bw + 0.5) - 0.5) * bw
        // Distance to the nearest seam between rows (none at the very top or bottom).
        const k = Math.max(1, Math.min(rowsN - 1, Math.round(z / bh)))
        const dz = Math.abs(z - k * bh)
        const cut = w + d - 0.8
        // Up the side seams freely; across a row seam the wall closes back out gently.
        const side = Math.max(0, seam - dx) * (cut / seam)
        const level = Math.max(0, cut - dz * GROW)
        return inner(a, z) + Math.max(0.8, w + d - Math.max(side, level))
      }
      break
    }
    case 'crystal': {
      const base = inside(0, 0)
      // A mountain: narrowing upwards at no more than the steepness that prints.
      const top = Math.max(4, base - H * 0.55)
      inner = (a, z) => {
        const t = z / H
        return (base + (top - base) * Math.pow(t, 1.25)) * footprint('round', a)
      }
      const turn = Math.max(-1, Math.min(1, o.twist)) * 0.6
      outer = (a, z) => {
        const t = z / H
        const u = (N * (a - turn * t)) / TAU
        // Faceted ridges: a triangle wave round, with gullies thinned to glow.
        const ridge = 1 - 2 * Math.abs(frac(u) - 0.5)
        const peak = 0.65 + 0.35 * hash(Math.floor(u) + 1)
        return inner(a, z) + 0.9 + (w - 0.9 + d * peak * (1 - t * 0.6)) * ridge
      }
      notes.push('ยอดเปิดรูระบายความร้อนไว้เล็ก ๆ')
      break
    }
    default:
      outer = (a, z) => inside(a, z) + w
  }
  return { inner, outer: (a, z) => Math.max(outer(a, z), inner(a, z) + 0.8), height: H, rows, segments, notes }
}

/** The closed outline of a shell at height z (used for the base and the ring). */
export function outline(fn: (a: number, z: number) => number, z: number, segments = 240): Region {
  const poly: Poly = []
  for (let j = 0; j < segments; j++) {
    const a = ((j + 0.5) / segments) * TAU
    const r = fn(a, z)
    poly.push([Math.cos(a) * r, Math.sin(a) * r])
  }
  return [poly]
}

/** Every part of a lamp, assembled: base at z = 0, the shade standing on it. */
export interface LampModel {
  parts: SignPart[]
  colours: Record<string, string>
  width: number
  height: number
  warning?: string
}

export interface LampColours { shade: string; base: string; crystal: string }
export const DEFAULT_LAMP_COLOURS: LampColours = { shade: '#f4efe6', base: '#22252b', crystal: '#9fd8ff' }

export function buildBase(o: LampOptions, shadeInner: Region, shadeOuter: Region, parts: Parts) {
  const Hb = o.baseH
  const pocketR = o.ledD / 2 + POCKET.radial
  const pocketD = o.ledH + POCKET.deep
  const floor = Hb - pocketD
  const plan = o.baseShape === 'round' ? circle(0, 0, Math.max(...shadeOuter[0].map(([x, y]) => Math.hypot(x, y))) + o.baseMargin, 120) : offset(shadeOuter, o.baseMargin)
  // The cable leaves from the pocket to the back edge, open from the pocket floor up.
  const slot = rect(0, 500, CABLE, 1000)
  const pilots = union(circle(-PILOT.apart / 2, 0, PILOT.d / 2, 24), circle(PILOT.apart / 2, 0, PILOT.d / 2, 24))
  const ringOut = offset(shadeInner, -RING.fit)
  const ring = diff(ringOut, offset(ringOut, -RING.wall))
  const lead = diff(offset(ringOut, -RING.step), offset(ringOut, -RING.wall))
  const levels = [
    { region: plan, z0: 0, z1: Math.max(0.6, floor - PILOT.deep) },
    { region: diff(plan, pilots), z0: Math.max(0.6, floor - PILOT.deep), z1: floor },
    { region: diff(plan, union(circle(0, 0, pocketR, 120), diff(slot, circle(0, 0, pocketR * 0.6, 60)))), z0: floor, z1: Hb },
    { region: diff(ring, slot), z0: Hb, z1: Hb + RING.tall - RING.step },
    { region: diff(lead, slot), z0: Hb + RING.tall - RING.step, z1: Hb + RING.tall },
  ]
  parts.solid('ฐาน', 'print', stack(levels), -0.6)
  return { floor, pocketR }
}

/** A shade from a shell: inside and outside surfaces, open top and bottom. */
function shadeSolid(shell: Shell, z0: number) {
  return radial(shell.height, shell.rows, shell.segments, shell.outer, shell.inner, z0)
}

function crystals(n: number, spread: number, top: number): THREE.BufferGeometry {
  const pieces: THREE.BufferGeometry[] = []
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + hash(i) * 0.6
    const d = i === 0 ? 0 : spread * (0.35 + 0.6 * hash(i + 3))
    const r = 6 + 6 * hash(i + 9)
    const h = top * (0.45 + 0.55 * hash(i + 5)) * (i === 0 ? 1.15 : 1)
    // A hexagonal prism with a pointed top.
    const prism = radial(h, 12, 6, (_t, z) => (z < h - r * 1.2 ? r : r * Math.max(0.05, (h - z) / (r * 1.2))), undefined, 0)
    prism.rotateX((hash(i + 11) - 0.5) * 0.5).rotateY((hash(i + 13) - 0.5) * 0.5)
    prism.translate(Math.cos(a) * d, Math.sin(a) * d, 0)
    pieces.push(prism)
  }
  return merge(pieces)
}

/** Spotlight: a head that holds the puck facing down over a crystal cluster. */
function spotlight(o: LampOptions, parts: Parts, notes: string[]) {
  const H = o.height
  const pocketR = o.ledD / 2 + POCKET.radial
  const headR = pocketR + 3
  const reach = headR + 20
  const plate = Math.max(reach * 2 + 30, 120)
  // Base plate with a square socket for the post at the back.
  const post = 16
  const socket = rect(0, plate / 2 - post, post + 0.1, post + 0.1)
  parts.solid('ฐาน', 'print', stack([
    { region: circle(0, 0, plate / 2, 120), z0: 0, z1: 3 },
    { region: diff(circle(0, 0, plate / 2, 120), socket), z0: 3, z1: 10 },
  ]), -0.4)
  // Post and arm as one piece, drawn from the side and printed lying on it.
  // Post from the socket floor (z 3) up to the top of the arm at H.
  const side = union(rect(0, (H - 3) / 2, post, H - 3), rect(reach / 2, H - 3 - post / 2, reach + post, post))
  const arm = extrude(side, post, -post / 2)
  arm.rotateX(Math.PI / 2).rotateZ(-Math.PI / 2)
  arm.translate(0, plate / 2 - post, 3)
  parts.solid('เสาและแขน', 'print', arm, 0)
  // The head: the puck presses in from above, lighting down through a lens window.
  const headH = o.ledH + POCKET.deep + 3
  const head = stack([
    { region: diff(circle(0, 0, headR, 120), circle(0, 0, pocketR - 6, 120)), z0: 0, z1: 2 },
    { region: diff(circle(0, 0, headR, 120), union(circle(0, 0, pocketR, 120), rect(0, headR, CABLE, 10))), z0: 2, z1: headH },
  ])
  // Hangs under the arm, touching it.
  head.translate(0, plate / 2 - post - reach, H - post - headH)
  parts.solid('หัวโคม', 'print', head, 0.4)
  // The puck rests on the window's shoulder, shining down.
  parts.slab('ไฟ LED', 'led', circle(0, plate / 2 - post - reach, o.ledD / 2, 96), o.ledH, H - post - headH + 2, 0.4)
  // The cluster stands on the base plate, under the head.
  const cluster = crystals(Math.max(3, Math.min(12, Math.round(o.count / 4))), reach * 0.45, H * 0.45)
  cluster.computeBoundingBox()
  cluster.translate(0, 0, 10 - cluster.boundingBox!.min.z)
  parts.solid('กลุ่มคริสตัล', 'opalprint', cluster, 0)
  notes.push('แขนพิมพ์นอนตะแคง ร้อยสายไฟตามแขนแล้วกดวงไฟลงหัวโคมจากด้านบน')
  return { width: plate, height: H + 3 }
}

export function buildLamp(o: LampOptions, colours: LampColours = DEFAULT_LAMP_COLOURS, uploaded?: Shell): LampModel {
  const notes: string[] = []
  const parts = new Parts()
  if (o.style === 'spotlight') {
    const size = spotlight(o, parts, notes)
    const list = parts.done()
    return { parts: list, colours: tintsFor(list, colours), width: size.width, height: size.height, warning: notes.join(' · ') || undefined }
  }
  const minimumBase = o.ledH + POCKET.deep + 0.6
  if (o.baseH < minimumBase) {
    o = { ...o, baseH: minimumBase }
    notes.push(`เพิ่มความสูงฐานเป็น ${minimumBase.toFixed(1)} มม. เพื่อให้มีพื้นใต้ไฟ LED`)
  }
  const shell = o.style === 'upload' && uploaded ? uploaded : buildShell(o, notes)
  notes.push(...(o.style === 'upload' && uploaded ? uploaded.notes : []))
  const inner0 = outline(shell.inner, 0)
  const outer0 = outline(shell.outer, 0)
  const { floor } = buildBase(o, inner0, outer0, parts)
  parts.solid('โคม', 'opalprint', shadeSolid(shell, o.baseH), 1)
  if (o.diffuser) {
    const cupR = Math.min(o.ledD / 2 + 1.1, minFootRadius(o) - RING.wall - RING.fit - 0.4)
    parts.solid('ถ้วยกระจายแสง', 'opalprint', stack([
      { region: diff(circle(0, 0, cupR, 96), circle(0, 0, cupR - 1, 96)), z0: o.baseH, z1: o.baseH + 18 },
      { region: circle(0, 0, cupR, 96), z0: o.baseH + 18, z1: o.baseH + 19 },
    ]), 0.6)
  } else parts.skip()
  parts.slab('ไฟ LED', 'led', circle(0, 0, o.ledD / 2, 96), o.ledH, floor + POCKET.deep * 0.5, -0.2)
  const list = parts.done()
  let maxR = 0
  for (let j = 0; j < 120; j++) for (let i = 0; i <= 10; i++) maxR = Math.max(maxR, shell.outer((j / 120) * TAU, (i / 10) * shell.height))
  const base = list[0]?.geometry
  base?.computeBoundingBox()
  const box = base?.boundingBox
  const width = box ? Math.max(maxR * 2, box.max.x - box.min.x, box.max.y - box.min.y) : maxR * 2
  return { parts: list, colours: tintsFor(list, colours), width, height: o.baseH + shell.height, warning: notes.join(' · ') || undefined }
}

export function tintsFor(parts: SignPart[], c: LampColours) {
  const out: Record<string, string> = {}
  for (const p of parts) out[p.code] = p.label === 'กลุ่มคริสตัล' ? c.crystal : p.material === 'opalprint' ? c.shade : p.material === 'led' ? '#fff6d8' : c.base
  return out
}

/** Triangles of an uploaded STL (binary or text) or OBJ file, in its own units. */
export function parseMesh(name: string, data: ArrayBuffer): Float32Array {
  const bytes = new Uint8Array(data)
  const head = new TextDecoder().decode(bytes.slice(0, 256))
  const checked = (values: number[] | Float32Array) => {
    const result = new Float32Array(values)
    if (result.length % 9 || !result.every(Number.isFinite)) throw new Error('Invalid mesh')
    return result
  }
  if (/\.obj$/i.test(name)) {
    const text = new TextDecoder().decode(bytes)
    const v: number[][] = []
    const out: number[] = []
    for (const line of text.split(/\r?\n/)) {
      const p = line.trim().split(/\s+/)
      if (p[0] === 'v') v.push([+p[1], +p[2], +p[3]])
      else if (p[0] === 'f') {
        const idx = p.slice(1).map((s) => {
          const n = parseInt(s.split('/')[0], 10)
          const index = n < 0 ? v.length + n : n - 1
          if (!Number.isInteger(index) || index < 0 || index >= v.length) throw new Error('Invalid mesh')
          return index
        })
        for (let i = 1; i + 1 < idx.length; i++) for (const k of [idx[0], idx[i], idx[i + 1]]) out.push(...(v[k] ?? [0, 0, 0]))
      }
    }
    return checked(out)
  }
  const view = new DataView(data)
  const count = bytes.length >= 84 ? view.getUint32(80, true) : 0
  // Some exporters pad binary files past the declared triangles; only too short is broken.
  const binary = () => {
    if (bytes.length < 84 + count * 50) throw new Error('Invalid mesh')
    const out = new Float32Array(count * 9)
    for (let i = 0; i < count; i++) for (let k = 0; k < 9; k++) out[i * 9 + k] = view.getFloat32(84 + i * 50 + 12 + k * 4, true)
    return checked(out)
  }
  if (bytes.length === 84 + count * 50 || !/^\s*solid/i.test(head)) return binary()
  const text = new TextDecoder().decode(bytes)
  const nums = [...text.matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)].flatMap((m) => [+m[1], +m[2], +m[3]])
  // A binary file whose header happens to start with "solid" (some CAD tools write that), padded at the end.
  if (!nums.length && count > 0 && bytes.length >= 84 + count * 50) return binary()
  return checked(nums)
}

/**
 * Turns any model into a shade: at every height, the farthest point of its
 * outline in every direction becomes the outside, and the inside follows it a
 * wall's thickness in. Overhangs can be capped at 45 degrees so it prints
 * without support.
 */
export function shellFromMesh(tri: Float32Array, o: LampOptions): Shell {
  const notes: string[] = []
  const n = tri.length / 9
  if (n < 4) throw new Error('ไฟล์นี้ไม่มีรูปทรงที่อ่านได้ ใช้ไฟล์ STL หรือ OBJ')
  const P = new Float32Array(tri.length)
  // Make Z point up.
  for (let i = 0; i < tri.length; i += 3) {
    if (o.upAxis === 'y') { P[i] = tri[i]; P[i + 1] = -tri[i + 2]; P[i + 2] = tri[i + 1] } else { P[i] = tri[i]; P[i + 1] = tri[i + 1]; P[i + 2] = tri[i + 2] }
  }
  const box = new THREE.Box3()
  for (let i = 0; i < P.length; i += 3) box.expandByPoint(new THREE.Vector3(P[i], P[i + 1], P[i + 2]))
  const cx = (box.min.x + box.max.x) / 2
  const cy = (box.min.y + box.max.y) / 2
  const tall = box.max.z - box.min.z || 1
  const k = o.height / tall
  const rows = Math.max(80, Math.min(240, Math.round(o.height)))
  const segments = 180
  const grid = Array.from({ length: rows + 1 }, () => new Float32Array(segments))
  for (let r = 0; r <= rows; r++) {
    const z = box.min.z + ((r + 0.5) / (rows + 1)) * tall
    const segs: number[] = []
    for (let t = 0; t < n; t++) {
      const b = t * 9
      const pts: number[] = []
      for (let e = 0; e < 3; e++) {
        const i0 = b + e * 3
        const i1 = b + ((e + 1) % 3) * 3
        const z0 = P[i0 + 2]
        const z1 = P[i1 + 2]
        if ((z0 > z) !== (z1 > z)) {
          const s = (z - z0) / (z1 - z0)
          pts.push(P[i0] + (P[i1] - P[i0]) * s - cx, P[i0 + 1] + (P[i1 + 1] - P[i0 + 1]) * s - cy)
        }
      }
      if (pts.length === 4) segs.push(...pts)
    }
    for (let j = 0; j < segments; j++) {
      const a = ((j + 0.5) / segments) * TAU
      const dx = Math.cos(a)
      const dy = Math.sin(a)
      let far = 0
      for (let s = 0; s < segs.length; s += 4) {
        // Ray from the axis against the segment.
        const ax = segs[s], ay = segs[s + 1], bx = segs[s + 2], by = segs[s + 3]
        const ex = bx - ax, ey = by - ay
        const den = dx * ey - dy * ex
        if (Math.abs(den) < 1e-12) continue
        const tt = (ax * ey - ay * ex) / den
        const u = (ax * dy - ay * dx) / den
        if (tt > 0 && u >= 0 && u <= 1) far = Math.max(far, tt)
      }
      grid[r][j] = far * k
    }
  }
  // Fill empty directions from their neighbours, then the foot from the row above.
  for (const row of grid) {
    for (let pass = 0; pass < 3; pass++) for (let j = 0; j < segments; j++) if (!row[j]) row[j] = Math.max(row[(j + segments - 1) % segments], row[(j + 1) % segments])
  }
  const foot = minFootRadius(o) + o.wall
  for (let r = 0; r <= rows; r++) for (let j = 0; j < segments; j++) {
    const t = r / rows
    // The foot widens smoothly to clear the LED ring.
    const need = foot * Math.max(0, 1 - t * 6)
    grid[r][j] = Math.max(grid[r][j], need, o.wall + 2)
  }
  if (o.cap45) {
    const dz = o.height / rows
    let capped = false
    for (let r = 1; r <= rows; r++) for (let j = 0; j < segments; j++) {
      if (grid[r][j] > grid[r - 1][j] + dz * 0.95) { grid[r][j] = grid[r - 1][j] + dz * 0.95; capped = true }
    }
    if (capped) notes.push('ตัดส่วนที่ยื่นเกิน 45° ให้พิมพ์ได้โดยไม่ต้องใช้ซัพพอร์ต (ปิดตัวเลือกนี้ถ้าจะใช้ซัพพอร์ต)')
  }
  notes.push('โมเดลถูกทำเป็นโคมจากเงาด้านนอกในทุกทิศ ส่วนที่เว้าซ้อนด้านในจะหายไป')
  const sample = (a: number, z: number) => {
    const fr = Math.max(0, Math.min(rows, (z / o.height) * rows))
    const r0 = Math.floor(fr)
    const r1 = Math.min(rows, r0 + 1)
    const fj = (((a / TAU) * segments - 0.5) % segments + segments) % segments
    const j0 = Math.floor(fj)
    const j1 = (j0 + 1) % segments
    const tz = fr - r0
    const tj = fj - j0
    const lerp = (row: Float32Array) => row[j0] * (1 - tj) + row[j1] * tj
    return lerp(grid[r0]) * (1 - tz) + lerp(grid[r1]) * tz
  }
  return {
    outer: sample,
    inner: (a, z) => Math.max(0.5, sample(a, z) - o.wall),
    height: o.height, rows, segments, notes,
  }
}

export function lampReadme(o: LampOptions, model: LampModel, list: string) {
  const style = LAMP_STYLES.find((s) => s.id === o.style)!
  return [
    `JJDesign — โคมไฟ LED แบบ${style.name}`,
    `ขนาด กว้าง ${model.width.toFixed(0)} × สูง ${model.height.toFixed(0)} มม.`,
    '',
    list,
    '',
    'วิธีพิมพ์',
    o.style === 'spotlight'
      ? '- ฐาน หัวโคม และคริสตัล วางราบ ส่วนเสากับแขนพิมพ์นอนตะแคง ไม่ต้องใช้ซัพพอร์ต'
      : `- โคม: ชั้น 0.16–0.2 มม. ผนัง 2 เส้น เติม 10% แบบ lightning ไม่ต้องใช้ซัพพอร์ต${o.style === 'fins' || o.style === 'spiral' ? ' พิมพ์แบบ vase (spiral) ได้ด้วยเส้นกว้าง 0.6–0.8 มม.' : ''}`,
    '- โคมใช้เส้นขาว ธรรมชาติ หรือโปร่งแสง (PLA/PETG) แสงจะเรืองสวยที่สุด',
    '- ฐาน: ชั้น 0.2 มม. ผนัง 2–3 เส้น เติม 15% ใช้สีเข้มหรือทึบ แสงจะไม่รั่ว',
    '',
    'ประกอบ',
    `- วางวงไฟ LED (Ø${o.ledD} × ${o.ledH} มม.) ลงหลุมในฐาน หน้าไฟหงายขึ้น วางสายในร่องไปทางหลัง`,
    `- ยึดด้วยสกรูเกลียวปล่อย 2 ตัว (รูนำ Ø${PILOT.d} ห่างกัน ${PILOT.apart} มม.) หรือเทปกาวที่มากับชุดไฟ`,
    '- กดโคมลงบนวงแหวนของฐานจนแน่น ไม่ต้องใช้กาว เปลี่ยนโคมบนฐานเดิมได้',
    '',
    'ไฟล์ทุกไฟล์หน่วยมิลลิเมตร แกน Z ชี้ขึ้น',
    '',
  ].join('\n')
}

/** Options read back from storage or a link, each within its range. */
export function cleanLamp(raw: unknown): LampOptions {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const out: LampOptions = { ...DEFAULT_LAMP }
  const pick = <T extends string>(v: unknown, list: readonly T[], d: T) => (list.includes(v as T) ? (v as T) : d)
  out.style = pick(o.style, LAMP_STYLES.map((s) => s.id), DEFAULT_LAMP.style)
  out.silhouette = pick(o.silhouette, ['straight', 'vase', 'hourglass', 'bulb', 'taper'] as const, DEFAULT_LAMP.silhouette)
  out.footprint = pick(o.footprint, ['round', 'soft-square', 'hexagon'] as const, DEFAULT_LAMP.footprint)
  out.baseShape = pick(o.baseShape, ['follow', 'round'] as const, DEFAULT_LAMP.baseShape)
  out.upAxis = pick(o.upAxis, ['z', 'y'] as const, DEFAULT_LAMP.upAxis)
  for (const key of Object.keys(LAMP_RANGES) as (keyof typeof LAMP_RANGES)[]) {
    const [min, max] = LAMP_RANGES[key]
    const v = o[key]
    if (typeof v === 'number' && Number.isFinite(v)) out[key] = Math.min(max, Math.max(min, v))
  }
  for (const key of ['stagger', 'diffuser', 'cap45'] as const) if (typeof o[key] === 'boolean') out[key] = o[key] as boolean
  return out
}

/** Starting points per style, applied when a style is picked. */
export const STYLE_DEFAULTS: Record<LampStyle, Partial<LampOptions>> = {
  fins: { count: 36, depth: 6, twist: 0.6, wave: 0.5, silhouette: 'hourglass', footprint: 'round' },
  spiral: { count: 24, depth: 4, twist: 0.8, silhouette: 'vase', footprint: 'round' },
  basket: { count: 14, depth: 2, amount: 0.7, twist: 0.3, footprint: 'round', silhouette: 'straight' },
  layers: { count: 22, depth: 8, amount: 0.5, silhouette: 'bulb', footprint: 'round' },
  cube: { count: 4, depth: 3, stagger: true, height: 140, width: 110, silhouette: 'straight', footprint: 'soft-square' },
  crystal: { count: 9, depth: 6, twist: 0.2, height: 160, width: 140, silhouette: 'taper', footprint: 'round' },
  spotlight: { count: 24, height: 220 },
  upload: { cap45: true },
}
