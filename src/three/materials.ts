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

/** How the sign's lights look at night. Preview only. */
export interface LightSettings {
  /** LED colour, as a hex string. */
  color: string
  /** 0.2 to 2, 1 = as built. */
  brightness: number
  /** 0 to 1: how far the glow spreads past the lit faces. */
  spread: number
  /** Colours run across the sign like an RGB strip. */
  rainbow: boolean
}

export const DEFAULT_LIGHT: LightSettings = { color: '#fff1d2', brightness: 1, spread: 0.25, rainbow: false }

export const LIGHT_COLOURS: { label: string; color: string }[] = [
  { label: 'ขาวอบอุ่น', color: '#ffcf8f' },
  { label: 'ขาวธรรมชาติ', color: '#fff1d2' },
  { label: 'ขาวเย็น', color: '#e3eeff' },
  { label: 'แดง', color: '#ff3030' },
  { label: 'ส้ม', color: '#ff8a1f' },
  { label: 'เหลือง', color: '#ffd81f' },
  { label: 'เขียว', color: '#27e36a' },
  { label: 'ฟ้า', color: '#28c8ff' },
  { label: 'น้ำเงิน', color: '#3b63ff' },
  { label: 'ม่วง', color: '#a64dff' },
  { label: 'ชมพู', color: '#ff4fb8' },
]

/** Bloom settings for a spread of 0 to 1; 0.25 is close to the original look, 1 still keeps letters readable. */
export function bloomFor(spread: number) {
  const s = Math.min(1, Math.max(0, spread))
  return { strength: 0.2 + 1.2 * s - 0.4 * s * s, radius: 0.1 + s - 0.3 * s * s, threshold: 0.9 - 0.2 * s }
}

/** Shared clock and scale for the rainbow mode, set by the viewer each frame. */
export const RAINBOW = { time: { value: 0 }, scale: { value: 0.002 }, offset: { value: 0 } }
/** Full colour cycles per second. */
export const RAINBOW_SPEED = 0.12

/** The rainbow hue at a world x, matching the shader. */
export function rainbowColor(x: number, target = new THREE.Color()) {
  const h = (((x + RAINBOW.offset.value) * RAINBOW.scale.value - RAINBOW.time.value * RAINBOW_SPEED) % 1 + 1) % 1
  return target.setHSL(h, 1, 0.5)
}

/** Make an emitting material run rainbow colours across the sign, keeping its strength. */
function rainbowize(m: THREE.MeshStandardMaterial) {
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uRainbowTime = RAINBOW.time
    shader.uniforms.uRainbowScale = RAINBOW.scale
    shader.uniforms.uRainbowOffset = RAINBOW.offset
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vRainbowX;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvRainbowX = (modelMatrix * vec4(transformed, 1.0)).x;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
      varying float vRainbowX;
      uniform float uRainbowTime;
      uniform float uRainbowScale;
      uniform float uRainbowOffset;`)
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float rbH = fract((vRainbowX + uRainbowOffset) * uRainbowScale - uRainbowTime * ${RAINBOW_SPEED.toFixed(3)});
        vec3 rbC = clamp(abs(mod(rbH * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
        totalEmissiveRadiance = max(max(totalEmissiveRadiance.r, totalEmissiveRadiance.g), totalEmissiveRadiance.b) * rbC;`,
      )
  }
  m.customProgramCacheKey = () => 'rainbow'
  return m
}

/**
 * Tint and scale a night material's glow by the chosen light. `lamp` is true
 * for the LEDs and white diffusers, which take its colour outright; other
 * lit faces pass the light through their own colour.
 */
export function lightUp(m: THREE.MeshStandardMaterial, light: LightSettings | undefined, lamp: boolean) {
  // Parts that give no light stay as they are.
  if (!light || m.emissiveIntensity <= 0 || Math.max(m.emissive.r, m.emissive.g, m.emissive.b) <= 0) return m
  const lc = new THREE.Color(light.color)
  // A lit face shows the light's colour, not its own daylight white.
  m.color.multiply(lc)
  if (lamp) m.emissive.copy(lc)
  else {
    // Keep the face's own tint, but let a coloured light colour a white face.
    const tint = m.emissive.clone()
    const peak = Math.max(tint.r, tint.g, tint.b, 1e-3)
    m.emissive.copy(tint.multiplyScalar(1 / peak)).multiply(lc)
  }
  m.emissiveIntensity *= Math.min(2, Math.max(0.2, light.brightness))
  if (light.rainbow) {
    // A rainbow runs through white faces at full colour.
    if (!lamp) {
      const peak = Math.max(m.emissive.r, m.emissive.g, m.emissive.b)
      m.emissive.setRGB(peak, peak, peak)
    }
    rainbowize(m)
  }
  return m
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

export function makeMaterial(material: MaterialId, color: string, night: boolean, backlit = 0, light?: LightSettings): THREE.Material {
  const m = baseMaterial(material, color, night, backlit)
  return night && light && m instanceof THREE.MeshStandardMaterial ? lightUp(m, light, (material === 'led' || material === 'opal' || material === 'opalprint') && !(backlit > 0)) : m
}

function baseMaterial(material: MaterialId, color: string, night: boolean, backlit: number): THREE.Material {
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
