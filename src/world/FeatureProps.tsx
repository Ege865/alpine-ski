/**
 * Renders the built terrain features (snowpark kickers, rollers, cliff drops) with the shared
 * terrain material so they blend into the slope, plus park furniture: dye lines on lips and
 * knuckles, marker poles, size boards, the park entrance sign and drop warning signs.
 */
import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { getWorld, type World } from './World'
import { acquireTerrainMaterial, releaseTerrainMaterial } from './terrainMaterial'
import { canvasTexture } from './textures'
import { kickerOffset, type Feature, type Kicker } from './features'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

const _n = new THREE.Vector3()

function surfaceMesh(world: World, f: Feature, material: THREE.Material) {
  const F = world.features
  const step = f.kind === 'drop' ? 0.28 : 0.35
  const ns = Math.ceil((f.s1 - f.s0) / step) + 1
  const nt = Math.ceil((f.t1 - f.t0) / step) + 1
  const pos = new Float32Array(ns * nt * 3)
  const nor = new Float32Array(ns * nt * 3)
  const on = new Uint8Array(ns * nt)
  for (let i = 0; i < ns; i++) {
    const s = Math.min(f.s1, f.s0 + i * step)
    for (let j = 0; j < nt; j++) {
      const t = Math.min(f.t1, f.t0 + j * step)
      const [x, z] = F.toWorld(f, s, t)
      const b = F.bumpOf(f, x, z)
      const k = i * nt + j
      on[k] = b > 0.004 ? 1 : 0
      // untouched vertices tuck just under the terrain so the seam never z-fights
      const y = world.height(x, z) - (on[k] ? 0 : 0.08)
      pos.set([x, y, z], k * 3)
      world.normal(x, z, _n)
      nor.set([_n.x, _n.y, _n.z], k * 3)
    }
  }
  const idx: number[] = []
  for (let i = 0; i < ns - 1; i++)
    for (let j = 0; j < nt - 1; j++) {
      const a = i * nt + j, b = a + nt, c = a + 1, d = b + 1
      if (!(on[a] || on[b] || on[c] || on[d])) continue
      // feature axes may be mirrored relative to world xz: keep triangles front facing up
      idx.push(a, c, b, c, d, b)
    }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3))
  g.setIndex(idx)
  // make sure the winding faces up
  const p0 = new THREE.Vector3().fromArray(pos, idx[0] * 3), p1 = new THREE.Vector3().fromArray(pos, idx[1] * 3), p2 = new THREE.Vector3().fromArray(pos, idx[2] * 3)
  const fn = new THREE.Vector3().subVectors(p1, p0).cross(new THREE.Vector3().subVectors(p2, p0))
  if (fn.y < 0) {
    for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]]
    g.setIndex(idx)
  }
  g.computeBoundingSphere()
  const m = new THREE.Mesh(g, material)
  m.receiveShadow = true
  m.castShadow = true
  return m
}

/** thin strip lying on the surface between s0..s1 across |t| < hw */
function surfaceStrip(world: World, f: Feature, s0: number, s1: number, hw: number, lift = 0.015) {
  const F = world.features
  const nsSeg = Math.max(1, Math.ceil((s1 - s0) / 0.12)), ntSeg = Math.max(2, Math.ceil((2 * hw) / 0.4))
  const pos: number[] = [], idx: number[] = []
  for (let i = 0; i <= nsSeg; i++)
    for (let j = 0; j <= ntSeg; j++) {
      const s = s0 + ((s1 - s0) * i) / nsSeg, t = -hw + (2 * hw * j) / ntSeg
      const [x, z] = F.toWorld(f, s, t)
      world.normal(x, z, _n)
      const y = world.height(x, z)
      pos.push(x + _n.x * lift, y + _n.y * lift, z + _n.z * lift)
    }
  for (let i = 0; i < nsSeg; i++)
    for (let j = 0; j < ntSeg; j++) {
      const a = i * (ntSeg + 1) + j, b = a + ntSeg + 1
      idx.push(a, a + 1, b, a + 1, b + 1, b)
    }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setIndex(idx)
  g.computeVertexNormals()
  // ensure normals point up
  const nArr = g.getAttribute('normal') as THREE.BufferAttribute
  if (nArr.getY(0) < 0) for (let i = 0; i < nArr.count; i++) nArr.setXYZ(i, -nArr.getX(i), -nArr.getY(i), -nArr.getZ(i))
  return g
}

function signTexture(title: string, sub: string, bg: string, fg: string, stripes = false) {
  return canvasTexture(256, 192, (g) => {
    g.fillStyle = bg
    g.fillRect(0, 0, 256, 192)
    if (stripes) {
      g.fillStyle = '#111'
      for (let x = -192; x < 256; x += 48) {
        g.beginPath()
        g.moveTo(x, 192); g.lineTo(x + 24, 192); g.lineTo(x + 24 + 40, 152); g.lineTo(x + 40, 152)
        g.fill()
      }
    }
    g.strokeStyle = fg
    g.lineWidth = 8
    g.strokeRect(8, 8, 240, 176)
    g.fillStyle = fg
    g.textAlign = 'center'
    g.font = `800 ${title.length > 6 ? 46 : 92}px Inter, Arial, sans-serif`
    g.fillText(title, 128, title.length > 6 ? 84 : 108)
    g.font = '700 26px Inter, Arial, sans-serif'
    g.fillText(sub, 128, stripes ? 140 : 160)
  })
}

export function Features() {
  const world = getWorld()
  const shared = useMemo(() => acquireTerrainMaterial(world.surfaceTexture), [world])

  const built = useMemo(() => {
    const group = new THREE.Group()
    group.name = 'features'
    const disposables: { dispose(): void }[] = []
    const F = world.features
    for (const f of F.list) group.add(surfaceMesh(world, f, shared.material))

    // --- dye lines on lips and knuckles (blue park dye)
    const dye: THREE.BufferGeometry[] = []
    for (const k of F.kickers) {
      dye.push(surfaceStrip(world, k, k.Lr - 0.35, k.Lr - 0.02, k.W / 2 - 0.1))
      dye.push(surfaceStrip(world, k, k.Lr + k.Lt + 0.1, k.Lr + k.Lt + 0.45, k.W / 2 - 0.1))
    }
    const dyeMat = new THREE.MeshStandardMaterial({ color: '#2b63d9', roughness: 0.9, transparent: true, opacity: 0.75, polygonOffset: true, polygonOffsetFactor: -2 })
    const dyeGeo = mergeGeometries(dye)
    dye.forEach((g) => g.dispose())
    const dyeMesh = new THREE.Mesh(dyeGeo, dyeMat)
    dyeMesh.receiveShadow = true
    group.add(dyeMesh)
    disposables.push(dyeGeo, dyeMat)

    // --- marker poles (orange, black tip)
    const poles: [number, number, number][] = [] // x, z, height
    const addPole = (f: Feature, s: number, t: number, h = 1.5) => {
      const [x, z] = F.toWorld(f, s, t)
      poles.push([x, z, h])
    }
    for (const k of F.kickers) {
      for (const sd of [-1, 1]) {
        addPole(k, k.Lr, sd * (k.W / 2 + kickerSideRun(k, k.Lr) + 0.4))
        const land = k.Lr + k.Lt + 1
        addPole(k, land, sd * (k.W / 2 + kickerSideRun(k, land) + 0.4))
        const end = k.Lr + k.Lt + k.H / Math.tan(k.lam) + 1
        addPole(k, end, sd * (k.W / 2 + 1))
      }
    }
    for (const d of F.drops) for (const sd of [-1, 1]) addPole(d, -1.6, sd * (d.W / 2 - 0.6), 1.7)
    const poleGeo = new THREE.CylinderGeometry(0.022, 0.026, 1, 6)
    poleGeo.translate(0, 0.5, 0)
    const poleMat = new THREE.MeshStandardMaterial({ color: '#ff6a13', roughness: 0.55 })
    const tipGeo = new THREE.CylinderGeometry(0.024, 0.024, 0.18, 6)
    tipGeo.translate(0, 0.09, 0)
    const tipMat = new THREE.MeshStandardMaterial({ color: '#16181b', roughness: 0.5 })
    const poleInst = new THREE.InstancedMesh(poleGeo, poleMat, poles.length)
    const tipInst = new THREE.InstancedMesh(tipGeo, tipMat, poles.length)
    const m = new THREE.Matrix4()
    poles.forEach(([x, z, h], i) => {
      const y = world.height(x, z) - 0.25
      poleInst.setMatrixAt(i, m.compose(new THREE.Vector3(x, y, z), new THREE.Quaternion(), new THREE.Vector3(1, h + 0.25, 1)))
      tipInst.setMatrixAt(i, m.makeTranslation(x, y + h + 0.25, z))
    })
    poleInst.castShadow = true
    group.add(poleInst, tipInst)
    disposables.push(poleGeo, poleMat, tipGeo, tipMat)

    // --- signs on posts
    const postGeo = new THREE.CylinderGeometry(0.045, 0.05, 1, 8)
    postGeo.translate(0, 0.5, 0)
    const postMat = new THREE.MeshStandardMaterial({ color: '#5b5f66', roughness: 0.5, metalness: 0.6 })
    const boardGeo = new THREE.BoxGeometry(1, 0.75, 0.04)
    disposables.push(postGeo, postMat, boardGeo)
    const sign = (f: Feature, s: number, t: number, tex: THREE.Texture, w: number, posts: number) => {
      const [x, z] = F.toWorld(f, s, t)
      const y = world.height(x, z)
      const g = new THREE.Group()
      g.position.set(x, y, z)
      // the board faces uphill, towards approaching skiers
      g.rotation.y = Math.atan2(-f.dx, -f.dz)
      const h = 1.55
      const boardMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6 })
      const back = new THREE.MeshStandardMaterial({ color: '#d9dde2', roughness: 0.6 })
      const board = new THREE.Mesh(boardGeo, [back, back, back, back, boardMat, back])
      board.scale.set(w, w, 1)
      board.position.y = h + 0.375 * w
      board.castShadow = true
      g.add(board)
      const offs = posts === 1 ? [0] : [-w * 0.38, w * 0.38]
      for (const o of offs) {
        const p = new THREE.Mesh(postGeo, postMat)
        p.position.set(o, -0.3, -0.03)
        p.scale.y = h + 0.3 + 0.2
        p.castShadow = true
        g.add(p)
        g.updateMatrixWorld()
        const wp = new THREE.Vector3(o, 0, 0).applyMatrix4(g.matrixWorld)
        world.addCollider({ kind: 'circle', x: wp.x, z: wp.z, r: 0.12, top: y + h + w * 0.75, hard: true })
      }
      group.add(g)
      disposables.push(tex, boardMat, back)
    }
    for (const k of F.kickers) {
      sign(k, -5, k.W / 2 + 2.2, signTexture(k.size, `${k.H.toFixed(1).replace('.', ',')} m · ${Math.round(k.Lt)} m masa`, '#1d4fb8', '#ffffff'), 0.9, 1)
    }
    const first = F.kickers[0]
    if (first) sign(first, -28, 0, signTexture('SNOWPARK', 'S · M · L · XL  —  kendi sorumluluğunuzda', '#101317', '#ffffff'), 2.6, 2)
    for (const d of F.drops)
      sign(d, -d.L - 1.5, d.W / 2 + 0.5, signTexture(`DROP ${String(d.H).replace('.', ',')} m`, 'Uzman · iniş eğimi ' + Math.round(d.slopeDeg) + '°', '#ffcc11', '#111111', true), 1.15, 1)

    return { group, disposables }
  }, [world, shared])

  useEffect(
    () => () => {
      built.group.traverse((o) => {
        if ((o as THREE.Mesh).isMesh && (o as THREE.Mesh).geometry !== undefined && o.parent === built.group && (o as THREE.Mesh).material === shared.material) (o as THREE.Mesh).geometry.dispose()
      })
      built.disposables.forEach((d) => d.dispose())
      releaseTerrainMaterial(shared)
    },
    [built, shared],
  )

  return <primitive object={built.group} />
}

/** horizontal run of a kicker's side wall at s */
function kickerSideRun(k: Kicker, s: number) {
  return kickerOffset(k, s) / Math.tan((35 * Math.PI) / 180)
}

