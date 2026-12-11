import * as THREE from 'three'
import { bounds, islands, regionArea, regionToShapes, type Region, type Point } from '../lib/geo2d'
import type { SignPart } from '../lib/styles'

/** How the sign is shown in place. Preview only: nothing here is exported. */
export type MountKind = 'none' | 'wall' | 'standoff' | 'arm' | 'desk'

export interface SceneOptions {
  mount: MountKind
  /** A 1.70 m person beside the sign, for scale. */
  person: boolean
  /** Floor to the bottom edge of the sign, in mm. */
  heightMM: number
}

export const MOUNTS: { id: MountKind; label: string }[] = [
  { id: 'none', label: 'ไม่มีฉาก' },
  { id: 'wall', label: 'ติดผนัง' },
  { id: 'standoff', label: 'ขาลอย' },
  { id: 'arm', label: 'แขนยื่น' },
  { id: 'desk', label: 'บนโต๊ะ' },
]

/** Usual floor-to-sign heights per mount, in mm. */
export const MOUNT_HEIGHT: Record<MountKind, number> = { none: 0, wall: 2400, standoff: 2400, arm: 2600, desk: 750 }

/** Gap between the sign's back and the wall. */
export const STANDOFF_GAP = 25

export const sceneActive = (o: SceneOptions | null | undefined): o is SceneOptions => Boolean(o && (o.mount !== 'none' || o.person))

/** Prefer the centre, falling back to solid material for hollow/concave letters. */
function solidPoint(region: Region): Point {
  const b = bounds(region)
  const centre = new THREE.Vector3(b.cx, b.cy, 0)
  let best = centre
  let area = -1
  for (const shape of regionToShapes(region)) {
    const { shape: contour, holes } = shape.extractPoints(12)
    const points = [...contour, ...holes.flat()].map(p => new THREE.Vector3(p.x, p.y, 0))
    for (const indices of THREE.ShapeUtils.triangulateShape(contour, holes)) {
      const triangle = new THREE.Triangle(...indices.map(i => points[i]) as [THREE.Vector3, THREE.Vector3, THREE.Vector3])
      if (triangle.containsPoint(centre)) return [b.cx, b.cy]
      if (triangle.getArea() > area) {
        area = triangle.getArea()
        best = triangle.getMidpoint(new THREE.Vector3())
      }
    }
  }
  return [best.x, best.y]
}

/**
 * Where standoff pins go: the centre of each sizeable piece of the rearmost
 * flat part (each letter of a lit sign), or the four corners when there is none.
 */
export function standoffPoints(parts: SignPart[], box: THREE.Box3): Point[] {
  let back: SignPart | undefined
  let backZ = Infinity
  for (const part of parts) {
    if (!part.profile || part.material === 'led') continue
    part.geometry.computeBoundingBox()
    const z = part.geometry.boundingBox?.min.z ?? Infinity
    if (z < backZ - 0.01) {
      backZ = z
      back = part
    }
  }
  const pieces = back ? islands(back.profile!.region) : []
  const biggest = Math.max(0, ...pieces.map((p) => Math.abs(regionArea(p))))
  const points = pieces
    .filter((p) => Math.abs(regionArea(p)) >= biggest * 0.2)
    .map(solidPoint)
    .slice(0, 40)
  if (points.length) return points
  const ix = (box.max.x - box.min.x) * 0.15
  const iy = (box.max.y - box.min.y) * 0.15
  return [
    [box.min.x + ix, box.min.y + iy],
    [box.max.x - ix, box.min.y + iy],
    [box.min.x + ix, box.max.y - iy],
    [box.max.x - ix, box.max.y - iy],
  ]
}

const mat = (color: string, roughness = 0.85, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness })

function boxAt(material: THREE.Material, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(Math.max(0.1, x1 - x0), Math.max(0.1, y1 - y0), Math.max(0.1, z1 - z0)), material)
  mesh.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2)
  return mesh
}

function rod(material: THREE.Material, radius: number, from: THREE.Vector3, to: THREE.Vector3) {
  const length = from.distanceTo(to)
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, length, 20), material)
  mesh.position.copy(from).add(to).multiplyScalar(0.5)
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.clone().sub(from).normalize())
  return mesh
}

/** A plain 1.70 m figure standing at (x, floor, z). */
function person(material: THREE.Material, x: number, floor: number, z: number) {
  const group = new THREE.Group()
  const capsule = (r: number, length: number, px: number, py: number, rz = 0) => {
    const mesh = new THREE.Mesh(new THREE.CapsuleGeometry(r, length, 6, 16), material)
    mesh.position.set(px, py, 0)
    mesh.rotation.z = rz
    group.add(mesh)
  }
  capsule(62, 760, -95, 442)
  capsule(62, 760, 95, 442)
  capsule(165, 380, 0, 1140)
  capsule(44, 540, -230, 1050, 0.08)
  capsule(44, 540, 230, 1050, -0.08)
  const head = new THREE.Mesh(new THREE.SphereGeometry(108, 24, 16), material)
  head.position.set(0, 1592, 0)
  group.add(head)
  group.position.set(x, floor, z)
  return group
}

/**
 * The surroundings for a sign whose parts fill `box` (in sign mm, back at
 * z = 0): a floor, a wall with a door for scale, mounting hardware, a desk,
 * and an optional person. Everything is new geometry and material; call
 * disposeScene when done.
 */
export function buildScene(parts: SignPart[], box: THREE.Box3, o: SceneOptions): THREE.Group {
  const group = new THREE.Group()
  group.name = 'scene'
  if (box.isEmpty()) return group
  const w = box.max.x - box.min.x
  const d = box.max.z - box.min.z
  const height = o.mount === 'none' ? 0 : Math.max(0, o.heightMM)
  const floor = box.min.y - height
  // What the camera frames: the sign, the floor under it and the person, not the whole wall.
  const focus = box.clone().expandByPoint(new THREE.Vector3(box.min.x, floor, box.max.z))
  const materials: THREE.Material[] = []
  const ownedMat = (...args: Parameters<typeof mat>) => {
    const material = mat(...args)
    materials.push(material)
    return material
  }
  group.userData.materials = materials
  const wallMat = ownedMat('#d8dde6', 0.95)
  const floorMat = ownedMat('#aeb6c4', 0.9)
  const metal = ownedMat('#9aa4b2', 0.35, 0.85)
  const span = Math.max(w + 3200, 4200)
  const left = box.min.x - (span - w) / 2
  const right = box.max.x + (span - w) / 2
  const top = Math.max(box.max.y + 700, floor + 3000)

  // Floor, reaching out in front of whatever the sign stands against.
  const back = o.mount === 'wall' ? box.min.z - 0.5 : o.mount === 'standoff' ? box.min.z - STANDOFF_GAP : box.min.z - 600
  group.add(boxAt(floorMat, left, right, floor - 20, floor, back - 20, box.max.z + 2600))

  if (o.mount === 'wall' || o.mount === 'standoff') {
    // The wall's face, for lighting it from the sign at night.
    group.userData.wallZ = back
    group.add(boxAt(wallMat, left, right, floor, top, back - 60, back))
    // A shop door beside the sign, 0.9 x 2.1 m.
    const dx = box.max.x + 450
    const frame = ownedMat('#5b6577', 0.6)
    group.add(boxAt(frame, dx, dx + 1000, floor, floor + 2200, back, back + 15))
    group.add(boxAt(ownedMat('#8fa3bf', 0.15, 0.1), dx + 50, dx + 950, floor, floor + 2150, back + 15, back + 20))
    if (o.mount === 'standoff') {
      for (const [x, y] of standoffPoints(parts, box)) {
        group.add(rod(metal, 6, new THREE.Vector3(x, y, back), new THREE.Vector3(x, y, box.min.z)))
        group.add(rod(metal, 9, new THREE.Vector3(x, y, back), new THREE.Vector3(x, y, back + 6)))
      }
    }
  } else if (o.mount === 'arm') {
    // A wall to the left, the sign hanging out from it on a bracket.
    const wx = box.min.x - 180
    const zc = (box.min.z + box.max.z) / 2
    group.add(boxAt(wallMat, wx - 60, wx, floor, top, box.min.z - 2000, box.max.z + 900))
    const by = box.max.y + 90
    focus.expandByPoint(new THREE.Vector3(wx - 60, by + 40, zc))
    group.add(boxAt(metal, wx, box.max.x + 30, by - 12, by + 12, zc - 12, zc + 12))
    group.add(boxAt(metal, wx, wx + 8, by - 120, by + 40, zc - 60, zc + 60))
    for (const t of [0.15, 0.85]) {
      const x = box.min.x + w * t
      group.add(rod(metal, 3, new THREE.Vector3(x, by - 12, zc), new THREE.Vector3(x, box.max.y, zc)))
    }
  } else if (o.mount === 'desk') {
    const wood = ownedMat('#b08a63', 0.7)
    const tx0 = box.min.x - 250
    const tx1 = box.max.x + 250
    const tz0 = box.min.z - 250
    const tz1 = box.max.z + Math.max(350, d)
    group.add(boxAt(wood, tx0, tx1, box.min.y - 30, box.min.y, tz0, tz1))
    for (const [x, z] of [[tx0 + 40, tz0 + 40], [tx1 - 40, tz0 + 40], [tx0 + 40, tz1 - 40], [tx1 - 40, tz1 - 40]]) {
      group.add(boxAt(wood, x - 25, x + 25, floor, box.min.y - 30, z - 25, z + 25))
    }
  }

  if (o.person) {
    const px = o.mount === 'arm' ? box.max.x + 550 : o.mount === 'wall' || o.mount === 'standoff' ? box.min.x - 550 : box.max.x + 650
    // Level with the sign, so perspective does not make the figure look bigger than it is.
    const pz = o.mount === 'wall' || o.mount === 'standoff' ? box.max.z + 250 : (box.min.z + box.max.z) / 2
    const figure = person(ownedMat('#76839c', 0.8), px, floor, pz)
    group.add(figure)
    focus.expandByObject(figure)
  }
  group.userData.focus = focus
  return group
}

export function disposeScene(group: THREE.Object3D) {
  const materials = new Set<THREE.Material>(group.userData.materials ?? [])
  const geometries = new Set<THREE.BufferGeometry>()
  group.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      geometries.add(child.geometry)
      for (const material of Array.isArray(child.material) ? child.material : [child.material]) materials.add(material)
    }
  })
  geometries.forEach((geometry) => geometry.dispose())
  materials.forEach((material) => material.dispose())
  group.removeFromParent()
}

/** Where a sign's light leaves it, for lighting the wall around it at night. */
export interface GlowSpot {
  x: number
  y: number
  z: number
  /** Larger side of the glowing piece, mm. */
  size: number
  /** Light that shines back onto the wall (halo letters), not out of the face. */
  rear: boolean
  /** The part's explode factor, so the spot follows it. */
  explode: number
  /** Codes of the parts it comes from, to switch it off with them. */
  codes: string[]
}

/** At most this many wall lights; each adds shader cost. */
export const MAX_GLOW_SPOTS = 12

/**
 * One spot per glowing piece (each letter's LED strip or lit face), merged
 * left to right into at most MAX_GLOW_SPOTS.
 */
export function glowSpots(parts: SignPart[], box: THREE.Box3): GlowSpot[] {
  if (box.isEmpty()) return []
  const midZ = (box.min.z + box.max.z) / 2
  const raw: (GlowSpot & { area: number })[] = []
  for (const part of parts) {
    const lit = part.material === 'led' || part.material === 'opal' || part.material === 'opalprint' || (part.backlit ?? 0) > 0
    if (!lit) continue
    part.geometry.computeBoundingBox()
    const pb = part.geometry.boundingBox
    if (!pb || pb.isEmpty()) continue
    const z = (pb.min.z + pb.max.z) / 2
    const rear = part.material === 'led' && z < midZ
    const pieces = part.profile ? islands(part.profile.region) : []
    const outlines = pieces.length ? pieces.map((p) => bounds(p)) : [{ cx: (pb.min.x + pb.max.x) / 2, cy: (pb.min.y + pb.max.y) / 2, w: pb.max.x - pb.min.x, h: pb.max.y - pb.min.y }]
    for (const b of outlines) {
      if (b.w <= 0 && b.h <= 0) continue
      raw.push({ x: b.cx, y: b.cy, z, size: Math.max(b.w, b.h), rear, explode: part.explode, codes: [part.code], area: Math.max(b.w * b.h, 1) })
    }
  }
  raw.sort((a, b) => a.x - b.x)
  const n = Math.min(MAX_GLOW_SPOTS, raw.length)
  const spots: GlowSpot[] = []
  for (let g = 0; g < n; g++) {
    const group = raw.slice(Math.floor((g * raw.length) / n), Math.floor(((g + 1) * raw.length) / n))
    const area = group.reduce((s, p) => s + p.area, 0)
    const at = (k: 'x' | 'y' | 'z') => group.reduce((s, p) => s + p[k] * p.area, 0) / area
    const minX = Math.min(...group.map((p) => p.x - p.size / 2))
    const maxX = Math.max(...group.map((p) => p.x + p.size / 2))
    spots.push({ x: at('x'), y: at('y'), z: at('z'), size: Math.max(maxX - minX, ...group.map((p) => p.size)), rear: group.some((p) => p.rear), explode: group[0].explode, codes: [...new Set(group.flatMap((p) => p.codes))] })
  }
  return spots
}

/**
 * The soft ring of light a halo-lit sign throws on the wall behind it: the
 * rear LED outline, blurred by how far the light travels to the wall. Returns
 * a plane mesh (in sign mm, facing +z) with an additive glow texture, or null
 * when the sign has no rear light. Call disposeHalo when done.
 */
export function haloPlane(parts: SignPart[], box: THREE.Box3, wallZ: number): THREE.Mesh | null {
  if (box.isEmpty() || typeof document === 'undefined') return null
  const midZ = (box.min.z + box.max.z) / 2
  const regions: Region[] = []
  let lightZ = -Infinity
  for (const part of parts) {
    if (part.material !== 'led' || !part.profile) continue
    part.geometry.computeBoundingBox()
    const pb = part.geometry.boundingBox
    if (!pb || (pb.min.z + pb.max.z) / 2 >= midZ) continue
    regions.push(part.profile.region)
    lightZ = Math.max(lightZ, pb.min.z)
  }
  if (!regions.length) return null
  // Outer outlines only: light leaves every inner edge of the letter, so the
  // wall glows from the whole letter shape, counters included.
  const signed = (poly: Point[]) => poly.reduce((a, [x, y], i) => { const [x2, y2] = poly[(i + 1) % poly.length]; return a + x * y2 - x2 * y }, 0) / 2
  const flat = regions.flat()
  const biggest = flat.reduce((best, poly) => (Math.abs(signed(poly)) > Math.abs(signed(best)) ? poly : best), flat[0])
  const outer = Math.sign(signed(biggest))
  const all = flat.filter((poly) => Math.sign(signed(poly)) === outer)
  const b = bounds(all)
  if (b.w <= 0 || b.h <= 0) return null
  // Light spreads further the further the strip stands off the wall.
  const gap = Math.max(5, lightZ - wallZ)
  const blur = Math.min(Math.max(gap * 0.55, 6), Math.max(b.w, b.h) * 0.25)
  const pad = blur * 2.5
  const w = b.w + pad * 2
  const h = b.h + pad * 2
  const px = Math.min(1024, Math.max(128, Math.round(Math.max(w, h) * 2))) / Math.max(w, h)
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(8, Math.ceil(w * px))
  canvas.height = Math.max(8, Math.ceil(h * px))
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  // Draw the outline off the canvas and keep only its blurred shadow, which
  // blurs the same way in every browser.
  const shift = canvas.width + 50
  ctx.shadowColor = '#ffffff'
  ctx.shadowBlur = blur * px
  ctx.shadowOffsetX = shift
  ctx.fillStyle = '#ffffff'
  ctx.beginPath()
  for (const poly of all) {
    poly.forEach(([x, y], i) => {
      const cx = (x - b.minX + pad) * px - shift
      const cy = canvas.height - (y - b.minY + pad) * px
      if (i === 0) ctx.moveTo(cx, cy)
      else ctx.lineTo(cx, cy)
    })
    ctx.closePath()
  }
  ctx.fill('nonzero')
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  const geometry = new THREE.PlaneGeometry(w, h)
  const material = new THREE.MeshStandardMaterial({ color: '#000000', emissive: '#ffffff', emissiveMap: texture, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })
  const mesh = new THREE.Mesh(geometry, material)
  mesh.position.set(b.cx, b.cy, wallZ + 0.4)
  mesh.renderOrder = 0
  mesh.userData.texture = texture
  mesh.name = 'halo'
  return mesh
}

export function disposeHalo(mesh: THREE.Mesh) {
  mesh.geometry.dispose()
  ;(mesh.material as THREE.Material).dispose()
  ;(mesh.userData.texture as THREE.Texture | undefined)?.dispose()
  mesh.removeFromParent()
}
