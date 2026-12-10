/**
 * Procedural, skinned clothing/body geometry for the skier.
 *
 * Every garment is a lofted tube of horizontal rings in the upright rest pose. Each ring carries
 * two bone influences, so joints (knees, elbows, waist, shoulders, neck) bend as one continuous
 * surface. Rings are sampled densely enough to model puffer-jacket baffles, a zip groove, fabric
 * folds at the knees and boots, rolled hems and collars. Panel colours and baked cavity occlusion
 * are written into vertex colours.
 */
import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { restJoints } from './skierIK'

export const BONE = {
  hips: 0, chest: 1, head: 2, upperL: 3, foreL: 4, upperR: 5, foreR: 6, thighL: 7, shinL: 8, thighR: 9, shinR: 10,
} as const
export const BONE_COUNT = 11

export interface SkierColors {
  jacket: THREE.Color
  accent: THREE.Color
  reflective: THREE.Color
  pants: THREE.Color
  pantsAccent: THREE.Color
  gaiter: THREE.Color
}

interface Ring {
  c: THREE.Vector3
  rx: number
  rz: number
  /** superellipse exponent of the cross-section (2 = ellipse, larger = squarer) */
  n: number
  b0: number
  b1: number
  /** weight of b1 */
  w: number
  /** radial multiplier and colour for the vertex at angle th (0 = +X, PI/2 = +Z front) */
  shape: (th: number) => number
  paint: (th: number, out: THREE.Color) => void
  /** optional third and fourth influences per vertex (a jacket hem following the thighs): [boneA, wA, boneB, wB] */
  extra?: (th: number) => [number, number, number, number]
}

const ss = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)))
  return t * t * (3 - 2 * t)
}

/** smooth (Catmull-Rom) interpolation of keyed profiles: key[0] is the parameter (height) */
function sampleKeys(keys: number[][], y: number): number[] {
  const n = keys.length
  if (y <= keys[0][0]) return keys[0].slice(1)
  if (y >= keys[n - 1][0]) return keys[n - 1].slice(1)
  let i = 0
  while (i < n - 2 && keys[i + 1][0] < y) i++
  const k0 = keys[Math.max(0, i - 1)], k1 = keys[i], k2 = keys[i + 1], k3 = keys[Math.min(n - 1, i + 2)]
  const t = (y - k1[0]) / (k2[0] - k1[0])
  const t2 = t * t, t3 = t2 * t
  const out: number[] = []
  for (let c = 1; c < k1.length; c++) {
    const p0 = k0[c] ?? k1[c], p1 = k1[c], p2 = k2[c], p3 = k3[c] ?? k2[c]
    out.push(0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3))
  }
  return out
}

/** loft a closed tube through rings; rings must be ordered bottom → top in the rest pose */
function buildTube(rings: Ring[], seg: number, capStart = false, capEnd = 0): THREE.BufferGeometry {
  const cols = seg + 1
  const pos: number[] = [], uv: number[] = [], col: number[] = [], si: number[] = [], sw: number[] = []
  const tmp = new THREE.Color()
  let vAcc = 0
  for (let r = 0; r < rings.length; r++) {
    const R = rings[r]
    if (r > 0) vAcc += R.c.distanceTo(rings[r - 1].c) + Math.abs(R.rx - rings[r - 1].rx)
    const circ = Math.PI * (R.rx + R.rz)
    for (let j = 0; j < cols; j++) {
      const th = (j / seg) * Math.PI * 2
      const c = Math.cos(th), s = Math.sin(th)
      const k = Math.pow(Math.pow(Math.abs(c), R.n) + Math.pow(Math.abs(s), R.n), -1 / R.n) * R.shape(th)
      pos.push(R.c.x + c * R.rx * k, R.c.y, R.c.z + s * R.rz * k)
      uv.push((j / seg) * circ, vAcc)
      R.paint(th, tmp)
      col.push(tmp.r, tmp.g, tmp.b)
      const [ea, wa, eb, wb] = R.extra ? R.extra(th) : [0, 0, 0, 0]
      const rest = 1 - wa - wb
      si.push(R.b0, R.b1, ea, eb)
      sw.push((1 - R.w) * rest, R.w * rest, wa, wb)
    }
  }
  const idx: number[] = []
  for (let r = 0; r < rings.length - 1; r++)
    for (let j = 0; j < seg; j++) {
      const a = r * cols + j, b = a + 1, c = a + cols, d = c + 1
      idx.push(a, c, b, b, c, d) // outward facing for upward progression
    }
  if (capStart) {
    const R = rings[0]
    const ci = pos.length / 3
    pos.push(R.c.x, R.c.y - Math.min(R.rx, R.rz) * 0.35, R.c.z)
    uv.push(0, 0)
    R.paint(-Math.PI / 2, tmp)
    col.push(tmp.r, tmp.g, tmp.b)
    si.push(R.b0, R.b1, 0, 0)
    sw.push(1 - R.w, R.w, 0, 0)
    for (let j = 0; j < seg; j++) idx.push(ci, j, j + 1)
  }
  if (capEnd) {
    // dome closing the last ring (e.g. the top of a sleeve tucked under the shoulder)
    const R = rings[rings.length - 1]
    const base = (rings.length - 1) * cols
    const ci = pos.length / 3
    pos.push(R.c.x, R.c.y + capEnd, R.c.z)
    uv.push(0, vAcc + capEnd)
    R.paint(Math.PI / 2, tmp)
    col.push(tmp.r, tmp.g, tmp.b)
    si.push(R.b0, R.b1, 0, 0)
    sw.push(1 - R.w, R.w, 0, 0)
    for (let j = 0; j < seg; j++) idx.push(ci, base + j + 1, base + j)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4))
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4))
  g.setIndex(idx)
  g.computeVertexNormals()
  // weld the normals across the UV seam
  const nor = g.getAttribute('normal') as THREE.BufferAttribute
  const n = new THREE.Vector3()
  for (let r = 0; r < rings.length; r++) {
    const a = r * cols, b = a + seg
    n.set(nor.getX(a) + nor.getX(b), nor.getY(a) + nor.getY(b), nor.getZ(a) + nor.getZ(b)).normalize()
    nor.setXYZ(a, n.x, n.y, n.z)
    nor.setXYZ(b, n.x, n.y, n.z)
  }
  return g
}

/** puffer baffle profile: 0 at the stitch line, 1 in the middle of a chamber */
function baffle(y: number, y0: number, period: number) {
  const f = (((y - y0) / period) % 1 + 1) % 1
  return Math.pow(Math.sin(f * Math.PI), 0.6)
}

const angDist = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)))
const FRONT = Math.PI / 2

// ---------------------------------------------------------------------------------------------

export function buildJacket(C: SkierColors): THREE.BufferGeometry {
  const J = restJoints()
  const parts: THREE.BufferGeometry[] = []
  const STEP = 0.0105

  // ---------------- torso (hem → collar) ----------------
  //        y      rx     rz    zoff   n
  const torso = [
    [0.84, 0.196, 0.152, -0.004, 2.3],
    [0.9, 0.186, 0.142, -0.004, 2.3],
    [0.98, 0.171, 0.129, 0.0, 2.2],
    [1.05, 0.166, 0.124, 0.004, 2.2],
    [1.13, 0.173, 0.127, 0.008, 2.3],
    [1.21, 0.187, 0.133, 0.012, 2.4],
    [1.28, 0.196, 0.136, 0.012, 2.6],
    [1.34, 0.203, 0.128, 0.006, 2.8],
    [1.385, 0.199, 0.112, 0.0, 2.9],
    [1.42, 0.165, 0.1, -0.004, 2.4],
    [1.45, 0.112, 0.088, -0.002, 2.1],
    [1.47, 0.088, 0.083, 0.0, 2.0],
    [1.5, 0.085, 0.081, 0.004, 2.0],
    [1.548, 0.089, 0.085, 0.008, 2.0],
  ]
  const torsoRing = (y: number, rx: number, rz: number, z: number, n: number, puff: number): Ring => {
    const wChest = ss(0.98, 1.17, y)
    return {
      c: new THREE.Vector3(0, y, z), rx: rx * (1 + 0.024 * puff), rz: rz * (1 + 0.03 * puff), n,
      b0: BONE.hips, b1: BONE.chest, w: wChest,
      // the front of the hem drapes over the thighs when the skier sits back / crouches
      extra: (th) => {
        const t = 0.5 * ss(0.99, 0.85, y) * Math.max(0, Math.sin(th)) ** 1.5
        const l = ss(-0.6, 0.6, Math.cos(th))
        return [BONE.thighL, t * l, BONE.thighR, t * (1 - l)]
      },
      shape: (th) => 1 - 0.045 * Math.exp(-((angDist(th, FRONT) / 0.06) ** 2)) * (y > 0.86 ? 1 : 0), // zip groove
      paint: (th, out) => {
        const side = Math.abs(Math.cos(th))
        out.copy(C.jacket)
        if (side > 0.86 && y < 1.36) out.copy(C.accent) // side panels
        if (y > 1.355) out.copy(C.accent) // shoulder yoke and collar
        if (y > 1.252 && y < 1.268 && side < 0.86) out.copy(C.reflective) // reflective chest band
        if (y < 0.875) out.copy(C.accent) // elastic hem
        if (angDist(th, FRONT) < 0.02 && y > 0.86) out.setRGB(0.012, 0.012, 0.014) // zip
        // baked cavity occlusion: baffle stitches and under the arms
        const ao = (0.8 + 0.2 * Math.max(puff, y < 0.9 || y > 1.36 ? 1 : 0)) * (1 - 0.25 * side * ss(1.18, 1.32, y) * ss(1.4, 1.33, y))
        out.multiplyScalar(ao)
      },
    }
  }
  const tr: Ring[] = []
  // rolled inner hem
  tr.push(torsoRing(0.875, 0.18, 0.138, -0.004, 2.3, 0), torsoRing(0.836, 0.19, 0.147, -0.004, 2.3, 0))
  for (let y = 0.842; y <= 1.548; y += STEP) {
    const [rx, rz, z, n] = sampleKeys(torso, y)
    const puff = y > 0.9 && y < 1.355 ? baffle(y, 0.9, 0.091) : 0
    tr.push(torsoRing(y, rx, rz, z, n, puff))
  }
  // rolled collar edge
  tr.push(torsoRing(1.556, 0.082, 0.078, 0.008, 2, 0), torsoRing(1.534, 0.074, 0.07, 0.006, 2, 0))
  parts.push(buildTube(tr, 48))

  // ---------------- sleeves ----------------
  //        y      r     xoff
  const sleeve = [
    [0.835, 0.055, 0],
    [0.86, 0.056, 0],
    [0.92, 0.053, 0],
    [0.99, 0.056, 0],
    [1.06, 0.06, 0],
    [1.1, 0.061, 0],
    [1.14, 0.064, 0],
    [1.22, 0.068, 0],
    [1.3, 0.072, 0],
    [1.36, 0.077, -0.004],
    [1.4, 0.078, -0.012],
    [1.43, 0.07, -0.028],
    [1.455, 0.052, -0.05],
    [1.468, 0.03, -0.075],
  ]
  for (const side of [1, -1]) {
    const sh = side > 0 ? J.shL : J.shR
    const upper = side > 0 ? BONE.upperL : BONE.upperR
    const fore = side > 0 ? BONE.foreL : BONE.foreR
    const ring = (y: number, r: number, xo: number, puff: number): Ring => {
      const shoulder = y > 1.25
      return {
        c: new THREE.Vector3(sh.x + side * xo, y, 0),
        rx: r * (1 + 0.035 * puff), rz: r * (1 + 0.035 * puff) * 0.97, n: 2,
        b0: shoulder ? upper : fore, b1: shoulder ? BONE.chest : upper,
        w: shoulder ? ss(1.36, 1.445, y) : ss(1.035, 1.165, y),
        shape: () => 1,
        paint: (th, out) => {
          out.copy(y > 1.37 ? C.accent : C.jacket)
          if (y < 0.875) out.copy(C.accent) // cuff
          // inner arm sits in shadow of the torso
          const inner = Math.max(0, -side * Math.cos(th))
          out.multiplyScalar((0.8 + 0.2 * Math.max(puff, y < 0.88 || y > 1.36 ? 1 : 0)) * (1 - 0.18 * inner))
        },
      }
    }
    const rs: Ring[] = [ring(0.828, 0.046, 0, 0)]
    for (let y = 0.835; y <= 1.468; y += STEP * 0.85) {
      const [r, xo] = sampleKeys(sleeve, y)
      const puff = y > 0.88 && y < 1.36 ? baffle(y, 0.88, 0.068) : 0
      rs.push(ring(y, r, xo, puff))
    }
    parts.push(buildTube(rs, 24, false, 0.012))
  }
  return mergeGeometries(parts)!
}

export function buildPants(C: SkierColors): THREE.BufferGeometry {
  const J = restJoints()
  const parts: THREE.BufferGeometry[] = []

  // ---------------- seat / pelvis ----------------
  const seat = [
    [0.855, 0.1, 0.075, 0.0],
    [0.875, 0.158, 0.12, -0.008],
    [0.9, 0.181, 0.139, -0.014],
    [0.96, 0.178, 0.133, -0.01],
    [1.02, 0.17, 0.126, -0.004],
    [1.07, 0.162, 0.12, 0.0],
  ]
  const sr: Ring[] = []
  for (let y = 0.855; y <= 1.07; y += 0.0125) {
    const [rx, rz, z] = sampleKeys(seat, y)
    sr.push({
      c: new THREE.Vector3(0, y, z), rx, rz, n: 2.2, b0: BONE.hips, b1: BONE.hips, w: 0,
      shape: () => 1,
      paint: (_th, out) => out.copy(C.pants).multiplyScalar(0.9 + 0.1 * ss(0.86, 0.9, y)),
    })
  }
  parts.push(buildTube(sr, 32, true))

  // ---------------- legs ----------------
  //        y      rx     rz    xoff
  const leg = [
    [0.09, 0.086, 0.104, 0],
    [0.11, 0.088, 0.106, 0],
    [0.16, 0.089, 0.102, 0],
    [0.23, 0.08, 0.089, 0],
    [0.31, 0.069, 0.073, 0],
    [0.4, 0.066, 0.07, 0],
    [0.47, 0.07, 0.074, 0],
    [0.54, 0.074, 0.077, 0],
    [0.64, 0.082, 0.084, 0],
    [0.76, 0.088, 0.09, 0],
    [0.86, 0.089, 0.092, -0.006],
    [0.94, 0.084, 0.086, -0.014],
    [0.995, 0.072, 0.074, -0.024],
  ]
  for (const side of [1, -1]) {
    const hip = side > 0 ? J.hipL : J.hipR
    const thigh = side > 0 ? BONE.thighL : BONE.thighR
    const shin = side > 0 ? BONE.shinL : BONE.shinR
    const outer = side > 0 ? 0 : Math.PI
    const ring = (y: number, rx: number, rz: number, xo: number): Ring => {
      const upper = y > 0.62
      // stacked folds above the boot and soft creases behind/in front of the knee
      const stack = ss(0.11, 0.15, y) * ss(0.3, 0.2, y)
      const knee = Math.exp(-(((y - 0.475) / 0.045) ** 2))
      return {
        c: new THREE.Vector3(hip.x + side * xo, y, 0), rx, rz, n: 2,
        b0: upper ? thigh : shin, b1: upper ? BONE.hips : thigh,
        w: upper ? ss(0.86, 1.0, y) * 0.65 : ss(0.4, 0.55, y),
        shape: (th) => 1 + 0.05 * stack * Math.sin(y * 85 + 2.2 * Math.sin(2 * th + side)) + 0.03 * knee * Math.sin(y * 120) * Math.max(0, Math.sin(th)),
        paint: (th, out) => {
          out.copy(C.pants)
          // articulated knee panel seams and outer thigh vent zip
          if (Math.abs(y - 0.505) < 0.004 || Math.abs(y - 0.43) < 0.004) out.copy(C.pantsAccent)
          if (angDist(th, outer) < 0.05 && y > 0.6 && y < 0.86) out.copy(C.pantsAccent)
          if (y < 0.12) out.copy(C.pantsAccent) // hem / scuff guard
          const fold = stack * Math.max(0, -Math.sin(y * 85 + 2.2 * Math.sin(2 * th + side)))
          out.multiplyScalar(1 - 0.28 * fold - 0.2 * knee * Math.max(0, -Math.sin(th)) - 0.25 * ss(0.9, 1.0, y) * Math.max(0, -side * Math.cos(th)))
        },
      }
    }
    const rs: Ring[] = [ring(0.118, 0.072, 0.086, 0), ring(0.092, 0.084, 0.102, 0)]
    for (let y = 0.1; y <= 0.995; y += 0.0095) {
      const [rx, rz, xo] = sampleKeys(leg, y)
      rs.push(ring(y, rx, rz, xo))
    }
    parts.push(buildTube(rs, 28))
  }
  return mergeGeometries(parts)!
}

/** neck gaiter pulled up over the face up to the goggles */
export function buildGaiter(C: SkierColors): THREE.BufferGeometry {
  const keys = [
    [1.44, 0.072, 0.072, 0.0],
    [1.49, 0.066, 0.068, 0.003],
    [1.52, 0.064, 0.068, 0.006],
    [1.55, 0.072, 0.082, 0.014],
    [1.575, 0.077, 0.089, 0.018],
    [1.592, 0.075, 0.088, 0.02],
  ]
  const ring = (y: number, rx: number, rz: number, z: number): Ring => ({
    c: new THREE.Vector3(0, y, z), rx, rz, n: 2,
    b0: BONE.chest, b1: BONE.head, w: ss(1.49, 1.55, y),
    // nose bridge under the fabric
    shape: (th) => 1 + 0.13 * Math.exp(-((angDist(th, FRONT) / 0.32) ** 2)) * ss(1.555, 1.59, y),
    paint: (th, out) => {
      out.copy(C.gaiter)
      // knitted band and a darker fold under the chin
      if (Math.abs(y - 1.535) < 0.006) out.multiplyScalar(1.6)
      out.multiplyScalar(1 - 0.25 * ss(1.53, 1.5, y) * Math.max(0, Math.sin(th)))
    },
  })
  const rs: Ring[] = []
  for (let y = 1.44; y <= 1.592; y += 0.008) {
    const [rx, rz, z] = sampleKeys(keys, y)
    rs.push(ring(y, rx, rz, z))
  }
  rs.push(ring(1.597, 0.068, 0.08, 0.018), ring(1.582, 0.062, 0.07, 0.015))
  return buildTube(rs, 32)
}
