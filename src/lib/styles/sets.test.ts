import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { textToRegion } from '../artwork'
import { bounds, center, diff, intersect, islands, offset, regionArea, union, type Region } from '../geo2d'
import { fontFromArrayBuffer } from '../hb'
import { analyse } from '../solid'
import { buildStyle, cleanValues, defaultValues, findStyle } from './index'
import { bracketPlan, MOULDINGS, posts, staffFrame } from './sets'

const bytes = readFileSync('public/fonts/Kanit-Bold.ttf')
const kanit = fontFromArrayBuffer(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
const area = (r: Region) => Math.abs(regionArea(r))
const word = (text: string, h = 120) => center(textToRegion(kanit, text, h, 0))

const IDS = ['standing-letters', 'cornice', 'staff-frame', 'plug-bracket', 'finial']
for (const id of IDS) {
  const style = findStyle(id)
  describe(id, () => {
    for (const preset of style.presets!) {
      it(`${preset.name}: every part is solid, with nothing inside out`, () => {
        const parts = buildStyle(style, word('JJ ป้าย'), { ...defaultValues(style), ...preset.values })
        try {
          expect(parts.length).toBeGreaterThan(0)
          for (const part of parts) expect(analyse(part.geometry).volume, part.label).toBeGreaterThan(0)
          expect(parts[0].warning ?? '', 'preset warns').toBe('')
        } finally { parts.forEach((p) => p.geometry.dispose()) }
      })
      it(`${preset.name}: only names real settings`, () => {
        for (const key of Object.keys(preset.values)) expect(style.params.some((p) => p.key === key), key).toBe(true)
      })
    }
  })
}

describe('single-shell solids are watertight', () => {
  for (let form = 0; form < 5; form++) for (let shape = 0; shape < MOULDINGS.length; shape++) for (const flip of [0, 1]) {
    it(`cornice form ${form} ${MOULDINGS[shape].name} flip ${flip}`, () => {
      const [part] = buildStyle(findStyle('cornice'), [], { form, shape, flip })
      const a = analyse(part.geometry)
      expect(a.watertight).toBe(true)
      // The path length times the section, give or take the corners.
      expect(a.volume).toBeGreaterThan(10_000)
      part.geometry.computeBoundingBox()
      expect(part.geometry.boundingBox!.min.z).toBeCloseTo(0, 4)
      part.geometry.dispose()
    })
  }
  for (const fit of [0, 1]) for (const pole of [0, 1]) for (const body of [0, 1]) for (let kind = 1; kind <= 10; kind++) {
    it(`finial fit ${fit} pole ${pole} body ${body} layer ${kind}`, () => {
      const [part] = buildStyle(findStyle('finial'), [], { fit, pole, body, l1: kind, h1: 50, l2: 8, h2: 50, l3: 0, l4: 0, l5: 0, l6: 0 })
      const a = analyse(part.geometry)
      expect(a.watertight).toBe(true)
      expect(a.volume).toBeGreaterThan(0)
      part.geometry.dispose()
    })
  }
  it('has the right amount of material: section times path', () => {
    const volume = (form: number) => {
      const [part] = buildStyle(findStyle('cornice'), [], { form, shape: 0, sideA: 200, sideB: 200, high: 100, out: 15 })
      const a = analyse(part.geometry).volume
      part.geometry.dispose()
      return a
    }
    expect(volume(0)).toBeCloseTo(1500 * 385, -1)
    expect(volume(1)).toBeCloseTo(1500 * 415, -1)
    expect(volume(2)).toBeCloseTo(1500 * 740, -1)
    expect(volume(3)).toBeCloseTo(1500 * 860, -1)
    expect(volume(4) / (Math.PI * (115 ** 2 - 100 ** 2) * 100)).toBeCloseTo(1, 2)
  })
  it('the finial socket is deep and wide enough for its pole', () => {
    const [part] = buildStyle(findStyle('finial'), [], { size: 38, clear: 0.3, ribs: 0, deep: 22 })
    const pos = part.geometry.getAttribute('position')
    let inner = Infinity
    for (let i = 0; i < pos.count; i++) {
      const z = pos.getZ(i)
      const r = Math.hypot(pos.getX(i), pos.getY(i))
      if (z < 22.01 && r > 1) inner = Math.min(inner, r)
    }
    expect(inner).toBeCloseTo(19.3, 1)
    part.geometry.dispose()
  })
})

describe('standing letters', () => {
  for (const text of ['JJ SIGN', 'ร้านกาแฟ', 'VOW', 'AM', 'สวัสดี']) {
    it(`${text}: every post reaches its letter and stays under it`, () => {
      const art = word(text)
      const b = bounds(art)
      const legs = posts(art, b.minY - 40, 10)
      expect(legs.length).toBeGreaterThan(0)
      for (const leg of legs) {
        expect(area(intersect(leg, art)), 'joins the letter').toBeGreaterThan(0.3)
        expect(islands(union(leg, art)).length).toBeLessThanOrEqual(islands(art).length)
      }
    })
  }
  it('joins Thai marks to their letters, so nothing is left without support', () => {
    const style = findStyle('standing-letters')
    const parts = buildStyle(style, word('น้ำดื่ม'), defaultValues(style))
    expect(parts[0].warning ?? '').not.toContain('ไม่มีขา')
    parts.forEach((p) => p.geometry.dispose())
  })
  it('cuts a slot in the board for every post', () => {
    const style = findStyle('standing-letters')
    const parts = buildStyle(style, word('JJ'), { ...defaultValues(style), lift: 30 })
    const board = parts.find((p) => p.label === 'แผ่นฐาน')!
    expect(board.cut!.filter((poly) => regionArea([poly]) < 0).length).toBe(posts(word('JJ'), -100, 10).length)
    parts.forEach((p) => p.geometry.dispose())
  })
})

describe('staff photo frame', () => {
  for (const kind of [0, 1, 2]) for (const mount of [0, 1, 2]) for (const face of [0, 1, 2]) {
    it(`kind ${kind} mount ${mount} face ${face}: holds the photo, shows it, and prints without support`, () => {
      const v = cleanValues(findStyle('staff-frame'), { kind, mount, face })
      const s = staffFrame(v)
      // Levels are in order and leave no gap.
      for (let i = 1; i < s.levels.length; i++) expect(s.levels[i].z0).toBeCloseTo(s.levels[i - 1].z1, 5)
      for (let i = 1; i < s.levels.length; i++) {
        const step = s.levels[i].z1 - s.levels[i].z0
        // Above the pocket nothing juts out further than 45 degrees.
        if (s.levels[i].z0 > s.floor + s.pocketT - 0.01) expect(area(diff(s.levels[i].region, offset(s.levels[i - 1].region, step + 0.06)))).toBeLessThan(0.5)
      }
      expect(islands(s.levels[0].region)).toHaveLength(1)
      // Mounting holes stay under the photo, inside the frame.
      for (const [x, y] of s.spots) {
        const b = bounds(s.outer)
        expect(x > b.minX && x < b.maxX && y > b.minY && y < b.maxY).toBe(true)
      }
      const [part] = buildStyle(findStyle('staff-frame'), [], v)
      expect(analyse(part.geometry).volume).toBeGreaterThan(0)
      part.geometry.dispose()
    })
  }
})

describe('plug-in bracket', () => {
  it('locks: the tongue tip is wider than the groove mouth, but clears the groove everywhere', () => {
    for (const flare of [0.5, 2.5, 8]) for (const gap of [0, 0.3, 1]) {
      const v = cleanValues(findStyle('plug-bracket'), { flare, gap })
      const b = bracketPlan(v)
      for (let t = 0; t <= 1; t += 0.1) expect(b.half(t, v.gap)).toBeGreaterThanOrEqual(b.half(t))
      if (flare > gap + 0.2) expect(b.half(1)).toBeGreaterThan(b.half(1 / 12, v.gap))
    }
  })
  it('keeps screw heads clear of the arm and inside the plate', () => {
    for (const armT of [3, 8, 30]) for (const screw of [3, 8]) {
      const v = cleanValues(findStyle('plug-bracket'), { armT, screw, plateW: 20, plateH: 20 })
      const b = bracketPlan(v)
      const R = b.head + 0.25
      expect(b.plateW / 2 - R - 1 - R).toBeGreaterThan(b.armT / 2)
      expect(b.plateH / 2 - R - 1).toBeGreaterThan(R)
    }
  })
})
