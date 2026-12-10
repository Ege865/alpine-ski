/**
 * Persistent ski tracks: two ribbons (one per ski) written into a ring buffer of quads that
 * follow the terrain. Wider, deeper grooves in powder and smeared tracks when skidding.
 */
import { useEffect, useMemo } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { makeTrackTexture } from '../world/textures'
import { getWorld } from '../world/World'

const CAPACITY = 9000 // quads (shared by both skis)

export interface TrackSource {
  /** world-space ski tail positions + lateral (left) unit vectors; null = no contact */
  points: [THREE.Vector3, THREE.Vector3] | null
  left: THREE.Vector3
  width: number
  depth: number // 0..1 darkness
}

/** imperatively fed by the player */
export const trackFeed: TrackSource = { points: null, left: new THREE.Vector3(1, 0, 0), width: 0.1, depth: 0.5 }
export const trackControl = { clear: false }

export function SkiTracks() {
  const world = getWorld()
  const { geo, mat, state } = useMemo(() => {
    const geo = new THREE.BufferGeometry()
    const pos = new Float32Array(CAPACITY * 4 * 3)
    const uv = new Float32Array(CAPACITY * 4 * 2)
    const col = new Float32Array(CAPACITY * 4 * 4)
    const nor = new Float32Array(CAPACITY * 4 * 3)
    const idx = new Uint32Array(CAPACITY * 6)
    for (let q = 0; q < CAPACITY; q++) {
      const v = q * 4
      idx.set([v, v + 2, v + 1, v + 1, v + 2, v + 3], q * 6)
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage))
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2).setUsage(THREE.DynamicDrawUsage))
    geo.setAttribute('color', new THREE.BufferAttribute(col, 4).setUsage(THREE.DynamicDrawUsage))
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3).setUsage(THREE.DynamicDrawUsage))
    geo.setIndex(new THREE.BufferAttribute(idx, 1))
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6)
    const mat = new THREE.MeshStandardMaterial({
      map: makeTrackTexture(),
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      roughness: 0.9,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -4,
    })
    const state = {
      head: 0,
      count: 0,
      last: [new THREE.Vector3(), new THREE.Vector3()],
      lastL: [new THREE.Vector3(), new THREE.Vector3()],
      lastR: [new THREE.Vector3(), new THREE.Vector3()],
      hasLast: false,
      v: 0,
    }
    return { geo, mat, state }
  }, [])

  useEffect(() => () => {
    geo.dispose()
    mat.map?.dispose()
    mat.dispose()
  }, [geo, mat])

  useFrame(() => {
    if (trackControl.clear) {
      trackControl.clear = false
      state.count = 0
      state.head = 0
      state.hasLast = false
      ;(geo.getAttribute('color').array as Float32Array).fill(0)
      geo.getAttribute('color').needsUpdate = true
      return
    }
    const f = trackFeed
    if (!f.points) {
      state.hasLast = false
      return
    }
    const moved = state.hasLast ? f.points[0].distanceTo(state.last[0]) : 999
    if (moved < 0.35) return
    const pos = geo.getAttribute('position') as THREE.BufferAttribute
    const uv = geo.getAttribute('uv') as THREE.BufferAttribute
    const col = geo.getAttribute('color') as THREE.BufferAttribute
    const nor = geo.getAttribute('normal') as THREE.BufferAttribute
    const n = _n
    const written: number[] = []
    for (let s = 0; s < 2; s++) {
      const p = f.points[s]
      world.normal(p.x, p.z, n)
      const L = _l.copy(p).addScaledVector(f.left, f.width / 2)
      const R = _r.copy(p).addScaledVector(f.left, -f.width / 2)
      L.y = world.height(L.x, L.z) + 0.025
      R.y = world.height(R.x, R.z) + 0.025
      if (state.hasLast && moved < 6) {
        const q = state.head
        const v = q * 4
        const write = (i: number, a: THREE.Vector3, u: number, vv: number) => {
          pos.setXYZ(v + i, a.x, a.y, a.z)
          uv.setXY(v + i, u, vv)
          col.setXYZW(v + i, 1, 1, 1, f.depth)
          nor.setXYZ(v + i, n.x, n.y, n.z)
        }
        const v0 = state.v
        const v1 = state.v + moved / 1.5
        write(0, state.lastL[s], 0, v0)
        write(1, state.lastR[s], 1, v0)
        write(2, L, 0, v1)
        write(3, R, 1, v1)
        written.push(q)
        state.head = (state.head + 1) % CAPACITY
        state.count = Math.min(CAPACITY, state.count + 1)
      }
      state.lastL[s].copy(L)
      state.lastR[s].copy(R)
      state.last[s].copy(p)
    }
    state.v += moved / 1.5
    state.hasLast = true
    if (!written.length) return
    for (const attr of [pos, uv, col, nor]) {
      attr.clearUpdateRanges()
      for (const q of written) attr.addUpdateRange(q * 4 * attr.itemSize, 4 * attr.itemSize)
      attr.needsUpdate = true
    }
  })

  return <mesh geometry={geo} material={mat} frustumCulled={false} receiveShadow renderOrder={1} />
}

const _l = new THREE.Vector3()
const _r = new THREE.Vector3()
const _n = new THREE.Vector3()
