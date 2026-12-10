/**
 * Resort village and mountain structures: places buildings along streets (deterministic but
 * varied), mountain restaurants, summit terrace, hidden places, roads, street lamps, parking,
 * signage, piste info boards and piste marker poles. Static geometry is merged per material.
 */
import { useEffect, useMemo } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { Batch, Builder, type MatKey } from './buildingKit'
import { chalet, hotel, restaurant, shop, hut, chapel, car, lamp, bench, type Footprint } from './buildings'
import { getWorld, type World } from '../world/World'
import { mulberry32 } from '../world/noise'
import { resample, segDist } from '../world/worldgen'
import { PISTES, LIFTS, DIFFICULTY_INFO, VILLAGE, LAKE, STATIONS, POIS } from '../world/layout'
import { makeWoodPlanks, makeStoneWall, makePlaster, makeRoof, canvasTexture, tfbm } from '../world/textures'
import { phSet, applySet, type PHTexture } from '../assets/polyhaven'
import { atmosphere } from '../environment/atmosphere'
import { getMapBase, drawMapLabels } from '../ui/mapRender'

interface SignSpec {
  text: string
  sub?: string
  pos: THREE.Vector3
  yaw: number
  w: number
  h: number
  color: string
  bg?: string
  accent?: string
}

const STREETS: [number, number][][] = [
  [[70, 1440], [55, 1500], [40, 1580], [28, 1700], [15, 1860]],
  [[-280, 1560], [-140, 1572], [40, 1582], [200, 1600], [310, 1650]],
  [[30, 1660], [130, 1700], [230, 1740]],
  [[-140, 1572], [-170, 1680], [-200, 1800]],
]

function placeVillage(world: World, batch: Batch, signs: SignSpec[], colliders: { x: number; z: number; hx: number; hz: number; yaw: number; top: number }[], lamps: THREE.Vector3[]) {
  const rnd = mulberry32(9917)
  const placed: { x: number; z: number; r: number }[] = []
  const liftSegs: number[][] = []
  for (const l of LIFTS) for (let i = 0; i < l.stations.length - 1; i++) liftSegs.push([...l.stations[i], ...l.stations[i + 1]])
  const blocked = (x: number, z: number, r: number) => {
    for (const p of placed) if (Math.hypot(p.x - x, p.z - z) < p.r + r + 3) return true
    for (const s of liftSegs) if (segDist(x, z, s[0], s[1], s[2], s[3]) < r + 12) return true
    for (const st of Object.values(STATIONS)) if (Math.hypot(st[0] - x, st[1] - z) < r + 28) return true
    for (const [dx, dz] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]]) if (world.groomed(x + dx, z + dz) > 0.02) return true
    for (const street of STREETS) {
      for (let i = 0; i < street.length - 1; i++) if (segDist(x, z, street[i][0], street[i][1], street[i + 1][0], street[i + 1][1]) < r + 4.5) return true
    }
    if (Math.hypot(x - VILLAGE.center[0], z - VILLAGE.center[1]) > VILLAGE.radius + 30) return true
    return false
  }

  const put = (fn: (b: Builder) => Footprint, x: number, z: number, yaw: number, force = false) => {
    const b = new Builder(batch)
    const fp = fn(b)
    const r = Math.max(fp.hx, fp.hz)
    if (!force && blocked(x, z, r)) {
      b.local = []
      return false
    }
    // foundation: sit on the lowest corner, plinth down to the terrain
    let minH = Infinity, maxH = -Infinity
    for (const [cx, cz] of [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, 0]]) {
      const lx = cx * fp.hx, lz = cz * fp.hz
      const wx = x + lx * Math.cos(yaw) + lz * Math.sin(yaw)
      const wz = z - lx * Math.sin(yaw) + lz * Math.cos(yaw)
      const h = world.height(wx, wz)
      minH = Math.min(minH, h)
      maxH = Math.max(maxH, h)
    }
    const y = minH + 0.35
    b.box('stone', fp.hx * 2 - 0.6, maxH - minH + 1.5, fp.hz * 2 - 0.8, 0, -(maxH - minH + 1.5) / 2 + 0.1, 0)
    b.commit(x, y, z, yaw)
    for (const s of fp.signs) {
      const p = s.local.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw).add(new THREE.Vector3(x, y, z))
      signs.push({ text: s.text, sub: s.sub, pos: p, yaw, w: s.w, h: s.h, color: s.color })
    }
    placed.push({ x, z, r })
    colliders.push({ x, z, hx: fp.hx, hz: fp.hz, yaw, top: y + fp.height })
    return true
  }

  // key buildings near the gondola plaza
  const named: [string, (b: Builder) => Footprint][] = [
    ['hotel', (b) => hotel(b, rnd, 'HOTEL ALPENROSE')],
    ['shop', (b) => shop(b, rnd, 'KAYAK KİRALAMA', 'SKI RENTAL • SERVİS')],
    ['rest', (b) => restaurant(b, rnd, 'RESTAURANT KAMINSTUBE')],
    ['hotel', (b) => hotel(b, rnd, 'GRAND HOTEL EDELWEISS')],
    ['shop', (b) => shop(b, rnd, 'CAFÉ SCHNEEFLOCKE', 'KAHVE • PASTA')],
    ['shop', (b) => shop(b, rnd, 'KAYAK OKULU', 'SKI SCHOOL')],
    ['hotel', (b) => hotel(b, rnd, 'HOTEL BERGKRISTALL')],
    ['rest', (b) => restaurant(b, rnd, 'FONDUE STÜBLI')],
    ['shop', (b) => shop(b, rnd, 'SPOR MAĞAZASI', 'EKİPMAN • GİYİM')],
    ['hotel', (b) => hotel(b, rnd, 'GASTHOF ZUM ADLER')],
  ]
  let ni = 0
  for (const street of STREETS) {
    const pts = resample(street, 6)
    let acc = 0
    for (let i = 1; i < pts.length; i++) {
      acc += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
      if (acc < 26) continue
      const [x0, z0] = pts[i - 1]
      const [x1, z1] = pts[i]
      const dx = x1 - x0, dz = z1 - z0
      const len = Math.hypot(dx, dz) || 1
      const nx = -dz / len, nz = dx / len
      for (const side of [1, -1]) {
        const isNamed = ni < named.length && rnd() < 0.75
        const off = isNamed ? 20 : 13 + rnd() * 5
        const x = x0 + nx * side * off + dx / len * (rnd() - 0.5) * 4
        const z = z0 + nz * side * off + dz / len * (rnd() - 0.5) * 4
        // face the street
        const yaw = Math.atan2(-nx * side, -nz * side)
        const fn = isNamed ? named[ni][1] : (b: Builder) => chalet(b, rnd)
        if (put(fn, x, z, yaw)) {
          acc = 0
          if (isNamed) ni++
        }
      }
    }
  }
  // outskirts: scattered chalets
  for (let k = 0; k < 90; k++) {
    const a = rnd() * Math.PI * 2
    const d = 120 + rnd() * (VILLAGE.radius - 100)
    const x = VILLAGE.center[0] + Math.cos(a) * d
    const z = VILLAGE.center[1] + Math.sin(a) * d
    put((b) => chalet(b, rnd), x, z, rnd() * Math.PI * 2)
  }

  // street lamps & benches along streets
  for (const street of STREETS) {
    const pts = resample(street, 4)
    let acc = 0, side = 1
    for (let i = 1; i < pts.length; i++) {
      acc += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
      if (acc < 24) continue
      acc = 0
      side = -side
      const [x0, z0] = pts[i - 1]
      const [x1, z1] = pts[i]
      const len = Math.hypot(x1 - x0, z1 - z0) || 1
      const nx = -(z1 - z0) / len, nz = (x1 - x0) / len
      const x = x1 + nx * side * 5, z = z1 + nz * side * 5
      const y = world.height(x, z)
      const b = new Builder(batch)
      lamp(b)
      b.commit(x, y - 0.05, z, Math.atan2(-nx * side, -nz * side))
      lamps.push(new THREE.Vector3(x - nx * side * 0.85, y + 3.9, z - nz * side * 0.85))
      colliders.push({ x, z, hx: 0.2, hz: 0.2, yaw: 0, top: y + 4.5 })
      if (rnd() < 0.35) {
        const bb = new Builder(batch)
        bench(bb)
        const bx = x + (x1 - x0) / len * 3, bz = z + (z1 - z0) / len * 3
        bb.commit(bx, world.height(bx, bz), bz, Math.atan2(-nx * side, -nz * side))
      }
    }
  }

  // parking lot with cars
  const pc: [number, number] = [235, 1760]
  for (let row = 0; row < 3; row++)
    for (let k = 0; k < 7; k++) {
      if (rnd() < 0.25) continue
      const x = pc[0] - 20 + k * 2.9
      const z = pc[1] - 12 + row * 9
      const b = new Builder(batch)
      car(b, rnd)
      b.commit(x, world.height(x, z), z, row % 2 ? Math.PI : 0)
      colliders.push({ x, z, hx: 1.0, hz: 2.3, yaw: 0, top: world.height(x, z) + 1.8 })
    }
  signs.push({ text: 'P', sub: 'OTOPARK', pos: new THREE.Vector3(pc[0] - 26, world.height(pc[0] - 26, pc[1] - 18) + 2.6, pc[1] - 18), yaw: -0.4, w: 1.4, h: 1.6, color: '#ffffff', bg: '#1f5fbf' })
}

function placeMountain(world: World, batch: Batch, signs: SignSpec[], colliders: { x: number; z: number; hx: number; hz: number; yaw: number; top: number }[]) {
  const rnd = mulberry32(4242)
  const put = (fn: (b: Builder) => Footprint, x: number, z: number, yaw: number) => {
    const b = new Builder(batch)
    const fp = fn(b)
    let minH = Infinity, maxH = -Infinity
    for (const [cx, cz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const lx = cx * fp.hx, lz = cz * fp.hz
      const h = world.height(x + lx * Math.cos(yaw) + lz * Math.sin(yaw), z - lx * Math.sin(yaw) + lz * Math.cos(yaw))
      minH = Math.min(minH, h)
      maxH = Math.max(maxH, h)
    }
    const y = minH + 0.35
    b.box('stone', fp.hx * 2 - 0.6, maxH - minH + 2, fp.hz * 2 - 0.8, 0, -(maxH - minH + 2) / 2 + 0.1, 0)
    b.commit(x, y, z, yaw)
    for (const s of fp.signs) {
      const p = s.local.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw).add(new THREE.Vector3(x, y, z))
      signs.push({ text: s.text, sub: s.sub, pos: p, yaw, w: s.w, h: s.h, color: s.color })
    }
    colliders.push({ x, z, hx: fp.hx, hz: fp.hz, yaw, top: y + fp.height })
  }
  const poi = (id: string) => POIS.find((p) => p.id === id)!.pos
  put((b) => restaurant(b, rnd, 'BERGRESTAURANT MITTELSTATION'), poi('mid')[0] - 10, poi('mid')[1] - 18, 0.35)
  put((b) => restaurant(b, rnd, 'PANORAMA KAFE 2104', -1), poi('panorama')[0], poi('panorama')[1], 2.6)
  put((b) => hut(b, rnd), poi('hut')[0], poi('hut')[1], 0.8)
  put((b) => chapel(b), poi('chapel')[0], poi('chapel')[1], -0.5)

  // summit viewing terrace with summit cross
  const [sx, sz] = poi('summit')
  const sy = world.height(sx, sz)
  const b = new Builder(batch)
  b.box('woodLight', 14, 0.4, 9, 0, 0.6, 0)
  b.box('snow', 13.8, 0.1, 8.8, 0, 0.85, 0)
  for (let x = -7; x <= 7; x += 1.4) {
    b.box('woodDark', 0.12, 1.1, 0.12, x, 1.3, 4.5)
    b.box('woodDark', 0.12, 1.1, 0.12, x, 1.3, -4.5)
  }
  b.box('woodDark', 14.2, 0.1, 0.12, 0, 1.85, 4.5)
  b.box('woodDark', 14.2, 0.1, 0.12, 0, 1.85, -4.5)
  for (let z = -4.5; z <= 4.5; z += 1.5) b.box('woodDark', 0.12, 1.1, 0.12, 7, 1.3, z)
  b.box('woodDark', 0.12, 0.1, 9.1, 7, 1.85, 0)
  // summit cross (Gipfelkreuz)
  b.box('woodDark', 0.35, 6.5, 0.35, -5, 3.9, -2.5)
  b.box('woodDark', 3.0, 0.35, 0.35, -5, 5.6, -2.5)
  b.box('metal', 0.8, 0.8, 0.06, -5, 5.6, -2.3)
  // telescope
  b.cyl('metal', 0.07, 0.07, 1.2, 3, 1.4, 3.5, 8)
  b.cyl('metal', 0.12, 0.09, 0.7, 3, 2.05, 3.65, 10, 1.2)
  b.commit(sx, sy, sz, 0.3)
  colliders.push({ x: sx, z: sz, hx: 7, hz: 4.5, yaw: 0.3, top: sy + 2 })
  signs.push({ text: 'ZİRVE 2672 m', sub: 'Alpenglühen • Gipfel', pos: new THREE.Vector3(sx + 1, sy + 2.6, sz + 4.4).sub(new THREE.Vector3(sx, sy, sz)).applyAxisAngle(new THREE.Vector3(0, 1, 0), 0.3).add(new THREE.Vector3(sx, sy, sz)), yaw: 0.3, w: 2.8, h: 1.0, color: '#f2e6c8' })
}

function placeSignage(world: World, batch: Batch, signs: SignSpec[], markers: { pos: THREE.Vector3; color: number; top: boolean }[]) {
  // piste start signposts and edge markers
  for (const p of PISTES) {
    const pts = resample(p.points, 4)
    const info = DIFFICULTY_INFO[p.difficulty]
    const k = Math.min(6, pts.length - 1)
    const [x0, z0] = pts[k]
    const [x1, z1] = pts[k + 1]
    const len = Math.hypot(x1 - x0, z1 - z0) || 1
    const nx = -(z1 - z0) / len, nz = (x1 - x0) / len
    const sx = x0 + nx * (p.width / 2 + 3), sz = z0 + nz * (p.width / 2 + 3)
    const sy = world.height(sx, sz)
    const b = new Builder(batch)
    b.cyl('woodDark', 0.08, 0.08, 2.8, 0, 1.4, 0, 6)
    b.commit(sx, sy, sz, 0)
    signs.push({ text: `${p.id}  ${p.name.toUpperCase()}`, sub: info.label, pos: new THREE.Vector3(sx, sy + 2.3, sz), yaw: Math.atan2(-(x1 - x0), -(z1 - z0)), w: 2.2, h: 0.65, color: '#ffffff', bg: p.difficulty === 'black' ? '#15171a' : info.color })
    // edge markers every ~36 m
    let acc = 0
    for (let i = 1; i < pts.length - 1; i++) {
      acc += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
      if (acc < 36) continue
      acc = 0
      const [ax, az] = pts[i - 1]
      const [bx, bz] = pts[i + 1]
      const l = Math.hypot(bx - ax, bz - az) || 1
      const mx = -(bz - az) / l, mz = (bx - ax) / l
      for (const side of [-1, 1]) {
        const x = pts[i][0] + mx * side * (p.width / 2 + 1.2)
        const z = pts[i][1] + mz * side * (p.width / 2 + 1.2)
        markers.push({ pos: new THREE.Vector3(x, world.height(x, z), z), color: info.hex, top: side > 0 })
      }
    }
  }
  // lift station boards
  for (const l of LIFTS) {
    const [x, z] = l.stations[0]
    const [x1, z1] = l.stations[1]
    const d = Math.hypot(x1 - x, z1 - z)
    const yaw = Math.atan2(x1 - x, z1 - z)
    const px = x - (x1 - x) / d * 14 + (z1 - z) / d * 9
    const pz = z - (z1 - z) / d * 14 - (x1 - x) / d * 9
    const py = world.height(px, pz)
    const b = new Builder(batch)
    for (const s of [-1, 1]) b.cyl('woodDark', 0.1, 0.1, 3.2, s * 1.3, 1.6, 0, 6)
    b.box('roof', 3.2, 0.1, 0.6, 0, 3.25, 0)
    b.box('snow', 3.1, 0.12, 0.5, 0, 3.36, 0)
    b.commit(px, py, pz, yaw + Math.PI)
    signs.push({ text: l.name.toUpperCase(), sub: `${l.stationNames.join(' → ')}  •  E: Bin`, pos: new THREE.Vector3(px, py + 2.5, pz), yaw: yaw + Math.PI, w: 2.6, h: 0.9, color: '#ffffff', bg: '#20262f', accent: '#e0353b' })
  }
}

function signTexture(s: SignSpec) {
  const W = 512, H = Math.max(96, Math.round((512 * s.h) / s.w))
  return canvasTexture(W, H, (g) => {
    g.fillStyle = s.bg ?? '#3a2618'
    g.fillRect(0, 0, W, H)
    if (!s.bg) {
      // wood grain board
      for (let y = 0; y < H; y += 3) {
        g.fillStyle = `rgba(0,0,0,${0.05 + 0.08 * tfbm(0.3, y / H, 4, 2, 7)})`
        g.fillRect(0, y, W, 2)
      }
    }
    g.strokeStyle = s.accent ?? 'rgba(255,255,255,0.35)'
    g.lineWidth = 6
    g.strokeRect(6, 6, W - 12, H - 12)
    g.fillStyle = s.color
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    const big = Math.min(H * (s.sub ? 0.42 : 0.6), (W * 1.5) / Math.max(4, s.text.length))
    g.font = `700 ${big}px Georgia, 'Times New Roman', serif`
    if (s.bg) g.font = `800 ${big}px Inter, system-ui, sans-serif`
    g.fillText(s.text, W / 2, s.sub ? H * 0.4 : H / 2)
    if (s.sub) {
      g.font = `600 ${Math.min(H * 0.22, big * 0.55)}px Inter, system-ui, sans-serif`
      g.fillText(s.sub, W / 2, H * 0.75)
    }
  })
}

export function Village() {
  const world = getWorld()
  const res = useMemo(() => {
    const batch = new Batch()
    const signs: SignSpec[] = []
    const colliders: { x: number; z: number; hx: number; hz: number; yaw: number; top: number }[] = []
    const lamps: THREE.Vector3[] = []
    const markers: { pos: THREE.Vector3; color: number; top: boolean }[] = []
    placeVillage(world, batch, signs, colliders, lamps)
    placeMountain(world, batch, signs, colliders)
    placeSignage(world, batch, signs, markers)
    for (const c of colliders) world.addCollider({ kind: 'box', x: c.x, z: c.z, hx: c.hx, hz: c.hz, rot: c.yaw, top: c.top })

    // materials
    const wd = makeWoodPlanks([0.36, 0.22, 0.13], 3)
    const wl = makeWoodPlanks([0.62, 0.44, 0.27], 5)
    const st = makeStoneWall(3)
    const pl = makePlaster([0.93, 0.9, 0.84], 5)
    const rf = makeRoof([0.33, 0.24, 0.19], 8)
    const rm = makeRoof([0.3, 0.33, 0.36], 12)
    const glassLit = new THREE.MeshStandardMaterial({ color: '#2a2016', emissive: new THREE.Color('#ffb860'), emissiveIntensity: 0.2, roughness: 0.15, metalness: 0.3 })
    const lampGlow = new THREE.MeshStandardMaterial({ color: '#fff3d6', emissive: new THREE.Color('#ffd28a'), emissiveIntensity: 0.3, roughness: 0.3 })
    const mats: Record<MatKey, THREE.Material> = {
      stone: new THREE.MeshStandardMaterial({ map: st.map, normalMap: st.normalMap, roughness: 0.92 }),
      woodDark: new THREE.MeshStandardMaterial({ map: wd.map, normalMap: wd.normalMap, roughnessMap: wd.roughnessMap, roughness: 1 }),
      woodLight: new THREE.MeshStandardMaterial({ map: wl.map, normalMap: wl.normalMap, roughnessMap: wl.roughnessMap, roughness: 1 }),
      plaster: new THREE.MeshStandardMaterial({ map: pl.map, normalMap: pl.normalMap, roughness: 0.95 }),
      roof: new THREE.MeshStandardMaterial({ map: rf.map, normalMap: rf.normalMap, roughness: 0.85 }),
      roofMetal: new THREE.MeshStandardMaterial({ map: rm.map, normalMap: rm.normalMap, roughness: 0.5, metalness: 0.5 }),
      snow: new THREE.MeshStandardMaterial({ color: '#f3f6fb', roughness: 0.82 }),
      glassLit,
      glassDark: new THREE.MeshPhysicalMaterial({ color: '#1a232c', roughness: 0.05, metalness: 0.2, envMapIntensity: 1.5 }),
      frame: new THREE.MeshStandardMaterial({ color: '#f1ece2', roughness: 0.6 }),
      metal: new THREE.MeshStandardMaterial({ color: '#4a4f56', roughness: 0.4, metalness: 0.8 }),
      trim: new THREE.MeshStandardMaterial({ color: '#7a1d1d', roughness: 0.6 }),
      concrete: new THREE.MeshStandardMaterial({ color: '#9a9a96', roughness: 0.95 }),
      road: new THREE.MeshStandardMaterial({ color: '#b8b2aa', roughness: 0.95 }),
      lampGlow,
      carPaint0: new THREE.MeshPhysicalMaterial({ color: '#8f1b1b', roughness: 0.25, metalness: 0.6, clearcoat: 1 }),
      carPaint1: new THREE.MeshPhysicalMaterial({ color: '#1f3b66', roughness: 0.25, metalness: 0.6, clearcoat: 1 }),
      carPaint2: new THREE.MeshPhysicalMaterial({ color: '#d9dcdf', roughness: 0.25, metalness: 0.5, clearcoat: 1 }),
      carPaint3: new THREE.MeshPhysicalMaterial({ color: '#202225', roughness: 0.25, metalness: 0.6, clearcoat: 1 }),
      tire: new THREE.MeshStandardMaterial({ color: '#151515', roughness: 0.9 }),
      fabricRed: new THREE.MeshStandardMaterial({ color: '#a3242a', roughness: 0.8 }),
      fabricBlue: new THREE.MeshStandardMaterial({ color: '#1f4a8a', roughness: 0.8 }),
      ice: new THREE.MeshPhysicalMaterial({ color: '#dcefff', roughness: 0.1, transmission: 0, transparent: true, opacity: 0.85 }),
      chimney: new THREE.MeshStandardMaterial({ map: st.map, normalMap: st.normalMap, color: '#b8b0a6', roughness: 0.9 }),
    }
    // real scanned surfaces (CC0, Poly Haven) replace the procedural ones when available.
    // Building UVs are planar at 0.35 per metre, i.e. one texture tile ≈ 2.9 m.
    const real = (key: MatKey, slug: PHTexture, repeat: number, color?: string) => {
      const set = phSet(slug, repeat)
      if (!set) return
      const m = mats[key] as THREE.MeshStandardMaterial
      applySet(m, set, { ao: 0.7 })
      if (color) m.color.set(color)
    }
    real('stone', 'stone_wall', 1.1)
    real('chimney', 'stone_wall', 1.4, '#c9c2b8')
    real('woodDark', 'weathered_planks', 1)
    real('woodLight', 'wood_planks', 1, '#e8d2b4')
    real('plaster', 'plastered_wall', 0.8, '#f4efe6')
    real('roof', 'roof_slates_02', 0.8)
    real('concrete', 'concrete_wall_004', 0.6)

    const meshes: THREE.Mesh[] = []
    for (const [key, list] of batch.parts) {
      if (!list.length) continue
      // split very large batches into chunks to keep frustum culling useful
      const geo = mergeGeometries(list.map((g) => {
        for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name)
        if (!g.getAttribute('uv')) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.getAttribute('position').count * 2), 2))
        return g
      }))
      if (!geo) continue
      geo.computeBoundingSphere()
      const m = new THREE.Mesh(geo, mats[key])
      m.castShadow = key !== 'glassLit' && key !== 'lampGlow' && key !== 'ice'
      m.receiveShadow = true
      m.matrixAutoUpdate = false
      meshes.push(m)
    }

    // roads: packed-snow ribbons
    const roadGeos: THREE.BufferGeometry[] = []
    for (const street of STREETS) {
      const pts = resample(street, 3)
      const pos: number[] = [], idx: number[] = [], uv: number[] = []
      pts.forEach((p, i) => {
        const q = pts[Math.min(pts.length - 1, i + 1)], r = pts[Math.max(0, i - 1)]
        const l = Math.hypot(q[0] - r[0], q[1] - r[1]) || 1
        const nx = -(q[1] - r[1]) / l, nz = (q[0] - r[0]) / l
        for (const s of [-1, 1]) {
          const x = p[0] + nx * s * 3.6, z = p[1] + nz * s * 3.6
          pos.push(x, world.height(x, z) + 0.06, z)
          uv.push(s * 0.5 + 0.5, i * 0.3)
        }
        if (i > 0) {
          const a = (i - 1) * 2
          idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2)
        }
      })
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
      g.setIndex(idx)
      g.computeVertexNormals()
      roadGeos.push(g.toNonIndexed())
    }
    const roadTex = canvasTexture(128, 256, (g) => {
      g.fillStyle = '#c9c4bc'
      g.fillRect(0, 0, 128, 256)
      for (let y = 0; y < 256; y++) for (let x = 0; x < 128; x++) {
        const tire = Math.exp(-(((x - 36) / 9) ** 2)) + Math.exp(-(((x - 92) / 9) ** 2))
        const n = tfbm(x / 128, y / 256, 8, 3, 3)
        const v = 205 - tire * 40 - n * 30
        g.fillStyle = `rgb(${v},${v - 4},${v - 9})`
        g.fillRect(x, y, 1, 1)
      }
    })
    roadTex.wrapT = THREE.RepeatWrapping
    const roadMat = new THREE.MeshStandardMaterial({ map: roadTex, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 })
    const road = new THREE.Mesh(mergeGeometries(roadGeos), roadMat)
    road.receiveShadow = true
    meshes.push(road)

    // frozen lake
    const lakeY = world.height(LAKE.center[0], LAKE.center[1]) + 0.08
    const lake = new THREE.Mesh(new THREE.CircleGeometry(LAKE.radius * 0.95, 64), new THREE.MeshPhysicalMaterial({ color: '#cfe4f2', roughness: 0.12, metalness: 0.05, clearcoat: 1, clearcoatRoughness: 0.08 }))
    lake.rotation.x = -Math.PI / 2
    lake.position.set(LAKE.center[0], lakeY, LAKE.center[1])
    lake.receiveShadow = true
    meshes.push(lake)

    // signs: individual textured planes
    const signMeshes = signs.map((s) => {
      const tex = signTexture(s)
      const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.7, emissive: new THREE.Color('#ffffff'), emissiveMap: tex, emissiveIntensity: 0.05 })
      const grp = new THREE.Group()
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(s.w, s.h), mat)
      plane.position.z = 0.04
      const back = new THREE.Mesh(new THREE.BoxGeometry(s.w + 0.12, s.h + 0.12, 0.06), mats.woodDark)
      back.castShadow = true
      grp.add(back, plane)
      const back2 = plane.clone()
      back2.rotation.y = Math.PI
      back2.position.z = -0.04
      grp.add(back2)
      grp.position.copy(s.pos)
      grp.rotation.y = s.yaw
      return grp
    })

    // piste map board at the gondola plaza
    const boardTex = canvasTexture(1024, 1024, (g) => {
      g.drawImage(getMapBase(), 0, 0, 1024, 1024)
      drawMapLabels(g, 1, [], false)
      g.fillStyle = 'rgba(20,24,30,0.85)'
      g.fillRect(0, 0, 1024, 70)
      g.fillStyle = '#fff'
      g.font = '700 40px Georgia, serif'
      g.fillText('ALPENGLÜHEN — PİST HARİTASI', 24, 50)
    })
    const board = new THREE.Group()
    {
      const bx = STATIONS.villageGondola[0] - 26, bz = STATIONS.villageGondola[1] + 30
      const by = world.height(bx, bz)
      const face = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 4.2), new THREE.MeshStandardMaterial({ map: boardTex, roughness: 0.5, emissive: new THREE.Color('#fff'), emissiveMap: boardTex, emissiveIntensity: 0.05 }))
      face.position.set(0, 3.0, 0.08)
      const frame = new THREE.Mesh(new THREE.BoxGeometry(4.6, 4.6, 0.15), mats.woodDark)
      frame.position.set(0, 3.0, 0)
      const roof = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.15, 1.0), mats.roof)
      roof.position.set(0, 5.45, 0.2)
      const roofSnow = new THREE.Mesh(new THREE.BoxGeometry(5.1, 0.15, 0.9), mats.snow)
      roofSnow.position.set(0, 5.58, 0.2)
      board.add(face, frame, roof, roofSnow)
      for (const s of [-1, 1]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 5.5, 8), mats.woodDark)
        post.position.set(s * 2.4, 2.75, 0)
        post.castShadow = true
        board.add(post)
      }
      board.position.set(bx, by, bz)
      board.rotation.y = Math.PI * 0.85
      frame.castShadow = true
      world.addCollider({ kind: 'box', x: bx, z: bz, hx: 2.6, hz: 0.4, rot: board.rotation.y, top: by + 6 })
    }

    // piste marker poles (instanced, coloured)
    const poleGeo = new THREE.CylinderGeometry(0.035, 0.035, 2.0, 6)
    poleGeo.translate(0, 1.0, 0)
    const poleMat = new THREE.MeshStandardMaterial({ roughness: 0.5 })
    const poles = new THREE.InstancedMesh(poleGeo, poleMat, markers.length)
    const topGeo = new THREE.CylinderGeometry(0.037, 0.037, 0.4, 6)
    topGeo.translate(0, 1.8, 0)
    const tops = new THREE.InstancedMesh(topGeo, new THREE.MeshStandardMaterial({ color: '#ff6a00', roughness: 0.5, emissive: '#ff6a00', emissiveIntensity: 0.1 }), markers.length)
    const m4 = new THREE.Matrix4()
    let ti = 0
    markers.forEach((mk, i) => {
      m4.makeTranslation(mk.pos.x, mk.pos.y - 0.15, mk.pos.z)
      poles.setMatrixAt(i, m4)
      poles.setColorAt(i, new THREE.Color(mk.color))
      if (mk.top) tops.setMatrixAt(ti++, m4)
    })
    tops.count = ti
    poles.computeBoundingSphere()
    tops.computeBoundingSphere()
    poles.castShadow = true

    return { meshes, signMeshes, board, poles, tops, glassLit, lampGlow, lamps, mats }
  }, [world])

  useEffect(() => () => {
    for (const m of res.meshes) m.geometry.dispose()
    Object.values(res.mats).forEach((m) => m.dispose())
  }, [res])

  useFrame(() => {
    const night = atmosphere.night
    const dusk = 1 - atmosphere.daylight
    res.glassLit.emissiveIntensity = 0.15 + dusk * 1.6 + atmosphere.weather.overcast * 0.2
    res.lampGlow.emissiveIntensity = 0.1 + Math.max(night, dusk * 0.8) * 6
  })

  return (
    <group>
      {res.meshes.map((m, i) => <primitive key={i} object={m} />)}
      {res.signMeshes.map((m, i) => <primitive key={'s' + i} object={m} />)}
      <primitive object={res.board} />
      <primitive object={res.poles} />
      <primitive object={res.tops} />
    </group>
  )
}
