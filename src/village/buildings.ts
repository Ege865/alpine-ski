/**
 * Parametric alpine architecture. Every call takes its own random stream, so no two buildings
 * share proportions, floor counts, balconies, roof pitch, window rhythm or materials.
 */
import * as THREE from 'three'
import { Builder, type MatKey } from './buildingKit'

export type Rnd = () => number

export interface Footprint {
  hx: number
  hz: number
  height: number
  signs: { text: string; sub?: string; local: THREE.Vector3; w: number; h: number; color: string }[]
}

function balcony(b: Builder, w: number, y: number, depth: number, faceZ: number) {
  b.box('woodDark', w, 0.15, depth, 0, y, faceZ + depth / 2)
  b.box('snow', w - 0.1, 0.1, depth - 0.1, 0, y + 0.12, faceZ + depth / 2)
  // carved balustrade: vertical boards
  for (let x = -w / 2 + 0.1; x <= w / 2 - 0.05; x += 0.16) b.box('woodLight', 0.1, 0.95, 0.04, x, y + 0.55, faceZ + depth)
  b.box('woodDark', w + 0.1, 0.1, 0.12, 0, y + 1.05, faceZ + depth)
  b.box('snow', w, 0.07, 0.14, 0, y + 1.13, faceZ + depth)
  for (const s of [-1, 1]) b.box('woodDark', 0.12, 0.95, depth, (s * w) / 2, y + 0.55, faceZ + depth / 2)
  // brackets
  for (let x = -w / 2 + 0.6; x < w / 2; x += 2.2) b.box('woodDark', 0.14, 0.14, depth, x, y - 0.25, faceZ + depth / 2, 0.6)
}

/** Classic chalet: stone ground floor, timber upper floors, wide gable roof, balconies. */
export function chalet(b: Builder, r: Rnd): Footprint {
  const w = 9 + r() * 6
  const d = 8 + r() * 4
  const floors = 2 + Math.floor(r() * 2)
  const fh = 2.9
  const stoneH = fh + 0.4
  const wood: MatKey = r() < 0.6 ? 'woodDark' : 'woodLight'
  const upper: MatKey = r() < 0.25 ? 'plaster' : wood
  // ground floor
  b.box('stone', w, stoneH, d, 0, stoneH / 2 - 0.4, 0, 0, 0, 0, 0.3)
  // upper floors (slightly cantilevered)
  const uh = fh * (floors - 1)
  b.box(upper, w + 0.3, uh, d + 0.3, 0, stoneH + uh / 2 - 0.4, 0, 0, 0, 0, 0.35)
  // corner log ends
  if (upper !== 'plaster') for (const sx of [-1, 1]) for (const sz of [-1, 1]) for (let y = stoneH; y < stoneH + uh - 0.4; y += 0.32)
    b.box('woodDark', 0.36, 0.22, 0.36, sx * (w / 2 + 0.15), y - 0.25, sz * (d / 2 + 0.15))
  const eave = stoneH + uh - 0.4
  const pitch = 0.42 + r() * 0.2
  b.gableRoof(w + 0.3, d + 0.3, eave, pitch, 1.1 + r() * 0.6, r() < 0.8 ? 'roof' : 'roofMetal', 0.3 + r() * 0.2)
  // chimney
  const cx = (r() - 0.5) * w * 0.5
  b.box('chimney', 0.8, 2.4, 0.8, cx, eave + Math.tan(pitch) * (d / 2) * 0.6 + 0.4, d * 0.15)
  b.box('snow', 0.85, 0.18, 0.85, cx, eave + Math.tan(pitch) * (d / 2) * 0.6 + 1.65, d * 0.15)
  // windows on the long faces
  const nW = Math.max(2, Math.floor(w / 2.6))
  const shutters = r() < 0.7
  for (let f = 0; f < floors; f++) {
    const y = f === 0 ? 1.2 : stoneH + (f - 1) * fh + 0.9
    for (let i = 0; i < nW; i++) {
      const u = -w / 2 + (w / nW) * (i + 0.5)
      if (f === 0 && i === Math.floor(nW / 2)) continue // door
      b.window('z+', u, y, d / 2 + (f > 0 ? 0.17 : 0.02), 0.95, 1.15, r() < 0.55, shutters)
      b.window('z-', u, y, d / 2 + (f > 0 ? 0.17 : 0.02), 0.95, 1.15, r() < 0.35, shutters)
    }
    const nS = Math.max(1, Math.floor(d / 3.4))
    for (let i = 0; i < nS; i++) {
      const u = -d / 2 + (d / nS) * (i + 0.5)
      b.window('x+', u, y, w / 2 + (f > 0 ? 0.17 : 0.02), 0.9, 1.1, r() < 0.4, shutters)
      b.window('x-', u, y, w / 2 + (f > 0 ? 0.17 : 0.02), 0.9, 1.1, r() < 0.4, shutters)
    }
  }
  // front door with canopy
  b.box('woodDark', 1.3, 2.3, 0.12, 0, 0.75, d / 2 + 0.06)
  b.box('metal', 0.08, 0.08, 0.06, 0.45, 0.8, d / 2 + 0.14)
  b.box('roof', 2.2, 0.12, 1.3, 0, 2.25, d / 2 + 0.6, -0.25)
  b.box('snow', 2.1, 0.12, 1.2, 0, 2.38, d / 2 + 0.6, -0.25)
  // balconies on upper floors
  for (let f = 1; f < floors; f++) if (r() < 0.85) balcony(b, w * (0.6 + r() * 0.35), stoneH + (f - 1) * fh - 0.25, 1.2, d / 2 + 0.15)
  // firewood stack
  if (r() < 0.6) {
    const sx = (r() < 0.5 ? -1 : 1) * (w / 2 + 0.5)
    for (let k = 0; k < 9; k++) b.cyl('woodLight', 0.12, 0.12, 1.6, sx, 0.15 + (k % 3) * 0.25, -d / 4 + Math.floor(k / 3) * 0.26, 7, Math.PI / 2)
    b.box('snow', 0.9, 0.12, 0.9, sx, 0.95, -d / 4 + 0.25)
  }
  return { hx: w / 2 + 0.4, hz: d / 2 + 0.6, height: eave + 4, signs: [] }
}

export function hotel(b: Builder, r: Rnd, name: string): Footprint {
  const w = 22 + r() * 10
  const d = 13 + r() * 4
  const floors = 4 + Math.floor(r() * 2)
  const fh = 3.0
  const baseH = fh + 0.6
  b.box('stone', w, baseH, d, 0, baseH / 2 - 0.5, 0, 0, 0, 0, 0.3)
  const uh = fh * (floors - 1)
  const plaster = r() < 0.6
  b.box(plaster ? 'plaster' : 'woodLight', w, uh, d, 0, baseH + uh / 2 - 0.5, 0)
  const eave = baseH + uh - 0.5
  const pitch = 0.38 + r() * 0.12
  const ridge = b.gableRoof(w, d, eave, pitch, 1.6, 'roof', 0.45)
  // dormers on the roof
  const nd = Math.floor(w / 6)
  for (let i = 0; i < nd; i++) {
    const x = -w / 2 + (w / nd) * (i + 0.5)
    for (const side of [-1, 1]) {
      const z = side * d * 0.22
      const y = eave + Math.tan(pitch) * (d / 2 - Math.abs(z)) + 0.4
      b.box('woodLight', 2.0, 1.6, 1.6, x, y, z)
      b.box('roof', 2.6, 0.15, 1.9, x, y + 1.0, z)
      b.box('snow', 2.5, 0.2, 1.8, x, y + 1.15, z)
      b.window(side > 0 ? 'z+' : 'z-', side > 0 ? x : -x, y - 0.1, Math.abs(z) + 0.82, 1.0, 0.9, r() < 0.5, false)
    }
  }
  // window grid and full-width balconies
  const nW = Math.floor(w / 2.8)
  for (let f = 0; f < floors; f++) {
    const y = f === 0 ? 1.4 : baseH + (f - 1) * fh + 0.95
    for (let i = 0; i < nW; i++) {
      const u = -w / 2 + (w / nW) * (i + 0.5)
      const big = f === 0
      b.window('z+', u, y, d / 2 + 0.02, big ? 1.8 : 1.1, big ? 1.8 : 1.6, r() < (big ? 0.85 : 0.5), !big && !plaster)
      b.window('z-', u, y, d / 2 + 0.02, 1.1, 1.4, r() < 0.4, false)
    }
    for (let i = 0; i < Math.floor(d / 3.2); i++) {
      const u = -d / 2 + 3.2 * (i + 0.6)
      b.window('x+', u, y, w / 2 + 0.02, 1.0, 1.4, r() < 0.4, false)
      b.window('x-', u, y, w / 2 + 0.02, 1.0, 1.4, r() < 0.4, false)
    }
    if (f > 0) balcony(b, w - 1.5, baseH + (f - 1) * fh - 0.4, 1.4, d / 2)
  }
  // entrance portico
  b.box('woodDark', 6, 0.3, 3.5, 0, 3.4, d / 2 + 1.7)
  b.box('snow', 5.9, 0.25, 3.4, 0, 3.65, d / 2 + 1.7)
  for (const s of [-1, 1]) b.box('woodDark', 0.35, 3.6, 0.35, s * 2.7, 1.3, d / 2 + 3.2)
  b.box('glassLit', 2.4, 2.4, 0.1, 0, 0.8, d / 2 + 0.05)
  // flag poles
  for (const s of [-1, 0, 1]) {
    b.cyl('metal', 0.06, 0.05, 9, s * 3 + w * 0.3, 4, d / 2 + 4.5, 6)
    b.box(s === 0 ? 'fabricRed' : 'fabricBlue', 0.04, 1.0, 1.6, s * 3 + w * 0.3, 7.8, d / 2 + 5.3)
  }
  return {
    hx: w / 2 + 0.5, hz: d / 2 + 1.6, height: ridge + 2,
    signs: [{ text: name, sub: '★★★★', local: new THREE.Vector3(0, eave - 0.9, d / 2 + 1.5), w: Math.min(10, w * 0.45), h: 1.3, color: '#f2e6c8' }],
  }
}

export function restaurant(b: Builder, r: Rnd, name: string, terraceSide = 1): Footprint {
  const w = 16 + r() * 6
  const d = 11 + r() * 3
  const h = 4.2
  b.box('stone', w, 1.0, d, 0, 0.0, 0)
  b.box('woodDark', w, h - 0.5, d, 0, 1.0 + (h - 0.5) / 2 - 0.5, 0)
  // panoramic glazing
  const nW = Math.floor(w / 2.2)
  for (let i = 0; i < nW; i++) b.window('z+', -w / 2 + (w / nW) * (i + 0.5), 2.2, d / 2 + 0.02, 1.7, 2.0, true, false)
  for (let i = 0; i < Math.floor(d / 2.6); i++) {
    b.window('x+', -d / 2 + 2.6 * (i + 0.6), 2.2, w / 2 + 0.02, 1.4, 1.8, r() < 0.7, false)
    b.window('x-', -d / 2 + 2.6 * (i + 0.6), 2.2, w / 2 + 0.02, 1.4, 1.8, r() < 0.7, false)
  }
  const eave = 1.0 + h - 0.5 - 0.5
  const ridge = b.gableRoof(w, d, eave, 0.36 + r() * 0.1, 1.8, 'roof', 0.5)
  b.box('chimney', 0.9, 2.2, 0.9, w * 0.3, ridge - 0.4, 0)
  // terrace with tables, benches and umbrellas
  const tz = terraceSide * (d / 2 + 4.5)
  b.box('woodLight', w + 2, 0.35, 8, 0, 0.0, tz)
  b.box('snow', w + 2.2, 0.08, 0.3, 0, 0.2, tz + terraceSide * 4)
  for (let x = -w / 2 + 2; x < w / 2 - 1; x += 3.6) for (const zz of [-1.6, 1.6]) {
    const z = tz + zz
    b.box('woodLight', 1.6, 0.08, 0.9, x, 0.95, z)
    b.box('woodDark', 0.1, 0.75, 0.1, x, 0.55, z)
    for (const s of [-1, 1]) b.box('woodLight', 1.6, 0.06, 0.32, x, 0.6, z + s * 0.75)
    // folded umbrella
    b.cyl('metal', 0.03, 0.03, 2.6, x, 1.5, z, 6)
    b.cyl(r() < 0.5 ? 'fabricRed' : 'fabricBlue', 0.18, 0.05, 1.5, x, 2.3, z, 8)
  }
  // fence
  for (let x = -w / 2 - 1; x <= w / 2 + 1; x += 1.8) b.box('woodDark', 0.12, 1.0, 0.12, x, 0.55, tz + terraceSide * 4)
  b.box('woodDark', w + 2, 0.1, 0.08, 0, 0.95, tz + terraceSide * 4)
  return {
    hx: w / 2 + 1, hz: d / 2 + 1, height: ridge + 1,
    signs: [{ text: name, local: new THREE.Vector3(0, eave - 0.6, d / 2 + 1.0), w: Math.min(9, w * 0.5), h: 1.1, color: '#ffe2a8' }],
  }
}

export function shop(b: Builder, r: Rnd, name: string, sub: string): Footprint {
  const w = 10 + r() * 4
  const d = 9 + r() * 3
  const fh = 3.3
  b.box('plaster', w, fh * 2, d, 0, fh - 0.4, 0)
  b.box('woodDark', w + 0.2, 0.5, d + 0.2, 0, fh - 0.2, 0)
  for (let i = 0; i < 3; i++) b.window('z+', -w / 3 + (w / 3) * i, 1.5, d / 2 + 0.02, 2.2, 2.1, true, false)
  for (let i = 0; i < 3; i++) b.window('z+', -w / 3 + (w / 3) * i, fh + 1.3, d / 2 + 0.02, 1.0, 1.3, r() < 0.5, true)
  const eave = fh * 2 - 0.4
  const ridge = b.gableRoof(w, d, eave, 0.5, 1.0, r() < 0.5 ? 'roofMetal' : 'roof', 0.35)
  // awning
  b.box('fabricRed', w - 0.6, 0.08, 1.6, 0, fh - 0.55, d / 2 + 0.8, -0.3)
  b.box('snow', w - 0.7, 0.06, 1.4, 0, fh - 0.45, d / 2 + 0.8, -0.3)
  // ski racks with skis
  for (const s of [-1, 1]) {
    const x = s * (w / 2 - 1.4)
    b.box('metal', 2.2, 0.08, 0.08, x, 0.9, d / 2 + 2.2)
    b.box('metal', 2.2, 0.08, 0.08, x, 0.3, d / 2 + 2.2)
    for (let k = 0; k < 6; k++) b.box(k % 2 ? 'carPaint1' : 'carPaint3', 0.09, 1.7, 0.02, x - 0.9 + k * 0.35, 0.85, d / 2 + 2.2 + (k % 2 ? 0.05 : -0.05), 0.12)
  }
  return {
    hx: w / 2 + 0.4, hz: d / 2 + 0.6, height: ridge + 1,
    signs: [{ text: name, sub, local: new THREE.Vector3(0, fh + 0.0, d / 2 + 0.12), w: Math.min(7, w * 0.6), h: 1.0, color: '#ffffff' }],
  }
}

export function hut(b: Builder, r: Rnd): Footprint {
  const w = 5 + r() * 1.5, d = 4.5 + r()
  // log walls
  for (let y = 0.15; y < 2.4; y += 0.3) {
    b.cyl('woodDark', 0.16, 0.16, w + 0.6, 0, y, d / 2, 8, 0, Math.PI / 2)
    b.cyl('woodDark', 0.16, 0.16, w + 0.6, 0, y, -d / 2, 8, 0, Math.PI / 2)
    b.cyl('woodDark', 0.16, 0.16, d + 0.6, w / 2, y + 0.15, 0, 8, Math.PI / 2, 0)
    b.cyl('woodDark', 0.16, 0.16, d + 0.6, -w / 2, y + 0.15, 0, 8, Math.PI / 2, 0)
  }
  b.box('woodDark', w - 0.2, 2.4, d - 0.2, 0, 1.2, 0)
  b.window('z+', -w / 4, 1.4, d / 2 + 0.1, 0.7, 0.6, r() < 0.5, true)
  b.box('woodLight', 0.9, 1.8, 0.08, w / 4, 0.9, d / 2 + 0.12)
  const ridge = b.gableRoof(w, d, 2.5, 0.6, 0.7, 'roof', 0.55)
  b.box('chimney', 0.5, 1.4, 0.5, -w / 4, ridge - 0.3, -0.5)
  return { hx: w / 2 + 0.4, hz: d / 2 + 0.4, height: ridge + 1, signs: [] }
}

export function chapel(b: Builder): Footprint {
  const w = 5, d = 9
  b.box('plaster', w, 5, d, 0, 2.3, 0)
  b.box('stone', w + 0.3, 0.9, d + 0.3, 0, 0.2, 0)
  b.gableRoof(w, d, 4.8, 0.75, 0.6, 'roofMetal', 0.4)
  // bell tower
  b.box('plaster', 2.4, 9, 2.4, 0, 4.5, d / 2 - 0.5)
  b.box('glassDark', 0.8, 1.2, 0.05, 0, 7.6, d / 2 + 0.71)
  const spire = new THREE.ConeGeometry(1.9, 4.2, 4)
  spire.rotateY(Math.PI / 4)
  spire.translate(0, 11.1, d / 2 - 0.5)
  b.geo('roofMetal', spire)
  b.cyl('metal', 0.04, 0.04, 1.4, 0, 13.9, d / 2 - 0.5, 4)
  b.box('metal', 0.6, 0.06, 0.06, 0, 14.0, d / 2 - 0.5)
  for (const s of [-1, 1]) b.window(s > 0 ? 'x+' : 'x-', 0, 2.8, w / 2 + 0.02, 0.8, 1.8, true, false)
  b.box('woodDark', 1.4, 2.6, 0.1, 0, 1.2, -d / 2 - 0.05)
  return { hx: w / 2 + 0.5, hz: d / 2 + 0.8, height: 14, signs: [] }
}

export function car(b: Builder, r: Rnd) {
  const paint = (['carPaint0', 'carPaint1', 'carPaint2', 'carPaint3'] as MatKey[])[Math.floor(r() * 4)]
  const L = 4.2 + r() * 0.6, W = 1.8, suv = r() < 0.4
  b.rbox(paint, W, suv ? 0.85 : 0.7, L, 0, suv ? 0.85 : 0.72, 0, 0.18)
  b.rbox('glassDark', W - 0.15, 0.62, L * 0.52, 0, suv ? 1.55 : 1.33, -0.1, 0.15)
  b.rbox(paint, W - 0.1, 0.1, L * 0.5, 0, suv ? 1.88 : 1.66, -0.1, 0.05)
  b.rbox('snow', W - 0.2, 0.14, L * 0.48, 0, suv ? 1.98 : 1.76, -0.1, 0.06)
  b.rbox('snow', W - 0.3, 0.08, L * 0.22, 0, suv ? 1.3 : 1.1, L * 0.36, 0.04)
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.cyl('tire', 0.34, 0.34, 0.26, sx * (W / 2 - 0.12), 0.34, sz * L * 0.32, 12, 0, Math.PI / 2)
  for (const sx of [-1, 1]) b.box('lampGlow', 0.3, 0.1, 0.05, sx * 0.6, suv ? 0.95 : 0.8, L / 2 + 0.01)
  if (suv && r() < 0.6) b.rbox('metal', 0.9, 0.3, 1.9, 0, 2.15, -0.1, 0.1)
}

export function lamp(b: Builder) {
  b.cyl('metal', 0.09, 0.06, 4.2, 0, 2.1, 0, 8)
  b.box('metal', 0.08, 0.08, 0.9, 0, 4.15, 0.4)
  b.box('lampGlow', 0.3, 0.42, 0.3, 0, 3.9, 0.85)
  b.box('metal', 0.42, 0.1, 0.42, 0, 4.15, 0.85)
  b.box('snow', 0.4, 0.08, 0.4, 0, 4.22, 0.85)
}

export function bench(b: Builder) {
  b.box('woodLight', 1.8, 0.07, 0.45, 0, 0.45, 0)
  b.box('woodLight', 1.8, 0.4, 0.06, 0, 0.75, -0.22, -0.2)
  for (const s of [-1, 1]) b.box('metal', 0.06, 0.45, 0.45, s * 0.8, 0.22, 0)
  b.box('snow', 1.75, 0.08, 0.4, 0, 0.52, 0)
}
