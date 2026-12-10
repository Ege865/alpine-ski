/**
 * Piste furniture seen at real resorts: red B-net safety fences along race runs and hazardous
 * edges (soft colliders that catch the skier), numbered piste discs on orange poles facing the
 * skiers coming down, and feather flags at every run's start.
 */
import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { getWorld, type World } from './World'
import { planNets } from './pisteNets'
import { PISTES, DIFFICULTY_INFO } from './layout'
import { resample } from './worldgen'

const NET_H = 1.55

function netTexture() {
  const c = document.createElement('canvas')
  c.width = c.height = 256
  const g = c.getContext('2d')!
  g.clearRect(0, 0, 256, 256)
  // diamond mesh
  g.strokeStyle = '#e2361b'
  g.lineWidth = 3.2
  for (let i = -256; i <= 512; i += 26) {
    g.beginPath(); g.moveTo(i, 256); g.lineTo(i + 256, 0); g.stroke()
    g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 256, 256); g.stroke()
  }
  // top rope band and bottom band (v = 1 is the top of the net)
  g.fillStyle = '#b81f12'
  g.fillRect(0, 0, 256, 14)
  g.fillRect(0, 246, 256, 10)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.wrapS = THREE.RepeatWrapping
  t.anisotropy = 8
  return t
}

function discTexture(id: number, bg: string, fg: string) {
  const c = document.createElement('canvas')
  c.width = c.height = 128
  const g = c.getContext('2d')!
  g.clearRect(0, 0, 128, 128)
  g.fillStyle = '#ffffff'
  g.beginPath(); g.arc(64, 64, 62, 0, Math.PI * 2); g.fill()
  g.fillStyle = bg
  g.beginPath(); g.arc(64, 64, 55, 0, Math.PI * 2); g.fill()
  g.fillStyle = fg
  g.font = '700 64px "Segoe UI", Helvetica, Arial, sans-serif'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText(String(id), 64, 68)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

function flagTexture() {
  const c = document.createElement('canvas')
  c.width = 128
  c.height = 512
  const g = c.getContext('2d')!
  const gr = g.createLinearGradient(0, 0, 128, 0)
  gr.addColorStop(0, '#b3121f')
  gr.addColorStop(1, '#d72a2a')
  g.fillStyle = gr
  g.fillRect(0, 0, 128, 512)
  // mountain logo and vertical name
  g.fillStyle = '#ffffff'
  g.beginPath(); g.moveTo(24, 96); g.lineTo(56, 40); g.lineTo(72, 66); g.lineTo(84, 50); g.lineTo(106, 96); g.closePath(); g.fill()
  g.save()
  g.translate(78, 120)
  g.rotate(Math.PI / 2)
  g.font = '800 46px "Segoe UI", Helvetica, Arial, sans-serif'
  g.fillText('ALPENGLÜHEN', 0, 0)
  g.restore()
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

function build(world: World) {
  const group = new THREE.Group()
  const disposables: { dispose(): void }[] = []

  // ------------------------------------------------------------------ safety nets
  const runs = planNets(world)
  const pos: number[] = [], uv: number[] = [], idx: number[] = []
  const posts: THREE.Vector3[] = []
  for (const r of runs) {
    let u = 0
    const base = pos.length / 3
    // vertices at every post and a sagging midpoint between posts
    const pts: { x: number; z: number; sag: number; post: boolean }[] = []
    for (let i = 0; i < r.pts.length; i++) {
      pts.push({ x: r.pts[i][0], z: r.pts[i][1], sag: 0, post: true })
      if (i < r.pts.length - 1) pts.push({ x: (r.pts[i][0] + r.pts[i + 1][0]) / 2, z: (r.pts[i][1] + r.pts[i + 1][1]) / 2, sag: 0.09, post: false })
    }
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i]
      if (i > 0) u += Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z) / 1.6
      const y = world.height(p.x, p.z)
      pos.push(p.x, y - 0.12, p.z, p.x, y + NET_H - p.sag, p.z)
      uv.push(u, 0, u, 1)
      if (p.post) posts.push(new THREE.Vector3(p.x, y, p.z))
      if (i > 0) {
        const a = base + (i - 1) * 2, b = base + i * 2
        idx.push(a, b, a + 1, b, b + 1, a + 1)
      }
    }
    // soft colliders, one per segment between posts
    for (let i = 0; i < r.pts.length - 1; i++) {
      const [x0, z0] = r.pts[i], [x1, z1] = r.pts[i + 1]
      const len = Math.hypot(x1 - x0, z1 - z0)
      const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2
      world.addCollider({ kind: 'box', x: mx, z: mz, hx: 0.08, hz: len / 2 + 0.05, rot: Math.atan2(x1 - x0, z1 - z0), top: world.height(mx, mz) + NET_H, net: true })
    }
  }
  if (idx.length) {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
    g.setIndex(idx)
    g.computeVertexNormals()
    const tex = netTexture()
    const m = new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.35, side: THREE.DoubleSide, roughness: 0.8, alphaToCoverage: true })
    const mesh = new THREE.Mesh(g, m)
    mesh.castShadow = true
    group.add(mesh)
    disposables.push(g, m, tex)

    const postGeo = new THREE.CylinderGeometry(0.028, 0.034, NET_H + 0.35, 6)
    postGeo.translate(0, (NET_H + 0.35) / 2 - 0.25, 0)
    const postMat = new THREE.MeshStandardMaterial({ color: '#c42a17', roughness: 0.5 })
    const inst = new THREE.InstancedMesh(postGeo, postMat, posts.length)
    const m4 = new THREE.Matrix4()
    posts.forEach((p, i) => inst.setMatrixAt(i, m4.makeTranslation(p.x, p.y, p.z)))
    inst.computeBoundingSphere()
    inst.castShadow = true
    group.add(inst)
    disposables.push(postGeo, postMat)
  }

  // ------------------------------------------------------------------ numbered piste discs
  const poleGeo = new THREE.CylinderGeometry(0.035, 0.04, 2.2, 6)
  poleGeo.translate(0, 1.1 - 0.2, 0)
  const poleMat = new THREE.MeshStandardMaterial({ color: '#ff6a13', roughness: 0.5 })
  disposables.push(poleGeo, poleMat)
  const polePts: THREE.Vector3[] = []
  for (const p of PISTES) {
    const pts = resample(p.points, 4)
    const info = DIFFICULTY_INFO[p.difficulty]
    const quads: THREE.BufferGeometry[] = []
    for (let k = 12; k < pts.length - 8; k += 38) {
      const a = pts[k - 1], b = pts[k + 1]
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
      const tx = (b[0] - a[0]) / l, tz = (b[1] - a[1]) / l
      // right-hand edge when skiing down, just outside the groomed width
      const ax = tz, az = -tx
      const x = pts[k][0] + ax * (p.width / 2 + 2.4), z = pts[k][1] + az * (p.width / 2 + 2.4)
      if (world.features.occupied(x, z, 3)) continue
      const y = world.height(x, z)
      polePts.push(new THREE.Vector3(x, y, z))
      const q = new THREE.PlaneGeometry(0.5, 0.5)
      // faces uphill, towards the skiers coming down
      q.rotateY(Math.atan2(-tx, -tz))
      q.translate(x - tx * 0.05, y + 1.75, z - tz * 0.05)
      quads.push(q)
    }
    if (!quads.length) continue
    const geo = mergeGeometries(quads)
    const tex = discTexture(p.id, p.difficulty === 'black' ? '#15171a' : info.color, '#ffffff')
    const mat = new THREE.MeshStandardMaterial({ map: tex, transparent: false, alphaTest: 0.5, roughness: 0.55, side: THREE.DoubleSide })
    group.add(new THREE.Mesh(geo, mat))
    disposables.push(geo, tex, mat)
  }

  // ------------------------------------------------------------------ feather flags at run starts
  const flagTex = flagTexture()
  const flagMat = new THREE.MeshStandardMaterial({ map: flagTex, side: THREE.DoubleSide, roughness: 0.75 })
  const flags: THREE.BufferGeometry[] = []
  for (const p of PISTES) {
    const pts = resample(p.points, 4)
    const k = Math.min(4, pts.length - 2)
    const a = pts[k - 1], b = pts[k + 1]
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    const tx = (b[0] - a[0]) / l, tz = (b[1] - a[1]) / l
    for (const side of [-1, 1]) {
      const x = pts[k][0] + tz * side * (p.width / 2 + 1.5), z = pts[k][1] - tx * side * (p.width / 2 + 1.5)
      if (world.features.occupied(x, z, 3)) continue
      const y = world.height(x, z)
      polePts.push(new THREE.Vector3(x, y, z), new THREE.Vector3(x, y, z)) // tall flag pole (two segments)
      // flag cloth: a slightly bowed strip hanging off the pole, its face across the run
      const cloth = new THREE.PlaneGeometry(0.78, 2.7, 4, 1)
      const pa = cloth.attributes.position as THREE.BufferAttribute
      for (let i = 0; i < pa.count; i++) {
        const u = pa.getX(i) / 0.78 + 0.5
        pa.setZ(i, Math.sin(u * Math.PI) * 0.12)
        // feather shape: the free edge is shorter at the bottom
        if (pa.getY(i) < 0) pa.setY(i, pa.getY(i) + u * 0.35)
      }
      cloth.computeVertexNormals()
      cloth.translate(0.42, 0, 0)
      cloth.rotateY(Math.atan2(-tx, -tz) + (side > 0 ? 0 : Math.PI))
      cloth.translate(x, y + 2.35, z)
      flags.push(cloth)
    }
  }
  if (flags.length) {
    const geo = mergeGeometries(flags)
    const mesh = new THREE.Mesh(geo, flagMat)
    mesh.castShadow = true
    group.add(mesh)
    disposables.push(geo)
  }
  disposables.push(flagTex, flagMat)

  const poles = new THREE.InstancedMesh(poleGeo, poleMat, polePts.length)
  const m4 = new THREE.Matrix4()
  const seen = new Map<string, number>()
  polePts.forEach((p, i) => {
    // a doubled point is a flag pole: stack the second segment on top of the first
    const key = `${p.x.toFixed(2)},${p.z.toFixed(2)}`
    const n = seen.get(key) ?? 0
    seen.set(key, n + 1)
    poles.setMatrixAt(i, m4.makeTranslation(p.x, p.y + n * 2.15, p.z))
    world.addCollider({ kind: 'circle', x: p.x, z: p.z, r: 0.06, top: p.y + 2, hard: false })
  })
  poles.computeBoundingSphere()
  poles.castShadow = true
  group.add(poles)

  return { group, disposables, nets: runs.length }
}

export function PisteFurniture() {
  const world = getWorld()
  const built = useMemo(() => build(world), [world])
  useEffect(() => () => built.disposables.forEach((d) => d.dispose()), [built])
  return <primitive object={built.group} />
}
