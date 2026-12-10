/**
 * Player controller: input → fixed-step ski physics → pose → rig, plus lift riding,
 * snow effects, tracks, discovery of points of interest and HUD telemetry.
 */
import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { SkierBody, type SkiControls } from '../physics/skiPhysics'
import { SkierModel, createRagdollFrame, type RagdollFrame } from './SkierModel'
import { Ragdoll, P as RP, N_PARTICLES } from '../physics/ragdoll'
import { defaultPose, type SkierRig } from './pose'
import { getWorld } from '../world/World'
import { input } from '../game/input'
import { useGame } from '../game/store'
import { focus, telemetry, events } from '../game/runtime'
import { liftRuntime, type RideState, type BoardOption } from '../lifts/liftRuntime'
import { trackFeed, trackControl } from '../effects/SkiTracks'
import { emitSnow } from '../effects/SnowSpray'
import { POIS, START_POS, START_TARGET, PLAY_LIMIT } from '../world/layout'
import { race } from '../race/raceRuntime'
import { ghost } from '../race/ghost'

const FIXED_DT = 1 / 120
const GETUP_TIME = 1.25

export const playerState = {
  ride: null as RideState | null,
  viewYaw: 0,
  rootQuat: new THREE.Quaternion(),
  eyeWorld: new THREE.Vector3(),
  lean: 0,
  requestReset: false,
  /** debug / future fast-travel: place the skier at x,z facing heading */
  teleport: null as { x: number; z: number; heading: number } | null,
}

export function Player() {
  const world = getWorld()
  const model = useMemo(() => new SkierModel(), [])
  const rig: SkierRig = model
  const rag = useMemo(() => new Ragdoll(), [])
  const ragFrame = useMemo(() => createRagdollFrame(), [])
  /** none: animated skier · falling: ragdoll simulating · getup: blending back to the skis */
  const ragState = useRef<{ phase: 'none' | 'falling' | 'getup'; t: number; impactCool: number }>({ phase: 'none', t: 0, impactCool: 0 })
  const body = useMemo(() => new SkierBody(), [])
  const pose = useMemo(() => defaultPose(), [])
  const root = useRef<THREE.Group>(null)
  const sessionId = useGame((s) => s.sessionId)
  const cameraMode = useGame((s) => s.cameraMode)
  const sim = useRef({ acc: 0, jumpQueued: false, sprayAcc: 0, discoverT: 0, lastTowerS: -1, air: 0, airPeak: 0, airX: 0, airZ: 0, wasAir: false })

  const endRagdoll = () => {
    ragState.current.phase = 'none'
    rag.active = false
    model.override = null
  }

  const resetToStart = () => {
    endRagdoll()
    const heading = Math.atan2(START_TARGET[0] - START_POS[0], START_TARGET[1] - START_POS[1])
    body.reset(START_POS[0], START_POS[1], heading, world)
    playerState.ride = null
    trackFeed.points = null
    pose.fallen = 0
    pose.sitting = 0
  }

  useEffect(() => {
    resetToStart()
    trackControl.clear = true
    telemetry.maxSpeed = 0
    telemetry.distance = 0
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId])

  /** hand the body over to the ragdoll, from the pose drawn last frame */
  const startRagdoll = (reason: string) => {
    const r = root.current
    if (!r) return
    r.updateMatrixWorld()
    model.ragdollPoints(_pts, _skiUp)
    // the body has moved on since that frame (several physics steps per frame)
    const shift = _a.subVectors(body.pos, r.position)
    for (const p of _pts) p.add(shift)
    const v0 = body.preStepVel
    const fwd = _b.set(Math.sin(body.heading), 0, Math.cos(body.heading))
    const left = _c.set(Math.cos(body.heading), 0, -Math.sin(body.heading))
    const side = Math.random() < 0.5 ? -1 : 1
    const upper: number[] = [RP.chest, RP.neck, RP.head, RP.shL, RP.shR, RP.elL, RP.elR, RP.handL, RP.handR]
    const lower: number[] = [RP.kneeL, RP.kneeR, RP.ankleL, RP.ankleR, RP.tipL, RP.tailL, RP.tipR, RP.tailR]
    for (let i = 0; i < N_PARTICLES; i++) {
      const v = _vels[i].copy(v0)
      const up = upper.includes(i), lo = lower.includes(i)
      if (reason === 'Çarpışma' || reason === 'Kayaya çarpma') {
        // the skis stop at the obstacle, the upper body carries on over it
        if (lo) v.multiplyScalar(0.25)
        if (up) v.addScaledVector(fwd, 0.5).y += 1.2
      } else if (reason === 'Dengesiz iniş') {
        // skis land crossed to the travel: the body is thrown sideways
        if (up) v.addScaledVector(left, 3.2 * side).y += 0.6
        if (lo) v.addScaledVector(left, -0.8 * side)
      } else {
        // hard landing: the legs buckle and the upper body pitches over
        if (up) v.addScaledVector(fwd, 1.6).addScaledVector(left, (Math.random() - 0.5) * 2.4)
        if (lo) v.multiplyScalar(0.85)
      }
    }
    rag.start(_pts, _vels, _skiUp, FIXED_DT)
    const st = ragState.current
    st.phase = 'falling'
    st.t = 0
  }

  useEffect(() => {
    body.onLanding = (impact) => {
      telemetry.landingImpact = Math.min(1, impact / 10)
      events.emit({ type: 'land', impact })
      if (impact > 2.5) emitSnow(Math.min(90, impact * 9), body.pos, new THREE.Vector3(0, 1.5, 0).addScaledVector(body.vel, 0.2), 3, 0.35, 1.2)
    }
    body.onFall = (reason) => {
      events.emit({ type: 'fall', reason })
      emitSnow(140, body.pos, new THREE.Vector3(0, 2, 0).addScaledVector(body.vel, 0.4), 4, 0.45, 1.6)
      pose.fallSide = Math.random() < 0.5 ? -1 : 1
      useGame.getState().notify({ title: 'Düştünüz', text: `${reason} — birkaç saniye içinde ayağa kalkacaksınız.`, kind: 'warning' })
      startRagdoll(reason)
    }
    rag.onImpact = (e) => {
      const st = ragState.current
      if (st.impactCool > 0) return
      st.impactCool = 0.12
      emitSnow(Math.min(60, e.speed * 8), e.pos, new THREE.Vector3(0, 1 + e.speed * 0.15, 0), 1.5 + e.speed * 0.2, 0.3, 1.1)
      events.emit({ type: 'land', impact: e.speed })
      telemetry.landingImpact = Math.min(1, e.speed / 8)
    }
    body.onCollide = (speed) => {
      telemetry.collisionImpact = Math.min(1, speed / 8)
      events.emit({ type: 'collide', speed })
    }
    body.onJump = () => events.emit({ type: 'jump' })
  }, [body, pose])

  useEffect(() => {
    if (import.meta.env.DEV) (window as unknown as { __player: unknown }).__player = { body, rag, ragState: ragState.current, model, world }
  }, [body, rag, model, world])

  useEffect(() => {
    rig.setFirstPerson(cameraMode === 'first')
  }, [rig, cameraMode])

  useEffect(() => () => rig.dispose(), [rig])

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.1)
    const g = useGame.getState()
    const playing = g.phase === 'playing'
    const s = sim.current
    pose.time += dt

    if (playing) {
      liftRuntime.timeScale = playerState.ride && input.isDown('fastForward') ? 7 : 1
      liftRuntime.update(dt)
    }

    if (playing) {
      if (input.consume('reset') || playerState.requestReset) {
        playerState.requestReset = false
        resetToStart()
        events.emit({ type: 'reset' })
      }
      if (playerState.teleport) {
        const tp = playerState.teleport
        playerState.teleport = null
        playerState.ride = null
        endRagdoll()
        body.reset(tp.x, tp.z, tp.heading, world)
        trackFeed.points = null
      }
      if (input.consume('camera')) g.toggleCamera()
      if (input.consume('map')) g.setMapOpen(!g.mapOpen)
      if (input.consume('ghost')) {
        const on = ghost.toggle()
        g.notify({ title: on ? 'Hayalet açık' : 'Hayalet kapalı', text: on ? 'Yarışlarda en iyi derecen saydam bir kayakçı olarak gösterilir.' : 'Yarış hayaleti gizlendi (G ile tekrar aç).', kind: 'info' })
      }
      if (input.consume('jump')) s.jumpQueued = true
    }

    const ride = playerState.ride
    telemetry.liftPrompt = ''
    telemetry.liftInfo = ''

    if (ride) {
      // ----------------------------------------------------------------------------------- riding
      const seat = _seat
      const out = { yaw: 0, swing: 0 }
      if (playing && input.consume('interact') && ride.phase === 'riding') {
        ride.exitAtNext = !ride.exitAtNext
      }
      if (playing && ride.phase === 'waiting' && input.consume('brake')) {
        playerState.ride = null
      }
      const res = liftRuntime.updateRide(ride, world, seat, out)
      if (res.type === 'exit') {
        playerState.ride = null
        body.reset(res.pos.x, res.pos.z, res.heading, world)
        body.vel.set(Math.sin(res.heading), 0, Math.cos(res.heading)).multiplyScalar(2)
        events.emit({ type: 'liftExit' })
        g.notify({ title: ride.lift.def.name, text: 'İyi kayışlar!', kind: 'info' })
      } else {
        body.pos.copy(seat)
        body.vel.set(0, 0, 0)
        body.heading = out.yaw
        if (res.type === 'waiting') {
          telemetry.liftInfo = `${ride.lift.def.name} — ${ride.lift.def.kind === 'gondola' ? 'kabin' : 'sandalye'} geliyor: ${Math.ceil(res.seconds)} sn  •  S: vazgeç`
        } else {
          const next = liftRuntime.nextStationName(ride)
          const terminal = liftRuntime.isNextTerminal(ride)
          const pct = Math.round(liftRuntime.rideProgress(ride) * 100)
          telemetry.liftInfo = `${ride.lift.def.name} • %${pct} • Sonraki: ${next}` +
            (terminal ? '' : ride.exitAtNext ? '  •  İnilecek (E: iptal)' : '  •  E: bu istasyonda in') + '  •  F: hızlandır'
          // tower clatter
          const tIdx = Math.floor(ride.lift.phase / ride.lift.def.towerSpacing)
          if (tIdx !== s.lastTowerS) {
            s.lastTowerS = tIdx
            events.emit({ type: 'towerPass' })
          }
        }
        if (res.type === 'ride' && ride.phase === 'riding' && pose.sitting < 0.01) events.emit({ type: 'liftBoard' })
      }
      telemetry.mode = res.type === 'waiting' ? 'waiting' : 'riding'
      const target = res.type === 'ride' ? 1 : 0
      pose.sitting += (target - pose.sitting) * Math.min(1, dt * 5)
      pose.crouch = 0.3
      pose.tuck = 0
      pose.edge = 0
      pose.air = 0
      pose.fallen = 0
      pose.plough = 0
      pose.push = 0
      pose.skidAngle = 0
      pose.slopePitch = 0
      pose.slopeRoll = 0
      trackFeed.points = null
    } else {
      // ---------------------------------------------------------------------------------- skiing
      pose.sitting += (0 - pose.sitting) * Math.min(1, dt * 6)
      const controls: SkiControls = {
        forward: playing && input.isDown('forward'),
        brake: playing && input.isDown('brake'),
        left: playing && input.isDown('left'),
        right: playing && input.isDown('right'),
        tuck: playing && input.isDown('tuck'),
        jump: false,
      }
      if (playing) {
        s.acc += dt
        let steps = 0
        while (s.acc >= FIXED_DT && steps < 16) {
          const st = ragState.current
          st.impactCool = Math.max(0, st.impactCool - FIXED_DT)
          if (st.phase !== 'none') {
            // ragdoll owns the body: the root follows the pelvis
            s.acc -= FIXED_DT
            steps++
            if (st.phase === 'falling') {
              rag.step(FIXED_DT, world)
              const pel = rag.get(RP.pelvis, _a)
              const before = _b.copy(body.pos)
              body.pos.set(pel.x, world.height(pel.x, pel.z), pel.z)
              rag.velocity(RP.pelvis, FIXED_DT, body.vel)
              telemetry.distance += Math.hypot(body.pos.x - before.x, body.pos.z - before.z)
              if (rag.settled) {
                // get up across the fall line where the pelvis came to rest
                const heading = SkierBody.acrossFallLine(pel.x, pel.z, body.heading, world)
                body.pos.set(pel.x, world.height(pel.x, pel.z), pel.z)
                body.vel.set(0, 0, 0)
                body.heading = heading
                st.phase = 'getup'
                st.t = 0
              }
            } else {
              st.t += FIXED_DT
              if (st.t >= GETUP_TIME) {
                body.standUp(body.pos.x, body.pos.z, body.heading, world)
                endRagdoll()
              }
            }
            continue
          }
          controls.jump = s.jumpQueued && body.mode === 'skiing'
          if (controls.jump) s.jumpQueued = false
          const before = body.pos.clone()
          body.step(FIXED_DT, controls, world)
          telemetry.distance += Math.hypot(body.pos.x - before.x, body.pos.z - before.z)
          // jump statistics: take-off point, air time, peak height above the ground
          const inAir = body.mode === 'airborne'
          if (inAir && !s.wasAir) {
            s.air = 0
            s.airPeak = 0
            s.airX = before.x
            s.airZ = before.z
          }
          if (inAir) {
            s.air += FIXED_DT
            s.airPeak = Math.max(s.airPeak, body.pos.y - world.height(body.pos.x, body.pos.z))
          } else if (s.wasAir && s.air > 0.45) {
            const j = telemetry.jump
            j.air = s.air
            j.dist = Math.hypot(body.pos.x - s.airX, body.pos.z - s.airZ)
            j.height = s.airPeak
            j.clean = body.mode !== 'fallen'
            j.at = performance.now()
            telemetry.lastAirTime = s.air
          }
          s.wasAir = inAir
          s.acc -= FIXED_DT
          steps++
        }
        s.jumpQueued = false
      }

      // boarding prompt
      const opts: BoardOption[] = playing && body.mode === 'skiing' && body.speed < 6 ? liftRuntime.options(body.pos) : []
      if (opts.length) {
        const up = opts.find((o) => o.upward)
        const down = opts.find((o) => !o.upward)
        telemetry.liftPrompt = [up ? `E — ${up.label}` : '', down ? `Q — ${down.label}` : ''].filter(Boolean).join('     ')
        const pick = input.consume('interact') ? up ?? down : _qPressed() ? down : undefined
        if (pick) {
          playerState.ride = liftRuntime.startBoarding(pick)
          events.emit({ type: 'liftBoard' })
        }
      } else {
        input.consume('interact')
        _qPressed()
      }

      // pose from physics
      const n = body.normal
      const fx = Math.sin(body.heading), fz = Math.cos(body.heading)
      const lx = Math.cos(body.heading), lz = -Math.sin(body.heading)
      pose.slopePitch = Math.atan2(n.x * fx + n.z * fz, n.y) * (body.mode === 'airborne' ? 0.3 : 1)
      pose.slopeRoll = -Math.atan2(n.x * lx + n.z * lz, n.y) * (body.mode === 'airborne' ? 0.3 : 1)
      pose.crouch = body.crouch
      pose.tuck = body.tuck
      pose.edge = body.edge
      pose.skidAngle = body.skidAngle
      pose.plough += (body.plough - pose.plough) * Math.min(1, dt * 6)
      pose.push = body.push
      pose.pushPhase = body.pushPhase
      if (body.polePlant > pose.polePlant + 0.5) pose.plantSide = body.lastTurnSign
      pose.polePlant = body.polePlant
      pose.air += ((body.mode === 'airborne' ? 1 : 0) - pose.air) * Math.min(1, dt * 6)
      pose.fallen = 0
      pose.speed = body.speed
      telemetry.mode = body.mode
    }

    // ----------------------------------------------------------------------------------- render
    const r = root.current
    if (r) {
      r.position.copy(body.pos)
      r.rotation.set(0, body.heading, 0)
      if (ride && ride.phase === 'riding') r.rotation.set(0, body.heading, 0)
      r.updateMatrixWorld()
      const st = ragState.current
      if (st.phase !== 'none' && !ride) {
        buildFrame(rag, r.matrixWorld, ragFrame, world)
        const w = st.phase === 'falling' ? 1 : 1 - smooth01(st.t / GETUP_TIME)
        model.override = { frame: ragFrame, w }
      } else model.override = null
      rig.update(pose, dt)
      if (race.state === 'running' && !ride) ghost.capture(race.time, r.position.x, r.position.y, r.position.z, body.heading, pose, model.override?.w ?? 0)
      playerState.rootQuat.copy(r.quaternion)
      playerState.eyeWorld.copy(rig.eye).applyMatrix4(r.matrixWorld)
    }

    // effects: tracks & spray
    if (r && !ride && body.mode === 'skiing' && pose.fallen < 0.2) {
      const tl = _a.copy(rig.skiTails[0]).setZ(rig.skiTails[0].z + 0.6).applyMatrix4(r.matrixWorld)
      const tr = _b.copy(rig.skiTails[1]).setZ(rig.skiTails[1].z + 0.6).applyMatrix4(r.matrixWorld)
      trackFeed.points = [tl, tr]
      trackFeed.left.set(Math.cos(body.heading), 0, -Math.sin(body.heading))
      trackFeed.width = 0.1 + body.powder * 0.09 + body.skid * 0.45 + body.plough * 0.05
      trackFeed.depth = Math.min(0.95, 0.38 + body.powder * 0.4 + body.skid * 0.25)

      const speed = body.speed
      const rate = (body.skid * 170 + body.carve * 45 + body.powder * speed * 5 + body.brake * 60) * Math.min(1, speed / 4)
      s.sprayAcc += rate * dt
      if (s.sprayAcc >= 1 && playing) {
        const cnt = Math.min(40, Math.floor(s.sprayAcc))
        s.sprayAcc -= cnt
        // spray flies along the slip direction and upward
        const lat = _c.set(Math.cos(body.heading), 0, -Math.sin(body.heading))
        const vl = body.vel.dot(lat)
        const v = _d.copy(body.vel).multiplyScalar(0.35).addScaledVector(lat, vl * 0.9 + Math.sign(vl) * body.skid * 2.5)
        v.y += 1.2 + body.skid * 2.2 + body.powder * 1.5
        const size = 0.22 + body.powder * 0.3 + body.skid * 0.2
        emitSnow(Math.ceil(cnt / 2), tl, v, 1.2 + body.skid * 2, size, 0.9 + body.powder * 0.6)
        emitSnow(Math.floor(cnt / 2), tr, v, 1.2 + body.skid * 2, size, 0.9 + body.powder * 0.6)
      }
    } else if (!(body.mode === 'airborne' && !ride)) {
      trackFeed.points = null
    } else {
      trackFeed.points = null
    }

    // shared focus for camera / LOD / audio
    focus.position.copy(body.pos)
    focus.velocity.copy(body.vel)
    focus.heading = body.heading
    playerState.lean = pose.edge

    // telemetry
    const speed = body.speed
    telemetry.speed = speed
    if (!ride && speed > telemetry.maxSpeed && body.mode !== 'fallen') telemetry.maxSpeed = speed
    telemetry.altitude = body.pos.y
    telemetry.slopeDeg = playerState.ride ? 0 : (Math.acos(Math.min(1, world.normal(body.pos.x, body.pos.z, _d).y)) * 180) / Math.PI
    telemetry.piste = world.piste(body.pos.x, body.pos.z)
    telemetry.groomed = body.groomed
    telemetry.forest = world.forest(body.pos.x, body.pos.z)
    telemetry.offPiste = !telemetry.piste
    telemetry.carve = body.carve
    telemetry.skid = body.skid
    telemetry.edge = body.edge
    telemetry.tuck = body.tuck > 0.5
    telemetry.braking = body.brake > 0.5
    telemetry.airTime = body.airTime
    telemetry.heading = body.heading
    telemetry.x = body.pos.x
    telemetry.z = body.pos.z
    telemetry.landingImpact *= Math.exp(-dt * 4)
    telemetry.collisionImpact *= Math.exp(-dt * 4)
    telemetry.boundaryWarning = Math.max(Math.abs(body.pos.x), Math.abs(body.pos.z)) > PLAY_LIMIT - 60
    telemetry.fps = telemetry.fps * 0.95 + (1 / Math.max(1e-3, delta)) * 0.05

    // discovery
    s.discoverT -= dt
    if (playing && s.discoverT <= 0) {
      s.discoverT = 0.5
      for (const p of POIS) {
        if (Math.hypot(p.pos[0] - body.pos.x, p.pos[1] - body.pos.z) < p.radius) {
          if (g.discover(p.id)) {
            g.notify({
              title: p.kind === 'hidden' ? 'Gizli bölge keşfedildi!' : 'Yeni yer keşfedildi',
              text: `${p.name} — ${p.description}`,
              kind: 'discovery',
            })
          }
        }
      }
    }
    void state
  }, -2)

  return (
    <group ref={root}>
      <primitive object={rig.object} />
    </group>
  )
}

const _seat = new THREE.Vector3()
const _pts = Array.from({ length: N_PARTICLES }, () => new THREE.Vector3())
const _vels = Array.from({ length: N_PARTICLES }, () => new THREE.Vector3())
const _skiUp: [THREE.Vector3, THREE.Vector3] = [new THREE.Vector3(), new THREE.Vector3()]
const _inv = new THREE.Matrix4()
const _rq = new THREE.Quaternion()
const _m3 = new THREE.Matrix4()
const _f = new THREE.Vector3(), _u = new THREE.Vector3(), _l = new THREE.Vector3(), _ctr = new THREE.Vector3()

function smooth01(t: number) {
  const k = Math.min(1, Math.max(0, t))
  return k * k * (3 - 2 * k)
}

/** ragdoll particles (world) → root-space frame for the skinned model */
function buildFrame(rag: Ragdoll, rootMatrix: THREE.Matrix4, F: RagdollFrame, world: ReturnType<typeof getWorld>) {
  void world
  _inv.copy(rootMatrix).invert()
  _rq.setFromRotationMatrix(_inv)
  const J = F.J
  const map: [keyof typeof J, number][] = [
    ['pelvis', RP.pelvis], ['waist', RP.waist], ['chest', RP.chest], ['neck', RP.neck], ['head', RP.head],
    ['shL', RP.shL], ['shR', RP.shR], ['elL', RP.elL], ['elR', RP.elR], ['handL', RP.handL], ['handR', RP.handR],
    ['hipL', RP.hipL], ['hipR', RP.hipR], ['kneeL', RP.kneeL], ['kneeR', RP.kneeR], ['ankleL', RP.ankleL], ['ankleR', RP.ankleR],
    ['tipL', RP.poleL], ['tipR', RP.poleR],
  ]
  for (const [k, i] of map) rag.get(i, J[k] as THREE.Vector3).applyMatrix4(_inv)
  F.leftLower.subVectors(J.hipL, J.hipR).normalize()
  F.leftUpper.subVectors(J.shL, J.shR).normalize()
  J.left.copy(F.leftUpper)
  J.hipsUp.subVectors(J.waist, J.pelvis).normalize()
  J.spine.subVectors(J.neck, J.waist).normalize()
  // head: up along the neck, ears level with the shoulders
  _u.subVectors(J.head, J.neck).normalize()
  _l.copy(F.leftUpper).addScaledVector(_u, -F.leftUpper.dot(_u)).normalize()
  _f.crossVectors(_l, _u)
  F.headQ.setFromRotationMatrix(_m3.makeBasis(_l, _u, _f))
  for (const s of [0, 1] as const) {
    rag.skiFrame(s, _ctr, _f, _u)
    _l.crossVectors(_u, _f).normalize()
    _u.crossVectors(_f, _l)
    const q = F.skiQuat[s].setFromRotationMatrix(_m3.makeBasis(_l, _u, _f))
    q.premultiply(_rq)
    F.skiPos[s].copy(_ctr).applyMatrix4(_inv)
  }
}
const _a = new THREE.Vector3()
const _b = new THREE.Vector3()
const _c = new THREE.Vector3()
const _d = new THREE.Vector3()

// Q is only used for "board downhill"; read it straight from the keyboard state
let qDown = false
let qPressed = false
window.addEventListener('keydown', (e) => {
  if (e.code === 'KeyQ' && !qDown) qPressed = true
  if (e.code === 'KeyQ') qDown = true
})
window.addEventListener('keyup', (e) => {
  if (e.code === 'KeyQ') qDown = false
})
function _qPressed() {
  const p = qPressed
  qPressed = false
  return p
}
