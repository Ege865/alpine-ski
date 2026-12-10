import { generateWorld, sampleBilinear, resample, SURF_N } from '../src/world/worldgen'
import { PISTES, GRID_N, GRID_RES, LIFTS, STATIONS, WORLD_HALF } from '../src/world/layout'
import { writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'

const w = generateWorld((p, l) => { if (Math.round(p * 100) % 10 === 0) process.stdout.write(`${(p*100)|0}% ${l}\r`) })
console.log('\nstats', w.stats)
const H = (x: number, z: number) => sampleBilinear(w.heights, GRID_N, GRID_RES, x, z)
for (const p of PISTES) {
  const pts = resample(p.points, 10)
  const slopes: number[] = []
  let len = 0
  for (let i = 1; i < pts.length; i++) {
    const d = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); len += d
    slopes.push(Math.atan2(H(...pts[i - 1]) - H(...pts[i]), d) * 180 / Math.PI)
  }
  slopes.sort((a, b) => a - b)
  const avg = slopes.reduce((a, b) => a + b, 0) / slopes.length
  console.log(p.name.padEnd(18), p.difficulty.padEnd(6), `len ${len.toFixed(0)}m drop ${(H(...p.points[0]) - H(...p.points[p.points.length-1])).toFixed(0)}m avg ${avg.toFixed(1)}° min ${slopes[0].toFixed(1)} p90 ${slopes[Math.floor(slopes.length*0.9)].toFixed(1)} max ${slopes[slopes.length-1].toFixed(1)}`)
}
for (const [k, s] of Object.entries(STATIONS)) console.log(k.padEnd(16), H(s[0], s[1]).toFixed(0))
for (const l of LIFTS) console.log(l.name, l.stations.map(s => H(s[0], s[1]).toFixed(0)).join(' -> '))

// shaded relief PNG
const S = 1024
const img = Buffer.alloc(S * (S * 3 + 1))
for (let y = 0; y < S; y++) {
  img[y * (S * 3 + 1)] = 0
  for (let x = 0; x < S; x++) {
    const wx = -WORLD_HALF + (x / S) * WORLD_HALF * 2, wz = -WORLD_HALF + (y / S) * WORLD_HALF * 2
    const e = 4
    const dx = (H(wx + e, wz) - H(wx - e, wz)) / (2 * e), dz = (H(wx, wz + e) - H(wx, wz - e)) / (2 * e)
    const nl = Math.hypot(dx, 1, dz)
    const shade = Math.max(0, (-dx * -0.6 + 1 * 0.7 + -dz * -0.4) / nl / 1.0)
    const si = Math.round((wx + WORLD_HALF) / 4), sj = Math.round((wz + WORLD_HALF) / 4)
    const sidx = (sj * SURF_N + si) * 4
    const g = w.surface[sidx] / 255, f = w.surface[sidx + 3] / 255
    const h = H(wx, wz)
    let r = 235 * shade, gg = 240 * shade, b = 250 * shade
    r = r * (1 - f * 0.7); gg = gg * (1 - f * 0.55); b = b * (1 - f * 0.7)
    if (g > 0.5) { r = r * 0.6 + 40; gg = gg * 0.6 + 120; b = b * 0.6 + 60 }
    if (Math.round(h) % 100 === 0) { r *= 0.8; gg *= 0.8; b *= 0.8 }
    const o = y * (S * 3 + 1) + 1 + x * 3
    img[o] = Math.min(255, r); img[o + 1] = Math.min(255, gg); img[o + 2] = Math.min(255, b)
  }
}
function crc32(buf: Buffer) { let c, crc = 0xffffffff; for (let n = 0; n < buf.length; n++) { c = (crc ^ buf[n]) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c } return (crc ^ 0xffffffff) >>> 0 }
function chunk(type: string, data: Buffer) { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, c]) }
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(S, 0); ihdr.writeUInt32BE(S, 4); ihdr[8] = 8; ihdr[9] = 2
writeFileSync(process.argv[2] || 'map.png', Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(img)), chunk('IEND', Buffer.alloc(0))]))
