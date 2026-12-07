import { useDeferredValue, useEffect, useMemo, useState, type ChangeEvent } from 'react'
import { credits, EXPORT_COST, spend, useDemo } from '../lib/account'
import { buildZip, downloadBlob, partsList, partStats, printableStl, safeName } from '../lib/exportModel'
import { build3mf } from '../lib/export3mf'
import {
  buildLamp, cleanLamp, tintsFor, DEFAULT_LAMP, DEFAULT_LAMP_COLOURS, LAMP_RANGES, LAMP_STYLES, lampReadme, parseMesh, shellFromMesh, STYLE_DEFAULTS,
  type Footprint, type LampColours, type LampModel, type LampOptions, type LampStyle, type Shell, type Silhouette,
} from '../lib/lamp'
import { useTitle } from '../router'
import { Viewer } from '../three/Viewer'
import { Icon } from '../ui/Icon'
import { Range } from '../ui/Range'

export const LAMP_KEY = 'jjdesign-lamp-v1'

const SILHOUETTES: { id: Silhouette; name: string }[] = [
  { id: 'straight', name: 'ตรง' }, { id: 'vase', name: 'แจกัน' }, { id: 'hourglass', name: 'คอดกลาง' }, { id: 'bulb', name: 'ป่อง' }, { id: 'taper', name: 'สอบบน' },
]
const FOOTPRINTS: { id: Footprint; name: string }[] = [{ id: 'round', name: 'กลม' }, { id: 'soft-square', name: 'เหลี่ยมมน' }, { id: 'hexagon', name: 'หกเหลี่ยม' }]
/** Labels for the shared numeric controls, per style. */
const LABELS: Partial<Record<LampStyle, Partial<Record<'count' | 'depth' | 'twist' | 'wave' | 'amount', string>>>> = {
  fins: { count: 'จำนวนครีบ', depth: 'ความลึกครีบ', twist: 'บิดเกลียว', wave: 'ความเป็นคลื่น' },
  spiral: { count: 'จำนวนร่อง', depth: 'ความลึกร่อง', twist: 'วนเกลียว' },
  basket: { count: 'จำนวนช่องรอบตัว', depth: 'ความนูนลายสาน', amount: 'ความบางของช่อง (แสงลอด)', twist: 'บิด' },
  layers: { count: 'จำนวนชั้น', depth: 'ระยะยื่นของแผ่น', amount: 'ขอบเป็นคลื่นธรรมชาติ' },
  cube: { count: 'จำนวนบล็อกต่อด้าน', depth: 'ความนูนของบล็อก' },
  crystal: { count: 'จำนวนสันเขา', depth: 'ความสูงสัน', twist: 'บิด' },
  spotlight: { count: 'ขนาดกลุ่มคริสตัล' },
}

/** How far each part rises when the preview pulls the lamp apart, per mm of the slider. */
const LIFT: Record<string, number> = { 'ถ้วยกระจายแสง': 0.6, 'โคม': 1.2, 'เสาและแขน': 0.6, 'หัวโคม': 1.2, 'กลุ่มคริสตัล': 1.8 }

function mix(a: string, b: string, t: number) {
  const ch = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16)
  return '#' + [0, 1, 2].map((i) => Math.round(ch(a, i) * (1 - t) + ch(b, i) * t).toString(16).padStart(2, '0')).join('')
}

function load(): { options: LampOptions; colours: LampColours } {
  try {
    const raw = JSON.parse(localStorage.getItem(LAMP_KEY) ?? 'null') as { options?: unknown; colours?: Partial<LampColours> } | null
    if (raw) {
      const hex = (v: unknown, d: string) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : d)
      return {
        options: cleanLamp(raw.options),
        colours: { shade: hex(raw.colours?.shade, DEFAULT_LAMP_COLOURS.shade), base: hex(raw.colours?.base, DEFAULT_LAMP_COLOURS.base), crystal: hex(raw.colours?.crystal, DEFAULT_LAMP_COLOURS.crystal) },
      }
    }
  } catch {
    // Storage blocked or damaged: start fresh.
  }
  return { options: DEFAULT_LAMP, colours: DEFAULT_LAMP_COLOURS }
}

export default function Lamp() {
  useTitle('โคมไฟ LED')
  const demo = useDemo()
  const [saved] = useState(load)
  const [options, setOptions] = useState<LampOptions>(saved.options)
  const [colours, setColours] = useState<LampColours>(saved.colours)
  const [night, setNight] = useState(true)
  const [explode, setExplode] = useState(0)
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  // An uploaded model, kept as triangles so the shade rebuilds when sizes change.
  const [mesh, setMesh] = useState<{ name: string; tri: Float32Array } | null>(null)

  useEffect(() => {
    try {
      localStorage.setItem(LAMP_KEY, JSON.stringify({ options, colours }))
    } catch {
      // Not saved; the design still works for this visit.
    }
  }, [options, colours])

  const deferred = useDeferredValue(options)
  const uploaded = useMemo((): Shell | null | string => {
    if (deferred.style !== 'upload') return null
    if (!mesh) return null
    try {
      return shellFromMesh(mesh.tri, deferred)
    } catch (err) {
      return err instanceof Error ? err.message : 'อ่านไฟล์ไม่สำเร็จ'
    }
  }, [deferred, mesh])
  const model = useMemo((): LampModel | null => {
    if (deferred.style === 'upload' && (!uploaded || typeof uploaded === 'string')) return null
    try {
      return buildLamp(deferred, DEFAULT_LAMP_COLOURS, typeof uploaded === 'object' && uploaded ? uploaded : undefined)
    } catch {
      return { parts: [], colours: {}, width: 0, height: 0, warning: 'สร้างโคมไม่สำเร็จ ลองเปลี่ยนค่า' }
    }
  }, [deferred, uploaded])
  const parts = useMemo(() => model?.parts ?? [], [model])
  useEffect(() => () => { parts.forEach((part) => part.geometry.dispose()) }, [parts])
  // The lamp is built Z-up for the print bed; the viewer stands it Y-up, lifts
  // the parts apart itself and lets the shade glow softly at night.
  const view = useMemo(() => parts.map((p) => ({
    ...p,
    geometry: p.geometry.clone().rotateX(-Math.PI / 2).rotateY(deferred.style === 'spotlight' ? -0.9 : 0).translate(0, (p.material === 'led' && deferred.style === 'spotlight' ? LIFT['หัวโคม'] : LIFT[p.label] ?? 0) * explode, 0),
    glow: p.material === 'opalprint',
  })), [parts, explode, deferred.style])
  useEffect(() => () => { view.forEach((part) => part.geometry.dispose()) }, [view])
  // Lit, the shade takes on the warm white of the LED.
  const tints = useMemo(() => tintsFor(parts, night ? { ...colours, shade: mix(colours.shade, '#ffc27a', 0.45), crystal: mix(colours.crystal, '#ffc27a', 0.2) } : colours), [parts, colours, night])

  const busy = deferred !== options
  const set = <K extends keyof LampOptions>(key: K, value: LampOptions[K]) => {
    setMessage(null)
    setOptions((o) => ({ ...o, [key]: value }))
  }
  const pick = (style: LampStyle) => {
    setMessage(null)
    setOptions((o) => ({ ...o, ...STYLE_DEFAULTS[style], style }))
  }
  const range = (key: keyof typeof LAMP_RANGES) => {
    const [min, max, step] = LAMP_RANGES[key]
    return { min, max, step, value: options[key], onChange: (v: number) => set(key, v) }
  }
  const style = LAMP_STYLES.find((s) => s.id === options.style)!
  const labels = LABELS[options.style] ?? {}
  const shows = (key: keyof LampOptions) => style.controls.includes(key)

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (file.size > 60 * 1024 * 1024) {
      setMessage({ tone: 'error', text: 'ไฟล์ใหญ่เกิน 60 MB ลดจำนวนผิวในโปรแกรม 3D ก่อน' })
      return
    }
    try {
      const tri = parseMesh(file.name, await file.arrayBuffer())
      if (tri.length < 36) throw new Error('empty')
      setMesh({ name: file.name, tri })
      setMessage(null)
      pick('upload')
    } catch {
      setMessage({ tone: 'error', text: 'อ่านไฟล์นี้ไม่ได้ ใช้ไฟล์ STL หรือ OBJ' })
    }
  }

  const baseName = safeName(mesh && options.style === 'upload' ? mesh.name.replace(/\.[^.]+$/, '') : `โคม-${style.name}`)
  function download(kind: 'zip' | 'stl' | '3mf') {
    if (busy || !model || parts.length === 0) return
    const cost = EXPORT_COST[kind]
    try {
      const data = kind === '3mf' ? build3mf(parts, tints, `โคมไฟ ${style.name}`) : kind === 'stl'
        ? printableStl(parts)
        : buildZip({ baseName, parts, readme: lampReadme(options, model, partsList(partStats(parts))) })
      if (!spend(cost, `${kind.toUpperCase()} โคมไฟ ${baseName}`)) {
        setMessage({ tone: 'error', text: `เครดิตทดลองไม่พอ ต้องใช้ ${cost} เครดิต เหลือ ${credits(demo)} เครดิต` })
        return
      }
      downloadBlob(data, `${baseName}.${kind}`, kind === 'zip' ? 'application/zip' : kind === '3mf' ? 'model/3mf' : 'model/stl')
      setMessage({ tone: 'ok', text: `ดาวน์โหลดแล้ว หัก ${cost} เครดิตทดลอง` })
    } catch (err) {
      setMessage({ tone: 'error', text: `ส่งออกไฟล์ไม่สำเร็จ: ${err instanceof Error ? err.message : String(err)}` })
    }
  }

  return (
    <div className="page gen lightbox keychain lamp">
      <header className="page-head">
        <h1>โคมไฟ LED</h1>
        <p>
          ออกแบบโคมไฟพิมพ์ 3D สำหรับชุดไฟ LED กลม Ø59.4 มม. เลือกทรง ปรับด้วยแถบเลื่อน ได้ฐานพร้อมหลุมใส่ไฟ ร่องสายไฟ และวงแหวนสวมโคม ทุกแบบพิมพ์ได้โดยไม่ต้องใช้ซัพพอร์ต
        </p>
      </header>
      <div className="gen-layout">
        <div className="gen-form">
          <section className="lbx-step" aria-labelledby="lp-1">
            <h2 id="lp-1"><span>1</span> เลือกทรงโคม</h2>
            <div className="ck-builds lamp-styles" role="group" aria-label="ทรงโคม">
              {LAMP_STYLES.map((s) => (
                <button key={s.id} type="button" aria-pressed={options.style === s.id} onClick={() => pick(s.id)}>
                  <strong>{s.name}</strong>
                  <small>{s.note}</small>
                </button>
              ))}
            </div>
            {options.style === 'upload' && (
              <>
                <label className="drop">
                  <Icon name="image" size={22} />
                  <strong>{mesh ? mesh.name : 'เลือกไฟล์ STL หรือ OBJ'}</strong>
                  <small>ระบบใช้เงาด้านนอกของโมเดลทำเป็นโคมกลวง ผนังหนาเท่ากัน</small>
                  <input type="file" accept=".stl,.obj" onChange={onFile} className="sr-only" />
                </label>
                <div className="field">
                  <span className="field-label">แกนตั้งของไฟล์</span>
                  <div className="seg seg-small" role="group" aria-label="แกนตั้ง">
                    <button type="button" aria-pressed={options.upAxis === 'z'} onClick={() => set('upAxis', 'z')}>Z ชี้ขึ้น (STL ทั่วไป)</button>
                    <button type="button" aria-pressed={options.upAxis === 'y'} onClick={() => set('upAxis', 'y')}>Y ชี้ขึ้น (OBJ ส่วนใหญ่)</button>
                  </div>
                </div>
                <div className="option-card" data-on={options.cap45 || undefined}>
                  <label className="option-head">
                    <span><span className="option-title">จำกัดส่วนยื่นที่ 45°</span> <small>พิมพ์ได้โดยไม่ต้องใช้ซัพพอร์ต แต่ส่วนที่ยื่นมากจะถูกตัด</small></span>
                    <input type="checkbox" role="switch" className="switch" checked={options.cap45} onChange={(e) => set('cap45', e.target.checked)} />
                  </label>
                </div>
              </>
            )}
          </section>

          <section className="lbx-step" aria-labelledby="lp-2">
            <h2 id="lp-2"><span>2</span> ปรับแต่ง</h2>
            <Range label="ความสูงโคม" unit="มม." {...range('height')} />
            {options.style !== 'spotlight' && <Range label="ความกว้าง" unit="มม." hint="ด้านในโคมต้องครอบวงไฟ ระบบขยายให้เองถ้าแคบไป" {...range('width')} />}
            {options.style !== 'spotlight' && <Range label="ความหนาผนัง" unit="มม." hint="1.6 มม. = 4 เส้น แข็งแรงและยังเรืองแสง" {...range('wall')} />}
            {shows('silhouette') && (
              <div className="field">
                <span className="field-label">ทรงด้านข้าง</span>
                <div className="seg seg-small seg-grid" role="group" aria-label="ทรงด้านข้าง">
                  {SILHOUETTES.map((s) => <button key={s.id} type="button" aria-pressed={options.silhouette === s.id} onClick={() => set('silhouette', s.id)}>{s.name}</button>)}
                </div>
              </div>
            )}
            {shows('footprint') && (
              <div className="field">
                <span className="field-label">รูปทรงเมื่อมองจากด้านบน</span>
                <div className="seg seg-small" role="group" aria-label="รูปทรงจากด้านบน">
                  {FOOTPRINTS.map((f) => <button key={f.id} type="button" aria-pressed={options.footprint === f.id} onClick={() => set('footprint', f.id)}>{f.name}</button>)}
                </div>
              </div>
            )}
            {shows('count') && <Range label={labels.count ?? 'จำนวน'} unit="" {...range('count')} />}
            {shows('depth') && <Range label={labels.depth ?? 'ความลึก'} unit="มม." {...range('depth')} />}
            {shows('twist') && <Range label={labels.twist ?? 'บิด'} unit="" hint="ระบบจำกัดไม่ให้เอียงเกิน 45°" {...range('twist')} />}
            {shows('wave') && <Range label={labels.wave ?? 'คลื่น'} unit="" {...range('wave')} />}
            {shows('amount') && <Range label={labels.amount ?? 'ปริมาณ'} unit="" {...range('amount')} />}
            {shows('stagger') && (
              <div className="option-card" data-on={options.stagger || undefined}>
                <label className="option-head">
                  <span className="option-title">เรียงบล็อกสลับแบบก่ออิฐ</span>
                  <input type="checkbox" role="switch" className="switch" checked={options.stagger} onChange={(e) => set('stagger', e.target.checked)} />
                </label>
              </div>
            )}
          </section>

          <section className="lbx-step" aria-labelledby="lp-3">
            <h2 id="lp-3"><span>3</span> สีและฐาน</h2>
            <div className="kc-own">
              <label><input type="color" value={colours.shade} onChange={(e) => setColours((c) => ({ ...c, shade: e.target.value }))} /><span>โคม</span></label>
              <label><input type="color" value={colours.base} onChange={(e) => setColours((c) => ({ ...c, base: e.target.value }))} /><span>ฐาน</span></label>
              {options.style === 'spotlight' && <label><input type="color" value={colours.crystal} onChange={(e) => setColours((c) => ({ ...c, crystal: e.target.value }))} /><span>คริสตัล</span></label>}
            </div>
            {options.style !== 'spotlight' && (
              <>
                <Range label="ความสูงฐาน" unit="มม." {...range('baseH')} />
                <div className="field">
                  <span className="field-label">ทรงฐาน</span>
                  <div className="seg seg-small" role="group" aria-label="ทรงฐาน">
                    <button type="button" aria-pressed={options.baseShape === 'follow'} onClick={() => set('baseShape', 'follow')}>ตามรูปโคม</button>
                    <button type="button" aria-pressed={options.baseShape === 'round'} onClick={() => set('baseShape', 'round')}>กลม</button>
                  </div>
                </div>
                <Range label="ฐานยื่นพ้นโคม" unit="มม." {...range('baseMargin')} />
                <details className="kc-more">
                  <summary>ชุดไฟ LED และอุปกรณ์เสริม</summary>
                  <Range label="เส้นผ่านศูนย์กลางวงไฟ" unit="มม." hint="ชุดไฟ LED Lamp Kit 001 = 59.4 มม." {...range('ledD')} />
                  <Range label="ความหนาวงไฟ" unit="มม." {...range('ledH')} />
                  <div className="option-card" data-on={options.diffuser || undefined}>
                    <label className="option-head">
                      <span><span className="option-title">ถ้วยกระจายแสง</span> <small>ครอบวงไฟ ลดจุดแสงจ้า พิมพ์ด้วยเส้นขาว</small></span>
                      <input type="checkbox" role="switch" className="switch" checked={options.diffuser} onChange={(e) => set('diffuser', e.target.checked)} />
                    </label>
                  </div>
                </details>
              </>
            )}
          </section>

          <section className="lbx-step" aria-labelledby="lp-4">
            <h2 id="lp-4"><span>4</span> ส่งออกไฟล์</h2>
            <button type="button" className="btn btn-primary btn-block" disabled={busy || parts.length === 0} onClick={() => download('3mf')}>
              <Icon name="download" size={16} /> 3MF หลายสี (เปิดใน Bambu/Orca) <span className="cost">{EXPORT_COST['3mf']} เครดิต</span>
            </button>
            <button type="button" className="btn btn-ghost btn-block" disabled={busy || parts.length === 0} onClick={() => download('zip')}>
              ZIP แยกชิ้น + วิธีพิมพ์และประกอบ <span className="cost">{EXPORT_COST.zip} เครดิต</span>
            </button>
            <button type="button" className="btn btn-ghost btn-block" disabled={busy || parts.length === 0} onClick={() => download('stl')}>
              STL รวมชิ้นเดียว <span className="cost">{EXPORT_COST.stl} เครดิต</span>
            </button>
            <p className="note">โคมพิมพ์ด้วยเส้นขาวหรือโปร่งแสง ผนัง 2 เส้น เติม 10% แบบ lightning ฐานใช้สีเข้มให้แสงไม่รั่ว</p>
            {message && <p className={`form-${message.tone === 'ok' ? 'ok' : 'error'}`} role="status">{message.text}</p>}
          </section>
        </div>

        <div className="gen-view lbx-view">
          <Viewer parts={view} colors={tints} explodeMM={0} night={night} frameKey={`${deferred.style}|${Math.round(deferred.height / 40)}|${Math.round(deferred.width / 40)}`} className="sheet-viewer" label="ตัวอย่างโคมไฟ 3 มิติ" />
          <p className="gen-tag" role="status">
            {model && parts.length
              ? `${(model.width / 10).toFixed(1)} × ${(model.height / 10).toFixed(1)} ซม. · ${parts.filter((p) => p.material !== 'led').length} ชิ้น`
              : options.style === 'upload' ? (typeof uploaded === 'string' ? uploaded : 'เลือกไฟล์ STL หรือ OBJ เพื่อเริ่ม') : 'กำลังสร้าง'}
            {busy && ' · กำลังคำนวณ'}
          </p>
          <div className="lbx-tools">
            <button type="button" className="tool" aria-pressed={night} onClick={() => setNight(!night)}>
              <Icon name={night ? 'moon' : 'sun'} size={16} /> {night ? 'เปิดไฟ' : 'ปิดไฟ'}
            </button>
            <label className="tool">
              <Icon name="explode" size={16} /> แยกชิ้น
              <input type="range" min={0} max={60} step={1} value={explode} onChange={(e) => setExplode(Number(e.target.value))} aria-label="ระยะแยกชิ้น" />
            </label>
          </div>
          {model?.warning && <p className="ed-warn lbx-warn" role="status">{model.warning}</p>}
        </div>
      </div>
    </div>
  )
}
