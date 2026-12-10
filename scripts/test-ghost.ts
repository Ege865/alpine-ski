/** Headless checks for the ghost recorder: sampling, splits, keeping only the faster run. */
import { ghost, GHOST_HZ } from '../src/race/ghost'
import { defaultPose } from '../src/player/pose'

let failed = 0
function check(ok: boolean, msg: string) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`)
  if (!ok) failed++
}

const p = defaultPose()
ghost.start('t1')
for (let t = 0; t <= 10; t += 1 / 60) {
  p.edge = Math.sin(t)
  ghost.capture(t, t * 10, 2000 - t, t * 2, 0.1 * t, p, 0)
  if (Math.abs(t - 4) < 1 / 120) ghost.gate(0, 4, true)
}
check(ghost.gate(1, 7, true) === null, 'no split delta without a stored ghost')
const r1 = ghost.finish(10.5, 10, 2)
const run = ghost.runs.t1
check(r1.saved && r1.delta === null, 'first run is stored')
check(Math.abs(run.data.length / 15 - 10 * GHOST_HZ) <= 1, `~${GHOST_HZ} samples per second (${run.data.length / 15})`)

ghost.start('t1')
const d0 = ghost.gate(0, 3.6, true)
check(d0 !== null && Math.abs(d0 + 0.4) < 1e-6, 'split delta −0,40 s at gate 1')
const f = { x: 0, y: 0, z: 0, heading: 0 }, q = defaultPose()
check(ghost.sample(5.03, f, q), 'sample inside the run')
check(Math.abs(f.x - 50.3) < 0.3 && Math.abs(q.edge - Math.sin(5.03)) < 0.03, `interpolated position/pose (x ${f.x.toFixed(2)}, edge ${q.edge.toFixed(3)})`)
check(Math.abs(q.speed - 10.2) < 0.6, `speed from positions (${q.speed.toFixed(2)} m/s)`)
check(!ghost.sample(13, f, q), 'nothing to show 2.5 s after the ghost finished')
for (let t = 0; t <= 11; t += 1 / 60) ghost.capture(t, t * 9, 2000, 0, 0, p, 0)
const slow = ghost.finish(11.2, 11, 2)
check(!slow.saved && Math.abs((slow.delta ?? 0) - 0.7) < 1e-6, 'a slower run does not replace the ghost (+0,70 s)')
ghost.start('t1')
for (let t = 0; t <= 9.5; t += 1 / 60) ghost.capture(t, t * 11, 2000, 0, 0, p, 0)
const fast = ghost.finish(9.6, 9.5, 2)
check(fast.saved && ghost.runs.t1.total === 9.6, 'a faster run becomes the new ghost')
ghost.toggle()
check(!ghost.sample(1, f, q), 'hidden ghost is not sampled')
ghost.toggle()

if (failed) {
  console.log(`${failed} ghost check(s) failed`)
  process.exit(1)
}
console.log('all ghost checks passed')
