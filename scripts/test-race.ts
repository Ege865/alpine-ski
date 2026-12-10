// Headless check of the race timer: ski every course through all gate centres at 60 fps,
// once clean and once skipping two gates, and verify timing, penalties and records.
import { getCourses, formatTime } from '../src/race/courses'
import { race, MISSED_GATE_PENALTY } from '../src/race/raceRuntime'

const DT = 1 / 60
let failures = 0
const check = (ok: boolean, msg: string) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`)
  if (!ok) failures++
}

function run(courseIdx: number, skip: number[], speed = 14) {
  const c = getCourses()[courseIdx]
  const pts: [number, number][] = [[c.start.x - c.start.dx * 20, c.start.z - c.start.dz * 20]]
  c.gates.forEach((g, i) => {
    if (skip.includes(i)) pts.push([g.x + g.ax * (g.hw + 6), g.z + g.az * (g.hw + 6)]) // go around it
    else pts.push([g.x, g.z])
  })
  pts.push([c.finish.x + c.finish.dx * 10, c.finish.z + c.finish.dz * 10])
  let px = pts[0][0], pz = pts[0][1]
  let simTime = 0, startedAt = -1, finishedAt = -1
  for (let k = 1; k < pts.length; k++) {
    const [bx, bz] = pts[k]
    const n = Math.max(1, Math.ceil(Math.hypot(bx - px, bz - pz) / (speed * DT)))
    const ax = px, az = pz
    for (let j = 1; j <= n; j++) {
      const x = ax + ((bx - ax) * j) / n, z = az + ((bz - az) * j) / n
      const before = race.state
      race.update(px, pz, x, z, DT, false)
      simTime += DT
      if (before !== 'running' && race.state === 'running') startedAt = simTime
      if (before === 'running' && race.state === 'finished') finishedAt = simTime
      px = x
      pz = z
    }
  }
  return { c, r: race.lastResult, elapsed: finishedAt - startedAt }
}

for (let i = 0; i < getCourses().length; i++) {
  const c = getCourses()[i]
  race.state = 'idle'
  const clean = run(i, [])
  check(race.state === 'finished' && !!clean.r && clean.r.course.id === c.id, `${c.name}: finished (${c.gates.length} gates, ${Math.round(c.length)} m)`)
  if (!clean.r) continue
  check(clean.r.missed === 0 && clean.r.penalty === 0, `  clean run: no missed gates (missed ${clean.r.missed})`)
  check(Math.abs(clean.r.time - clean.elapsed) < 0.1, `  time ${formatTime(clean.r.time)} ≈ simulated ${clean.elapsed.toFixed(2)} s`)
  check(clean.r.best, '  first run is a record')
  race.state = 'idle'
  const dirty = run(i, [2, 5], 16)
  check(!!dirty.r && dirty.r.missed === 2 && dirty.r.penalty === 2 * MISSED_GATE_PENALTY, `  two skipped gates → missed ${dirty.r?.missed}, penalty ${dirty.r?.penalty} s`)
  check(race.times[c.id].length === 2 && race.times[c.id][0] <= race.times[c.id][1], `  best-times list sorted: ${race.times[c.id].map(formatTime).join(', ')}`)
}
// abort: leaving the course
race.state = 'idle'
const c = getCourses()[0]
race.update(c.start.x - c.start.dx * 2, c.start.z - c.start.dz * 2, c.start.x + c.start.dx * 2, c.start.z + c.start.dz * 2, DT, false)
check(race.state === 'running', 'abort test: started')
race.update(c.start.x, c.start.z, c.start.x + 300, c.start.z, DT, false)
check(race.state === 'idle', 'abort test: teleporting away cancels the run')
console.log(failures ? `${failures} FAILED` : 'all race checks passed')
process.exit(failures ? 1 : 0)
