import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { rect, union } from '../lib/geo2d'
import { extrude } from '../lib/solid'
import type { SignPart } from '../lib/styles'
import { DEFAULT_LIGHT, bloomFor, makeMaterial, rainbowColor, RAINBOW } from './materials'
import { MAX_GLOW_SPOTS, buildScene, disposeScene, glowSpots, haloPlane } from './scene'

const std = (m: THREE.Material) => m as THREE.MeshStandardMaterial
const hex = (c: THREE.Color) => `#${c.getHexString()}`

describe('light settings', () => {
  it('keeps the old glow at the default spread and never washes letters out', () => {
    const d = bloomFor(DEFAULT_LIGHT.spread)
    expect(d.strength).toBeCloseTo(0.5, 1)
    expect(d.radius).toBeCloseTo(0.35, 1)
    const low = bloomFor(0)
    const high = bloomFor(1)
    expect(low.strength).toBeLessThan(d.strength)
    expect(high.strength).toBeGreaterThan(d.strength)
    expect(high.strength).toBeLessThanOrEqual(1)
    expect(bloomFor(5)).toEqual(high)
  })

  it('gives LEDs the chosen colour and scales them by brightness', () => {
    const red = { ...DEFAULT_LIGHT, color: '#ff0000' }
    const a = std(makeMaterial('led', '#ffe3a1', true, 0, red))
    expect(hex(a.emissive)).toBe('#ff0000')
    const b = std(makeMaterial('led', '#ffe3a1', true, 0, { ...red, brightness: 2 }))
    expect(b.emissiveIntensity).toBeCloseTo(a.emissiveIntensity * 2)
  })

  it('colours a white diffuser by the light, and leaves daytime alone', () => {
    const green = { ...DEFAULT_LIGHT, color: '#00ff00' }
    const night = std(makeMaterial('opal', '#f6f8fc', true, 0, green))
    expect(night.emissive.r).toBe(0)
    expect(night.emissive.g).toBeGreaterThan(0.9)
    expect(night.color.r).toBe(0)
    const day = std(makeMaterial('opal', '#f6f8fc', false, 0, green))
    expect(day.emissiveIntensity).toBe(0)
    expect(day.color.r).toBeGreaterThan(0.9)
  })

  it('passes the light through a coloured backlit face', () => {
    const m = std(makeMaterial('print', '#ff0000', true, 1, { ...DEFAULT_LIGHT, color: '#ffffff' }))
    expect(m.emissive.r).toBeGreaterThan(0.9)
    expect(m.emissive.g).toBe(0)
  })

  it('never makes a part without light glow, even in rainbow mode', () => {
    const rainbow = { ...DEFAULT_LIGHT, rainbow: true }
    for (const id of ['metal', 'print', 'accent', 'rubber'] as const) {
      const m = std(makeMaterial(id, '#888888', true, 0, rainbow))
      expect(hex(m.emissive)).toBe('#000000')
      expect(m.customProgramCacheKey()).not.toBe('rainbow')
    }
    const led = std(makeMaterial('led', '#ffe3a1', true, 0, rainbow))
    expect(led.customProgramCacheKey()).toBe('rainbow')
  })

  it('runs one rainbow across the sign, left to right', () => {
    RAINBOW.time.value = 0
    RAINBOW.scale.value = 1 / 1000
    RAINBOW.offset.value = 500
    const hsl = { h: 0, s: 0, l: 0 }
    expect(rainbowColor(-500).getHSL(hsl).h).toBeCloseTo(0, 2)
    expect(rainbowColor(0).getHSL(hsl).h).toBeCloseTo(0.5, 2)
  })
})

describe('light on the wall', () => {
  const letters = union(rect(-200, 0, 100, 150), rect(0, 0, 100, 150), rect(200, 0, 100, 150))
  const part = (code: string, material: SignPart['material'], z0: number, z1: number): SignPart => ({
    id: code, code, label: code, material, geometry: extrude(letters, z1 - z0, z0), profile: { region: letters, depth: z1 - z0 }, explode: 0,
  })
  const boxOf = (parts: SignPart[]) => {
    const box = new THREE.Box3()
    for (const p of parts) {
      p.geometry.computeBoundingBox()
      box.union(p.geometry.boundingBox!)
    }
    return box
  }

  it('finds one rear light per halo letter', () => {
    const parts = [part('A', 'metal', 0, 60), part('B', 'led', 20, 22)]
    const spots = glowSpots(parts, boxOf(parts))
    expect(spots).toHaveLength(3)
    expect(spots.every((s) => s.rear && s.codes.includes('B'))).toBe(true)
    expect(spots.map((s) => Math.round(s.x)).sort((a, b) => a - b)).toEqual([-200, 0, 200])
  })

  it('treats a lit face as front light and skips parts that give none', () => {
    const parts = [part('A', 'print', 0, 40), part('B', 'opal', 40, 43)]
    const spots = glowSpots(parts, boxOf(parts))
    expect(spots).toHaveLength(3)
    expect(spots.some((s) => s.rear)).toBe(false)
    expect(glowSpots([part('A', 'print', 0, 40)], boxOf([part('A', 'print', 0, 40)]))).toEqual([])
  })

  it('merges a long name into a few wall lights', () => {
    const many = union(...Array.from({ length: 40 }, (_, i) => rect(i * 120, 0, 100, 150)))
    const led: SignPart = { id: 'L', code: 'L', label: 'L', material: 'led', geometry: extrude(many, 2), profile: { region: many, depth: 2 }, explode: 0 }
    const spots = glowSpots([led], boxOf([led]))
    expect(spots).toHaveLength(MAX_GLOW_SPOTS)
    const xs = spots.map((s) => s.x)
    expect(xs).toEqual([...xs].sort((a, b) => a - b))
    expect(Math.min(...xs)).toBeLessThan(600)
    expect(Math.max(...xs)).toBeGreaterThan(4000)
  })

  it('marks the wall for wall and standoff mounts only', () => {
    const parts = [part('A', 'metal', 0, 60)]
    const box = boxOf(parts)
    for (const mount of ['wall', 'standoff', 'arm', 'desk'] as const) {
      const scene = buildScene(parts, box, { mount, person: false, heightMM: 2400 })
      expect(scene.userData.wallZ !== undefined).toBe(mount === 'wall' || mount === 'standoff')
      if (mount === 'standoff') expect(scene.userData.wallZ).toBeLessThan(box.min.z)
      disposeScene(scene)
    }
  })

  it('draws no halo for a sign without rear light', () => {
    const parts = [part('A', 'print', 0, 40), part('B', 'opal', 40, 43)]
    expect(haloPlane(parts, boxOf(parts), -25)).toBeNull()
  })
})
