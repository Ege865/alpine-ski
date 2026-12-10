/**
 * Distant mountain ranges surrounding the resort (26 km square ring, ~51 m grid), sharing the terrain material
 * so lighting, snow and rock read consistently all the way to the horizon.
 */
import { useMemo } from 'react'
import { useFrame } from '@react-three/fiber'
import { atmosphere } from '../environment/atmosphere'
import * as THREE from 'three'
import { getWorld } from './World'
import { FAR_N, FAR_SIZE } from './worldgen'
import { WORLD_HALF } from './layout'
import { createTerrainMaterial } from './terrainMaterial'

export function FarTerrain() {
  const world = getWorld()
  const { mesh, uniforms } = useMemo(() => {
    const N = FAR_N
    const step = FAR_SIZE / (N - 1)
    const pos = new Float32Array(N * N * 3)
    const nor = new Float32Array(N * N * 3)
    const H = world.far
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const k = j * N + i
        pos[k * 3] = -FAR_SIZE / 2 + i * step
        pos[k * 3 + 1] = H[k]
        pos[k * 3 + 2] = -FAR_SIZE / 2 + j * step
        const hl = H[j * N + Math.max(0, i - 1)], hr = H[j * N + Math.min(N - 1, i + 1)]
        const hd = H[Math.max(0, j - 1) * N + i], hu = H[Math.min(N - 1, j + 1) * N + i]
        const dx = (hr - hl) / (2 * step), dz = (hu - hd) / (2 * step)
        const l = Math.hypot(dx, 1, dz)
        nor[k * 3] = -dx / l
        nor[k * 3 + 1] = 1 / l
        nor[k * 3 + 2] = -dz / l
      }
    const idx: number[] = []
    const inner = WORLD_HALF - step * 0.6
    for (let j = 0; j < N - 1; j++)
      for (let i = 0; i < N - 1; i++) {
        const x0 = -FAR_SIZE / 2 + i * step, x1 = x0 + step
        const z0 = -FAR_SIZE / 2 + j * step, z1 = z0 + step
        // skip cells fully covered by the detailed terrain
        if (Math.max(Math.abs(x0), Math.abs(x1)) < inner && Math.max(Math.abs(z0), Math.abs(z1)) < inner) continue
        const a = j * N + i, b = a + 1, c = a + N, d = c + 1
        idx.push(a, d, b, a, c, d)
      }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3))
    g.setIndex(idx)
    g.computeBoundingSphere()
    const { material, uniforms } = createTerrainMaterial(world.surfaceTexture)
    // beyond the resort there is forest only as a tint: fade it in everywhere
    uniforms.uForestFade.value.set(0, 1)
    uniforms.uFar.value = 1
    const m = new THREE.Mesh(g, material)
    m.receiveShadow = false
    m.matrixAutoUpdate = false
    return { mesh: m, uniforms }
  }, [world])
  useFrame(() => {
    uniforms.uSunDir.value.copy(atmosphere.lightDir)
    uniforms.uSunColor.value.copy(atmosphere.sunColor).multiplyScalar(atmosphere.lightIntensity * 0.4)
  })
  return <primitive object={mesh} />
}
