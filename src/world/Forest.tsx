/**
 * Forest renderer (~40k instanced conifers).
 *  - far/mid LOD: static instanced cells (256 m), frustum + distance culled, no shadows
 *  - near LOD: dynamic instanced buffers refilled around the camera with card foliage + shadows
 * Trees promoted to the near LOD are hidden in their far cell, so nothing is drawn twice.
 */
import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { getWorld } from './World'
import { TREE_STRIDE } from './worldgen'
import { WORLD_HALF } from './layout'
import { TREE_SPECS, treeCore, treeCards, addWind } from './treeGeometry'
import { makeBranchTexture } from './textures'
import { useGame, QUALITY_PRESETS } from '../game/store'
import { atmosphere } from '../environment/atmosphere'

const CELL = 256
const CELLS = (WORLD_HALF * 2) / CELL
const NEAR_CAP = 7000

const _m = new THREE.Matrix4()
const _q = new THREE.Quaternion()
const _p = new THREE.Vector3()
const _s = new THREE.Vector3()
const _up = new THREE.Vector3(0, 1, 0)
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0)

interface Cell {
  mesh: THREE.InstancedMesh
  trees: number[] // tree indices
  center: THREE.Vector3
  hidden: Set<number> // local indices currently promoted to the near LOD
}

export function Forest() {
  const world = getWorld()
  const { camera } = useThree()
  const quality = useGame((s) => s.settings.quality)
  const shadows = useGame((s) => s.settings.shadows)
  const group = useRef<THREE.Group>(null)

  const res = useMemo(() => {
    const T = world.trees
    const count = T.length / TREE_STRIDE
    const windU = { uTime: { value: 0 }, uWind: { value: 0.3 } }

    const coreMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 })
    addWind(coreMat, windU)
    const branchTex = makeBranchTexture()
    const cardMat = new THREE.MeshStandardMaterial({
      map: branchTex, vertexColors: true, alphaTest: 0.42, side: THREE.DoubleSide, roughness: 0.88,
    })
    addWind(cardMat, windU)
    const lowMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 })
    addWind(lowMat, windU)

    const hiCore = TREE_SPECS.map((s) => treeCore(s, false))
    const hiCards = TREE_SPECS.map((s) => treeCards(s))
    const lowGeo = treeCore(TREE_SPECS[0], true)

    const matrix = (i: number, out: THREE.Matrix4) => {
      const o = i * TREE_STRIDE
      const variant = T[o + 6]
      // low LOD uses the spruce shape for every variant: scale it to match
      const spec = TREE_SPECS[variant]
      const k = spec.height / TREE_SPECS[0].height
      const kr = spec.radius / TREE_SPECS[0].radius
      _p.set(T[o], T[o + 1], T[o + 2])
      _q.setFromAxisAngle(_up, T[o + 5])
      _s.set(T[o + 4] * kr, T[o + 3] * k, T[o + 4] * kr)
      return out.compose(_p, _q, _s)
    }
    const nearMatrix = (i: number, out: THREE.Matrix4) => {
      const o = i * TREE_STRIDE
      _p.set(T[o], T[o + 1], T[o + 2])
      _q.setFromAxisAngle(_up, T[o + 5])
      _s.set(T[o + 4], T[o + 3], T[o + 4])
      return out.compose(_p, _q, _s)
    }

    // far cells
    const buckets: number[][] = Array.from({ length: CELLS * CELLS }, () => [])
    for (let i = 0; i < count; i++) {
      const ci = Math.min(CELLS - 1, Math.max(0, Math.floor((T[i * TREE_STRIDE] + WORLD_HALF) / CELL)))
      const cj = Math.min(CELLS - 1, Math.max(0, Math.floor((T[i * TREE_STRIDE + 2] + WORLD_HALF) / CELL)))
      buckets[cj * CELLS + ci].push(i)
    }
    const cells: Cell[] = []
    buckets.forEach((trees) => {
      if (!trees.length) return
      const mesh = new THREE.InstancedMesh(lowGeo, lowMat, trees.length)
      const box = new THREE.Box3()
      trees.forEach((t, j) => {
        mesh.setMatrixAt(j, matrix(t, _m))
        _p.set(T[t * TREE_STRIDE], T[t * TREE_STRIDE + 1], T[t * TREE_STRIDE + 2])
        box.expandByPoint(_p)
      })
      box.max.y += 25
      mesh.instanceMatrix.needsUpdate = true
      mesh.computeBoundingSphere()
      mesh.matrixAutoUpdate = false
      mesh.receiveShadow = true
      const center = new THREE.Vector3()
      box.getCenter(center)
      cells.push({ mesh, trees, center, hidden: new Set() })
    })

    // near LOD buffers per variant
    const near = TREE_SPECS.map((_, v) => {
      const core = new THREE.InstancedMesh(hiCore[v], coreMat, NEAR_CAP)
      const cards = new THREE.InstancedMesh(hiCards[v], cardMat, NEAR_CAP)
      core.count = 0
      cards.count = 0
      core.frustumCulled = false
      cards.frustumCulled = false
      core.castShadow = true
      cards.castShadow = true
      core.receiveShadow = true
      cards.receiveShadow = true
      core.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
      cards.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
      return { core, cards }
    })

    // spatial grid (64 m) for fast near queries
    const G = 64
    const GN = (WORLD_HALF * 2) / G
    const grid: number[][] = Array.from({ length: GN * GN }, () => [])
    for (let i = 0; i < count; i++) {
      const gi = Math.min(GN - 1, Math.max(0, Math.floor((T[i * TREE_STRIDE] + WORLD_HALF) / G)))
      const gj = Math.min(GN - 1, Math.max(0, Math.floor((T[i * TREE_STRIDE + 2] + WORLD_HALF) / G)))
      grid[gj * GN + gi].push(i)
    }
    // tree -> (cell index, local index)
    const cellOf = new Int32Array(count)
    const localOf = new Int32Array(count)
    cells.forEach((c, ci) => c.trees.forEach((t, j) => { cellOf[t] = ci; localOf[t] = j }))

    return { cells, near, grid, G, GN, cellOf, localOf, matrix, nearMatrix, windU, materials: [coreMat, cardMat, lowMat], geos: [...hiCore, ...hiCards, lowGeo], branchTex }
  }, [world])

  useEffect(() => {
    const g = group.current
    if (!g) return
    for (const c of res.cells) g.add(c.mesh)
    for (const n of res.near) g.add(n.core, n.cards)
    return () => {
      for (const c of res.cells) {
        g.remove(c.mesh)
        c.mesh.dispose()
      }
      for (const n of res.near) {
        g.remove(n.core, n.cards)
        n.core.dispose()
        n.cards.dispose()
      }
    }
  }, [res])

  useEffect(() => () => {
    res.materials.forEach((m) => m.dispose())
    res.geos.forEach((g) => g.dispose())
    res.branchTex.dispose()
  }, [res])

  const st = useRef({ t: 0, cx: 1e9, cz: 1e9 })
  useFrame((state, delta) => {
    const q = QUALITY_PRESETS[quality]
    res.windU.uTime.value = state.clock.elapsedTime
    res.windU.uWind.value = atmosphere.weather.wind
    const cam = camera.position
    // far cells: distance culling
    for (const c of res.cells) {
      const d = Math.hypot(c.center.x - cam.x, c.center.z - cam.z)
      c.mesh.visible = d < q.treeFarDist + CELL * 0.7
    }
    for (const n of res.near) {
      n.core.castShadow = shadows
      n.cards.castShadow = shadows
    }
    // refresh near set when the camera moved enough
    const s = st.current
    s.t -= delta
    const moved = Math.hypot(cam.x - s.cx, cam.z - s.cz)
    if (moved < 12 && s.t > 0) return
    s.t = 0.5
    s.cx = cam.x
    s.cz = cam.z
    const R = q.treeHiDist
    const T = world.trees
    const counts = [0, 0, 0]
    const nowNear = new Set<number>()
    const g0 = Math.max(0, Math.floor((cam.x - R + WORLD_HALF) / res.G))
    const g1 = Math.min(res.GN - 1, Math.floor((cam.x + R + WORLD_HALF) / res.G))
    const h0 = Math.max(0, Math.floor((cam.z - R + WORLD_HALF) / res.G))
    const h1 = Math.min(res.GN - 1, Math.floor((cam.z + R + WORLD_HALF) / res.G))
    for (let gj = h0; gj <= h1; gj++)
      for (let gi = g0; gi <= g1; gi++) {
        for (const t of res.grid[gj * res.GN + gi]) {
          const o = t * TREE_STRIDE
          const dx = T[o] - cam.x, dz = T[o + 2] - cam.z
          if (dx * dx + dz * dz > R * R) continue
          const v = T[o + 6]
          if (counts[v] >= NEAR_CAP) continue
          res.nearMatrix(t, _m)
          res.near[v].core.setMatrixAt(counts[v], _m)
          res.near[v].cards.setMatrixAt(counts[v], _m)
          counts[v]++
          nowNear.add(t)
        }
      }
    res.near.forEach((n, v) => {
      n.core.count = counts[v]
      n.cards.count = counts[v]
      n.core.instanceMatrix.needsUpdate = true
      n.cards.instanceMatrix.needsUpdate = true
    })
    // hide promoted trees in their far cells, restore the others
    const touched = new Set<number>()
    for (const t of nowNear) {
      const c = res.cells[res.cellOf[t]]
      const li = res.localOf[t]
      if (!c.hidden.has(li)) {
        c.hidden.add(li)
        c.mesh.setMatrixAt(li, ZERO)
        touched.add(res.cellOf[t])
      }
    }
    res.cells.forEach((c, ci) => {
      if (!c.hidden.size) return
      for (const li of [...c.hidden]) {
        const t = c.trees[li]
        if (!nowNear.has(t)) {
          c.hidden.delete(li)
          c.mesh.setMatrixAt(li, res.matrix(t, _m))
          touched.add(ci)
        }
      }
    })
    for (const ci of touched) res.cells[ci].mesh.instanceMatrix.needsUpdate = true
  })

  return <group ref={group} />
}
