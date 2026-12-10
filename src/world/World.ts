/**
 * Runtime world: owns the generated data and answers spatial queries (height, normal, piste,
 * surface type, colliders). Shared by physics, camera, rendering and UI.
 */
import * as THREE from 'three'
import { GRID_N, GRID_RES, WORLD_HALF, PISTES, type PisteDef, PLAY_LIMIT } from './layout'
import { SURF_N, SURF_RES, type WorldData, TREE_STRIDE, ROCK_STRIDE } from './worldgen'
import { FeatureSet } from './features'

export interface CircleCollider {
  kind: 'circle'
  x: number
  z: number
  r: number
  top: number // collider is ignored when the skier flies above this height
  hard: boolean // trees/towers: true, bushes: false
}
export interface BoxCollider {
  kind: 'box'
  x: number
  z: number
  hx: number
  hz: number
  rot: number
  top: number
  /** safety net: catches the skier (absorbs the normal speed) instead of bouncing them off */
  net?: boolean
}
export type Collider = CircleCollider | BoxCollider

const CELL = 16
const CELLS = Math.ceil((WORLD_HALF * 2) / CELL)

export class World {
  readonly heights: Float32Array
  readonly surface: Uint8Array
  readonly pisteGrid: Uint8Array
  readonly trees: Float32Array
  readonly rocks: Float32Array
  readonly far: Float32Array
  readonly surfaceTexture: THREE.DataTexture
  /** kickers, rollers and cliff drops layered on top of the heightfield */
  readonly features: FeatureSet
  private grid: Collider[][] = []
  private pisteById = new Map<number, PisteDef>()

  constructor(d: WorldData) {
    this.heights = d.heights
    this.surface = d.surface
    this.pisteGrid = d.pisteId
    this.far = d.far
    for (const p of PISTES) this.pisteById.set(p.id, p)
    this.features = new FeatureSet((x, z) => this.heightRaw(x, z))
    // clear trees and rocks off the features and the drop landings
    this.trees = filterOut(d.trees, TREE_STRIDE, (x, z) => this.features.occupied(x, z, 3))
    this.rocks = filterOut(d.rocks, ROCK_STRIDE, (x, z) => this.features.occupied(x, z, 2))

    const tex = new THREE.DataTexture(this.surface, SURF_N, SURF_N, THREE.RGBAFormat, THREE.UnsignedByteType)
    tex.magFilter = THREE.LinearFilter
    tex.minFilter = THREE.LinearMipmapLinearFilter
    tex.generateMipmaps = true
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping
    tex.needsUpdate = true
    this.surfaceTexture = tex

    for (let i = 0; i < CELLS * CELLS; i++) this.grid.push([])
    // trees: trunk + inner branches are solid
    for (let t = 0; t < this.trees.length; t += TREE_STRIDE) {
      const hs = this.trees[t + 3]
      const ws = this.trees[t + 4]
      this.addCollider({ kind: 'circle', x: this.trees[t], z: this.trees[t + 2], r: 0.35 + 0.4 * ws, top: this.trees[t + 1] + 9 * hs, hard: true })
    }
    for (let r = 0; r < this.rocks.length; r += ROCK_STRIDE) {
      const s = this.rocks[r + 3]
      this.addCollider({ kind: 'circle', x: this.rocks[r], z: this.rocks[r + 2], r: s * 0.75, top: this.rocks[r + 1] + s * 0.9, hard: true })
    }
  }

  addCollider(c: Collider) {
    const ext = c.kind === 'circle' ? c.r : Math.hypot(c.hx, c.hz)
    const i0 = this.cellIndex(c.x - ext), i1 = this.cellIndex(c.x + ext)
    const j0 = this.cellIndex(c.z - ext), j1 = this.cellIndex(c.z + ext)
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) this.grid[j * CELLS + i].push(c)
  }

  private cellIndex(v: number) {
    return Math.max(0, Math.min(CELLS - 1, Math.floor((v + WORLD_HALF) / CELL)))
  }

  /** Colliders near a point (returns a shared array, do not keep). */
  private queryOut: Collider[] = []
  private stamp = 1
  query(x: number, z: number, r: number): Collider[] {
    const out = this.queryOut
    out.length = 0
    const stamp = ++this.stamp
    const i0 = this.cellIndex(x - r), i1 = this.cellIndex(x + r)
    const j0 = this.cellIndex(z - r), j1 = this.cellIndex(z + r)
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const cell = this.grid[j * CELLS + i]
        for (let k = 0; k < cell.length; k++) {
          const c = cell[k] as Collider & { _s?: number }
          if (c._s !== stamp) {
            c._s = stamp
            out.push(c)
          }
        }
      }
    return out
  }

  /** Height of the walkable surface: terrain (finest LOD triangulation) plus built features. */
  height(x: number, z: number): number {
    return this.heightRaw(x, z) + this.features.bump(x, z)
  }

  /** Terrain only, exactly matching the rendered (finest LOD) triangulation. */
  heightRaw(x: number, z: number): number {
    const N = GRID_N
    const gx = Math.min(N - 1.0001, Math.max(0, (x + WORLD_HALF) / GRID_RES))
    const gz = Math.min(N - 1.0001, Math.max(0, (z + WORLD_HALF) / GRID_RES))
    const i = Math.floor(gx), j = Math.floor(gz)
    const fx = gx - i, fz = gz - j
    const k = j * N + i
    const h = this.heights
    const h00 = h[k], h10 = h[k + 1], h01 = h[k + N], h11 = h[k + N + 1]
    // triangles (00,10,11) and (00,11,01) – diagonal from 00 to 11
    if (fx >= fz) return h00 + fx * (h10 - h00) + fz * (h11 - h10)
    return h00 + fz * (h01 - h00) + fx * (h11 - h01)
  }

  /** Smooth surface normal (terrain: bilinear vertex normals; features: their exact gradient). */
  normal(x: number, z: number, out: THREE.Vector3): THREE.Vector3 {
    const e = GRID_RES
    let dx = (this.smoothRaw(x + e, z) - this.smoothRaw(x - e, z)) / (2 * e)
    let dz = (this.smoothRaw(x, z + e) - this.smoothRaw(x, z - e)) / (2 * e)
    const F = this.features
    if (F.bump(x, z) > 0 || F.bump(x + 0.3, z) > 0 || F.bump(x - 0.3, z) > 0 || F.bump(x, z + 0.3) > 0 || F.bump(x, z - 0.3) > 0) {
      const k = 0.06
      dx += (F.bump(x + k, z) - F.bump(x - k, z)) / (2 * k)
      dz += (F.bump(x, z + k) - F.bump(x, z - k)) / (2 * k)
    }
    return out.set(-dx, 1, -dz).normalize()
  }

  heightSmooth(x: number, z: number): number {
    return this.smoothRaw(x, z) + this.features.bump(x, z)
  }

  private smoothRaw(x: number, z: number): number {
    const N = GRID_N
    const gx = Math.min(N - 1.0001, Math.max(0, (x + WORLD_HALF) / GRID_RES))
    const gz = Math.min(N - 1.0001, Math.max(0, (z + WORLD_HALF) / GRID_RES))
    const i = Math.floor(gx), j = Math.floor(gz)
    const fx = gx - i, fz = gz - j
    const k = j * N + i
    const h = this.heights
    return (h[k] * (1 - fx) + h[k + 1] * fx) * (1 - fz) + (h[k + N] * (1 - fx) + h[k + N + 1] * fx) * fz
  }

  /** Raw grid sample (for LOD mesh building). */
  gridHeight(i: number, j: number): number {
    i = i < 0 ? 0 : i >= GRID_N ? GRID_N - 1 : i
    j = j < 0 ? 0 : j >= GRID_N ? GRID_N - 1 : j
    return this.heights[j * GRID_N + i]
  }

  private surf(x: number, z: number, ch: number): number {
    const si = Math.max(0, Math.min(SURF_N - 1, Math.round((x + WORLD_HALF) / SURF_RES)))
    const sj = Math.max(0, Math.min(SURF_N - 1, Math.round((z + WORLD_HALF) / SURF_RES)))
    return this.surface[(sj * SURF_N + si) * 4 + ch] / 255
  }

  groomed(x: number, z: number): number {
    return this.surf(x, z, 0)
  }

  forest(x: number, z: number): number {
    return this.surf(x, z, 3)
  }

  piste(x: number, z: number): PisteDef | null {
    const si = Math.max(0, Math.min(SURF_N - 1, Math.round((x + WORLD_HALF) / SURF_RES)))
    const sj = Math.max(0, Math.min(SURF_N - 1, Math.round((z + WORLD_HALF) / SURF_RES)))
    const id = this.pisteGrid[sj * SURF_N + si]
    return id ? this.pisteById.get(id) ?? null : null
  }

  inBounds(x: number, z: number) {
    return Math.abs(x) < PLAY_LIMIT && Math.abs(z) < PLAY_LIMIT
  }
}

function filterOut(arr: Float32Array, stride: number, reject: (x: number, z: number) => boolean) {
  const keep: number[] = []
  for (let i = 0; i < arr.length; i += stride) if (!reject(arr[i], arr[i + 2])) for (let k = 0; k < stride; k++) keep.push(arr[i + k])
  return keep.length === arr.length ? arr : new Float32Array(keep)
}

let current: World | null = null
export function setWorld(w: World) {
  current = w
}
export function getWorld(): World {
  if (!current) throw new Error('World not loaded')
  return current
}
export function hasWorld() {
  return current !== null
}
