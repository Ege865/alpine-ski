/**
 * Procedurally generated, tileable PBR textures (albedo / normal / roughness).
 * Generated once at load time – no external image files are needed.
 */
import * as THREE from 'three'
import { hash2 } from './noise'

// ---------------------------------------------------------------------------------------------
// tileable value noise

function vnoise(x: number, y: number, period: number, seed: number): number {
  const xi = Math.floor(x), yi = Math.floor(y)
  const fx = x - xi, fy = y - yi
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy)
  const p = (v: number) => ((v % period) + period) % period
  const a = hash2(p(xi), p(yi), seed), b = hash2(p(xi + 1), p(yi), seed)
  const c = hash2(p(xi), p(yi + 1), seed), d = hash2(p(xi + 1), p(yi + 1), seed)
  return (a * (1 - ux) + b * ux) * (1 - uy) + (c * (1 - ux) + d * ux) * uy
}

/** fbm in [0,1], tileable over the unit square. */
export function tfbm(u: number, v: number, basePeriod: number, octaves: number, seed: number, gain = 0.5): number {
  let s = 0, a = 1, n = 0, per = basePeriod
  for (let o = 0; o < octaves; o++) {
    s += a * vnoise(u * per, v * per, per, seed + o * 17)
    n += a
    a *= gain
    per *= 2
  }
  return s / n
}

type HeightFn = (u: number, v: number) => number

function heightToNormal(size: number, h: Float32Array, strength: number): Uint8Array {
  const out = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const xl = (x - 1 + size) % size, xr = (x + 1) % size
      const yu = (y - 1 + size) % size, yd = (y + 1) % size
      const dx = (h[y * size + xr] - h[y * size + xl]) * strength
      const dy = (h[yd * size + x] - h[yu * size + x]) * strength
      const nx = -dx, ny = -dy, nz = 1
      const l = Math.hypot(nx, ny, nz)
      const o = (y * size + x) * 4
      out[o] = (nx / l * 0.5 + 0.5) * 255
      out[o + 1] = (ny / l * 0.5 + 0.5) * 255
      out[o + 2] = (nz / l * 0.5 + 0.5) * 255
      out[o + 3] = 255
    }
  return out
}

function dataTex(data: Uint8Array, size: number, srgb: boolean, repeat = 1): THREE.DataTexture {
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.magFilter = THREE.LinearFilter
  t.minFilter = THREE.LinearMipmapLinearFilter
  t.generateMipmaps = true
  t.anisotropy = 8
  t.repeat.set(repeat, repeat)
  if (srgb) t.colorSpace = THREE.SRGBColorSpace
  t.needsUpdate = true
  return t
}

export interface PBRSet {
  map: THREE.Texture
  normalMap: THREE.Texture
  roughnessMap?: THREE.Texture
}

/** Build albedo + normal (+ roughness) from a height and a colour function. */
function buildSet(
  size: number,
  height: HeightFn,
  color: (u: number, v: number, h: number) => [number, number, number],
  normalStrength: number,
  rough?: (u: number, v: number, h: number) => number,
): PBRSet {
  const h = new Float32Array(size * size)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) h[y * size + x] = height(x / size, y / size)
  const albedo = new Uint8Array(size * size * 4)
  const rmap = rough ? new Uint8Array(size * size * 4) : null
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = y * size + x
      const c = color(x / size, y / size, h[i])
      albedo[i * 4] = Math.max(0, Math.min(255, c[0] * 255))
      albedo[i * 4 + 1] = Math.max(0, Math.min(255, c[1] * 255))
      albedo[i * 4 + 2] = Math.max(0, Math.min(255, c[2] * 255))
      albedo[i * 4 + 3] = 255
      if (rmap && rough) {
        const r = Math.max(0, Math.min(1, rough(x / size, y / size, h[i]))) * 255
        rmap[i * 4] = r; rmap[i * 4 + 1] = r; rmap[i * 4 + 2] = r; rmap[i * 4 + 3] = 255
      }
    }
  return {
    map: dataTex(albedo, size, true),
    normalMap: dataTex(heightToNormal(size, h, normalStrength), size, false),
    roughnessMap: rmap ? dataTex(rmap, size, false) : undefined,
  }
}

// ---------------------------------------------------------------------------------------------
// specific materials

/** Snow micro-relief: wind ripples + crystals, used as detail normal on terrain. */
export function makeSnowDetailNormal(): THREE.DataTexture {
  const size = 512
  const h = new Float32Array(size * size)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size
      const warp = tfbm(u, v, 4, 3, 91) * 0.6
      const ripple = Math.sin((v + warp * 0.35) * Math.PI * 2 * 18) * 0.25
      h[y * size + x] = tfbm(u, v, 8, 5, 77) * 1.0 + ripple * tfbm(u, v, 3, 2, 5) + tfbm(u, v, 64, 2, 3) * 0.25
    }
  return dataTex(heightToNormal(size, h, 6), size, false)
}

export function makeWoodPlanks(tone: [number, number, number], seed: number, vertical = false): PBRSet {
  const boards = 8
  return buildSet(
    512,
    (u, v) => {
      const a = vertical ? u : v
      const b = vertical ? v : u
      const board = Math.floor(a * boards)
      const f = a * boards - board
      const groove = Math.min(1, Math.min(f, 1 - f) * 22)
      const grain = tfbm(b * 1 + board * 0.13, a * 8, 2, 4, seed + board) * 0.6
      return groove * 0.7 + grain * 0.3
    },
    (u, v, h) => {
      const a = vertical ? u : v
      const b = vertical ? v : u
      const board = Math.floor(a * boards)
      const shade = 0.75 + hash2(board, seed, 3) * 0.35
      const streak = 0.85 + 0.3 * tfbm(b, a * 16, 1, 5, seed + 9 + board)
      const g = shade * streak * (0.55 + 0.45 * h)
      return [tone[0] * g, tone[1] * g, tone[2] * g]
    },
    5,
    (_u, _v, h) => 0.75 + (1 - h) * 0.2,
  )
}

export function makeStoneWall(seed = 3): PBRSet {
  return buildSet(
    512,
    (u, v) => {
      // irregular stone courses
      const rows = 7
      const r = Math.floor(v * rows)
      const fv = v * rows - r
      const off = hash2(r, seed, 1) * 3
      const cols = 4 + Math.floor(hash2(r, seed, 2) * 2)
      const fu = (u * cols + off) % 1
      const edge = Math.min(fv, 1 - fv, fu * 0.8, (1 - fu) * 0.8)
      const mortar = Math.min(1, edge * 9)
      return mortar * (0.7 + 0.3 * tfbm(u, v, 8, 4, seed))
    },
    (u, v, h) => {
      const rows = 7
      const r = Math.floor(v * rows)
      const cols = 5
      const c = Math.floor(u * cols + hash2(r, seed, 1) * 3)
      const t = 0.75 + hash2(c, r, seed) * 0.4
      const base: [number, number, number] = h < 0.3 ? [0.55, 0.53, 0.5] : [0.48 * t, 0.46 * t, 0.43 * t]
      const n = 0.8 + 0.3 * tfbm(u, v, 16, 3, seed + 4)
      return [base[0] * n, base[1] * n, base[2] * n]
    },
    7,
    () => 0.9,
  )
}

export function makePlaster(tint: [number, number, number], seed = 5): PBRSet {
  return buildSet(
    256,
    (u, v) => tfbm(u, v, 16, 4, seed) * 0.5 + tfbm(u, v, 64, 2, seed + 1) * 0.5,
    (u, v, h) => {
      const g = 0.9 + h * 0.12 - tfbm(u, v, 2, 3, seed + 7) * 0.08
      return [tint[0] * g, tint[1] * g, tint[2] * g]
    },
    2.5,
    () => 0.92,
  )
}

/** Wooden shingle / slate roof. Snow is added by geometry on top. */
export function makeRoof(tone: [number, number, number], seed = 8): PBRSet {
  return buildSet(
    512,
    (u, v) => {
      const rows = 16
      const r = Math.floor(v * rows)
      const fv = v * rows - r
      const fu = (u * 10 + (r % 2) * 0.5) % 1
      const gap = Math.min(1, Math.min(fu, 1 - fu) * 16)
      return (1 - fv) * 0.6 * gap + 0.2 * tfbm(u, v, 16, 3, seed)
    },
    (u, v, h) => {
      const r = Math.floor(v * 16)
      const c = Math.floor(u * 10 + (r % 2) * 0.5)
      const t = 0.7 + hash2(c, r, seed) * 0.5
      const g = t * (0.5 + h * 0.7)
      return [tone[0] * g, tone[1] * g, tone[2] * g]
    },
    6,
    () => 0.85,
  )
}

export function makeBark(): PBRSet {
  return buildSet(
    256,
    (u, v) => tfbm(u * 1, v * 0.25, 8, 4, 41) * 0.7 + Math.abs(Math.sin(u * Math.PI * 12 + tfbm(u, v, 4, 2, 2) * 4)) * 0.3,
    (_u, _v, h) => [0.22 * (0.6 + h * 0.6), 0.16 * (0.6 + h * 0.6), 0.12 * (0.6 + h * 0.6)],
    6,
    () => 0.95,
  )
}

export function makeRock(): PBRSet {
  return buildSet(
    512,
    (u, v) => tfbm(u, v, 4, 6, 55) * 0.7 + tfbm(u, v * 3, 3, 3, 56) * 0.3,
    (u, v, h) => {
      const strata = 0.9 + 0.15 * Math.sin(v * Math.PI * 2 * 9 + tfbm(u, v, 4, 3, 2) * 6)
      const g = (0.34 + h * 0.3) * strata
      const warm = tfbm(u, v, 2, 3, 77)
      return [g * (1 + warm * 0.12), g * (0.97 + warm * 0.05), g * 0.93]
    },
    9,
    (_u, _v, h) => 0.75 + (1 - h) * 0.2,
  )
}

/** Fabric with fine weave + quilted seams for clothing. */
export function makeFabric(seed = 12, quilt = 0): PBRSet {
  return buildSet(
    256,
    (u, v) => {
      const weave = (Math.sin(u * Math.PI * 2 * 64) * Math.sin(v * Math.PI * 2 * 64)) * 0.08
      let q = 0
      if (quilt > 0) {
        const fv = (v * quilt) % 1
        q = Math.sin(fv * Math.PI) * 0.8
      }
      return 0.5 + weave + q + tfbm(u, v, 8, 2, seed) * 0.1
    },
    () => [1, 1, 1],
    quilt > 0 ? 3 : 1.5,
    () => 0.8,
  )
}

/** Spruce branch card: alpha masked needles with a snow load on top. */
export function makeBranchTexture(): THREE.CanvasTexture {
  const W = 512, H = 256
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const g = c.getContext('2d')!
  g.clearRect(0, 0, W, H)
  let seed = 1234
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  // twig layout: a main twig from left (trunk side) to right (tip), side shoots
  const drawShoot = (x0: number, y0: number, x1: number, y1: number, width: number, needleLen: number) => {
    const len = Math.hypot(x1 - x0, y1 - y0)
    const steps = Math.floor(len / 2)
    const ang = Math.atan2(y1 - y0, x1 - x0)
    for (let s = 0; s < steps; s++) {
      const t = s / steps
      const x = x0 + (x1 - x0) * t
      const y = y0 + (y1 - y0) * t + Math.sin(t * 3) * 2
      const taper = 1 - t * 0.65
      for (let k = 0; k < 2; k++) {
        const side = k === 0 ? 1 : -1
        const a = ang + side * (0.9 + rnd() * 0.5)
        const L = needleLen * taper * (0.7 + rnd() * 0.5)
        const sh = 0.55 + rnd() * 0.45
        g.strokeStyle = `rgb(${Math.round(22 * sh + 8)},${Math.round(52 * sh + 14)},${Math.round(30 * sh + 10)})`
        g.lineWidth = 1.6
        g.beginPath()
        g.moveTo(x, y)
        g.lineTo(x + Math.cos(a) * L, y + Math.sin(a) * L)
        g.stroke()
      }
    }
    g.strokeStyle = '#3b2a1c'
    g.lineWidth = width
    g.beginPath()
    g.moveTo(x0, y0)
    g.lineTo(x1, y1)
    g.stroke()
  }
  const mid = H * 0.55
  for (let i = 0; i < 9; i++) {
    const t = 0.08 + i * 0.1
    const x = W * t
    const len = (1 - t) * 150 + 30
    drawShoot(x, mid, x + len * 0.85, mid - len * 0.45 - rnd() * 20, 2, 16)
    drawShoot(x, mid, x + len * 0.85, mid + len * 0.35 + rnd() * 20, 2, 16)
  }
  drawShoot(4, mid, W - 8, mid - 6, 4, 20)
  // snow load: soft white blobs along the upper side of shoots
  const img = g.getImageData(0, 0, W, H)
  const d = img.data
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 4
      if (d[o + 3] < 10) continue
      // is there foliage just above? if not, this is the top surface – put snow
      let above = 0
      for (let k = 2; k < 14; k += 3) {
        const yy = y - k
        if (yy >= 0 && d[(yy * W + x) * 4 + 3] > 10) above++
      }
      const n = tfbm(x / W, y / H, 8, 3, 9)
      const snowAmt = (above <= 1 ? 0.95 : above === 2 ? 0.5 : 0.08) * (0.55 + n * 0.7) * (y < mid + 30 ? 1 : 0.4)
      if (snowAmt > 0.35) {
        const s = Math.min(1, snowAmt)
        d[o] = d[o] * (1 - s) + 236 * s
        d[o + 1] = d[o + 1] * (1 - s) + 242 * s
        d[o + 2] = d[o + 2] * (1 - s) + 250 * s
      }
    }
  g.putImageData(img, 0, 0)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  return t
}

/** Groove-shaped strip used for ski tracks (light edges, shaded trough). */
export function makeTrackTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = 64
  c.height = 64
  const g = c.getContext('2d')!
  const grad = g.createLinearGradient(0, 0, 64, 0)
  grad.addColorStop(0, 'rgba(255,255,255,0)')
  grad.addColorStop(0.12, 'rgba(250,252,255,0.9)')
  grad.addColorStop(0.3, 'rgba(170,185,205,1)')
  grad.addColorStop(0.5, 'rgba(150,168,192,1)')
  grad.addColorStop(0.7, 'rgba(185,198,214,1)')
  grad.addColorStop(0.88, 'rgba(255,255,255,0.9)')
  grad.addColorStop(1, 'rgba(255,255,255,0)')
  g.fillStyle = grad
  g.fillRect(0, 0, 64, 64)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.wrapT = THREE.RepeatWrapping
  return t
}

/** Simple text/graphics canvas texture helper for signs and boards. */
export function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  draw(c.getContext('2d')!)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  return t
}
