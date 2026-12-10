import * as THREE from 'three'
import { generateWorld } from '../../src/world/worldgen'
import { World } from '../../src/world/World'
import { Ragdoll, P, N_PARTICLES } from '../../src/physics/ragdoll'
import { createJoints, solveSkier, SKI_LEN, THIGH, SHIN, UPPER_ARM, FOREARM } from '../../src/player/skierIK'
import { defaultPose } from '../../src/player/pose'
const w = new World(generateWorld())
function startPoints(x: number, z: number, heading: number) {
  const J = createJoints(); const p = defaultPose(); p.crouch = 0.5; solveSkier(p, J)
  const m = new THREE.Matrix4().compose(new THREE.Vector3(x, w.height(x, z), z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, heading, 0)), new THREE.Vector3(1, 1, 1))
  const order = [J.pelvis, J.waist, J.chest, J.neck, J.head, J.shL, J.shR, J.elL, J.elR, J.handL, J.handR, J.hipL, J.hipR, J.kneeL, J.kneeR, J.ankleL, J.ankleR]
  const pts = order.map((v) => v.clone().applyMatrix4(m))
  const ski = (a: THREE.Vector3, zz: number) => new THREE.Vector3(a.x, a.y - 0.1, a.z - 0.02 + zz).applyMatrix4(m)
  pts.push(ski(J.ankleL, SKI_LEN / 2), ski(J.ankleL, -SKI_LEN / 2), ski(J.ankleR, SKI_LEN / 2), ski(J.ankleR, -SKI_LEN / 2))
  pts.push(J.tipL.clone().applyMatrix4(m), J.tipR.clone().applyMatrix4(m))
  pts.push(new THREE.Vector3(J.ankleL.x + 0.09, J.ankleL.y, J.ankleL.z - 0.02).applyMatrix4(m), new THREE.Vector3(J.ankleR.x - 0.09, J.ankleR.y, J.ankleR.z - 0.02).applyMatrix4(m))
  const up = new THREE.Vector3(0, 1, 0)
  return { pts, skiUp: [up.clone(), up.clone()] as [THREE.Vector3, THREE.Vector3] }
}
const F = w.features
const cases: [string, number, number, number, THREE.Vector3, string][] = []
// steep slope near drop 4, flat-ish piste, park kicker
const d = F.drops[3]; const [dx, dz] = F.toWorld(d, 20, 0)
cases.push(['steep 33°, 14 m/s forward', dx, dz, Math.atan2(d.dx, d.dz), new THREE.Vector3(d.dx * 14, -2, d.dz * 14), 'land'])
const k = F.kickers[1]; const [kx, kz] = F.toWorld(k, -10, 0)
cases.push(['blue piste, 12 m/s sideways', kx, kz, Math.atan2(k.dx, k.dz), new THREE.Vector3(k.dx * 12, 0, k.dz * 12), 'side'])
cases.push(['start area, 6 m/s', -128, 222, 0.8, new THREE.Vector3(3, 0, 5), 'col'])
for (const [name, x, z, h, v, kind] of cases) {
  const r = new Ragdoll()
  const { pts, skiUp } = startPoints(x, z, h)
  const vels = pts.map((_, i) => { const vv = v.clone(); if (kind === 'col' && i >= P.kneeL) vv.multiplyScalar(0.25); if (kind === 'side' && i <= P.handR) vv.add(new THREE.Vector3(Math.cos(h) * 3, 0.5, -Math.sin(h) * 3)); return vv })
  r.start(pts, vels, skiUp, 1 / 120)
  let impacts = 0, maxPen = 0, nan = false, t = 0
  r.onImpact = () => impacts++
  const len = (a: number, b: number) => r.get(a, new THREE.Vector3()).distanceTo(r.get(b, new THREE.Vector3()))
  let maxErr = 0, errT = 0, errWhich = '', sumErr = 0, nErr = 0
  for (let i = 0; i < 120 * 10 && !r.settled; i++) {
    r.step(1 / 120, w); t += 1 / 120
    if (i % 60 === 0) { const vv = r.velocity(P.pelvis, 1 / 120, new THREE.Vector3()); const pp = r.get(P.pelvis, new THREE.Vector3()); const nn = w.normal(pp.x, pp.z, new THREE.Vector3()); const sk = r.velocity(P.tipL, 1/120, new THREE.Vector3()); process.stdout.write(`[${t.toFixed(1)} v${vv.length().toFixed(1)} ski${sk.length().toFixed(1)} sl${(Math.acos(nn.y)*57.3).toFixed(0)} g${w.groomed(pp.x,pp.z).toFixed(1)} h${(pp.y-w.height(pp.x,pp.z)).toFixed(2)}] `) }
    for (let j = 0; j < N_PARTICLES; j++) { const p = r.get(j, new THREE.Vector3()); if (!isFinite(p.x + p.y + p.z)) nan = true; maxPen = Math.max(maxPen, w.height(p.x, p.z) - p.y) }
    const errs: [string, number][] = [['thigh', Math.abs(len(P.hipL, P.kneeL) - THIGH)], ['shin', Math.abs(len(P.kneeL, P.ankleL) - SHIN)], ['upper', Math.abs(len(P.shR, P.elR) - UPPER_ARM)], ['fore', Math.abs(len(P.elR, P.handR) - FOREARM)], ['ski', Math.abs(len(P.tipL, P.tailL) - SKI_LEN)]]
    for (const [n, e] of errs) { sumErr += e; nErr++; if (e > maxErr) { maxErr = e; errT = t; errWhich = n } }
  }
  const pel = r.get(P.pelvis, new THREE.Vector3()), head = r.get(P.head, new THREE.Vector3())
  const start = pts[P.pelvis]
  console.log(`${name}: settled ${r.settled} t=${t.toFixed(2)}s slid ${Math.hypot(pel.x - start.x, pel.z - start.z).toFixed(1)} m, pelvis ${(pel.y - w.height(pel.x, pel.z)).toFixed(2)} m, head ${(head.y - w.height(head.x, head.z)).toFixed(2)} m above snow, impacts ${impacts}, maxPen ${maxPen.toFixed(3)}, bone err max ${maxErr.toFixed(3)} (${errWhich} @${errT.toFixed(2)}s) avg ${(sumErr / nErr).toFixed(4)}, nan ${nan}`)
}
