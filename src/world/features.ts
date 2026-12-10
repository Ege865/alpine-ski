/**
 * Built terrain features: snowpark table-top kickers, roller (whoop) sections and natural cliff
 * drops. Each feature is an analytic height offset ("bump") added on top of the heightfield, so
 * physics, camera, NPCs and effects see exactly the same surface that is rendered, and lips and
 * cliff edges stay sharp (the 2 m heightfield could never hold a kicker lip).
 *
 * Coordinates: every feature has an origin, a downhill axis d = (dx, dz) and a lateral axis
 * a = (−dz, dx); s runs along d, t along a.
 */
import { PISTES } from './layout'
import { resample } from './worldgen'

export type FeatureKind = 'kicker' | 'roller' | 'drop'

export interface FeatureBase {
  id: string
  kind: FeatureKind
  name: string
  x: number
  z: number
  dx: number
  dz: number
  /** mesh / bump extent in feature space */
  s0: number
  s1: number
  t0: number
  t1: number
  minX: number
  maxX: number
  minZ: number
  maxZ: number
}

export interface Kicker extends FeatureBase {
  kind: 'kicker'
  size: 'S' | 'M' | 'L' | 'XL'
  H: number // lip height above the slope (m)
  theta: number // lip angle relative to the slope (rad)
  R: number // transition radius
  Lr: number // ramp length
  Lt: number // table length
  lam: number // landing angle relative to the slope (rad)
  W: number // width of the take-off
}

export interface Roller extends FeatureBase {
  kind: 'roller'
  A: number
  wave: number
  count: number
  W: number
}

export interface Drop extends FeatureBase {
  kind: 'drop'
  H: number // nominal cliff height (m)
  L: number // ledge length from the back to the edge
  W: number
  hB: number // ledge back height
  tanA: number // ledge top slope
  slopeDeg: number // landing slope
  seed: number
}

export type Feature = Kicker | Roller | Drop

const KICKER_SIZES = {
  S: { H: 1.1, theta: 20, Lt: 3.5, lam: 16, W: 6 },
  M: { H: 1.6, theta: 24, Lt: 6, lam: 17, W: 7 },
  L: { H: 2.2, theta: 27, Lt: 9, lam: 18, W: 8 },
  XL: { H: 3.0, theta: 30, Lt: 13, lam: 19, W: 9 },
} as const
const RAD = Math.PI / 180
const KNUCKLE = 1.6 // knuckle rounding length (m)
const SIDE_TAN = Math.tan(35 * RAD) // kicker / table side walls
const DROP_FRONT_TAN = Math.tan(72 * RAD)
const DROP_SIDE_TAN = Math.tan(60 * RAD)
const DROP_TOP_TAN = Math.tan(9 * RAD)

/** park layout: a kicker line down the right half of 'Çam Yolu' – the widest run, on a steady
 *  12–20° pitch (a park needs a moderate, even slope; the left half stays free for cruising) */
export const PARK_PISTE = 1
export const PARK_PISTE_NAME = 'Çam Yolu'
const PARK: { s: number; size: keyof typeof KICKER_SIZES; t: number }[] = [
  { s: 105, size: 'S', t: -9 },
  { s: 215, size: 'M', t: -10 },
  { s: 325, size: 'L', t: -10 },
  { s: 440, size: 'XL', t: -10 },
]
const ROLLER_PISTE = 8
const ROLLERS = [{ s: 385, count: 4, wave: 9, A: 0.95 }]

const DROPS: { name: string; x: number; z: number; H: number }[] = [
  { name: 'Başlangıç Taşı', x: -74, z: 196, H: 2.5 },
  { name: 'Panorama Kayası', x: 130, z: 422, H: 3.5 },
  { name: 'Kuzey Saçağı', x: -397, z: -730, H: 4.5 },
  { name: 'Zirve Bandı', x: -167, z: -1315, H: 6 },
  { name: 'Şeytan Basamağı', x: 145, z: -1104, H: 7 },
  { name: 'Doğu Uçurumu', x: 1177, z: -473, H: 8 },
]

type HeightFn = (x: number, z: number) => number

// ------------------------------------------------------------------------------------- helpers
function hash1(i: number, seed: number) {
  let h = Math.imul(i | 0, 374761393) + Math.imul(seed | 0, 668265263)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  h ^= h >>> 16
  return (h >>> 0) / 4294967296
}
/** smooth 1D value noise in [-1, 1] */
function noise1(x: number, seed: number) {
  const i = Math.floor(x), f = x - i
  const u = f * f * (3 - 2 * f)
  return (hash1(i, seed) * (1 - u) + hash1(i + 1, seed) * u) * 2 - 1
}
function smoothMax0(a: number, k: number) {
  // C1 polynomial max(a, 0): exact outside |a| < k
  const h = Math.max(k - Math.abs(a), 0) / k
  return Math.max(a, 0) + (h * h * k) / 4
}
function sstep(e0: number, e1: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)))
  return t * t * (3 - 2 * t)
}

function finishBounds(f: FeatureBase) {
  const ax = -f.dz, az = f.dx
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity
  for (const s of [f.s0, f.s1])
    for (const t of [f.t0, f.t1]) {
      const x = f.x + f.dx * s + ax * t, z = f.z + f.dz * s + az * t
      minX = Math.min(minX, x); maxX = Math.max(maxX, x)
      minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z)
    }
  f.minX = minX; f.maxX = maxX; f.minZ = minZ; f.maxZ = maxZ
}

/** point and unit tangent on a piste centreline at arc length s */
function pisteFrame(pisteId: number, s: number) {
  const p = PISTES.find((q) => q.id === pisteId)!
  const pts = resample(p.points, 2)
  let acc = 0
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, z0] = pts[i], [x1, z1] = pts[i + 1]
    const l = Math.hypot(x1 - x0, z1 - z0)
    if (acc + l >= s || i === pts.length - 2) {
      const k = Math.min(1, (s - acc) / l)
      // tangent over a longer window so a kicker is not skewed by a local wiggle
      const j0 = Math.max(0, i - 4), j1 = Math.min(pts.length - 1, i + 5)
      const tx = pts[j1][0] - pts[j0][0], tz = pts[j1][1] - pts[j0][1]
      const tl = Math.hypot(tx, tz)
      return { x: x0 + (x1 - x0) * k, z: z0 + (z1 - z0) * k, dx: tx / tl, dz: tz / tl, width: p.width }
    }
    acc += l
  }
  throw new Error('piste too short')
}

// --------------------------------------------------------------------------------- the profiles
export function kickerOffset(k: Kicker, s: number): number {
  if (s <= 0) return 0
  if (s < k.Lr) return k.R - Math.sqrt(k.R * k.R - s * s)
  let u = s - k.Lr
  if (u < k.Lt) return k.H
  u -= k.Lt
  const tl = Math.tan(k.lam)
  // knuckle: parabolic rounding into the straight landing, then a soft run-out
  const line = u < KNUCKLE ? k.H - (tl * u * u) / (2 * KNUCKLE) : k.H - tl * (u - KNUCKLE / 2)
  return smoothMax0(line, 0.9)
}

function kickerBump(k: Kicker, s: number, t: number) {
  if (s <= 0 || s >= k.s1) return 0
  const off = kickerOffset(k, s)
  const side = (Math.abs(t) - k.W / 2) * SIDE_TAN
  return Math.max(0, off - Math.max(0, side))
}

function rollerBump(r: Roller, s: number, t: number) {
  if (s <= 0 || s >= r.wave * r.count) return 0
  const fade = sstep(r.W / 2, r.W / 2 - 5, Math.abs(t))
  return r.A * 0.5 * (1 - Math.cos((2 * Math.PI * s) / r.wave)) * fade
}

/** top of the drop ledge (before clamping against the terrain) */
function dropTop(d: Drop, s: number, t: number) {
  let top = d.hB - (s + d.L) * d.tanA
  top += 0.05 * noise1(t * 0.35 + s * 0.12, d.seed + 3) // wind-packed unevenness
  const edge = 0.35 * noise1(t * 0.45, d.seed) - 0.35 // ragged cliff line
  const fs = s - edge
  if (fs > 0) top -= fs * DROP_FRONT_TAN * (1 + 0.25 * noise1(t * 1.3 + fs, d.seed + 1))
  const ts = Math.abs(t) - (d.W / 2 + 0.7 * noise1(s * 0.35, d.seed + (t > 0 ? 5 : 7)))
  if (ts > 0) top -= ts * DROP_SIDE_TAN
  return top
}

// --------------------------------------------------------------------------------- feature set
export class FeatureSet {
  readonly list: Feature[] = []
  readonly kickers: Kicker[] = []
  readonly drops: Drop[] = []
  readonly rollers: Roller[] = []
  private raw: HeightFn

  constructor(rawHeight: HeightFn) {
    this.raw = rawHeight

    // ---- snowpark kickers
    PARK.forEach((p, i) => {
      const c = KICKER_SIZES[p.size]
      const fr = pisteFrame(PARK_PISTE, p.s)
      const theta = c.theta * RAD
      const R = c.H / (1 - Math.cos(theta))
      const Lr = R * Math.sin(theta)
      const lam = c.lam * RAD
      const len = Lr + c.Lt + c.H / Math.tan(lam) + KNUCKLE + 3
      const half = c.W / 2 + c.H / SIDE_TAN + 0.8
      const k: Kicker = {
        id: `kicker-${i}`, kind: 'kicker', name: `Snowpark ${p.size}`, size: p.size,
        x: fr.x - fr.dz * p.t - fr.dx * Lr, z: fr.z + fr.dx * p.t - fr.dz * Lr, dx: fr.dx, dz: fr.dz,
        H: c.H, theta, R, Lr, Lt: c.Lt, lam, W: c.W,
        s0: -1, s1: len, t0: -half, t1: half, minX: 0, maxX: 0, minZ: 0, maxZ: 0,
      }
      finishBounds(k)
      this.kickers.push(k)
      this.list.push(k)
    })

    // ---- rollers across the whole piste
    ROLLERS.forEach((r, i) => {
      const fr = pisteFrame(ROLLER_PISTE, r.s)
      const W = fr.width - 2
      const f: Roller = {
        id: `roller-${i}`, kind: 'roller', name: 'Dalgalar', x: fr.x, z: fr.z, dx: fr.dx, dz: fr.dz,
        A: r.A, wave: r.wave, count: r.count, W,
        s0: -0.5, s1: r.wave * r.count + 0.5, t0: -W / 2 - 0.5, t1: W / 2 + 0.5, minX: 0, maxX: 0, minZ: 0, maxZ: 0,
      }
      finishBounds(f)
      this.rollers.push(f)
      this.list.push(f)
    })

    // ---- natural cliff drops on steep open slopes
    DROPS.forEach((dd, i) => {
      // fall line averaged over the site
      let gx = 0, gz = 0
      for (let a = -8; a <= 8; a += 4)
        for (let b = -8; b <= 8; b += 4) {
          const x = dd.x + a, z = dd.z + b
          gx += this.raw(x + 2, z) - this.raw(x - 2, z)
          gz += this.raw(x, z + 2) - this.raw(x, z - 2)
        }
      const gl = Math.hypot(gx, gz)
      const dx = -gx / gl, dz = -gz / gl
      // slope along the fall line below the edge (landing)
      const slope = (this.raw(dd.x, dd.z) - this.raw(dd.x + dx * 16, dd.z + dz * 16)) / 16
      const tanB = Math.max(Math.tan(24 * RAD), slope)
      // the ledge top passes exactly H above the terrain at the edge and runs back up the slope
      // at a gentle angle until it meets the terrain
      const hE = this.raw(dd.x, dd.z) + dd.H
      let L = 2
      while (L < 40 && hE + L * DROP_TOP_TAN > this.raw(dd.x - dx * L, dd.z - dz * L)) L += 0.5
      const hB = hE + L * DROP_TOP_TAN
      const W = 9 + dd.H * 0.6
      const half = W / 2 + 1.2 + (dd.H * 1.6) / DROP_SIDE_TAN
      const d: Drop = {
        id: `drop-${i}`, kind: 'drop', name: dd.name, x: dd.x, z: dd.z, dx, dz,
        H: dd.H, L, W, hB, tanA: DROP_TOP_TAN, slopeDeg: Math.atan(tanB) / RAD, seed: 101 + i * 17,
        s0: -L - 3, s1: 1.5 + (dd.H * 1.8) / DROP_FRONT_TAN, t0: -half, t1: half, minX: 0, maxX: 0, minZ: 0, maxZ: 0,
      }
      finishBounds(d)
      this.drops.push(d)
      this.list.push(d)
    })
  }

  /** feature-space coordinates */
  local(f: FeatureBase, x: number, z: number) {
    const rx = x - f.x, rz = z - f.z
    return { s: rx * f.dx + rz * f.dz, t: -rx * f.dz + rz * f.dx }
  }

  bumpOf(f: Feature, x: number, z: number): number {
    if (x < f.minX || x > f.maxX || z < f.minZ || z > f.maxZ) return 0
    const rx = x - f.x, rz = z - f.z
    const s = rx * f.dx + rz * f.dz
    const t = -rx * f.dz + rz * f.dx
    if (s < f.s0 || s > f.s1 || t < f.t0 || t > f.t1) return 0
    if (f.kind === 'kicker') return kickerBump(f, s, t)
    if (f.kind === 'roller') return rollerBump(f, s, t)
    return Math.max(0, dropTop(f, s, t) - this.raw(x, z))
  }

  /** total height added by features at (x, z) */
  bump(x: number, z: number): number {
    let b = 0
    const L = this.list
    for (let i = 0; i < L.length; i++) {
      const f = L[i]
      if (x < f.minX || x > f.maxX || z < f.minZ || z > f.maxZ) continue
      b += this.bumpOf(f, x, z)
    }
    return b
  }

  /** is (x, z) inside any feature's footprint (plus margin, and a drop's landing zone) */
  occupied(x: number, z: number, margin: number): boolean {
    for (const f of this.list) {
      const { s, t } = this.local(f, x, z)
      const s1 = f.kind === 'drop' ? f.s1 + 32 : f.s1
      if (s > f.s0 - margin && s < s1 + margin && t > f.t0 - margin && t < f.t1 + margin) return true
    }
    return false
  }

  /** world position of a feature-space point */
  toWorld(f: FeatureBase, s: number, t: number): [number, number] {
    return [f.x + f.dx * s - f.dz * t, f.z + f.dz * s + f.dx * t]
  }
}
