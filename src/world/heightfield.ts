/**
 * Procedural Alpine height function. Defined for every (x,z) – the playable world as well as the
 * distant mountain ranges use the same function, so the horizon is geographically continuous.
 */
import { createNoiseSet, fbm, ridged, smoothstep, lerp, clamp, type NoiseSet } from './noise'
import { FLAT_PADS, VILLAGE, LAKE, WORLD_SEED, WORLD_HALF } from './layout'

export class HeightFunction {
  private ns: NoiseSet

  constructor(seed = WORLD_SEED) {
    this.ns = createNoiseSet(seed)
  }

  /** Large-scale massif shape without high-frequency noise (used for pads and the village). */
  macro(x: number, z: number): number {
    // main north→south slope: concave alpine profile
    const u = clamp((1760 - z) / 3600, 0, 1.25)
    let h = 1300 + 1420 * Math.pow(u, 1.9)
    // valley continues south, gently descending
    if (z > 1760) h -= (z - 1760) * 0.06

    const ax = Math.abs(x)
    // flanking ridges that enclose the resort valley
    h += 330 * smoothstep(950, 2050, ax) * (0.55 + 0.45 * smoothstep(2400, 600, z))
    h += 950 * smoothstep(1900, 3400, ax)
    // northern wall behind the summit
    h += 900 * smoothstep(-1850, -2900, z)
    // southern mountains – except for the valley exit
    h += 1300 * smoothstep(2300, 3800, z) * smoothstep(500, 1600, ax)

    // main summit pyramid and the eastern peak
    h += 240 * Math.exp(-sq((x + 380) / 560) - sq((z + 1640) / 520))
    h += 320 * Math.exp(-sq((x - 1020) / 430) - sq((z + 1050) / 480))
    // sub-ridge between the main bowl and the eastern sector (home of the black run)
    const ridgeW = Math.exp(-sq((x - 380) / 170))
    h += 140 * ridgeW * smoothstep(700, -1300, z)
    // a gentle western shoulder
    h += 90 * Math.exp(-sq((x + 1050) / 300) - sq((z + 300) / 900))
    return h
  }

  /** Full height including alpine noise. */
  height(x: number, z: number): number {
    const { n2, n3, n4 } = this.ns
    let h = this.rawNoFlatten(x, z)
    // small snow-covered bumps (felt while skiing off-piste)
    h += 2.2 * n3(x / 38, z / 38) + 0.8 * n4(x / 13, z / 13)

    // flatten the village valley floor
    const vd = Math.hypot(x - VILLAGE.center[0], z - VILLAGE.center[1])
    const vw = smoothstep(VILLAGE.radius + 140, VILLAGE.radius - 60, vd)
    if (vw > 0) {
      const vh = this.macro(x, z) * 0.35 + this.macro(VILLAGE.center[0], VILLAGE.center[1]) * 0.65 + 2 * n2(x / 90, z / 90)
      h = lerp(h, vh, vw)
    }
    // building pads
    for (const p of FLAT_PADS) {
      const d = Math.hypot(x - p.pos[0], z - p.pos[1])
      if (d > p.radius * 2.2) continue
      const w = smoothstep(p.radius * 2.2, p.radius, d)
      const ph = this.padHeight(p.pos[0], p.pos[1])
      h = lerp(h, ph, w)
    }
    // frozen lake: a flat basin
    const ld = Math.hypot(x - LAKE.center[0], z - LAKE.center[1])
    if (ld < LAKE.radius * 2.4) {
      const lh = this.padHeight(LAKE.center[0], LAKE.center[1]) - 4
      h = lerp(h, lh, smoothstep(LAKE.radius * 2.4, LAKE.radius * 0.9, ld))
    }
    return h
  }

  private padCache = new Map<string, number>()
  padHeight(x: number, z: number): number {
    const k = `${x},${z}`
    let v = this.padCache.get(k)
    if (v === undefined) {
      // average of the un-flattened terrain around the pad
      let s = 0
      let c = 0
      for (let i = -2; i <= 2; i++)
        for (let j = -2; j <= 2; j++) {
          s += this.rawNoFlatten(x + i * 12, z + j * 12)
          c++
        }
      v = s / c
      this.padCache.set(k, v)
    }
    return v
  }

  rawNoFlatten(x: number, z: number): number {
    const { n0, n1, n2, n3, n4 } = this.ns
    const base = this.macro(x, z)
    const wx = x + 180 * n3(x / 2100, z / 2100)
    const wz = z + 180 * n4(x / 2100 + 7.3, z / 2100 - 2.1)
    const alpine = smoothstep(2150, 2800, base)
    const outside = smoothstep(2000, 3200, Math.max(Math.abs(x), Math.abs(z)))
    let h = base
    h += 140 * fbm(n0, wx / 1700, wz / 1700, 3)
    // rolling shoulders and drainage gullies in the skiable bowl
    h += 34 * fbm(n2, wx / 520, wz / 520, 3)
    // craggy ridges high up and in the far ranges
    const r = ridged(n1, wx / 760, wz / 760, 5)
    h += (r - 0.35) * (22 + 360 * alpine + 900 * outside)
    h += (8 + 10 * alpine) * fbm(n2, wx / 190 + 31.7, wz / 190, 2)
    return h
  }

  /** Cheap low-detail height for distant mountain rings. */
  farHeight(x: number, z: number): number {
    const { n0, n1, n3, n4 } = this.ns
    const base = this.macro(x, z)
    const wx = x + 180 * n3(x / 2100, z / 2100)
    const wz = z + 180 * n4(x / 2100 + 7.3, z / 2100 - 2.1)
    const alpine = smoothstep(2150, 2800, base)
    const outside = smoothstep(2000, 3200, Math.max(Math.abs(x), Math.abs(z)))
    let h = base + 140 * fbm(n0, wx / 1700, wz / 1700, 3)
    // 4 octaves: the far mesh is sampled every ~80 m, finer ridges would only alias into spikes
    const r = ridged(n1, wx / 760, wz / 760, 4)
    h += (r - 0.35) * (22 + 360 * alpine + 900 * outside)
    // Beyond the resort the ranges step down with distance (heights above ~2100 m are compressed
    // to 12 % by 5.2 km out): the photographed backdrop ranges 30 km away then rise above them
    // from the upper half of the resort instead of being walled in by 6 km peaks.
    const k = 1 - 0.88 * smoothstep(WORLD_HALF, 5200, Math.max(Math.abs(x), Math.abs(z)))
    if (h > 2100) h = 2100 + (h - 2100) * k
    return h
  }
}

function sq(v: number) {
  return v * v
}
