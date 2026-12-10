import { it, expect, vi } from 'vitest'
import * as THREE from 'three'
import { rect } from '../geo2d'
import { stack } from './sleeve'

it('disposes temporary level geometries after stacking', () => {
 const dispose = vi.spyOn(THREE.BufferGeometry.prototype, 'dispose')
 try {
  const result = stack([{ region: rect(0, 0, 10, 10), z0: 0, z1: 1 }, { region: rect(0, 0, 8, 8), z0: 1, z1: 2 }])
  expect(dispose).toHaveBeenCalledTimes(2)
  result.dispose()
 } finally { dispose.mockRestore() }
})
