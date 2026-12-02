import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { textToRegion } from '../artwork'
import { center, diff, intersect, islands, offset, regionArea, union, type Region } from '../geo2d'
import { fontFromArrayBuffer } from '../hb'
import { analyse } from '../solid'
import { buildStyle, cleanValues, defaultValues } from './index'
import { SLEEVE_STYLE, sleevePlan } from './sleeve'

const bytes = readFileSync('public/fonts/Kanit-Bold.ttf')
const kanit = fontFromArrayBuffer(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
const art = center(textToRegion(kanit, 'JJ ป้าย', 200, 0))
const area = (r: Region) => Math.abs(regionArea(r))
const at = (levels: { region: Region; z0: number; z1: number }[], z: number) => union(...levels.filter((l) => l.z0 <= z && z < l.z1).map((l) => l.region))
const values = (extra: Record<string, number> = {}) => cleanValues(SLEEVE_STYLE, { ...defaultValues(SLEEVE_STYLE), ...extra })
const cases: [string, Record<string, number>][] = [
  ...SLEEVE_STYLE.presets!.map((p) => [p.name, p.values] as [string, Record<string, number>]),
  ['open back', { rearType: 3 }],
  ['big bead', { bead: 1.5 }], ['no bead', { bead: 0 }], ['tight', { gap: 0 }], ['shallow', { depth: 5 }],
  ['tall front', { frontH: 400 }], ['tiny front', { frontH: 2 }], ['long tongue', { joint: 60 }], ['thin wall', { wall: 0.8 }], ['grown', { grow: 5 }],
]

describe('front sleeve over back shell', () => {
  it('offers twelve templates', () => expect(SLEEVE_STYLE.presets).toHaveLength(12))
  for (const [name, extra] of cases) {
    it(`${name}: shells and sheets never share space, and nothing floats`, () => {
      const v = values(extra)
      const s = sleevePlan(art, v)
      let previous: Region = []
      for (let z = 0.05; z < s.D; z += 0.2) {
        const base = at(s.base, z)
        const lid = at(s.lid, z)
        expect(area(intersect(base, lid)), `shells meet at ${z.toFixed(2)}`).toBeLessThan(0.5)
        if (z >= s.panelZ && z < s.panelZ + v.front) expect(area(intersect(s.panel, union(base, lid))), `panel at ${z.toFixed(2)}`).toBeLessThan(0.5)
        if ((v.rearType === 1 || v.rearType === 2) && z >= s.sheetZ && z < s.sheetZ + v.back) {
          expect(area(intersect(s.sheet, base)), `sheet at ${z.toFixed(2)}`).toBeLessThan(0.5)
        }
        // Each back-shell level rests on the one below (steps no wider than 45 degrees need).
        if (base.length && previous.length && z > s.backUse + 0.3) {
          expect(area(diff(base, offset(previous, 0.8))), `overhang at ${z.toFixed(2)}`).toBeLessThan(1)
        }
        previous = base
      }
      expect(s.zs + s.J).toBeLessThan(s.D)
    }, 60_000)
    it(`${name}: printable parts`, () => {
      const parts = buildStyle(SLEEVE_STYLE, art, { ...defaultValues(SLEEVE_STYLE), ...extra })
      try {
        expect(parts.map((p) => p.code).slice(0, 2)).toEqual(['A', 'B'])
        for (const part of parts) expect(analyse(part.geometry).volume, part.label).toBeGreaterThan(0)
        expect(parts.some((p) => p.code === 'C'), 'acrylic face').toBe([1, 2, 3].includes(extra.face ?? 1))
        expect(parts.some((p) => p.code === 'D'), 'back sheet').toBe([1, 2].includes(extra.rearType ?? 1))
      } finally { parts.forEach((p) => p.geometry.dispose()) }
    }, 60_000)
  }
  it('the bead really locks: it reaches into the front wall, inside its groove', () => {
    const s = sleevePlan(art, values())
    const z = s.zs + s.J * 0.6
    expect(area(intersect(at(s.base, z), diff(s.art, s.cavity)))).toBeGreaterThan(20)
    expect(area(intersect(at(s.base, z), at(s.lid, z)))).toBeLessThan(0.5)
    expect(islands(at(s.lid, z)).length).toBeGreaterThan(0)
  })
  it('warns when strokes are too thin for a tongue', () => {
    const parts = buildStyle(SLEEVE_STYLE, center(textToRegion(kanit, 'JJ', 15, 0)), defaultValues(SLEEVE_STYLE))
    expect(parts[0].warning).toBeTruthy()
    parts.forEach((p) => p.geometry.dispose())
  })
})
