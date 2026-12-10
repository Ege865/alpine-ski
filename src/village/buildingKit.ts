/**
 * Building kit: assembles alpine buildings from parametric parts into per-material geometry
 * batches (merged later into a handful of draw calls). UVs are generated in building space so
 * planks, stone courses and shingles keep real-world scale.
 */
import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'

export type MatKey =
  | 'stone' | 'woodDark' | 'woodLight' | 'plaster' | 'roof' | 'roofMetal' | 'snow' | 'glassLit' | 'glassDark'
  | 'frame' | 'metal' | 'trim' | 'concrete' | 'road' | 'lampGlow' | 'carPaint0' | 'carPaint1' | 'carPaint2'
  | 'carPaint3' | 'tire' | 'fabricRed' | 'fabricBlue' | 'ice' | 'chimney'

export class Batch {
  parts = new Map<MatKey, THREE.BufferGeometry[]>()
  add(mat: MatKey, g: THREE.BufferGeometry) {
    let arr = this.parts.get(mat)
    if (!arr) this.parts.set(mat, (arr = []))
    arr.push(g.index ? g.toNonIndexed() : g)
  }
}

/** Collects parts in a local frame, then commits them to the batch with a transform. */
export class Builder {
  local: { mat: MatKey; g: THREE.BufferGeometry }[] = []
  constructor(private batch: Batch) {}

  box(mat: MatKey, w: number, h: number, d: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, uvScale = 0.35) {
    const g = new THREE.BoxGeometry(w, h, d)
    if (rx || ry || rz) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)))
    g.translate(x, y, z)
    planarUV(g, uvScale)
    this.local.push({ mat, g })
    return g
  }

  rbox(mat: MatKey, w: number, h: number, d: number, x: number, y: number, z: number, r = 0.05, ry = 0) {
    const g = new RoundedBoxGeometry(w, h, d, 2, r)
    if (ry) g.rotateY(ry)
    g.translate(x, y, z)
    planarUV(g, 0.35)
    this.local.push({ mat, g })
    return g
  }

  cyl(mat: MatKey, r0: number, r1: number, h: number, x: number, y: number, z: number, seg = 10, rx = 0, rz = 0) {
    const g = new THREE.CylinderGeometry(r1, r0, h, seg)
    if (rx || rz) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, 0, rz)))
    g.translate(x, y, z)
    planarUV(g, 0.5)
    this.local.push({ mat, g })
    return g
  }

  geo(mat: MatKey, g: THREE.BufferGeometry) {
    this.local.push({ mat, g })
  }

  /** gable roof along local X with ridge height, overhang, snow layer */
  gableRoof(w: number, d: number, eaveY: number, pitch: number, overhang: number, mat: MatKey = 'roof', snowDepth = 0.35) {
    const halfD = d / 2 + overhang
    const rise = Math.tan(pitch) * halfD
    const slopeLen = Math.hypot(halfD, rise)
    const L = w + overhang * 2
    for (const side of [-1, 1]) {
      const cz = (side * halfD) / 2
      const cy = eaveY + rise / 2
      // roof slab
      const slab = new THREE.BoxGeometry(L, 0.22, slopeLen + 0.1)
      slab.applyMatrix4(new THREE.Matrix4().makeRotationX(side * pitch))
      slab.translate(0, cy + 0.11, cz)
      roofUV(slab, side, pitch)
      this.local.push({ mat, g: slab })
      // snow layer with a rounded lip
      const snow = new RoundedBoxGeometry(L - 0.1, snowDepth, slopeLen - 0.15, 2, snowDepth * 0.45)
      snow.applyMatrix4(new THREE.Matrix4().makeRotationX(side * pitch))
      snow.translate(0, cy + 0.22 + snowDepth / 2 - 0.05, cz)
      planarUV(snow, 0.3)
      this.local.push({ mat: 'snow', g: snow })
      // fascia boards
      this.box('woodDark', L, 0.28, 0.08, 0, eaveY - 0.05, side * halfD, 0, 0, 0)
    }
    // gable end triangles (timber)
    for (const end of [-1, 1]) {
      const tri = new THREE.BufferGeometry()
      const x = end * (w / 2)
      const hd = d / 2
      const r2 = Math.tan(pitch) * hd
      const v = [x, eaveY, -hd, x, eaveY, hd, x, eaveY + r2, 0]
      tri.setAttribute('position', new THREE.Float32BufferAttribute(end > 0 ? v : [v[0], v[1], v[2], v[6], v[7], v[8], v[3], v[4], v[5]], 3))
      tri.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, d * 0.35, 0, d * 0.17, r2 * 0.35], 2))
      tri.computeVertexNormals()
      this.local.push({ mat: 'woodLight', g: tri })
      // ridge beam end
      this.box('woodDark', 0.3, 0.3, 0.3, end * (L / 2 - 0.1), eaveY + rise + 0.05, 0)
    }
    // icicles along the eaves
    for (const side of [-1, 1]) {
      for (let x = -L / 2 + 0.4; x < L / 2 - 0.3; x += 0.55 + Math.abs(Math.sin(x * 7.3)) * 0.6) {
        const len = 0.15 + Math.abs(Math.sin(x * 13.1 + side)) * 0.45
        const c = new THREE.ConeGeometry(0.035, len, 5)
        c.rotateX(Math.PI)
        c.translate(x, eaveY - 0.12 - len / 2, side * (halfD + 0.02))
        this.local.push({ mat: 'ice', g: c })
      }
    }
    return eaveY + rise
  }

  window(face: 'x+' | 'x-' | 'z+' | 'z-', u: number, y: number, faceOffset: number, w: number, h: number, lit: boolean, shutters: boolean) {
    // build facing +Z, rotate to face
    const parts: { mat: MatKey; g: THREE.BufferGeometry }[] = []
    const add = (mat: MatKey, g: THREE.BufferGeometry) => parts.push({ mat, g })
    const glass = new THREE.BoxGeometry(w, h, 0.06)
    glass.translate(0, 0, 0.0)
    add(lit ? 'glassLit' : 'glassDark', glass)
    const ft = 0.09
    for (const [fw, fh, fx, fy] of [[w + ft * 2, ft, 0, h / 2 + ft / 2], [w + ft * 2, ft * 1.6, 0, -h / 2 - ft * 0.8], [ft, h, -w / 2 - ft / 2, 0], [ft, h, w / 2 + ft / 2, 0], [ft * 0.6, h, 0, 0], [w, ft * 0.6, 0, h * 0.15]] as const) {
      const f = new THREE.BoxGeometry(fw, fh, 0.12)
      f.translate(fx, fy, 0.04)
      add('frame', f)
    }
    // flower box / sill
    const sill = new THREE.BoxGeometry(w + 0.3, 0.1, 0.25)
    sill.translate(0, -h / 2 - 0.12, 0.12)
    add('woodDark', sill)
    const sillSnow = new THREE.BoxGeometry(w + 0.26, 0.06, 0.22)
    sillSnow.translate(0, -h / 2 - 0.05, 0.12)
    add('snow', sillSnow)
    if (shutters) {
      for (const s of [-1, 1]) {
        const sh = new THREE.BoxGeometry(w * 0.52, h + 0.1, 0.05)
        sh.translate(s * (w / 2 + w * 0.3), 0, 0.05)
        planarUV(sh, 0.6)
        add('woodDark', sh)
      }
    }
    const m = new THREE.Matrix4()
    const rot = face === 'z+' ? 0 : face === 'z-' ? Math.PI : face === 'x+' ? Math.PI / 2 : -Math.PI / 2
    m.makeRotationY(rot)
    const off = new THREE.Vector3(u, y, faceOffset).applyAxisAngle(new THREE.Vector3(0, 1, 0), rot)
    for (const p of parts) {
      p.g.applyMatrix4(m)
      p.g.translate(off.x, off.y, off.z)
      if (!p.g.getAttribute('uv')) planarUV(p.g, 0.5)
      this.local.push(p)
    }
  }

  commit(x: number, y: number, z: number, yaw: number) {
    const m = new THREE.Matrix4().makeRotationY(yaw).setPosition(x, y, z)
    for (const p of this.local) {
      p.g.applyMatrix4(m)
      this.batch.add(p.mat, p.g)
    }
    this.local = []
  }
}

/** box-projected UVs in the geometry's current frame */
export function planarUV(g: THREE.BufferGeometry, scale: number) {
  const pos = g.getAttribute('position')
  g.computeVertexNormals()
  const nor = g.getAttribute('normal')
  const uv = new Float32Array(pos.count * 2)
  for (let i = 0; i < pos.count; i++) {
    const nx = Math.abs(nor.getX(i)), ny = Math.abs(nor.getY(i)), nz = Math.abs(nor.getZ(i))
    let u: number, v: number
    if (ny >= nx && ny >= nz) { u = pos.getX(i); v = pos.getZ(i) }
    else if (nx >= nz) { u = pos.getZ(i); v = pos.getY(i) }
    else { u = pos.getX(i); v = pos.getY(i) }
    uv[i * 2] = u * scale
    uv[i * 2 + 1] = v * scale
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
}

function roofUV(g: THREE.BufferGeometry, side: number, pitch: number) {
  const pos = g.getAttribute('position')
  const uv = new Float32Array(pos.count * 2)
  for (let i = 0; i < pos.count; i++) {
    const along = pos.getZ(i) * side / Math.cos(pitch)
    uv[i * 2] = pos.getX(i) * 0.25
    uv[i * 2 + 1] = along * 0.25
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
}
