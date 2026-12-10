/**
 * Resort map rendering (hillshaded relief, forests, pistes, lifts, POIs). The static base image is
 * rendered once and reused by the minimap, the full-screen map and the piste board in the village.
 */
import { getWorld } from '../world/World'
import { PISTES, LIFTS, POIS, DIFFICULTY_INFO, WORLD_HALF, VILLAGE, LAKE } from '../world/layout'
import { resample } from '../world/worldgen'

export const MAP_SIZE = 1024
let base: HTMLCanvasElement | null = null

export function worldToMap(x: number, z: number, size = MAP_SIZE): [number, number] {
  return [((x + WORLD_HALF) / (WORLD_HALF * 2)) * size, ((z + WORLD_HALF) / (WORLD_HALF * 2)) * size]
}

export function getMapBase(): HTMLCanvasElement {
  if (base) return base
  const w = getWorld()
  const S = MAP_SIZE
  const c = document.createElement('canvas')
  c.width = S
  c.height = S
  const g = c.getContext('2d')!
  const img = g.createImageData(S, S)
  const L = [-0.55, 0.62, -0.55]
  const ll = Math.hypot(L[0], L[1], L[2])
  for (let py = 0; py < S; py++) {
    for (let px = 0; px < S; px++) {
      const x = -WORLD_HALF + (px / S) * WORLD_HALF * 2
      const z = -WORLD_HALF + (py / S) * WORLD_HALF * 2
      const e = 6
      const dx = (w.heightSmooth(x + e, z) - w.heightSmooth(x - e, z)) / (2 * e)
      const dz = (w.heightSmooth(x, z + e) - w.heightSmooth(x, z - e)) / (2 * e)
      const nl = Math.hypot(dx, 1, dz)
      const shade = Math.max(0, (-dx * L[0] + L[1] - dz * L[2]) / (nl * ll))
      const h = w.heightSmooth(x, z)
      const slope = Math.hypot(dx, dz)
      const forest = w.forest(x, z)
      // snow tones: cool shadowed, warm lit; rock on steep
      let r = 200 + 55 * shade, gg = 210 + 45 * shade, b = 228 + 27 * shade
      if (slope > 0.75) {
        const k = Math.min(1, (slope - 0.75) * 2)
        r = r * (1 - k) + (95 + 60 * shade) * k
        gg = gg * (1 - k) + (95 + 58 * shade) * k
        b = b * (1 - k) + (100 + 55 * shade) * k
      }
      r = r * (1 - forest * 0.62) + 40 * forest * shade
      gg = gg * (1 - forest * 0.55) + 70 * forest * shade
      b = b * (1 - forest * 0.6) + 55 * forest * shade
      // contour lines every 100 m
      const cl = Math.abs(((h % 100) + 100) % 100 - 50)
      if (cl > 48.4) { r *= 0.88; gg *= 0.88; b *= 0.9 }
      const o = (py * S + px) * 4
      img.data[o] = r
      img.data[o + 1] = gg
      img.data[o + 2] = b
      img.data[o + 3] = 255
    }
  }
  g.putImageData(img, 0, 0)

  // village & lake
  const [vx, vz] = worldToMap(VILLAGE.center[0], VILLAGE.center[1])
  g.fillStyle = 'rgba(120,90,70,0.18)'
  g.beginPath()
  g.arc(vx, vz, (VILLAGE.radius / (WORLD_HALF * 2)) * S * 0.8, 0, Math.PI * 2)
  g.fill()
  const [lx, lz] = worldToMap(LAKE.center[0], LAKE.center[1])
  g.fillStyle = 'rgba(160,200,230,0.8)'
  g.beginPath()
  g.arc(lx, lz, (LAKE.radius / (WORLD_HALF * 2)) * S, 0, Math.PI * 2)
  g.fill()

  // pistes
  g.lineCap = 'round'
  g.lineJoin = 'round'
  for (const p of PISTES) {
    const pts = resample(p.points, 12)
    g.strokeStyle = 'rgba(255,255,255,0.85)'
    g.lineWidth = 7
    g.beginPath()
    pts.forEach((q, i) => {
      const [mx, my] = worldToMap(q[0], q[1])
      if (i === 0) g.moveTo(mx, my)
      else g.lineTo(mx, my)
    })
    g.stroke()
    g.strokeStyle = DIFFICULTY_INFO[p.difficulty].color
    g.lineWidth = 4
    g.stroke()
  }
  // lifts
  for (const l of LIFTS) {
    g.strokeStyle = '#111'
    g.lineWidth = 2
    g.setLineDash(l.kind === 'gondola' ? [] : [6, 3])
    g.beginPath()
    l.stations.forEach((s, i) => {
      const [mx, my] = worldToMap(s[0], s[1])
      if (i === 0) g.moveTo(mx, my)
      else g.lineTo(mx, my)
    })
    g.stroke()
    g.setLineDash([])
    for (const s of l.stations) {
      const [mx, my] = worldToMap(s[0], s[1])
      g.fillStyle = '#111'
      g.fillRect(mx - 3.5, my - 3.5, 7, 7)
      g.fillStyle = '#fff'
      g.fillRect(mx - 1.5, my - 1.5, 3, 3)
    }
  }
  base = c
  return c
}

/** labels for the large map / board */
export function drawMapLabels(g: CanvasRenderingContext2D, scale: number, discovered: string[], showHidden = false) {
  g.save()
  g.font = `600 ${Math.round(11 * scale)}px Inter, system-ui, sans-serif`
  g.textAlign = 'center'
  for (const p of PISTES) {
    const pts = resample(p.points, 12)
    const mid = pts[Math.floor(pts.length / 2)]
    const [mx, my] = worldToMap(mid[0], mid[1])
    const label = `${p.id} ${p.name}`
    g.fillStyle = 'rgba(255,255,255,0.85)'
    const tw = g.measureText(label).width
    g.fillRect(mx * scale - tw / 2 - 4, my * scale - 9 * scale, tw + 8, 13 * scale)
    g.fillStyle = DIFFICULTY_INFO[p.difficulty].color === '#15171a' ? '#000' : DIFFICULTY_INFO[p.difficulty].color
    g.fillText(label, mx * scale, my * scale + 2)
  }
  g.font = `500 ${Math.round(10 * scale)}px Inter, system-ui, sans-serif`
  for (const l of LIFTS) {
    const a = l.stations[0], b = l.stations[l.stations.length - 1]
    const [mx, my] = worldToMap((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
    g.fillStyle = '#1b1f26'
    g.fillText('⛀ ' + l.name, mx * scale + 30 * scale, my * scale)
  }
  for (const p of POIS) {
    if (p.kind === 'hidden' && !discovered.includes(p.id) && !showHidden) continue
    const [mx, my] = worldToMap(p.pos[0], p.pos[1])
    g.fillStyle = p.kind === 'hidden' ? '#b7791f' : '#1b1f26'
    g.beginPath()
    g.arc(mx * scale, my * scale, 4 * scale, 0, Math.PI * 2)
    g.fill()
    g.fillText(p.name, mx * scale, my * scale - 7 * scale)
  }
  g.restore()
}
