import { expect, it, vi } from 'vitest'
import type { BufferGeometry } from 'three'

const tracked = vi.hoisted(() => [] as { geometry: BufferGeometry; disposed: boolean; depth: number; z: number }[])
vi.mock('./solid', async (importOriginal) => {
  const original = await importOriginal<typeof import('./solid')>()
  return { ...original, extrude: (...args: Parameters<typeof original.extrude>) => {
    const geometry = original.extrude(...args)
    const entry = { geometry, disposed: false, depth: args[1], z: args[2] ?? 0 }
    geometry.addEventListener('dispose', () => { entry.disposed = true })
    tracked.push(entry)
    return geometry
  } }
})
import { buildLightbox, DEFAULT_LIGHTBOX } from './lightbox'
import { rect } from './geo2d'

it('disposes the intermediate divider extrusion after assembling the double-sided frame', () => {
  tracked.length = 0
  const model = buildLightbox({ width: 100, height: 60 }, [rect(50, -30, 100, 60)], [{ on: true, colour: '#ffffff', thick: 0.6 }], { ...DEFAULT_LIGHTBOX, sides: 2 })
  try {
    const divider = tracked.find((g) => g.depth === DEFAULT_LIGHTBOX.back * 2 && g.z === DEFAULT_LIGHTBOX.depth)
    expect(divider).toBeDefined()
    expect(divider!.disposed).toBe(true)
  } finally { model.parts.forEach((part) => part.geometry.dispose()) }
})
