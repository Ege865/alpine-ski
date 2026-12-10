/**
 * Deterministic noise utilities used by world generation (worker + node scripts).
 * Pure TypeScript, no DOM/three dependencies so it can run anywhere.
 */
import { createNoise2D, type NoiseFunction2D } from 'simplex-noise'

/** Small, fast, seedable PRNG. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Integer hash -> [0,1) for scattering decisions. */
export function hash2(x: number, y: number, seed = 0): number {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed, 1442695041)) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  h ^= h >>> 16
  return (h >>> 0) / 4294967296
}

export interface NoiseSet {
  n0: NoiseFunction2D
  n1: NoiseFunction2D
  n2: NoiseFunction2D
  n3: NoiseFunction2D
  n4: NoiseFunction2D
}

export function createNoiseSet(seed: number): NoiseSet {
  const r = mulberry32(seed)
  return {
    n0: createNoise2D(r),
    n1: createNoise2D(r),
    n2: createNoise2D(r),
    n3: createNoise2D(r),
    n4: createNoise2D(r),
  }
}

export function fbm(n: NoiseFunction2D, x: number, z: number, octaves: number, lacunarity = 2.03, gain = 0.5): number {
  let sum = 0
  let amp = 1
  let freq = 1
  let norm = 0
  for (let i = 0; i < octaves; i++) {
    sum += amp * n(x * freq, z * freq)
    norm += amp
    amp *= gain
    freq *= lacunarity
  }
  return sum / norm
}

/** Ridged multifractal – produces sharp alpine crests. Returns ~[0,1]. */
export function ridged(n: NoiseFunction2D, x: number, z: number, octaves: number): number {
  let sum = 0
  let amp = 0.5
  let freq = 1
  let weight = 1
  let norm = 0
  for (let i = 0; i < octaves; i++) {
    let s = 1 - Math.abs(n(x * freq, z * freq))
    s *= s
    s *= weight
    weight = Math.min(1, Math.max(0, s * 1.6))
    sum += s * amp
    norm += amp
    freq *= 2.1
    amp *= 0.52
  }
  return sum / norm
}

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v)
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t
export function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0), 0, 1)
  return t * t * (3 - 2 * t)
}
