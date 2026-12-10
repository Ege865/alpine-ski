/**
 * Instanced rock outcrops and boulders with snow caps on upward-facing surfaces.
 */
import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { getWorld } from './World'
import { ROCK_STRIDE } from './worldgen'
import { WORLD_HALF } from './layout'
import { makeRock } from './textures'
import { phRocks } from '../assets/polyhaven'
import { mulberry32 } from './noise'
import { useGame, QUALITY_PRESETS } from '../game/store'

const CELL = 256
const CELLS = (WORLD_HALF * 2) / CELL
/** rocks closer than this (plus their size) use the detailed scanned mesh */
const NEAR_DIST = 90
const NEAR_CAP = 512
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0)

function rockGeometry(seed: number, detail = 2) {
  const g = new THREE.IcosahedronGeometry(1, detail)
  const pos = g.getAttribute('position')
  const rnd = mulberry32(seed)
  const bumps = Array.from({ length: 7 }, () => new THREE.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).normalize())
  const p = new THREE.Vector3()
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i)
    let r = 1
    for (const b of bumps) r += Math.max(0, p.dot(b)) ** 3 * 0.35
    // flatten into slabs, faceted look
    r *= 0.85 + 0.15 * Math.sin(p.x * 5.1 + p.y * 3.7) * Math.cos(p.z * 4.3)
    p.multiplyScalar(r)
    p.y *= 0.7
    pos.setXYZ(i, p.x, p.y, p.z)
  }
  g.computeVertexNormals()
  return g
}

export function Rocks() {
  const world = getWorld()
  const { camera } = useThree()
  const quality = useGame((s) => s.settings.quality)
  const group = useRef<THREE.Group>(null)

  const res = useMemo(() => {
    const R = world.rocks
    const count = R.length / ROCK_STRIDE
    const tex = makeRock()
    /** snow settles on the upward-facing parts; scanned rocks are also desaturated towards alpine granite */
    const snowCap = (mat: THREE.MeshStandardMaterial, scanned: boolean) => {
      mat.onBeforeCompile = (shader) => {
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nvarying float vUpY;\nvarying vec3 vRP;')
          .replace('#include <begin_vertex>', `#include <begin_vertex>
            #ifdef USE_INSTANCING
              vUpY = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal).y;
              vRP = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
            #else
              vUpY = objectNormal.y; vRP = transformed;
            #endif`)
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nvarying float vUpY;\nvarying vec3 vRP;')
          .replace('#include <color_fragment>', `#include <color_fragment>
            ${scanned ? 'diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.3, 0.55, 0.15))), 0.6) * vec3(0.92, 0.93, 0.96);' : ''}
            ${scanned
              ? 'float sn = smoothstep(0.42, 0.62, vUpY + 0.09 * sin(vRP.x * 1.9 + sin(vRP.z * 2.7)) + 0.06 * sin(vRP.z * 4.3 + vRP.y * 3.1) + (1.0 - diffuseColor.g) * 0.25 - 0.1);'
              : 'float sn = smoothstep(0.35, 0.65, vUpY + (fract(sin(dot(floor(vRP.xz * 3.0), vec2(12.9, 78.2))) * 43758.5) - 0.5) * 0.25);'}
            diffuseColor.rgb = mix(diffuseColor.rgb * vec3(0.8, 0.78, 0.76), vec3(0.92, 0.94, 0.98), sn);`)
      }
      mat.customProgramCacheKey = () => (scanned ? 'rock-scan' : 'rock-proc')
      return mat
    }
    const scans = phRocks()
    let geos: THREE.BufferGeometry[], lowGeos: THREE.BufferGeometry[], mats: THREE.MeshStandardMaterial[]
    let nearGeos: THREE.BufferGeometry[] | null = null
    if (scans.length >= 3) {
      // CC0 photogrammetry rocks (Poly Haven), sunk into the slope a little.
      // Cells draw the mid (~300 tris) / far (~80 tris) LODs; rocks close to the camera move into a
      // separate near-field mesh with the ~2000 triangle LOD (see useFrame).
      const sink = (g: THREE.BufferGeometry) => g.clone().translate(0, -0.32, 0)
      nearGeos = scans.slice(0, 3).map((r) => sink(r.lod0))
      geos = scans.slice(0, 3).map((r) => sink(r.lod1))
      lowGeos = scans.slice(0, 3).map((r) => sink(r.lod2))
      mats = scans.slice(0, 3).map((r) => snowCap(new THREE.MeshStandardMaterial({
        map: r.map, normalMap: r.normalMap, roughnessMap: r.arm, aoMap: r.arm, roughness: 1,
      }), true))
    } else {
      const mat = snowCap(new THREE.MeshStandardMaterial({ map: tex.map, normalMap: tex.normalMap, roughness: 0.9 }), false)
      geos = [rockGeometry(3), rockGeometry(7), rockGeometry(13)]
      // distant LOD: same shapes from a coarser icosphere (80 instead of 320 triangles)
      lowGeos = [rockGeometry(3, 1), rockGeometry(7, 1), rockGeometry(13, 1)]
      mats = [mat, mat, mat]
    }
    const buckets: number[][][] = Array.from({ length: CELLS * CELLS }, () => [[], [], []])
    for (let i = 0; i < count; i++) {
      const o = i * ROCK_STRIDE
      const ci = Math.min(CELLS - 1, Math.max(0, Math.floor((R[o] + WORLD_HALF) / CELL)))
      const cj = Math.min(CELLS - 1, Math.max(0, Math.floor((R[o + 2] + WORLD_HALF) / CELL)))
      buckets[cj * CELLS + ci][i % 3].push(i)
    }
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3()
    const e = new THREE.Euler()
    const meshes: { mesh: THREE.InstancedMesh; center: THREE.Vector3; v: number }[] = []
    // per rock: its cell mesh, slot and transform (for the near-field swap)
    const rockMesh = new Int32Array(count).fill(-1), rockSlot = new Int32Array(count)
    const rockMat = new Float32Array(count * 16)
    buckets.forEach((vars) => {
      vars.forEach((list, v) => {
        if (!list.length) return
        const mesh = new THREE.InstancedMesh(geos[v], mats[v], list.length)
        const center = new THREE.Vector3()
        list.forEach((i, j) => {
          const o = i * ROCK_STRIDE
          p.set(R[o], R[o + 1], R[o + 2])
          center.add(p)
          e.set((R[o + 4] % 0.5) - 0.25, R[o + 4], ((R[o + 4] * 7) % 0.4) - 0.2)
          q.setFromEuler(e)
          const sc = R[o + 3]
          s.set(sc, sc * R[o + 5], sc * (0.8 + ((R[o + 4] * 3) % 0.4)))
          m.compose(p, q, s)
          mesh.setMatrixAt(j, m)
          m.toArray(rockMat, i * 16)
          rockMesh[i] = meshes.length
          rockSlot[i] = j
        })
        center.divideScalar(list.length)
        mesh.computeBoundingSphere()
        mesh.castShadow = true
        mesh.receiveShadow = true
        mesh.matrixAutoUpdate = false
        meshes.push({ mesh, center, v })
      })
    })
    const near = nearGeos?.map((g, v) => {
      const mesh = new THREE.InstancedMesh(g, mats[v], NEAR_CAP)
      mesh.count = 0
      mesh.frustumCulled = false
      mesh.castShadow = mesh.receiveShadow = true
      mesh.matrixAutoUpdate = false
      return mesh
    }) ?? []
    return { meshes, mats, geos, lowGeos, nearGeos, near, buckets, rockMesh, rockSlot, rockMat, tex }
  }, [world])

  useEffect(() => {
    const g = group.current!
    for (const m of res.meshes) g.add(m.mesh)
    for (const m of res.near) g.add(m)
    return () => {
      for (const m of [...res.meshes.map((x) => x.mesh), ...res.near]) {
        g.remove(m)
        m.dispose()
      }
      res.nearGeos?.forEach((x) => x.dispose())
      new Set(res.mats).forEach((m) => m.dispose())
      res.geos.forEach((x) => x.dispose())
      res.lowGeos.forEach((x) => x.dispose())
      res.tex.map.dispose()
      res.tex.normalMap.dispose()
    }
  }, [res])

  // near-field swap state
  const nearState = useRef({ set: new Set<number>(), last: new THREE.Vector3(1e9, 0, 0) })
  useEffect(() => () => nearState.current.set.clear(), [res])

  useFrame(() => {
    const far = QUALITY_PRESETS[quality].treeFarDist * 1.3
    const cam = camera.position
    for (const m of res.meshes) {
      const d = Math.hypot(m.center.x - cam.x, m.center.z - cam.z)
      m.mesh.visible = d < far + CELL
      m.mesh.castShadow = d < 300
      const geo = d < 320 ? res.geos[m.v] : res.lowGeos[m.v]
      if (m.mesh.geometry !== geo) m.mesh.geometry = geo
    }
    if (!res.near.length) return
    // rebuild the near set when the camera has moved a few metres
    const st = nearState.current
    if (st.last.distanceToSquared(cam) < 16) return
    st.last.copy(cam)
    const R = world.rocks
    const next = new Set<number>()
    const c0 = Math.floor((cam.x - NEAR_DIST + WORLD_HALF) / CELL), c1 = Math.floor((cam.x + NEAR_DIST + WORLD_HALF) / CELL)
    const r0 = Math.floor((cam.z - NEAR_DIST + WORLD_HALF) / CELL), r1 = Math.floor((cam.z + NEAR_DIST + WORLD_HALF) / CELL)
    for (let cj = Math.max(0, r0); cj <= Math.min(CELLS - 1, r1); cj++)
      for (let ci = Math.max(0, c0); ci <= Math.min(CELLS - 1, c1); ci++)
        for (const list of res.buckets[cj * CELLS + ci])
          for (const i of list) {
            const o = i * ROCK_STRIDE
            const reach = NEAR_DIST + R[o + 3] * 2
            if ((R[o] - cam.x) ** 2 + (R[o + 2] - cam.z) ** 2 < reach * reach && next.size < NEAR_CAP * 3) next.add(i)
          }
    const dirty = new Set<THREE.InstancedMesh>()
    const tmp = new THREE.Matrix4()
    for (const i of st.set) if (!next.has(i)) {
      const mesh = res.meshes[res.rockMesh[i]].mesh
      mesh.setMatrixAt(res.rockSlot[i], tmp.fromArray(res.rockMat, i * 16)) // back into its cell
      dirty.add(mesh)
    }
    const counts = [0, 0, 0]
    for (const i of next) {
      const v = i % 3
      if (counts[v] >= NEAR_CAP) {
        // over capacity: keep it in its cell
        next.delete(i)
        if (st.set.has(i)) {
          const mesh = res.meshes[res.rockMesh[i]].mesh
          mesh.setMatrixAt(res.rockSlot[i], tmp.fromArray(res.rockMat, i * 16))
          dirty.add(mesh)
        }
        continue
      }
      tmp.fromArray(res.rockMat, i * 16)
      res.near[v].setMatrixAt(counts[v]++, tmp)
      if (!st.set.has(i)) {
        const mesh = res.meshes[res.rockMesh[i]].mesh
        mesh.setMatrixAt(res.rockSlot[i], ZERO) // hidden in the cell while drawn in detail
        dirty.add(mesh)
      }
    }
    for (const m of dirty) m.instanceMatrix.needsUpdate = true
    res.near.forEach((m, v) => {
      m.count = counts[v]
      m.instanceMatrix.needsUpdate = true
    })
    st.set = next
  })

  return <group ref={group} />
}
