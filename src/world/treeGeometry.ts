/**
 * Procedural conifers. Each tree = tiered, snow-loaded core (solid, vertex coloured) + alpha-tested
 * branch cards for a feathery silhouette. A low-detail version reuses the same tiered core so the
 * LOD switch is barely visible.
 */
import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { mulberry32 } from './noise'

export interface TreeSpec {
  height: number
  radius: number
  tiers: number
  whorls: number
  cardsPerWhorl: number
  droop: number
  seed: number
}

export const TREE_SPECS: TreeSpec[] = [
  { height: 14, radius: 3.0, tiers: 6, whorls: 15, cardsPerWhorl: 7, droop: 0.42, seed: 11 }, // Norway spruce
  { height: 12, radius: 3.4, tiers: 5, whorls: 12, cardsPerWhorl: 8, droop: 0.28, seed: 23 }, // silver fir
  { height: 5.5, radius: 1.7, tiers: 4, whorls: 7, cardsPerWhorl: 6, droop: 0.35, seed: 37 }, // young spruce
]

const NEEDLE = new THREE.Color('#1d3324')
const NEEDLE_DARK = new THREE.Color('#0f1d14')
const SNOW = new THREE.Color('#eef3fa')
const BARK = new THREE.Color('#3a2a1e')

function colorize(g: THREE.BufferGeometry, fn: (p: THREE.Vector3, n: THREE.Vector3) => THREE.Color) {
  const pos = g.getAttribute('position')
  const nor = g.getAttribute('normal')
  const col = new Float32Array(pos.count * 3)
  const p = new THREE.Vector3(), n = new THREE.Vector3()
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i)
    n.fromBufferAttribute(nor, i)
    const c = fn(p, n)
    col[i * 3] = c.r
    col[i * 3 + 1] = c.g
    col[i * 3 + 2] = c.b
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3))
}

/** stacked, slightly jagged cone tiers with snow on their upper faces */
export function treeCore(spec: TreeSpec, lowDetail: boolean): THREE.BufferGeometry {
  const rnd = mulberry32(spec.seed)
  const parts: THREE.BufferGeometry[] = []
  const radial = lowDetail ? 6 : 12
  const base = spec.height * 0.12
  const span = spec.height - base
  for (let t = 0; t < spec.tiers; t++) {
    const f0 = t / spec.tiers
    const y0 = base + span * f0 * 0.92
    const tierH = (span / spec.tiers) * (1.65 - f0 * 0.3)
    const r = spec.radius * Math.pow(1 - f0, 0.95) * 0.82 + 0.2
    const g = new THREE.ConeGeometry(r, tierH, radial, lowDetail ? 1 : 2, true)
    // jagged rim & droop
    const pos = g.getAttribute('position')
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i)
      if (y < -tierH * 0.45) {
        const s = 0.85 + rnd() * 0.35
        pos.setX(i, pos.getX(i) * s)
        pos.setZ(i, pos.getZ(i) * s)
        pos.setY(i, y - rnd() * tierH * 0.12)
      }
    }
    g.translate(0, y0 + tierH / 2, 0)
    g.computeVertexNormals()
    parts.push(g.index ? g.toNonIndexed() : g)
    // underside cap (dark) so tiers do not look hollow – invisible at far-LOD distances
    if (!lowDetail) {
      const cap = new THREE.CircleGeometry(r * 0.92, radial)
      cap.rotateX(Math.PI / 2)
      cap.translate(0, y0 + tierH * 0.02, 0)
      parts.push(cap.index ? cap.toNonIndexed() : cap)
    }
  }
  // trunk
  const trunk = new THREE.CylinderGeometry(0.06, 0.22 * (spec.height / 14) + 0.05, spec.height * 0.95, lowDetail ? 4 : 8, 1, true)
  trunk.translate(0, spec.height * 0.475, 0)
  parts.push(trunk.index ? trunk.toNonIndexed() : trunk)
  const g = mergeGeometries(parts.map((p) => {
    p.deleteAttribute('uv')
    return p
  }))
  const r2 = mulberry32(spec.seed + 5)
  colorize(g, (p, n) => {
    const radial = Math.hypot(p.x, p.z)
    if (radial < 0.3 && n.y < 0.5) return BARK
    if (n.y < -0.6) return NEEDLE_DARK
    const snowy = n.y > 0.42 && r2() > 0.12
    const ao = 0.55 + 0.45 * Math.min(1, p.y / spec.height + 0.3)
    if (snowy) return new THREE.Color().copy(SNOW).multiplyScalar(0.78 + 0.22 * ao)
    return new THREE.Color().copy(NEEDLE).multiplyScalar(ao)
  })
  return g
}

/** alpha-tested branch cards arranged in whorls */
export function treeCards(spec: TreeSpec): THREE.BufferGeometry {
  const rnd = mulberry32(spec.seed + 99)
  const pos: number[] = [], uv: number[] = [], nor: number[] = [], col: number[] = [], idx: number[] = []
  const base = spec.height * 0.14
  const span = spec.height * 0.97 - base
  let v = 0
  for (let w = 0; w < spec.whorls; w++) {
    const f = w / (spec.whorls - 1)
    const y = base + span * f
    const r = spec.radius * Math.pow(1 - f * 0.97, 1.0) + 0.25
    const n = Math.max(3, Math.round(spec.cardsPerWhorl * (1 - f * 0.45)))
    const a0 = rnd() * Math.PI * 2
    for (let k = 0; k < n; k++) {
      const a = a0 + (k / n) * Math.PI * 2 + (rnd() - 0.5) * 0.4
      const len = r * (0.95 + rnd() * 0.25)
      const hgt = len * 0.5 + 0.35
      const droop = spec.droop + (rnd() - 0.5) * 0.2
      const dx = Math.cos(a), dz = Math.sin(a)
      // card spans from the trunk (u=0) to the tip (u=1); vertical extent is the texture height
      const tipY = y - Math.sin(droop) * len
      const hx = Math.cos(droop) * len
      const corners = [
        [0, y + hgt * 0.55, 0, 0, 0],
        [hx, tipY + hgt * 0.55, 0, 1, 0],
        [hx, tipY - hgt * 0.45, 0, 1, 1],
        [0, y - hgt * 0.45, 0, 0, 1],
      ]
      // slight twist so cards are not perfectly vertical
      const twist = (rnd() - 0.5) * 0.6
      for (const c of corners) {
        const lx = c[0], ly = c[1], lz = (c[1] - y) * twist
        pos.push(dx * lx - dz * lz, ly, dz * lx + dz * 0 + dx * lz)
        uv.push(c[3], c[4])
        nor.push(dx * 0.3, 0.9, dz * 0.3)
        const shade = 0.55 + 0.45 * (c[3] as number) * (0.7 + 0.3 * f)
        col.push(shade, shade, shade)
      }
      idx.push(v, v + 3, v + 1, v + 1, v + 3, v + 2)
      v += 4
    }
  }
  // top leader
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  g.setIndex(idx)
  return g
}

/** Adds a gentle wind sway to instanced foliage materials. */
export function addWind(mat: THREE.Material, uniforms: { uTime: { value: number }; uWind: { value: number } }) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime
    shader.uniforms.uWind = uniforms.uWind
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        uniform float uTime;
        uniform float uWind;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec3 ip = instanceMatrix[3].xyz;
          float ph = ip.x * 0.11 + ip.z * 0.07;
          float bend = transformed.y * transformed.y * 0.0009 * (0.4 + uWind);
          transformed.x += sin(uTime * 1.3 + ph) * bend;
          transformed.z += cos(uTime * 1.1 + ph * 1.3) * bend * 0.7;
        #endif`)
  }
}
