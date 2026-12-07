import * as THREE from 'three'
import type { MaterialId } from '../lib/styles'

export const MATERIAL_COLORS: Record<MaterialId, string> = {
  print: '#3d5a99',
  opal: '#f6f8fc',
  opalprint: '#eef1f6',
  acrylic: '#bcd5ff',
  accent: '#f2a20c',
  metal: '#a3adbb',
  plaswood: '#e9e7dc',
  led: '#ffe3a1',
  mirror: '#c9d4e2',
  rubber: '#2a2f38',
}

export const MATERIAL_NAMES: Record<MaterialId, string> = {
  print: 'พลาสติกพิมพ์',
  opal: 'อะคริลิกขาวขุ่น',
  opalprint: 'พลาสติกพิมพ์ขาวขุ่น',
  acrylic: 'อะคริลิกใส',
  accent: 'พลาสติกสีหลัก',
  metal: 'โลหะ',
  plaswood: 'พลาสวูด',
  led: 'ไฟ LED',
  mirror: 'กระจกเงา',
  rubber: 'ยาง',
}

/** Scene material for a part. At night, light-carrying parts glow. */
/**
 * A shade lit from inside. Light leaves the wall most strongly straight towards
 * the eye and fades at grazing angles, so fins, ribs and plates read as bright
 * faces with darker edges instead of one flat glowing shape.
 */
export function glowMaterial(color: string): THREE.Material {
  const m = new THREE.MeshStandardMaterial({ color: new THREE.Color(color).multiplyScalar(0.25), roughness: 0.6, emissive: new THREE.Color(color), emissiveIntensity: 1 })
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
      float facing = abs(dot(normalize(normal), normalize(vViewPosition)));
      totalEmissiveRadiance *= 0.18 + 1.05 * pow(facing, 1.6);`,
    )
  }
  m.customProgramCacheKey = () => 'lamp-glow'
  return m
}

export function makeMaterial(material: MaterialId, color: string, night: boolean, backlit = 0): THREE.Material {
  const c = new THREE.Color(color)
  // A thin colour layer in front of a light passes that colour.
  if (night && backlit > 0) return new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.75 * backlit, roughness: 0.4 })
  switch (material) {
    case 'opal':
    case 'opalprint':
      return new THREE.MeshStandardMaterial({
        color: c,
        roughness: 0.35,
        transparent: true,
        opacity: night ? 0.95 : 0.88,
        emissive: night ? new THREE.Color('#fff1d2') : new THREE.Color(0),
        emissiveIntensity: night ? 0.95 : 0,
      })
    case 'acrylic':
      return new THREE.MeshStandardMaterial({
        color: c,
        roughness: 0.08,
        metalness: 0.1,
        transparent: true,
        opacity: 0.38,
        emissive: night ? c : new THREE.Color(0),
        emissiveIntensity: night ? 0.25 : 0,
        depthWrite: false,
      })
    case 'led':
      return new THREE.MeshStandardMaterial({
        color: c,
        emissive: c,
        emissiveIntensity: night ? 2.2 : 0.35,
        roughness: 0.4,
      })
    case 'metal':
      return new THREE.MeshStandardMaterial({ color: c, metalness: 0.85, roughness: 0.32 })
    case 'mirror':
      return new THREE.MeshStandardMaterial({ color: c, metalness: 1, roughness: 0.05 })
    case 'rubber':
      return new THREE.MeshStandardMaterial({ color: c, roughness: 0.9 })
    case 'accent':
      return new THREE.MeshStandardMaterial({ color: c, roughness: 0.42, metalness: 0.05 })
    default:
      return new THREE.MeshStandardMaterial({ color: c, roughness: 0.55, metalness: 0.02 })
  }
}

/** Soft studio environment so metal and acrylic have something to reflect. */
export function studioEnvironment(renderer: THREE.WebGLRenderer) {
  const pmrem = new THREE.PMREMGenerator(renderer)
  const scene = new THREE.Scene()
  const geo = new THREE.SphereGeometry(1, 32, 16)
  const mat = new THREE.MeshBasicMaterial({ side: THREE.BackSide, vertexColors: true })
  const colors: number[] = []
  const pos = geo.getAttribute('position')
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i)
    const t = (y + 1) / 2
    const c = new THREE.Color('#1b2b52').lerp(new THREE.Color('#f4f7ff'), t)
    colors.push(c.r, c.g, c.b)
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  scene.add(new THREE.Mesh(geo, mat))
  const env = pmrem.fromScene(scene, 0.02).texture
  geo.dispose()
  mat.dispose()
  pmrem.dispose()
  return env
}
