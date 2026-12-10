import { describe, expect, it } from 'vitest'
import { BoxGeometry, SphereGeometry } from 'three'
import { analyse } from './solid'
import { diff, islands, offset, regionArea } from './geo2d'
import { buildLamp, buildShell, outline, cleanLamp, DEFAULT_LAMP, LAMP_STYLES, minFootRadius, parseMesh, shellFromMesh, STYLE_DEFAULTS, type LampOptions } from './lamp'

const TAU = Math.PI * 2
const styled = (style: LampOptions['style'], extra: Partial<LampOptions> = {}) => cleanLamp({ ...DEFAULT_LAMP, ...STYLE_DEFAULTS[style], style, ...extra })

/**
 * Checks a shell slice by slice: the wall never thinner than its minimum, the
 * foot clear of the LED ring, and every slice resting on the one below it
 * (nothing reaching out further than the step height, i.e. 45 degrees).
 */
function audit(o: LampOptions) {
  const s = buildShell(o)
  let thin = Infinity
  let footMin = Infinity
  let unsupported = 0
  for (let j = 0; j < 180; j++) {
    const a = (j / 180) * TAU
    footMin = Math.min(footMin, s.inner(a, 0))
    for (let i = 0; i <= 100; i++) thin = Math.min(thin, s.outer(a, (i / 100) * s.height) - s.inner(a, (i / 100) * s.height))
  }
  const step = 1
  const wall = (z: number) => diff(outline(s.outer, z, s.segments), outline(s.inner, z, s.segments))
  let below = wall(0)
  for (let z = step; z <= s.height; z += step) {
    const here = wall(z)
    // The biggest single patch: a fin's point may step a hair past, a ledge may not.
    for (const piece of islands(diff(here, offset(below, step * 1.05)))) unsupported = Math.max(unsupported, Math.abs(regionArea(piece)))
    below = here
  }
  return { thin, unsupported, footMin }
}

describe('lamp shades', () => {
  it('reports a width that includes the base margin', () => {
    const model = buildLamp(styled('fins', { baseMargin: 20 }))
    try {
      const base = model.parts.find((p) => p.label === 'ฐาน')!
      base.geometry.computeBoundingBox()
      const box = base.geometry.boundingBox!
      expect(model.width + 0.01).toBeGreaterThanOrEqual(Math.max(box.max.x - box.min.x, box.max.y - box.min.y))
    } finally { model.parts.forEach((p) => p.geometry.dispose()) }
  })
  it('keeps a floor under a puck thicker than the selected base', () => {
    const model = buildLamp(styled('fins', { baseH: 12, ledH: 25 }))
    try {
      const base = model.parts.find((p) => p.label === 'ฐาน')!
      const led = model.parts.find((p) => p.material === 'led')!
      base.geometry.computeBoundingBox()
      led.geometry.computeBoundingBox()
      expect(base.geometry.boundingBox!.min.z).toBeGreaterThanOrEqual(0)
      expect(led.geometry.boundingBox!.min.z).toBeGreaterThanOrEqual(0.6)
      expect(model.height).toBeGreaterThan(212)
      expect(model.warning).toBeTruthy()
    } finally { model.parts.forEach((p) => p.geometry.dispose()) }
  })
  for (const style of LAMP_STYLES.filter((s) => s.id !== 'spotlight' && s.id !== 'upload').map((s) => s.id)) {
    for (const extra of [{}, { height: 80, width: 72 }, { height: 300, width: 220, depth: 20 }, { count: 3 }, { count: 72 }, { twist: 1, wave: 1 }, { twist: -1 }, { wall: 1.2 }, { wall: 3 }] as Partial<LampOptions>[]) {
      it(`${style} ${JSON.stringify(extra)}: wall at least 0.8 mm, no overhang past 45°, foot clears the LED ring`, () => {
        const o = styled(style, extra)
        const { thin, unsupported, footMin } = audit(o)
        expect(thin).toBeGreaterThanOrEqual(0.79)
        expect(unsupported, 'area hanging past 45° (mm²)').toBeLessThan(2)
        expect(footMin).toBeGreaterThanOrEqual(minFootRadius(o) - 0.05)
      })
    }
    it(`${style}: builds a closed shade and a base with an LED pocket`, () => {
      const model = buildLamp(styled(style))
      try {
        const shade = model.parts.find((p) => p.label === 'โคม')!
        const base = model.parts.find((p) => p.label === 'ฐาน')!
        expect(analyse(shade.geometry).watertight).toBe(true)
        expect(analyse(shade.geometry).volume).toBeGreaterThan(0)
        expect(analyse(base.geometry).volume).toBeGreaterThan(0)
        shade.geometry.computeBoundingBox()
        expect(shade.geometry.boundingBox!.min.z).toBeCloseTo(DEFAULT_LAMP.baseH, 3)
      } finally { model.parts.forEach((p) => p.geometry.dispose()) }
    })
  }
  it('fits the Ø59.4 × 8 mm puck: pocket wide and deep enough, ring inside the shade', () => {
    const o = styled('fins')
    expect(minFootRadius(o)).toBeGreaterThan(o.ledD / 2 + 0.5 + 1.6)
    const model = buildLamp(o)
    try {
      const led = model.parts.find((p) => p.material === 'led')!
      const base = model.parts.find((p) => p.label === 'ฐาน')!
      led.geometry.computeBoundingBox()
      base.geometry.computeBoundingBox()
      // The puck sits fully inside the pocket and below the base top.
      expect(led.geometry.boundingBox!.max.z).toBeLessThanOrEqual(o.baseH + 0.001)
      expect(led.geometry.boundingBox!.max.x).toBeCloseTo(o.ledD / 2, 1)
    } finally { model.parts.forEach((p) => p.geometry.dispose()) }
  })
  it('adds a diffuser cup that fits inside the ring', () => {
    const model = buildLamp(styled('basket', { diffuser: true }))
    const cup = model.parts.find((p) => p.label === 'ถ้วยกระจายแสง')!
    cup.geometry.computeBoundingBox()
    expect(cup.geometry.boundingBox!.max.x).toBeLessThan(minFootRadius(DEFAULT_LAMP) - 1.6 - 0.1)
    model.parts.forEach((p) => p.geometry.dispose())
  })
  it('builds the spotlight stand in parts', () => {
    const model = buildLamp(styled('spotlight'))
    expect(model.parts.map((p) => p.label)).toEqual(['ฐาน', 'เสาและแขน', 'หัวโคม', 'ไฟ LED', 'กลุ่มคริสตัล'])
    for (const p of model.parts) expect(analyse(p.geometry).volume, p.label).toBeGreaterThan(0)
    const box = (label: string) => { const g = model.parts.find((p) => p.label === label)!.geometry; g.computeBoundingBox(); return g.boundingBox! }
    // Post seated in the socket, head touching the arm, crystals standing on the plate.
    expect(box('เสาและแขน').min.z).toBeCloseTo(3, 1)
    expect(box('หัวโคม').max.z).toBeCloseTo(box('เสาและแขน').max.z - 16, 1)
    expect(box('กลุ่มคริสตัล').min.z).toBeCloseTo(10, 3)
    model.parts.forEach((p) => p.geometry.dispose())
  })
  it('keeps codes and colours stable', () => {
    const plain = buildLamp(styled('fins'))
    const cup = buildLamp(styled('fins', { diffuser: true }))
    expect(plain.parts.find((p) => p.material === 'led')!.code).toBe(cup.parts.find((p) => p.material === 'led')!.code)
    ;[...plain.parts, ...cup.parts].forEach((p) => p.geometry.dispose())
  })
})

describe('uploaded models', () => {
  it('rejects truncated binary STL and non-finite OBJ coordinates', () => {
    const truncated = new ArrayBuffer(84)
    new DataView(truncated).setUint32(80, 100, true)
    expect(() => parseMesh('bad.stl', truncated)).toThrow()
    const obj = 'v NaN 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n'
    expect(() => parseMesh('bad.obj', new TextEncoder().encode(obj).buffer)).toThrow()
  })
  const stl = (geometry: BoxGeometry | SphereGeometry) => {
    const g = geometry.toNonIndexed()
    const pos = g.getAttribute('position')
    const buf = new ArrayBuffer(84 + (pos.count / 3) * 50)
    const view = new DataView(buf)
    view.setUint32(80, pos.count / 3, true)
    for (let t = 0; t < pos.count / 3; t++) for (let k = 0; k < 9; k++) view.setFloat32(84 + t * 50 + 12 + k * 4, pos.array[t * 9 + k], true)
    return buf
  }
  it('reads binary STL and OBJ', () => {
    expect(parseMesh('a.stl', stl(new BoxGeometry(10, 10, 10))).length).toBe(12 * 9)
    // Padded past the declared triangles, with and without a header that starts with "solid".
    const box = new Uint8Array(stl(new BoxGeometry(10, 10, 10)))
    const padded = new Uint8Array(box.length + 7)
    padded.set(box)
    expect(parseMesh('pad.stl', padded.buffer).length).toBe(12 * 9)
    padded.set(new TextEncoder().encode('solid exported by CAD'), 0)
    expect(parseMesh('pad.stl', padded.buffer).length).toBe(12 * 9)
    const obj = 'v 0 0 0\nv 1 0 0\nv 0 1 0\nv 0 0 1\nf 1 2 3\nf 1 2 4\nf 1 3 4\nf 2 3 4\n'
    expect(parseMesh('a.obj', new TextEncoder().encode(obj).buffer).length).toBe(4 * 9)
  })
  it('turns a sphere into a printable shade that follows its outline', () => {
    const o = cleanLamp({ ...DEFAULT_LAMP, style: 'upload', height: 160 })
    const s = shellFromMesh(parseMesh('ball.stl', stl(new SphereGeometry(50, 48, 32))), o)
    let lean = 0
    let thin = Infinity
    for (let j = 0; j < 90; j++) for (let i = 1; i <= 160; i++) {
      const a = (j / 90) * TAU
      lean = Math.max(lean, s.outer(a, i) - s.outer(a, i - 1))
      thin = Math.min(thin, s.outer(a, i) - s.inner(a, i))
    }
    expect(lean).toBeLessThanOrEqual(1.01)
    expect(thin).toBeGreaterThanOrEqual(o.wall - 0.01)
    // The middle of a 160 mm tall ball is about 80 mm out.
    expect(s.outer(0, 80)).toBeGreaterThan(70)
    expect(s.outer(0, 80)).toBeLessThan(84)
    const model = buildLamp(o, undefined, s)
    expect(analyse(model.parts.find((p) => p.label === 'โคม')!.geometry).watertight).toBe(true)
    model.parts.forEach((p) => p.geometry.dispose())
  })
})
