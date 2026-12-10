/**
 * Lift rendering: towers with sheave trains, moving haul ropes, gondola cabins and four-seat
 * chairs (instanced, animated every frame), rotating bullwheels and terminal buildings.
 */
import { useMemo, useRef, useEffect } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { carrierState, type CarrierState, type LiftRuntime } from './liftSystem'
import { liftRuntime } from './liftRuntime'
import { getWorld } from '../world/World'
import { makePlaster, makeWoodPlanks, makeRoof } from '../world/textures'
import { phSet, applySet } from '../assets/polyhaven'

const _m = new THREE.Matrix4()
const _q = new THREE.Quaternion()
const _s = new THREE.Vector3(1, 1, 1)
const _e = new THREE.Euler()
const _cs: CarrierState = { pos: new THREE.Vector3(), dir: new THREE.Vector3(), upward: true, s: 0 }

interface Part {
  geo: THREE.BufferGeometry
  mat: THREE.Material
}

function partsGondola(mats: Mats): Part[] {
  const body = new RoundedBoxGeometry(1.9, 1.05, 1.75, 3, 0.12)
  body.translate(0, -3.0, 0)
  const glass = new RoundedBoxGeometry(1.86, 1.05, 1.71, 3, 0.1)
  glass.translate(0, -1.98, 0)
  const roof = new RoundedBoxGeometry(1.96, 0.32, 1.8, 3, 0.14)
  roof.translate(0, -1.32, 0)
  const posts: THREE.BufferGeometry[] = []
  for (const x of [-0.9, 0.9]) for (const z of [-0.82, 0.82]) {
    const p = new THREE.BoxGeometry(0.08, 1.05, 0.08)
    p.translate(x, -1.98, z)
    posts.push(p)
  }
  const hangerBar = new THREE.CylinderGeometry(0.05, 0.05, 1.15, 8)
  hangerBar.translate(0, -0.6, 0)
  const grip = new THREE.BoxGeometry(0.25, 0.3, 0.7)
  grip.translate(0, 0.02, 0)
  const bench = new THREE.BoxGeometry(1.6, 0.08, 0.42)
  const b1 = bench.clone().translate(0, -3.08, 0.55)
  const b2 = bench.clone().translate(0, -3.08, -0.55)
  const snowCap = new RoundedBoxGeometry(1.7, 0.08, 1.55, 2, 0.04)
  snowCap.translate(0, -1.13, 0)
  return [
    { geo: body, mat: mats.cabinPaint },
    { geo: glass, mat: mats.glass },
    { geo: roof, mat: mats.cabinRoof },
    { geo: mergeGeometries([...posts, b1, b2]), mat: mats.darkMetal },
    { geo: mergeGeometries([hangerBar, grip]), mat: mats.metal },
    { geo: snowCap, mat: mats.snow },
  ]
}

function partsChair(mats: Mats): Part[] {
  const g: THREE.BufferGeometry[] = []
  // hanger: vertical tube, bend and seat frame
  const tube = new THREE.CylinderGeometry(0.05, 0.05, 3.8, 8)
  tube.translate(0, -1.9, -0.35)
  g.push(tube)
  const bend = new THREE.CylinderGeometry(0.05, 0.05, 0.5, 8)
  bend.rotateX(Math.PI / 2)
  bend.translate(0, -3.8, -0.12)
  g.push(bend)
  const grip = new THREE.BoxGeometry(0.22, 0.26, 0.6)
  g.push(grip)
  const cross = new THREE.CylinderGeometry(0.045, 0.045, 2.3, 8)
  cross.rotateZ(Math.PI / 2)
  cross.translate(0, -3.85, -0.12)
  g.push(cross)
  for (const x of [-1.12, -0.38, 0.38, 1.12]) {
    const arm = new THREE.CylinderGeometry(0.03, 0.03, 0.7, 6)
    arm.translate(x, -4.25, -0.12)
    g.push(arm)
  }
  const frame = mergeGeometries(g)
  const seat = new RoundedBoxGeometry(2.3, 0.1, 0.52, 2, 0.04)
  seat.translate(0, -4.62, 0.08)
  const back = new RoundedBoxGeometry(2.3, 0.55, 0.08, 2, 0.03)
  back.rotateX(-0.18)
  back.translate(0, -4.3, -0.2)
  const bar = new THREE.CylinderGeometry(0.025, 0.025, 2.2, 6)
  bar.rotateZ(Math.PI / 2)
  bar.translate(0, -4.05, 0.55)
  const footrest = new THREE.CylinderGeometry(0.025, 0.025, 2.2, 6)
  footrest.rotateZ(Math.PI / 2)
  footrest.translate(0, -4.95, 0.62)
  const rods: THREE.BufferGeometry[] = [bar, footrest]
  for (const x of [-1.1, 1.1]) {
    const r = new THREE.CylinderGeometry(0.02, 0.02, 0.95, 6)
    r.translate(x, -4.5, 0.58)
    rods.push(r)
  }
  const snowSeat = new RoundedBoxGeometry(2.1, 0.04, 0.4, 2, 0.02)
  snowSeat.translate(0, -4.55, 0.06)
  return [
    { geo: frame, mat: mats.metal },
    { geo: mergeGeometries([seat, back]), mat: mats.chairSeat },
    { geo: mergeGeometries(rods), mat: mats.darkMetal },
  ]
}

interface Mats {
  metal: THREE.Material
  darkMetal: THREE.Material
  cabinPaint: THREE.Material
  cabinRoof: THREE.Material
  glass: THREE.Material
  chairSeat: THREE.Material
  snow: THREE.Material
  concrete: THREE.Material
  terminal: THREE.Material
  wood: THREE.Material
  roof: THREE.Material
  cable: THREE.Material
}

function useMats(): Mats {
  return useMemo(() => {
    const concrete = makePlaster([0.62, 0.62, 0.6], 31)
    const wood = makeWoodPlanks([0.5, 0.33, 0.2], 41)
    const roof = makeRoof([0.32, 0.3, 0.3], 9)
    const m: Mats = {
      metal: new THREE.MeshStandardMaterial({ color: '#9aa3ad', metalness: 0.85, roughness: 0.35 }),
      darkMetal: new THREE.MeshStandardMaterial({ color: '#2d3238', metalness: 0.6, roughness: 0.45 }),
      cabinPaint: new THREE.MeshPhysicalMaterial({ color: '#b3121f', roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.12 }),
      cabinRoof: new THREE.MeshPhysicalMaterial({ color: '#e8ebef', roughness: 0.3, clearcoat: 0.8 }),
      glass: new THREE.MeshPhysicalMaterial({ color: '#a9c4d6', metalness: 0.1, roughness: 0.05, transparent: true, opacity: 0.32, envMapIntensity: 1.4, depthWrite: false }),
      chairSeat: new THREE.MeshStandardMaterial({ color: '#1d3f78', roughness: 0.55 }),
      snow: new THREE.MeshStandardMaterial({ color: '#f2f5fa', roughness: 0.85 }),
      concrete: new THREE.MeshStandardMaterial({ map: concrete.map, normalMap: concrete.normalMap, roughness: 0.92 }),
      terminal: new THREE.MeshPhysicalMaterial({ color: '#c8cdd3', metalness: 0.5, roughness: 0.3, clearcoat: 0.6 }),
      wood: new THREE.MeshStandardMaterial({ map: wood.map, normalMap: wood.normalMap, roughness: 0.8 }),
      roof: new THREE.MeshStandardMaterial({ map: roof.map, normalMap: roof.normalMap, roughness: 0.8 }),
      cable: new THREE.MeshStandardMaterial({ color: '#2a2c30', metalness: 0.7, roughness: 0.45 }),
    }
    // scanned CC0 surfaces (Poly Haven) when available
    const c = phSet('concrete_wall_004', 1.5), w = phSet('wood_planks', 1), r = phSet('roof_slates_02', 1.2)
    if (c) applySet(m.concrete as THREE.MeshStandardMaterial, c, { ao: 0.6 })
    if (w) applySet(m.wood as THREE.MeshStandardMaterial, w, { ao: 0.6 })
    if (r) applySet(m.roof as THREE.MeshStandardMaterial, r, { ao: 0.6 })
    return m
  }, [])
}

function LiftCarriers({ lift, mats }: { lift: LiftRuntime; mats: Mats }) {
  const parts = useMemo(() => (lift.def.kind === 'gondola' ? partsGondola(mats) : partsChair(mats)), [lift, mats])
  const refs = useRef<(THREE.InstancedMesh | null)[]>([])
  const sphere = useMemo(() => {
    const box = new THREE.Box3().setFromPoints(lift.up)
    const s = new THREE.Sphere()
    box.getBoundingSphere(s)
    s.radius += 20
    return s
  }, [lift])

  useEffect(() => {
    for (const m of refs.current) {
      if (!m) continue
      m.geometry.boundingSphere = sphere.clone()
      m.castShadow = true
      m.receiveShadow = true
    }
  }, [sphere])

  useFrame(() => {
    for (let i = 0; i < lift.carrierCount; i++) {
      carrierState(lift, i, _cs)
      const yaw = Math.atan2(_cs.dir.x, _cs.dir.z)
      // gentle swing driven by the wind and position along the line
      const swing = Math.sin(_cs.s * 0.05 + i) * 0.025
      _e.set(swing, yaw, Math.sin(_cs.s * 0.031 + i * 1.7) * 0.02)
      _q.setFromEuler(_e)
      _m.compose(_cs.pos, _q, _s)
      for (const r of refs.current) r?.setMatrixAt(i, _m)
    }
    for (const r of refs.current) if (r) r.instanceMatrix.needsUpdate = true
  })

  return (
    <group>
      {parts.map((p, k) => (
        <instancedMesh key={k} ref={(r) => { refs.current[k] = r }} args={[p.geo, p.mat, lift.carrierCount]} />
      ))}
    </group>
  )
}

function tubeAlong(points: THREE.Vector3[], radius: number): THREE.BufferGeometry {
  const curvePts = points
  const radial = 5
  const pos: number[] = [], idx: number[] = []
  const up = new THREE.Vector3(0, 1, 0)
  const t = new THREE.Vector3(), n = new THREE.Vector3(), b = new THREE.Vector3()
  for (let i = 0; i < curvePts.length; i++) {
    const p = curvePts[i]
    const q = curvePts[Math.min(curvePts.length - 1, i + 1)], r = curvePts[Math.max(0, i - 1)]
    t.subVectors(q, r).normalize()
    n.crossVectors(t, up).normalize()
    b.crossVectors(n, t).normalize()
    for (let k = 0; k < radial; k++) {
      const a = (k / radial) * Math.PI * 2
      pos.push(p.x + (n.x * Math.cos(a) + b.x * Math.sin(a)) * radius, p.y + (n.y * Math.cos(a) + b.y * Math.sin(a)) * radius, p.z + (n.z * Math.cos(a) + b.z * Math.sin(a)) * radius)
    }
  }
  for (let i = 0; i < curvePts.length - 1; i++)
    for (let k = 0; k < radial; k++) {
      const a = i * radial + k, bb = i * radial + ((k + 1) % radial)
      idx.push(a, a + radial, bb, bb, a + radial, bb + radial)
    }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}

function LiftStatic({ lift, mats }: { lift: LiftRuntime; mats: Mats }) {
  const world = getWorld()
  const { cables, towersGeo, terminals } = useMemo(() => {
    // haul rope on both sides
    const right = lift.up.map((p, i) => p.clone().addScaledVector(lift.lateral[i], lift.offset))
    const left = lift.up.map((p, i) => p.clone().addScaledVector(lift.lateral[i], -lift.offset))
    const cables = mergeGeometries([tubeAlong(right, 0.028), tubeAlong(left, 0.028)])

    // towers: tapered column, cross arm, sheave trains and a small service platform
    const tg: THREE.BufferGeometry[] = []
    for (const t of lift.towers) {
      const col = new THREE.CylinderGeometry(0.32, 0.5, t.height, 10)
      col.translate(0, t.height / 2, 0)
      const base = new THREE.CylinderGeometry(0.9, 1.05, 0.7, 10)
      base.translate(0, 0.1, 0)
      const arm = new THREE.BoxGeometry(lift.offset * 2 + 1.0, 0.35, 0.45)
      arm.translate(0, t.height + 0.2, 0)
      const parts = [col, base, arm]
      for (const side of [-1, 1]) {
        const sheave = new THREE.BoxGeometry(0.22, 0.28, 3.2)
        sheave.translate(side * lift.offset, t.height - 0.05, 0)
        parts.push(sheave)
        for (const z of [-1.2, -0.4, 0.4, 1.2]) {
          const wheel = new THREE.CylinderGeometry(0.2, 0.2, 0.1, 10)
          wheel.rotateZ(Math.PI / 2)
          wheel.translate(side * lift.offset, t.height - 0.2, z)
          parts.push(wheel)
        }
      }
      const plat = new THREE.BoxGeometry(lift.offset * 2 + 0.6, 0.06, 0.9)
      plat.translate(0, t.height - 0.9, 0.7)
      parts.push(plat)
      const tower = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)))
      tower.rotateY(t.yaw)
      tower.translate(t.pos.x, t.pos.y - 0.3, t.pos.z)
      tg.push(tower)
    }
    const towersGeo = tg.length ? mergeGeometries(tg) : new THREE.BufferGeometry()

    // terminals
    const terminals = lift.stations.map((st, si) => {
      const yaw = Math.atan2(st.dir.x, st.dir.z)
      const isEnd = si === 0 || si === lift.stations.length - 1
      const big = lift.def.kind === 'gondola'
      world.addCollider({ kind: 'box', x: st.pos.x, z: st.pos.z, hx: lift.offset + (big ? 4.5 : 1.6), hz: big ? 9 : 4.2, rot: yaw, top: st.pos.y + 12 })
      return { pos: st.pos.clone(), yaw, isEnd, big, top: st.pos.y + (big ? 6.2 : 5.6) - st.pos.y }
    })
    return { cables, towersGeo, terminals }
  }, [lift, world])

  const wheels = useRef<THREE.Group>(null)
  useFrame(() => {
    const g = wheels.current
    if (!g) return
    const ang = lift.phase / Math.max(0.5, lift.offset)
    g.children.forEach((c, i) => {
      c.rotation.y = (i % 2 === 0 ? 1 : -1) * ang
    })
  })

  return (
    <group>
      <mesh geometry={cables} material={mats.cable} castShadow />
      <mesh geometry={towersGeo} material={mats.metal} castShadow receiveShadow />
      <group ref={wheels}>
        {terminals.filter((t) => t.isEnd).map((t, i) => (
          <group key={i} position={[t.pos.x, t.pos.y + t.top, t.pos.z]}>
            <mesh material={mats.darkMetal} castShadow>
              <cylinderGeometry args={[lift.offset, lift.offset, 0.25, 32]} />
            </mesh>
            {[0, 1, 2, 3].map((k) => (
              <mesh key={k} material={mats.metal} rotation={[0, (k * Math.PI) / 4, 0]}>
                <boxGeometry args={[lift.offset * 2, 0.12, 0.12]} />
              </mesh>
            ))}
          </group>
        ))}
      </group>
      {terminals.map((t, i) => (
        <Terminal key={i} {...t} offset={lift.offset} mats={mats} />
      ))}
    </group>
  )
}

function Terminal({ pos, yaw, big, isEnd, offset, mats }: { pos: THREE.Vector3; yaw: number; big: boolean; isEnd: boolean; offset: number; mats: Mats }) {
  const w = offset * 2 + (big ? 9 : 3.2)
  const len = big ? 18 : (isEnd ? 8 : 6)
  const h = big ? 6.8 : 6.2
  return (
    <group position={[pos.x, pos.y, pos.z]} rotation={[0, yaw, 0]}>
      {/* concrete platform */}
      <mesh material={mats.concrete} position={[0, -0.6, 0]} receiveShadow castShadow>
        <boxGeometry args={[w + 2, 1.4, len + 4]} />
      </mesh>
      {big ? (
        <>
          {/* station hall: timber clad sides, glass front, steel roof */}
          {[-1, 1].map((s) => (
            <mesh key={s} material={mats.wood} position={[(s * w) / 2, h / 2, 0]} castShadow receiveShadow>
              <boxGeometry args={[0.4, h, len]} />
            </mesh>
          ))}
          <mesh material={mats.glass} position={[0, h / 2 + 0.6, -len / 2]}>
            <boxGeometry args={[w, h - 1.2, 0.1]} />
          </mesh>
          <mesh material={mats.roof} position={[0, h + 0.35, 0]} castShadow receiveShadow rotation={[0, 0, 0]}>
            <boxGeometry args={[w + 1.6, 0.7, len + 2]} />
          </mesh>
          <mesh material={mats.snow} position={[0, h + 0.78, 0]} castShadow>
            <boxGeometry args={[w + 1.4, 0.22, len + 1.8]} />
          </mesh>
          <mesh material={mats.terminal} position={[0, h - 1.2, 0]} castShadow>
            <boxGeometry args={[w - 1, 1.4, len - 2]} />
          </mesh>
        </>
      ) : (
        <>
          {/* chairlift terminal: steel columns, drive housing, canopy */}
          {[-1, 1].map((s) => (
            <mesh key={s} material={mats.metal} position={[s * (offset + 0.9), h / 2 - 0.4, 0]} castShadow>
              <cylinderGeometry args={[0.28, 0.35, h, 10]} />
            </mesh>
          ))}
          <mesh material={mats.terminal} position={[0, h + 0.4, 0]} castShadow receiveShadow>
            <boxGeometry args={[offset * 2 + 2.4, 1.3, len]} />
          </mesh>
          <mesh material={mats.cabinPaint} position={[0, h + 0.4, len / 2 + 0.02]}>
            <boxGeometry args={[offset * 2 + 2.2, 0.5, 0.04]} />
          </mesh>
          <mesh material={mats.snow} position={[0, h + 1.12, 0]} castShadow>
            <boxGeometry args={[offset * 2 + 2.3, 0.16, len - 0.2]} />
          </mesh>
          {/* operator hut */}
          <group position={[offset + 4.2, 0, 0]}>
            <mesh material={mats.wood} position={[0, 1.3, 0]} castShadow receiveShadow>
              <boxGeometry args={[2.4, 2.6, 2.6]} />
            </mesh>
            <mesh material={mats.glass} position={[-1.21, 1.6, 0]}>
              <boxGeometry args={[0.05, 1.0, 2.0]} />
            </mesh>
            <mesh material={mats.roof} position={[0, 2.75, 0]} castShadow>
              <boxGeometry args={[2.9, 0.3, 3.1]} />
            </mesh>
            <mesh material={mats.snow} position={[0, 2.98, 0]}>
              <boxGeometry args={[2.8, 0.18, 3.0]} />
            </mesh>
          </group>
        </>
      )}
    </group>
  )
}

export function Lifts() {
  const mats = useMats()
  const lifts = liftRuntime.lifts
  return (
    <group>
      {lifts.map((l) => (
        <group key={l.def.id}>
          <LiftStatic lift={l} mats={mats} />
          <LiftCarriers lift={l} mats={mats} />
        </group>
      ))}
    </group>
  )
}
