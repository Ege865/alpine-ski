/**
 * World generation: heightfield, piste carving, surface data, vegetation and rock scatter.
 * Pure data-in/data-out so it can run inside a Web Worker (and in Node for offline checks).
 */
import { HeightFunction } from './heightfield'
import { hash2, mulberry32, smoothstep, clamp, lerp, createNoiseSet, fbm } from './noise'
import {
  GRID_N, GRID_RES, WORLD_HALF, WORLD_SEED, PISTES, LIFTS, VILLAGE, LAKE, FLAT_PADS, POIS,
} from './layout'

export const SURF_RES = 4 // metres per surface texel
export const SURF_N = (WORLD_HALF * 2) / SURF_RES + 1 // 1025
export const FAR_N = 513
export const FAR_SIZE = 26000

export interface WorldData {
  heights: Float32Array // GRID_N * GRID_N, row-major in z then x: idx = j*GRID_N + i
  surface: Uint8Array // SURF_N*SURF_N*4: R groomed, G/B corduroy direction (doubled angle), A forest density
  pisteId: Uint8Array // SURF_N*SURF_N (0 = off piste)
  trees: Float32Array // stride TREE_STRIDE
  rocks: Float32Array // stride ROCK_STRIDE
  far: Float32Array // FAR_N*FAR_N heights of the distant ranges
  stats: { trees: number; rocks: number; ms: number }
}

export const TREE_STRIDE = 7 // x, y, z, height scale, width scale, rotation, variant
export const ROCK_STRIDE = 6 // x, y, z, scale, rotation, flattening

type Progress = (p: number, label: string) => void

export function generateWorld(progress: Progress = () => {}): WorldData {
  const t0 = performance.now()
  const hf = new HeightFunction(WORLD_SEED)
  const N = GRID_N

  // ---------------------------------------------------------------------------------------------
  // 1) Low-frequency terrain on an 8 m lattice, bicubically up-sampled to 2 m.
  progress(0.02, 'Dağ kütlesi şekillendiriliyor')
  const COARSE = 4 // 4 * 2 m = 8 m
  const CN = (N - 1) / COARSE + 1 + 3 // apron: one sample before, two after (cubic taps at the last row)
  const coarse = new Float32Array(CN * CN)
  for (let j = 0; j < CN; j++) {
    const z = -WORLD_HALF + (j - 1) * GRID_RES * COARSE
    for (let i = 0; i < CN; i++) {
      const x = -WORLD_HALF + (i - 1) * GRID_RES * COARSE
      coarse[j * CN + i] = hf.rawNoFlatten(x, z)
    }
    if (j % 64 === 0) progress(0.02 + 0.18 * (j / CN), 'Dağ kütlesi şekillendiriliyor')
  }

  progress(0.2, 'Arazi detaylandırılıyor')
  const heights = new Float32Array(N * N)
  const ns = createNoiseSet(WORLD_SEED + 11)
  const wC = new Float32Array(4)
  for (let j = 0; j < N; j++) {
    const cz = j / COARSE
    const cj = Math.floor(cz)
    const tz = cz - cj
    catmull(tz, wC)
    const wz0 = wC[0], wz1 = wC[1], wz2 = wC[2], wz3 = wC[3]
    const z = -WORLD_HALF + j * GRID_RES
    for (let i = 0; i < N; i++) {
      const cx = i / COARSE
      const ci = Math.floor(cx)
      const tx = cx - ci
      catmull(tx, wC)
      let h = 0
      for (let b = 0; b < 4; b++) {
        const row = (cj + b) * CN + ci
        const wzb = b === 0 ? wz0 : b === 1 ? wz1 : b === 2 ? wz2 : wz3
        h += wzb * (wC[0] * coarse[row] + wC[1] * coarse[row + 1] + wC[2] * coarse[row + 2] + wC[3] * coarse[row + 3])
      }
      const x = -WORLD_HALF + i * GRID_RES
      // small surface bumps
      h += 2.2 * ns.n3(x / 38, z / 38) + 0.8 * ns.n4(x / 13, z / 13)
      heights[j * N + i] = h
    }
    if (j % 128 === 0) progress(0.2 + 0.15 * (j / N), 'Arazi detaylandırılıyor')
  }

  // ---------------------------------------------------------------------------------------------
  // 2) Flatten village, building pads and the lake basin.
  progress(0.36, 'Köy ve istasyon alanları düzleştiriliyor')
  const flats: { cx: number; cz: number; r0: number; r1: number; h: number | null; village?: boolean }[] = []
  flats.push({ cx: VILLAGE.center[0], cz: VILLAGE.center[1], r0: VILLAGE.radius - 60, r1: VILLAGE.radius + 140, h: null, village: true })
  for (const p of FLAT_PADS) flats.push({ cx: p.pos[0], cz: p.pos[1], r0: p.radius, r1: p.radius * 2.2, h: hf.padHeight(p.pos[0], p.pos[1]) })
  flats.push({ cx: LAKE.center[0], cz: LAKE.center[1], r0: LAKE.radius * 0.9, r1: LAKE.radius * 2.4, h: hf.padHeight(LAKE.center[0], LAKE.center[1]) - 4 })
  const villageCenterH = hf.macro(VILLAGE.center[0], VILLAGE.center[1])
  for (const f of flats) {
    const i0 = Math.max(0, Math.floor((f.cx - f.r1 + WORLD_HALF) / GRID_RES))
    const i1 = Math.min(N - 1, Math.ceil((f.cx + f.r1 + WORLD_HALF) / GRID_RES))
    const j0 = Math.max(0, Math.floor((f.cz - f.r1 + WORLD_HALF) / GRID_RES))
    const j1 = Math.min(N - 1, Math.ceil((f.cz + f.r1 + WORLD_HALF) / GRID_RES))
    for (let j = j0; j <= j1; j++) {
      const z = -WORLD_HALF + j * GRID_RES
      for (let i = i0; i <= i1; i++) {
        const x = -WORLD_HALF + i * GRID_RES
        const d = Math.hypot(x - f.cx, z - f.cz)
        if (d > f.r1) continue
        const w = smoothstep(f.r1, f.r0, d)
        const idx = j * N + i
        const target = f.village
          ? hf.macro(x, z) * 0.3 + villageCenterH * 0.7 + 1.5 * ns.n2(x / 90, z / 90)
          : (f.h as number)
        heights[idx] = lerp(heights[idx], target, w)
      }
    }
  }

  // ---------------------------------------------------------------------------------------------
  // 3) Pistes: each piste is rasterised on the 4 m grid and carved into the 2 m heightfield in
  //    network order, so pistes that join an earlier one inherit its already-groomed surface.
  progress(0.42, 'Pistler hazırlanıyor')
  const SN = SURF_N
  const surface = new Uint8Array(SN * SN * 4)
  const pisteId = new Uint8Array(SN * SN)
  const carveW = new Float32Array(SN * SN)
  // signed distance to the nearest piste edge (negative inside a piste), for the shoulder pass
  const edgeD = new Float32Array(SN * SN).fill(1e9)
  const hAtCur = (x: number, z: number) => sampleBilinear(heights, N, GRID_RES, x, z)

  PISTES.forEach((piste, pi) => {
    const pts = resample(piste.points, 4)
    const hc0 = pts.map((p) => hAtCur(p[0], p[1]))
    // graded profile keeps both ends on the existing surface, so junctions are seamless
    const hc = gradeProfile(hc0, pts, MAX_GRADE[piste.difficulty])
    // where grading changed the natural profile, enforce it across the full width
    const terr = hc.map((v, k) => Math.max(piste.terrace, smoothstep(0.5, 6, Math.abs(v - hc0[k]))))
    const half = piste.width / 2
    const margin = 14 + piste.terrace * 22
    const R = half + margin
    const RD = half + SHOULDER_BAND + 4 // rasterise further out for the edge distance

    // local window on the surface grid
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity
    for (const p of pts) {
      minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minZ = Math.min(minZ, p[1]); maxZ = Math.max(maxZ, p[1])
    }
    const si0 = Math.max(0, Math.floor((minX - RD + WORLD_HALF) / SURF_RES) - 1)
    const si1 = Math.min(SN - 1, Math.ceil((maxX + RD + WORLD_HALF) / SURF_RES) + 1)
    const sj0 = Math.max(0, Math.floor((minZ - RD + WORLD_HALF) / SURF_RES) - 1)
    const sj1 = Math.min(SN - 1, Math.ceil((maxZ + RD + WORLD_HALF) / SURF_RES) + 1)
    const LW = si1 - si0 + 1, LH = sj1 - sj0 + 1
    const lD = new Float32Array(LW * LH).fill(1e9)
    const lFade = new Float32Array(LW * LH)
    // carving fades out over the last metres where the piste merges into another surface
    const fadeAt = (k: number) => smoothstep(pts.length - 1, pts.length - 6, k) * smoothstep(-1, 2, k)
    const lHc = new Float32Array(LW * LH)
    const lTer = new Float32Array(LW * LH)
    const lDir = new Float32Array(LW * LH)

    for (let k = 0; k < pts.length - 1; k++) {
      const ax = pts[k][0], az = pts[k][1], bx = pts[k + 1][0], bz = pts[k + 1][1]
      const dx = bx - ax, dz = bz - az
      const len2 = dx * dx + dz * dz || 1
      const ang = Math.atan2(dz, dx)
      const i0 = Math.max(si0, Math.floor((Math.min(ax, bx) - RD + WORLD_HALF) / SURF_RES))
      const i1 = Math.min(si1, Math.ceil((Math.max(ax, bx) + RD + WORLD_HALF) / SURF_RES))
      const j0 = Math.max(sj0, Math.floor((Math.min(az, bz) - RD + WORLD_HALF) / SURF_RES))
      const j1 = Math.min(sj1, Math.ceil((Math.max(az, bz) + RD + WORLD_HALF) / SURF_RES))
      for (let j = j0; j <= j1; j++) {
        const z = -WORLD_HALF + j * SURF_RES
        for (let i = i0; i <= i1; i++) {
          const x = -WORLD_HALF + i * SURF_RES
          let t = ((x - ax) * dx + (z - az) * dz) / len2
          t = t < 0 ? 0 : t > 1 ? 1 : t
          const d = Math.hypot(x - (ax + dx * t), z - (az + dz * t))
          if (d > RD) continue
          const li = (j - sj0) * LW + (i - si0)
          if (d < lD[li]) {
            lD[li] = d
            lHc[li] = lerp(hc[k], hc[k + 1], t)
            lTer[li] = lerp(terr[k], terr[k + 1], t)
            lDir[li] = ang
            lFade[li] = lerp(fadeAt(k), fadeAt(k + 1), t)
          }
        }
      }
    }

    // surface data (groomed mask, corduroy direction, piste id)
    for (let j = sj0; j <= sj1; j++) {
      for (let i = si0; i <= si1; i++) {
        const li = (j - sj0) * LW + (i - si0)
        const d = lD[li]
        if (d > RD) continue
        const gi = j * SN + i
        // the last metres of a piste that merges into another one are not an edge
        if (lFade[li] > 0.5) edgeD[gi] = Math.min(edgeD[gi], d - half)
        if (d > R) continue
        const groomed = smoothstep(half + 2.5, half - 2.5, d)
        carveW[gi] = Math.max(carveW[gi], smoothstep(R, half * 0.8, d))
        const g8 = Math.round(groomed * 255)
        if (g8 >= surface[gi * 4] && g8 > 0) {
          surface[gi * 4] = g8
          const a2 = lDir[li] * 2
          surface[gi * 4 + 1] = Math.round((Math.cos(a2) * 0.5 + 0.5) * 255)
          surface[gi * 4 + 2] = Math.round((Math.sin(a2) * 0.5 + 0.5) * 255)
          if (groomed > 0.5) pisteId[gi] = piste.id
        }
      }
    }

    // carve the 2 m heightfield
    const hi0 = si0 * (SURF_RES / GRID_RES), hi1 = Math.min(N - 1, si1 * (SURF_RES / GRID_RES))
    const hj0 = sj0 * (SURF_RES / GRID_RES), hj1 = Math.min(N - 1, sj1 * (SURF_RES / GRID_RES))
    const blurred = blurWindow(heights, N, hi0, hj0, hi1, hj1, 10, 3)
    const BW = hi1 - hi0 + 1
    for (let j = hj0; j <= hj1; j++) {
      const z = -WORLD_HALF + j * GRID_RES
      for (let i = hi0; i <= hi1; i++) {
        const x = -WORLD_HALF + i * GRID_RES
        const lx = (x + WORLD_HALF) / SURF_RES - si0
        const lz = (z + WORLD_HALF) / SURF_RES - sj0
        const li0 = Math.min(LW - 2, Math.floor(lx)), lj0 = Math.min(LH - 2, Math.floor(lz))
        const fx = lx - li0, fz = lz - lj0
        const q = lj0 * LW + li0
        const qs = [q, q + 1, q + LW, q + LW + 1]
        const ws = [(1 - fx) * (1 - fz), fx * (1 - fz), (1 - fx) * fz, fx * fz]
        let w = 0, hcs = 0, ters = 0, wv = 0
        for (let c = 0; c < 4; c++) {
          const d = lD[qs[c]]
          if (d > R) continue
          w += ws[c] * smoothstep(R, half * 0.8, d) * lFade[qs[c]]
          hcs += ws[c] * lHc[qs[c]]
          ters += ws[c] * lTer[qs[c]]
          wv += ws[c]
        }
        if (w <= 0.001 || wv < 1e-4) continue
        const idx = j * N + i
        const bl = blurred[(j - hj0) * BW + (i - hi0)]
        const target = lerp(bl, hcs / wv, ters / wv)
        heights[idx] = lerp(heights[idx], target, w)
      }
    }
    progress(0.42 + 0.24 * ((pi + 1) / PISTES.length), 'Pistler hazırlanıyor')
  })

  // ---------------------------------------------------------------------------------------------
  // 3b) Piste shoulders: beside a run the ground may not fall away (or rise) steeper than a snow
  //     slope can stand, so a piste never ends at a sheer drop. Fill below the edge rests at ~36°,
  //     relaxing towards natural rock steepness at the outer edge of the band (banks above a run
  //     are left alone: they are walls, not drops). Piste surfaces themselves are fixed sources.
  progress(0.66, 'Pist kenarları düzenleniyor')
  {
    const D = Math.SQRT2 * GRID_RES
    const tLo = Math.tan((36 * Math.PI) / 180), tLoFar = Math.tan((64 * Math.PI) / 180)
    const k = SURF_RES / GRID_RES
    const tanFill = new Float32Array(N * N) // 0 = untouched
    const ed2 = new Float32Array(N * N).fill(1e9) // edge distance on the 2 m grid (bilinear)
    let i0 = N, i1 = 0, j0 = N, j1 = 0
    for (let j = 1; j < N - 1; j++) {
      const sj = Math.min(SN - 2, Math.floor(j / k)), fz = j / k - sj
      for (let i = 1; i < N - 1; i++) {
        const si = Math.min(SN - 2, Math.floor(i / k)), fx = i / k - si
        const q = sj * SN + si
        const a = edgeD[q], b = edgeD[q + 1], c = edgeD[q + SN], d = edgeD[q + SN + 1]
        if (Math.max(a, b, c, d) > 1e8) {
          if (Math.min(a, b, c, d) < -1) ed2[j * N + i] = -1 // inside a piste next to an unrasterised texel
          continue
        }
        const ed = (a * (1 - fx) + b * fx) * (1 - fz) + (c * (1 - fx) + d * fx) * fz
        ed2[j * N + i] = ed
        if (ed <= 0.5 || ed > SHOULDER_BAND) continue
        tanFill[j * N + i] = lerp(tLo, tLoFar, smoothstep(SHOULDER_BAND * 0.45, SHOULDER_BAND, ed))
        i0 = Math.min(i0, i); i1 = Math.max(i1, i); j0 = Math.min(j0, j); j1 = Math.max(j1, j)
      }
    }
    const NB = [[-1, -1, D], [0, -1, GRID_RES], [1, -1, D], [-1, 0, GRID_RES], [1, 0, GRID_RES], [-1, 1, D], [0, 1, GRID_RES], [1, 1, D]]
    // constraints only flow outwards from the piste edge (from cells closer to a piste), so natural
    // cliffs beyond the band never cascade back towards the run
    const relax = (i: number, j: number) => {
      const idx = j * N + i
      const tf = tanFill[idx]
      if (tf === 0) return
      const me = ed2[idx]
      let h = heights[idx]
      for (let q = 0; q < 8; q++) {
        const n = (j + NB[q][1]) * N + i + NB[q][0]
        if (ed2[n] >= me - 0.3) continue
        const lo = heights[n] - tf * NB[q][2]
        if (h < lo) h = lo
      }
      heights[idx] = h
    }
    for (let it = 0; it < 3; it++) {
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) relax(i, j)
      for (let j = j1; j >= j0; j--) for (let i = i1; i >= i0; i--) relax(i, j)
      for (let j = j0; j <= j1; j++) for (let i = i1; i >= i0; i--) relax(i, j)
      for (let j = j1; j >= j0; j--) for (let i = i0; i <= i1; i++) relax(i, j)
    }
  }

  // ---------------------------------------------------------------------------------------------
  // 4) Vegetation and rocks
  progress(0.68, 'Çam ormanları ekiliyor')
  const forest = createNoiseSet(WORLD_SEED + 101)
  const trees: number[] = []
  const rocks: number[] = []
  const rng = mulberry32(WORLD_SEED + 7)
  const liftSegs: [number, number, number, number][] = []
  for (const l of LIFTS) for (let s = 0; s < l.stations.length - 1; s++) liftSegs.push([...l.stations[s], ...l.stations[s + 1]])
  const nearLift = (x: number, z: number, r: number) => {
    for (const s of liftSegs) if (segDist(x, z, s[0], s[1], s[2], s[3]) < r) return true
    return false
  }
  const groomedAt = (x: number, z: number) => {
    const si = clamp(Math.round((x + WORLD_HALF) / SURF_RES), 0, SN - 1)
    const sj = clamp(Math.round((z + WORLD_HALF) / SURF_RES), 0, SN - 1)
    return carveW[sj * SN + si]
  }
  const hAt = (x: number, z: number) => sampleBilinear(heights, N, GRID_RES, x, z)
  const slopeAt = (x: number, z: number) => {
    const e = 3
    const dx = (hAt(x + e, z) - hAt(x - e, z)) / (2 * e)
    const dz = (hAt(x, z + e) - hAt(x, z - e)) / (2 * e)
    return Math.sqrt(dx * dx + dz * dz)
  }

  const CELL = 6.5
  const cells = Math.floor((WORLD_HALF * 2 - 40) / CELL)
  for (let cj = 0; cj < cells; cj++) {
    for (let ci = 0; ci < cells; ci++) {
      const x = -WORLD_HALF + 20 + (ci + hash2(ci, cj, 1)) * CELL
      const z = -WORLD_HALF + 20 + (cj + hash2(ci, cj, 2)) * CELL
      // forest density field: large stands with clearings
      let dens = fbm(forest.n0, x / 520, z / 520, 4) * 0.9 + 0.35
      dens += 0.35 * forest.n1(x / 140, z / 140)
      const h = hAt(x, z)
      const treeline = 2180 + 90 * forest.n2(x / 300, z / 300)
      dens *= smoothstep(treeline, treeline - 160, h)
      const slope = slopeAt(x, z)
      dens *= smoothstep(1.05, 0.7, slope)
      const pw = groomedAt(x, z)
      dens *= smoothstep(0.08, 0.0, pw)
      const vd = Math.hypot(x - VILLAGE.center[0], z - VILLAGE.center[1])
      dens *= smoothstep(VILLAGE.radius - 20, VILLAGE.radius + 90, vd)
      const ld = Math.hypot(x - LAKE.center[0], z - LAKE.center[1])
      dens *= smoothstep(LAKE.radius + 5, LAKE.radius + 40, ld)
      let padBlock = false
      for (const p of FLAT_PADS) if (Math.hypot(x - p.pos[0], z - p.pos[1]) < p.radius + 8) padBlock = true
      for (const p of POIS) if (p.kind === 'hidden' && Math.hypot(x - p.pos[0], z - p.pos[1]) < 18) padBlock = true
      if (padBlock) continue
      if (dens > 0.05 && nearLift(x, z, 14)) continue
      // outer world: keep vegetation sparse beyond the playable area
      const edge = Math.max(Math.abs(x), Math.abs(z))
      dens *= smoothstep(2040, 1900, edge)
      const r = hash2(ci, cj, 3)
      if (r < dens * 0.62) {
        const variantR = hash2(ci, cj, 4)
        const variant = variantR < 0.55 ? 0 : variantR < 0.88 ? 1 : 2
        const hs = (variant === 2 ? 0.45 : 0.75) + hash2(ci, cj, 5) * 0.65 * (0.6 + 0.4 * dens)
        const ws = hs * (0.85 + hash2(ci, cj, 6) * 0.3)
        trees.push(x, h - 0.25, z, hs, ws, hash2(ci, cj, 7) * Math.PI * 2, variant)
      } else if (r > 0.995 && slope < 0.9 && pw < 0.02) {
        // scattered boulders in the forest / meadows
        rocks.push(x, h - 0.4, z, 0.8 + rng() * 1.6, rng() * Math.PI * 2, 0.5 + rng() * 0.4)
      }
    }
    if (cj % 64 === 0) progress(0.68 + 0.18 * (cj / cells), 'Çam ormanları ekiliyor')
  }

  // rock outcrops on steep terrain
  progress(0.87, 'Kayalıklar yerleştiriliyor')
  const RC = 9
  const rcells = Math.floor((WORLD_HALF * 2 - 40) / RC)
  for (let cj = 0; cj < rcells; cj++) {
    for (let ci = 0; ci < rcells; ci++) {
      const x = -WORLD_HALF + 20 + (ci + hash2(ci, cj, 11)) * RC
      const z = -WORLD_HALF + 20 + (cj + hash2(ci, cj, 12)) * RC
      const slope = slopeAt(x, z)
      if (slope < 0.78) continue
      if (groomedAt(x, z) > 0.02) continue
      // boulders rest on steep slopes and ledges, never on near-vertical faces (there the rock
      // shader's crag relief is the outcrop; a boulder on a 70° wall looks glued on)
      if (slope > 1.3) continue
      const p = smoothstep(0.78, 1.0, slope) * smoothstep(1.3, 1.08, slope) * 0.6
      if (hash2(ci, cj, 13) > p) continue
      const s = 1.5 + hash2(ci, cj, 14) * 4.5 * (0.6 + smoothstep(0.9, 1.6, slope))
      rocks.push(x, hAt(x, z) - s * 0.35, z, s, hash2(ci, cj, 15) * Math.PI * 2, 0.55 + hash2(ci, cj, 16) * 0.35)
    }
  }

  // forest density into surface alpha (for distant forest tint in the terrain shader)
  progress(0.92, 'Yüzey verisi derleniyor')
  const dens = new Float32Array(SN * SN)
  for (let t = 0; t < trees.length; t += TREE_STRIDE) {
    const si = Math.round((trees[t] + WORLD_HALF) / SURF_RES)
    const sj = Math.round((trees[t + 2] + WORLD_HALF) / SURF_RES)
    if (si >= 0 && sj >= 0 && si < SN && sj < SN) dens[sj * SN + si] += trees[t + 3]
  }
  const densB = boxBlur(dens, SN, 3, 2)
  for (let idx = 0; idx < SN * SN; idx++) surface[idx * 4 + 3] = Math.round(clamp(densB[idx] * 3.2, 0, 1) * 255)

  // ---------------------------------------------------------------------------------------------
  // 5) Distant mountain ranges
  progress(0.95, 'Uzak dağlar oluşturuluyor')
  const far = new Float32Array(FAR_N * FAR_N)
  for (let j = 0; j < FAR_N; j++) {
    const z = -FAR_SIZE / 2 + (j / (FAR_N - 1)) * FAR_SIZE
    for (let i = 0; i < FAR_N; i++) {
      const x = -FAR_SIZE / 2 + (i / (FAR_N - 1)) * FAR_SIZE
      const inner = Math.max(Math.abs(x), Math.abs(z)) < WORLD_HALF
      far[j * FAR_N + i] = inner ? sampleBilinear(heights, N, GRID_RES, x, z) - 30 : hf.farHeight(x, z)
    }
  }
  // the ridged noise leaves needle-thin spires at ~50 m sampling: two light smoothing passes over the
  // distant ranges (not the resort, which the detailed terrain covers) give real buttresses and arêtes
  for (let pass = 0; pass < 2; pass++) {
    const src = far.slice()
    for (let j = 1; j < FAR_N - 1; j++) {
      const z = -FAR_SIZE / 2 + (j / (FAR_N - 1)) * FAR_SIZE
      for (let i = 1; i < FAR_N - 1; i++) {
        const x = -FAR_SIZE / 2 + (i / (FAR_N - 1)) * FAR_SIZE
        if (Math.max(Math.abs(x), Math.abs(z)) < WORLD_HALF + 150) continue
        const k = j * FAR_N + i
        const avg = (src[k - 1] + src[k + 1] + src[k - FAR_N] + src[k + FAR_N]) * 0.25
        // only cut peaks (keeps valleys and gullies sharp)
        far[k] = src[k] > avg ? src[k] * 0.55 + avg * 0.45 : src[k]
      }
    }
  }

  progress(1, 'Hazır')
  return {
    heights,
    surface,
    pisteId,
    trees: new Float32Array(trees),
    rocks: new Float32Array(rocks),
    far,
    stats: { trees: trees.length / TREE_STRIDE, rocks: rocks.length / ROCK_STRIDE, ms: performance.now() - t0 },
  }
}

// -------------------------------------------------------------------------------------------------
// helpers

function catmull(t: number, out: Float32Array) {
  const t2 = t * t, t3 = t2 * t
  out[0] = -0.5 * t3 + t2 - 0.5 * t
  out[1] = 1.5 * t3 - 2.5 * t2 + 1
  out[2] = -1.5 * t3 + 2 * t2 + 0.5 * t
  out[3] = 0.5 * t3 - 0.5 * t2
}

function bil(a: number, b: number, c: number, d: number, fx: number, fz: number) {
  return (a * (1 - fx) + b * fx) * (1 - fz) + (c * (1 - fx) + d * fx) * fz
}

export function bilSafe(arr: Float32Array, valid: Int16Array, i00: number, SN: number, fx: number, fz: number, fallback: number) {
  const q = [i00, i00 + 1, i00 + SN, i00 + SN + 1]
  const w = [(1 - fx) * (1 - fz), fx * (1 - fz), (1 - fx) * fz, fx * fz]
  let s = 0, ws = 0
  for (let k = 0; k < 4; k++) {
    if (valid[q[k]] >= 0) {
      s += arr[q[k]] * w[k]
      ws += w[k]
    }
  }
  return ws > 1e-5 ? s / ws : fallback
}

export function sampleBilinear(arr: Float32Array, n: number, res: number, x: number, z: number): number {
  const gx = clamp((x + WORLD_HALF) / res, 0, n - 1.0001)
  const gz = clamp((z + WORLD_HALF) / res, 0, n - 1.0001)
  const i = Math.floor(gx), j = Math.floor(gz)
  const fx = gx - i, fz = gz - j
  const k = j * n + i
  return bil(arr[k], arr[k + 1], arr[k + n], arr[k + n + 1], fx, fz)
}

/** Blur a rectangular window of an n×n grid (with apron) and return the window. */
function blurWindow(src: Float32Array, n: number, i0: number, j0: number, i1: number, j1: number, r: number, passes: number) {
  const ap = r * passes
  const a0 = Math.max(0, i0 - ap), b0 = Math.max(0, j0 - ap)
  const a1 = Math.min(n - 1, i1 + ap), b1 = Math.min(n - 1, j1 + ap)
  const w = a1 - a0 + 1, h = b1 - b0 + 1
  const win = new Float32Array(w * h)
  for (let j = 0; j < h; j++) win.set(src.subarray((b0 + j) * n + a0, (b0 + j) * n + a0 + w), j * w)
  const bl = boxBlurRect(win, w, h, r, passes)
  const W = i1 - i0 + 1, H = j1 - j0 + 1
  const out = new Float32Array(W * H)
  for (let j = 0; j < H; j++) out.set(bl.subarray((j0 - b0 + j) * w + (i0 - a0), (j0 - b0 + j) * w + (i0 - a0) + W), j * W)
  return out
}

function boxBlur(src: Float32Array, n: number, r: number, passes: number): Float32Array {
  return boxBlurRect(src, n, n, r, passes)
}

function boxBlurRect(src: Float32Array, n: number, m: number, r: number, passes: number): Float32Array {
  const a = new Float32Array(src)
  const b = new Float32Array(src.length)
  const inv = 1 / (2 * r + 1)
  for (let p = 0; p < passes; p++) {
    for (let j = 0; j < m; j++) {
      const row = j * n
      let acc = 0
      for (let k = -r; k <= r; k++) acc += a[row + clamp(k, 0, n - 1)]
      for (let i = 0; i < n; i++) {
        b[row + i] = acc * inv
        acc += a[row + Math.min(n - 1, i + r + 1)] - a[row + Math.max(0, i - r)]
      }
    }
    for (let i = 0; i < n; i++) {
      let acc = 0
      for (let k = -r; k <= r; k++) acc += b[clamp(k, 0, m - 1) * n + i]
      for (let j = 0; j < m; j++) {
        a[j * n + i] = acc * inv
        acc += b[Math.min(m - 1, j + r + 1) * n + i] - b[Math.max(0, j - r) * n + i]
      }
    }
  }
  return a
}

/** width of the slope-limited shoulder beside every piste (m) */
const SHOULDER_BAND = 42
/** maximum earthworks along a piste centreline (m) */
const MAX_FILL = 5
const MAX_CUT = 12

const MAX_GRADE: Record<string, number> = {
  green: Math.tan((13 * Math.PI) / 180),
  blue: Math.tan((20 * Math.PI) / 180),
  red: Math.tan((27 * Math.PI) / 180),
  black: Math.tan((36 * Math.PI) / 180),
}

/**
 * "Piste grooming bulldozer": finds a centre-line profile close to the natural one that always flows
 * downhill and never exceeds the difficulty grade, with both end heights fixed (cut & fill).
 */
function gradeProfile(h0: number[], pts: [number, number][], maxGrade: number): number[] {
  const n = h0.length
  const minGrade = 0.02
  const S = [0]
  for (let k = 1; k < n; k++) S.push(S[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]))
  const total = S[n - 1]
  const hs = h0[0], he = h0[n - 1]
  let h = movingAverage(h0, 5)
  // real piste works move a few metres of snow and soil, never build 100 m causeways: whatever the
  // grade target asks for, the profile stays within this band around the (smoothed) natural one.
  // Fill is limited harder than cut – an embankment leaves a drop beside the run, a cut a bank.
  const base = movingAverage(h0, 6)
  const band = (v: number[]) => {
    for (let k = 1; k < n - 1; k++) v[k] = clamp(v[k], base[k] - MAX_CUT, base[k] + MAX_FILL)
    v[0] = hs
    v[n - 1] = he
    return v
  }
  if ((hs - he) / total > maxGrade * 0.98 || hs - he < minGrade * total) {
    // infeasible – start from the constant-grade line between the ends
    let v = band(S.map((s) => lerp(hs, he, s / total)))
    for (let i = 0; i < 2; i++) v = band(movingAverage(v, 3))
    return v
  }
  const clampEnv = () => {
    for (let k = 0; k < n; k++) {
      const L = Math.max(hs - maxGrade * S[k], he + minGrade * (total - S[k]))
      const U = Math.min(hs - minGrade * S[k], he + maxGrade * (total - S[k]))
      h[k] = clamp(h[k], L, U)
    }
  }
  clampEnv()
  for (let iter = 0; iter < 8; iter++) {
    for (let k = 1; k < n; k++) {
      const d = S[k] - S[k - 1]
      h[k] = clamp(h[k], h[k - 1] - maxGrade * d, h[k - 1] - minGrade * d)
    }
    for (let k = n - 2; k >= 0; k--) {
      const d = S[k + 1] - S[k]
      h[k] = clamp(h[k], h[k + 1] + minGrade * d, h[k + 1] + maxGrade * d)
    }
    h = movingAverage(h, 3)
    h[0] = hs
    h[n - 1] = he
    clampEnv()
  }
  for (let i = 0; i < 3; i++) h = band(movingAverage(band(h), 3))
  return h
}

function movingAverage(v: number[], r: number): number[] {
  const out = new Array(v.length)
  for (let i = 0; i < v.length; i++) {
    let s = 0, c = 0
    for (let k = -r; k <= r; k++) {
      const q = clamp(i + k, 0, v.length - 1)
      s += v[q]
      c++
    }
    out[i] = s / c
  }
  return out
}

/** Catmull-Rom resample of a polyline with approximately `step` metre spacing. */
export function resample(points: [number, number][], step: number): [number, number][] {
  const out: [number, number][] = []
  const P = (k: number) => points[clamp(k, 0, points.length - 1)]
  for (let s = 0; s < points.length - 1; s++) {
    const p0 = P(s - 1), p1 = P(s), p2 = P(s + 1), p3 = P(s + 2)
    const len = Math.hypot(p2[0] - p1[0], p2[1] - p1[1])
    const n = Math.max(2, Math.ceil(len / step))
    for (let k = 0; k < n; k++) {
      const t = k / n
      const t2 = t * t, t3 = t2 * t
      const f = (a: number, b: number, c: number, d: number) =>
        0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3)
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])])
    }
  }
  out.push(points[points.length - 1])
  return out
}

export function segDist(x: number, z: number, ax: number, az: number, bx: number, bz: number) {
  const dx = bx - ax, dz = bz - az
  let t = ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)
  t = clamp(t, 0, 1)
  return Math.hypot(x - (ax + dx * t), z - (az + dz * t))
}
