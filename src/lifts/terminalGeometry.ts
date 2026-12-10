/**
 * Detachable-chairlift terminal, built procedurally in the terminal's local frame:
 * +z points along the line (towards the other station), the up track runs on −x, y = 0 is the
 * snow surface at the station. The bullwheel centre sits `R` metres towards the line from the
 * station point, at rope height.
 *
 * Parts (merged per material by the caller):
 *  - concrete footing and a tapered central drive column carrying the bullwheel and gearbox
 *  - a long stadium-shaped hood (rounded steel shell) with a dark glazing band and a coloured
 *    stripe in the lift's colour, a snow cap and rain gutter rails
 *  - bottom terminal: loading carpet with yellow edges and a red loading line, turnstile gates and a
 *    rope maze; top terminal: an unloading ramp sloping away under the up track
 *  - glazed operator booth with a flat overhanging roof
 *  - comb guide rails under the hood that steer the chairs round the wheel
 */
import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

export type TerminalPart =
  | 'concrete'
  | 'steel'
  | 'darkSteel'
  | 'shell'
  | 'stripe'
  | 'tinted'
  | 'glass'
  | 'snow'
  | 'rubber'
  | 'yellow'
  | 'red'
  | 'rope'
  | 'wood'

export interface TerminalSpec {
  R: number // bullwheel radius = half track gauge
  ropeH: number // rope height above the snow
  bottom: boolean // loading terminal (true) or unloading terminal (false)
}

type Bucket = Partial<Record<TerminalPart, THREE.BufferGeometry[]>>

function put(b: Bucket, part: TerminalPart, g: THREE.BufferGeometry) {
  ;(b[part] ??= []).push(g.index ? g.toNonIndexed() : g)
}

function box(w: number, h: number, d: number, x: number, y: number, z: number) {
  const g = new THREE.BoxGeometry(w, h, d)
  g.translate(x, y, z)
  return g
}

function cyl(r0: number, r1: number, h: number, x: number, y: number, z: number, seg = 12) {
  const g = new THREE.CylinderGeometry(r1, r0, h, seg)
  g.translate(x, y, z)
  return g
}

/** tube between two points */
function rod(a: THREE.Vector3, b: THREE.Vector3, r: number, seg = 8) {
  const len = a.distanceTo(b)
  const g = new THREE.CylinderGeometry(r, r, len, seg)
  g.translate(0, len / 2, 0)
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize())
  g.applyQuaternion(q)
  g.translate(a.x, a.y, a.z)
  return g
}

/** stadium (rounded rectangle with semicircular ends) in plan, as a horizontal rounded slab */
function stadiumSlab(halfW: number, z0: number, z1: number, yBottom: number, height: number, bevel: number) {
  const r = halfW - bevel
  const c0 = z0 + halfW, c1 = z1 - halfW
  const sh = new THREE.Shape()
  // shape (x, y) is extruded along +z; rotateX(−90°) turns the extrusion upwards and maps the
  // shape's y onto −z, so the plan is drawn with y = −z
  sh.moveTo(r, -c0)
  sh.lineTo(r, -c1)
  sh.absarc(0, -c1, r, 0, -Math.PI, true)
  sh.lineTo(-r, -c0)
  sh.absarc(0, -c0, r, Math.PI, 0, true)
  const depth = Math.max(0.01, height - 2 * bevel)
  const g = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 4, curveSegments: 24 })
  g.rotateX(-Math.PI / 2)
  g.translate(0, yBottom + bevel, 0)
  g.computeVertexNormals()
  return g
}

export function buildTerminal(spec: TerminalSpec): Map<TerminalPart, THREE.BufferGeometry> {
  const { R, ropeH } = spec
  const b: Bucket = {}
  const zc = R // wheel centre along the line
  const halfW = R + 1.0
  const hoodBack = zc - R - 1.1 // behind the wheel
  const hoodFront = zc + 7.5 // covers the deceleration / loading zone
  const hoodBottom = ropeH - 0.55
  const hoodH = 1.75

  // ---------------------------------------------------------------- footing, column, drive
  put(b, 'concrete', box(3.4, 1.4, 3.4, 0, -0.25, zc))
  put(b, 'concrete', box(2.2, 0.5, 2.2, 0, 0.6, zc))
  put(b, 'steel', cyl(0.62, 0.46, hoodBottom - 1.1, 0, 0.85 + (hoodBottom - 1.1) / 2, zc, 16))
  // gearbox and motor housing under the wheel
  put(b, 'darkSteel', box(1.5, 0.9, 1.9, 0, hoodBottom - 0.75, zc))
  put(b, 'darkSteel', cyl(0.34, 0.34, 1.3, 0.95, hoodBottom - 0.85, zc + 0.2, 14).rotateZ(0))
  // two raking struts from the footing to the hood front carrying the guide rails
  for (const sx of [-1, 1]) {
    const a = new THREE.Vector3(sx * 0.9, 0.7, zc + 0.9)
    const c = new THREE.Vector3(sx * (R - 0.2), hoodBottom - 0.15, hoodFront - 2.2)
    put(b, 'steel', rod(a, c, 0.16, 10))
    // footing pad for a front leg
    put(b, 'concrete', box(1.0, 0.6, 1.0, sx * (R + 0.2), 0.1, hoodFront - 1.4))
    put(b, 'steel', cyl(0.2, 0.16, hoodBottom - 0.4, sx * (R + 0.2), 0.4 + (hoodBottom - 0.4) / 2, hoodFront - 1.4, 10))
  }

  // ---------------------------------------------------------------- hood
  put(b, 'shell', stadiumSlab(halfW, hoodBack, hoodFront, hoodBottom, hoodH, 0.42))
  // tinted glazing band and coloured stripe slightly proud of the shell
  put(b, 'tinted', stadiumSlab(halfW + 0.03, hoodBack - 0.03, hoodFront + 0.03, hoodBottom + 0.62, 0.55, 0.12))
  put(b, 'stripe', stadiumSlab(halfW + 0.035, hoodBack - 0.035, hoodFront + 0.035, hoodBottom + 0.43, 0.16, 0.05))
  // snow resting on the roof (inset, thin)
  put(b, 'snow', stadiumSlab(halfW - 0.45, hoodBack + 0.45, hoodFront - 0.45, hoodBottom + hoodH - 0.04, 0.2, 0.08))
  // guide rails (comb) under the hood on both tracks, bending round the wheel
  const railY = ropeH - 0.75
  for (const sx of [-1, 1]) {
    put(b, 'darkSteel', box(0.12, 0.14, hoodFront - 1.2 - zc, sx * (R + 0.05), railY, (zc + hoodFront - 1.2) / 2))
  }
  // half ring behind the wheel: from the up track (−x) round the back (−z) to the down track (+x)
  for (let k = 0; k < 12; k++) {
    const a0 = Math.PI + (k / 12) * Math.PI, a1 = Math.PI + ((k + 1) / 12) * Math.PI
    const p0 = new THREE.Vector3(Math.cos(a0) * (R + 0.05), railY, zc + Math.sin(a0) * (R + 0.05))
    const p1 = new THREE.Vector3(Math.cos(a1) * (R + 0.05), railY, zc + Math.sin(a1) * (R + 0.05))
    put(b, 'darkSteel', rod(p0, p1, 0.07, 6))
  }

  // ---------------------------------------------------------------- loading / unloading
  const ux = -R // up track
  if (spec.bottom) {
    // loading carpet (conveyor) with yellow edges, a red loading line and the stop line
    const z0 = zc + 1.2, z1 = zc + 5.6
    put(b, 'rubber', box(2.0, 0.08, z1 - z0, ux, 0.04, (z0 + z1) / 2))
    for (const sx of [-1, 1]) put(b, 'yellow', box(0.14, 0.1, z1 - z0, ux + sx * 1.07, 0.05, (z0 + z1) / 2))
    put(b, 'red', box(2.3, 0.1, 0.16, ux, 0.06, zc + 4.6))
    put(b, 'yellow', box(2.3, 0.1, 0.12, ux, 0.06, z0 + 0.4))
    // turnstile gates: four posts with yellow arms
    for (let k = 0; k < 4; k++) {
      const x = ux - 1.35 + k * 0.9
      put(b, 'darkSteel', box(0.22, 1.05, 0.32, x, 0.52, zc - 0.2))
      if (k < 3) put(b, 'yellow', box(0.56, 0.05, 0.05, x + 0.45, 0.85, zc - 0.2))
    }
    // rope maze behind the gates
    const mz0 = zc - 0.6, mz1 = zc - 10
    const lanes = [ux - 1.6, ux - 0.2, ux + 1.6]
    for (const x of lanes) {
      for (let z = mz0; z >= mz1 - 0.01; z -= 2.35) put(b, 'darkSteel', cyl(0.035, 0.035, 1.0, x, 0.5, z, 6))
      put(b, 'rope', box(0.035, 0.035, mz0 - mz1, x, 0.92, (mz0 + mz1) / 2))
      put(b, 'rope', box(0.035, 0.035, mz0 - mz1, x, 0.55, (mz0 + mz1) / 2))
    }
  } else {
    // unloading ramp: a groomed snow wedge under the up track sloping away from the line
    const z0 = zc + 0.6, z1 = zc + 7.4
    const ramp = new THREE.BoxGeometry(3.2, 0.7, z1 - z0)
    const p = ramp.attributes.position as THREE.BufferAttribute
    for (let i = 0; i < p.count; i++) {
      // full height at the outer (−x) edge where riders stand up, dropping off to the side
      const x = p.getX(i), y = p.getY(i)
      if (y > 0) p.setY(i, y * (0.15 + 0.85 * (0.5 - x / 3.2)))
    }
    ramp.computeVertexNormals()
    ramp.translate(ux - 0.4, 0.35 - 0.3, (z0 + z1) / 2)
    put(b, 'snow', ramp)
    put(b, 'yellow', box(0.1, 0.06, z1 - z0, ux + 1.2, 0.48, (z0 + z1) / 2))
  }

  // ---------------------------------------------------------------- operator booth (down-track side)
  const bx = R + 3.3, bz = zc + 3.2
  put(b, 'concrete', box(3.0, 0.35, 3.4, bx, 0.12, bz))
  put(b, 'wood', box(2.7, 1.05, 3.1, bx, 0.8, bz))
  put(b, 'tinted', box(2.62, 1.35, 3.02, bx, 2.0, bz))
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) put(b, 'darkSteel', box(0.09, 1.4, 0.09, bx + sx * 1.32, 2.0, bz + sz * 1.53))
  put(b, 'darkSteel', box(2.75, 0.1, 3.15, bx, 2.72, bz))
  put(b, 'shell', box(3.5, 0.24, 3.9, bx, 2.88, bz))
  put(b, 'snow', box(3.3, 0.16, 3.7, bx, 3.06, bz))

  const out = new Map<TerminalPart, THREE.BufferGeometry>()
  for (const [k, list] of Object.entries(b) as [TerminalPart, THREE.BufferGeometry[]][]) {
    const clean = list.map((g) => {
      // keep only the attributes every part has, so the merge succeeds
      for (const n of Object.keys(g.attributes)) if (n !== 'position' && n !== 'normal' && n !== 'uv') g.deleteAttribute(n)
      if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2))
      return g
    })
    out.set(k, mergeGeometries(clean))
  }
  return out
}

/** lift name board drawn into a canvas texture */
export function signTexture(title: string, sub: string, color: string): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = 1024
  c.height = 256
  const g = c.getContext('2d')!
  g.fillStyle = '#f4f5f7'
  g.fillRect(0, 0, 1024, 256)
  g.fillStyle = color
  g.fillRect(0, 0, 36, 256)
  g.fillStyle = '#1b2430'
  g.font = '700 104px "Segoe UI", Helvetica, Arial, sans-serif'
  g.textBaseline = 'middle'
  g.fillText(title.toLocaleUpperCase('tr-TR'), 80, 100)
  g.fillStyle = '#566170'
  g.font = '500 58px "Segoe UI", Helvetica, Arial, sans-serif'
  g.fillText(sub, 82, 196)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 4
  return t
}
