/**
 * Chunked quadtree LOD terrain. Every node is a 64×64 cell patch; the finest level has 2 m
 * spacing and exactly matches the physics surface. Patches are built on demand with a per-frame
 * budget, cached (LRU) and stitched with skirts.
 */
import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { getWorld } from './World'
import { GRID_RES, WORLD_HALF, WORLD_SIZE } from './layout'
import { acquireTerrainMaterial, releaseTerrainMaterial } from './terrainMaterial'
import { atmosphere } from '../environment/atmosphere'
import { useGame, QUALITY_PRESETS } from '../game/store'
import { focus } from '../game/runtime'

const PATCH = 64
const MAX_LEVEL = 5 // 4096 / 2^5 = 128 m nodes with 2 m spacing

interface NodeEntry {
  key: string
  level: number
  ix: number
  iz: number
  mesh: THREE.Mesh | null
  lastUsed: number
}

let sharedIndex: THREE.BufferAttribute | null = null
function getIndex(): THREE.BufferAttribute {
  if (sharedIndex) return sharedIndex
  const V = PATCH + 1
  const idx: number[] = []
  for (let j = 0; j < PATCH; j++)
    for (let i = 0; i < PATCH; i++) {
      const a = j * V + i, b = a + 1, c = a + V, d = c + 1
      // diagonal a→d matches World.height(); CCW seen from above (+y)
      idx.push(a, d, b, a, c, d)
    }
  // skirts: ring of extra vertices after the grid
  const base = V * V
  const ring: number[] = []
  for (let i = 0; i < V; i++) ring.push(i) // top edge (j=0)
  for (let j = 1; j < V; j++) ring.push(j * V + PATCH) // right edge
  for (let i = PATCH - 1; i >= 0; i--) ring.push(PATCH * V + i) // bottom
  for (let j = PATCH - 1; j >= 1; j--) ring.push(j * V) // left
  for (let k = 0; k < ring.length; k++) {
    const a = ring[k], b = ring[(k + 1) % ring.length]
    const sa = base + k, sb = base + ((k + 1) % ring.length)
    idx.push(a, sa, b, b, sa, sb)
    idx.push(a, b, sa, b, sb, sa) // double sided skirt
  }
  sharedIndex = new THREE.BufferAttribute(new Uint32Array(idx), 1)
  return sharedIndex
}

function skirtRing(): number[] {
  const V = PATCH + 1
  const ring: number[] = []
  for (let i = 0; i < V; i++) ring.push(i)
  for (let j = 1; j < V; j++) ring.push(j * V + PATCH)
  for (let i = PATCH - 1; i >= 0; i--) ring.push(PATCH * V + i)
  for (let j = PATCH - 1; j >= 1; j--) ring.push(j * V)
  return ring
}
const RING = skirtRing()

function buildPatch(level: number, ix: number, iz: number, material: THREE.Material): THREE.Mesh {
  const w = getWorld()
  const size = WORLD_SIZE / (1 << level)
  const step = size / PATCH / GRID_RES // grid samples per vertex
  const V = PATCH + 1
  const count = V * V + RING.length
  const pos = new Float32Array(count * 3)
  const nor = new Float32Array(count * 3)
  const x0 = -WORLD_HALF + ix * size
  const z0 = -WORLD_HALF + iz * size
  const gi0 = Math.round((x0 + WORLD_HALF) / GRID_RES)
  const gj0 = Math.round((z0 + WORLD_HALF) / GRID_RES)
  const cx = x0 + size / 2, cz = z0 + size / 2
  let minY = Infinity, maxY = -Infinity
  for (let j = 0; j < V; j++)
    for (let i = 0; i < V; i++) {
      const gi = gi0 + i * step, gj = gj0 + j * step
      const h = w.gridHeight(gi, gj)
      const k = (j * V + i) * 3
      pos[k] = x0 + i * size / PATCH - cx
      pos[k + 1] = h
      pos[k + 2] = z0 + j * size / PATCH - cz
      // normal from central differences at this LOD's spacing (smooth at distance)
      const e = Math.max(1, step)
      const dx = (w.gridHeight(gi + e, gj) - w.gridHeight(gi - e, gj)) / (2 * e * GRID_RES)
      const dz = (w.gridHeight(gi, gj + e) - w.gridHeight(gi, gj - e)) / (2 * e * GRID_RES)
      const l = Math.hypot(dx, 1, dz)
      nor[k] = -dx / l
      nor[k + 1] = 1 / l
      nor[k + 2] = -dz / l
      if (h < minY) minY = h
      if (h > maxY) maxY = h
    }
  const skirt = 2 + size / 40
  for (let r = 0; r < RING.length; r++) {
    const src = RING[r] * 3
    const k = (V * V + r) * 3
    pos[k] = pos[src]
    pos[k + 1] = pos[src + 1] - skirt
    pos[k + 2] = pos[src + 2]
    nor[k] = nor[src]
    nor[k + 1] = nor[src + 1]
    nor[k + 2] = nor[src + 2]
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3))
  geo.setIndex(getIndex())
  geo.boundingBox = new THREE.Box3(new THREE.Vector3(-size / 2, minY - skirt, -size / 2), new THREE.Vector3(size / 2, maxY, size / 2))
  geo.boundingSphere = new THREE.Sphere()
  geo.boundingBox.getBoundingSphere(geo.boundingSphere)
  const mesh = new THREE.Mesh(geo, material)
  mesh.position.set(cx, 0, cz)
  mesh.receiveShadow = true
  mesh.castShadow = level >= 4
  mesh.matrixAutoUpdate = false
  mesh.updateMatrix()
  return mesh
}

export function Terrain() {
  const world = getWorld()
  const { camera } = useThree()
  const quality = useGame((s) => s.settings.quality)
  const group = useRef<THREE.Group>(null)
  const shared = useMemo(() => acquireTerrainMaterial(world.surfaceTexture), [world])
  const { material, uniforms } = shared
  const cache = useRef(new Map<string, NodeEntry>())
  const frame = useRef(0)
  const weather = useGame((s) => s.weather)

  useEffect(() => () => {
    for (const e of cache.current.values()) e.mesh?.geometry.dispose()
    releaseTerrainMaterial(shared)
  }, [shared])

  useFrame(() => {
    const g = group.current
    if (!g) return
    frame.current++
    uniforms.uSunDir.value.copy(atmosphere.lightDir)
    uniforms.uSunColor.value.copy(atmosphere.sunColor).multiplyScalar(atmosphere.lightIntensity * 0.4)
    const fresh = weather === 'snow' ? 1 : 0
    uniforms.uFreshSnow.value += (fresh - uniforms.uFreshSnow.value) * 0.002
    const hiDist = QUALITY_PRESETS[quality].treeFarDist
    uniforms.uForestFade.value.set(hiDist * 0.62, hiDist * 0.98)

    const detail = QUALITY_PRESETS[quality].terrainDetail
    const cam = camera.position
    const fp = focus.position
    const wantLeaves: NodeEntry[] = []
    let budget = frame.current < 3 ? 400 : 6

    const get = (level: number, ix: number, iz: number) => {
      const key = `${level}:${ix}:${iz}`
      let e = cache.current.get(key)
      if (!e) {
        e = { key, level, ix, iz, mesh: null, lastUsed: 0 }
        cache.current.set(key, e)
      }
      return e
    }
    const ensure = (e: NodeEntry) => {
      // coarse levels (≤ 1024 m nodes, 21 patches in total) are always available, so there is
      // always something to fall back to while finer patches stream in (e.g. after teleporting)
      if (!e.mesh && (budget > 0 || e.level <= 2)) {
        e.mesh = buildPatch(e.level, e.ix, e.iz, material)
        budget--
      }
      return !!e.mesh
    }

    // traverse: returns true if the node (or its replacement) could be displayed
    const visit = (level: number, ix: number, iz: number): boolean => {
      const size = WORLD_SIZE / (1 << level)
      const cx = -WORLD_HALF + (ix + 0.5) * size
      const cz = -WORLD_HALF + (iz + 0.5) * size
      const ch = world.heightSmooth(cx, cz)
      // distance to the node box from the camera, and from the skier (keeps detail under the skier)
      const dxz = Math.max(0, Math.hypot(cx - cam.x, cz - cam.z) - size * 0.71)
      const d = Math.hypot(dxz, Math.max(0, Math.abs(cam.y - ch) - size * 0.25))
      const dp = Math.max(0, Math.hypot(cx - fp.x, cz - fp.z) - size * 0.71)
      const split = level < MAX_LEVEL && (d < size * detail || dp < size * 0.6)
      const self = get(level, ix, iz)
      if (split) {
        const kids: [number, number][] = [[ix * 2, iz * 2], [ix * 2 + 1, iz * 2], [ix * 2, iz * 2 + 1], [ix * 2 + 1, iz * 2 + 1]]
        const before = wantLeaves.length
        let ok = true
        for (const [kx, kz] of kids) ok = visit(level + 1, kx, kz) && ok
        if (ok) return true
        // children not ready: fall back to this node
        wantLeaves.length = before
        if (ensure(self)) {
          wantLeaves.push(self)
          return true
        }
        return false
      }
      if (ensure(self)) {
        wantLeaves.push(self)
        return true
      }
      return false
    }
    visit(0, 0, 0)

    // sync scene graph
    const now = frame.current
    const wanted = new Set<THREE.Object3D>()
    for (const e of wantLeaves) {
      e.lastUsed = now
      wanted.add(e.mesh!)
    }
    for (let i = g.children.length - 1; i >= 0; i--) {
      const c = g.children[i]
      if (!wanted.has(c)) g.remove(c)
    }
    for (const m of wanted) if (m.parent !== g) g.add(m)

    // LRU eviction
    if (now % 120 === 0 && cache.current.size > 420) {
      const entries = [...cache.current.values()].filter((e) => e.mesh && e.lastUsed < now - 300)
      entries.sort((a, b) => a.lastUsed - b.lastUsed)
      for (const e of entries.slice(0, cache.current.size - 360)) {
        e.mesh!.geometry.dispose()
        e.mesh = null
        cache.current.delete(e.key)
      }
    }
  })

  return <group ref={group} />
}
