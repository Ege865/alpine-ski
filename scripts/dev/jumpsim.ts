import { generateWorld } from '../../src/world/worldgen'
import { World } from '../../src/world/World'
import { SkierBody } from '../../src/physics/skiPhysics'
const w = new World(generateWorld())
const F = w.features
const ctl = { forward: false, brake: false, left: false, right: false, tuck: false, jump: false }
function run(label: string, f: any, s0: number, t = 0, steps = 120 * 12, tuck = false) {
  const b = new SkierBody()
  const [x, z] = F.toWorld(f, s0, t)
  b.reset(x, z, Math.atan2(f.dx, f.dz), w)
  let air = 0, peak = 0, tx = 0, tz = 0, airs = 0, wasAir = false
  const events: string[] = []
  b.onLanding = (imp) => events.push(`land imp=${imp.toFixed(1)}`)
  b.onFall = (r) => events.push(`FALL ${r}`)
  b.onCollide = (sp) => events.push(`collide ${sp.toFixed(1)}`)
  for (let i = 0; i < steps; i++) {
    const before = b.pos.clone()
    const sp = b.speed
    b.step(1 / 120, { ...ctl, tuck }, w)
    const inAir = b.mode === 'airborne'
    if (inAir && !wasAir) { air = 0; peak = 0; tx = before.x; tz = before.z; events.push(`takeoff v=${sp.toFixed(1)} s=${F.local(f, before.x, before.z).s.toFixed(1)}`) }
    if (inAir) { air += 1 / 120; peak = Math.max(peak, b.pos.y - w.height(b.pos.x, b.pos.z)) }
    if (!inAir && wasAir) { events.push(`  air ${air.toFixed(2)}s dist ${Math.hypot(b.pos.x - tx, b.pos.z - tz).toFixed(1)} peak ${peak.toFixed(1)} -> ${b.mode} s=${F.local(f, b.pos.x, b.pos.z).s.toFixed(1)}`); airs++ }
    wasAir = inAir
    if (b.mode === 'fallen') break
  }
  console.log(label, events.slice(0, 12).join(' | '))
}
for (const k of F.kickers) for (const s0 of [-20, -35, -60]) run(`${k.name} start ${s0}`, k, s0, 0, 120 * 8)
for (const d of F.drops) run(`${d.name}`, d, -d.L - 14, 0, 120 * 8)
run('rollers', F.rollers[0], -40, 0, 120 * 8)
{
  const k = F.kickers[3]
  const b = new SkierBody()
  const [x, z] = F.toWorld(k, -60, 0)
  b.reset(x, z, Math.atan2(k.dx, k.dz), w)
  for (let i = 0; i < 120 * 8; i++) {
    b.step(1 / 120, ctl, w)
    if (i % 60 === 0) { const l = F.local(k, b.pos.x, b.pos.z); console.log((i / 120).toFixed(1), b.mode, b.speed.toFixed(1), 's', l.s.toFixed(1), 't', l.t.toFixed(1), 'gap', (b.pos.y - w.height(b.pos.x, b.pos.z)).toFixed(2)) }
  }
}
