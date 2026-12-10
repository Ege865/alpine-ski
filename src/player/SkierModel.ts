/**
 * Realistic procedural skier.
 *
 * The clothed body (puffer jacket, ski pants, neck gaiter) is a set of SkinnedMeshes sharing one
 * 11-bone skeleton, so the body deforms continuously at the waist, shoulders, elbows, hips and
 * knees. Bones are driven every frame from the IK joint solution (skierIK.ts). Rigid equipment –
 * helmet, goggles, gloves gripping the poles, buckled boots, skis with bindings – is attached to
 * the bones or posed from the same joints.
 *
 * Implements SkierRig, so a scanned/glTF character can still replace it later.
 */
import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import type { SkierPose, SkierRig } from './pose'
import { createJoints, restJoints, solveSkier, type Joints, POLE, SKI_LEN } from './skierIK'
import { BONE, BONE_COUNT, buildGaiter, buildJacket, buildPants, type SkierColors } from './skierBody'
import { canvasTexture, makeFabric } from '../world/textures'
import { phSet, type PHTexture } from '../assets/polyhaven'

type V3 = THREE.Vector3
const v = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z)

export interface SkierLook {
  jacket: string
  jacketAccent: string
  pants: string
  pantsAccent: string
  gaiter: string
  helmet: string
  lens: string
}

export const DEFAULT_LOOK: SkierLook = {
  jacket: '#a3202b',
  jacketAccent: '#1e2228',
  pants: '#2a2f37',
  pantsAccent: '#15181c',
  gaiter: '#4a5361',
  helmet: '#e9ecef',
  lens: '#ff7b1c',
}

// ---------------------------------------------------------------------------------------------
// helpers

const _a = v(), _b = v(), _c = v(), _m = new THREE.Matrix4()

/** place an object at `from` with +Y towards `to` and +X as close as possible to xHint */
function setBone(o: THREE.Object3D, from: V3, to: V3, xHint: V3) {
  const y = _a.subVectors(to, from)
  if (y.lengthSq() < 1e-10) return
  y.normalize()
  const x = _b.copy(xHint).addScaledVector(y, -xHint.dot(y))
  if (x.lengthSq() < 1e-8) x.set(0, 0, 1).addScaledVector(y, -y.z)
  x.normalize()
  const z = _c.crossVectors(x, y)
  _m.makeBasis(x, y, z)
  o.quaternion.setFromRotationMatrix(_m)
  o.position.copy(from)
}

/** place an object at `from` with +Y towards `to` and +Z as close as possible to zHint */
function orientZ(o: THREE.Object3D, from: V3, to: V3, zHint: V3) {
  const y = _a.subVectors(to, from)
  if (y.lengthSq() < 1e-10) return
  y.normalize()
  const z = _b.copy(zHint).addScaledVector(y, -zHint.dot(y))
  if (z.lengthSq() < 1e-8) z.set(1, 0, 0).addScaledVector(y, -y.x)
  z.normalize()
  const x = _c.crossVectors(y, z)
  _m.makeBasis(x, y, z)
  o.quaternion.setFromRotationMatrix(_m)
  o.position.copy(from)
}

function lathe(profile: [number, number][], seg = 20, sx = 1, sz = 1): THREE.BufferGeometry {
  const g = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), seg)
  g.scale(sx, 1, sz)
  g.computeVertexNormals()
  return g
}

function makeSkiGeometry(): THREE.BufferGeometry {
  const segs = 56
  const halfL = SKI_LEN / 2
  const thick = 0.017
  const pos: number[] = [], uv: number[] = []
  const widthAt = (t: number) => {
    const tail = 0.104, waist = 0.073, tip = 0.12
    if (t < 0.5) return waist + (tail - waist) * Math.pow(1 - t / 0.5, 2.2)
    if (t < 0.92) return waist + (tip - waist) * Math.pow((t - 0.5) / 0.42, 2.0)
    const k = (t - 0.92) / 0.08
    return tip * Math.sqrt(Math.max(0, 1 - k * k * 0.92))
  }
  // camber profile: tip rise, slight tail rise, thicker under the binding
  const rise = (t: number) => (t > 0.86 ? Math.pow((t - 0.86) / 0.14, 2) * 0.075 : 0) + (t < 0.06 ? Math.pow((0.06 - t) / 0.06, 2) * 0.025 : 0)
  const th = (t: number) => thick * (0.55 + 0.45 * Math.sin(Math.min(1, Math.max(0, (t - 0.04) / 0.92)) * Math.PI))
  for (let i = 0; i <= segs; i++) {
    const t = i / segs
    const z = -halfL + t * SKI_LEN
    const w = widthAt(t) / 2
    const y = rise(t)
    const h = th(t)
    pos.push(w * 0.94, y + h, z, -w * 0.94, y + h, z, -w, y, z, w, y, z)
    uv.push(0, t, 1, t, 1, t, 0, t)
  }
  const top: number[] = [], rest: number[] = []
  for (let i = 0; i < segs; i++) {
    const a = i * 4, b = (i + 1) * 4
    top.push(a, b, a + 1, a + 1, b, b + 1)
    rest.push(a + 3, a + 2, b + 3, a + 2, b + 2, b + 3)
    rest.push(a, a + 3, b, a + 3, b + 3, b)
    rest.push(a + 1, b + 1, a + 2, a + 2, b + 1, b + 2)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  g.setIndex([...top, ...rest])
  g.addGroup(0, top.length, 0)
  g.addGroup(top.length, rest.length, 1)
  g.computeVertexNormals()
  return g
}

// ---------------------------------------------------------------------------------------------

/** A full-body pose in root space coming from the ragdoll (see physics/ragdoll.ts). */
export interface RagdollFrame {
  J: Joints
  leftLower: V3
  leftUpper: V3
  headQ: THREE.Quaternion
  skiPos: [V3, V3]
  skiQuat: [THREE.Quaternion, THREE.Quaternion]
}

export function createRagdollFrame(): RagdollFrame {
  return {
    J: createJoints(), leftLower: v(1, 0, 0), leftUpper: v(1, 0, 0), headQ: new THREE.Quaternion(),
    skiPos: [v(), v()], skiQuat: [new THREE.Quaternion(), new THREE.Quaternion()],
  }
}

const JOINT_KEYS = ['pelvis', 'waist', 'chest', 'neck', 'head', 'hipL', 'hipR', 'kneeL', 'kneeR', 'ankleL', 'ankleR', 'shL', 'shR', 'elL', 'elR', 'handL', 'handR', 'tipL', 'tipR'] as const

export class SkierModel implements SkierRig {
  readonly object = new THREE.Group()
  readonly eye = v()
  readonly skiTails: [V3, V3] = [v(), v()]
  private body = new THREE.Group()
  private bones: THREE.Bone[] = []
  private skeleton!: THREE.Skeleton
  private J: Joints = createJoints()
  /** ragdoll pose blended over the animated pose (w = 0 … 1) */
  override: { frame: RagdollFrame; w: number } | null = null
  private materials: THREE.Material[] = []
  private geometries: THREE.BufferGeometry[] = []
  private textures: THREE.Texture[] = []
  private gaiterMesh!: THREE.SkinnedMesh
  private headGear = new THREE.Group()
  private skiL = new THREE.Group()
  private skiR = new THREE.Group()
  private hand: Record<'L' | 'R', THREE.Group> = { L: new THREE.Group(), R: new THREE.Group() }
  private gauntlet: Record<'L' | 'R', THREE.Object3D> = { L: new THREE.Group(), R: new THREE.Group() }
  private pole: Record<'L' | 'R', THREE.Group> = { L: new THREE.Group(), R: new THREE.Group() }
  private bootCuff: Record<'L' | 'R', THREE.Group> = { L: new THREE.Group(), R: new THREE.Group() }

  constructor(look: SkierLook = DEFAULT_LOOK) {
    this.object.add(this.body)
    this.buildSkeleton()
    this.buildBody(look)
    this.buildHead(look)
    this.buildHandsAndPoles()
    this.buildSkisAndBoots(look)
    // ~90 small parts → one draw call per material inside each rigidly animated group
    for (const s of ['L', 'R'] as const) {
      this.mergeStatic(this.hand[s])
      this.mergeStatic(this.gauntlet[s])
      this.mergeStatic(this.pole[s])
      this.mergeStatic(this.bootCuff[s])
    }
    this.mergeStatic(this.headGear)
    this.mergeStatic(this.skiL)
    this.mergeStatic(this.skiR)
    this.object.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        o.castShadow = true
        o.receiveShadow = true
      }
    })
  }

  /**
   * Merge every (non-skinned, single-material) mesh below `root` into one mesh per material, keeping
   * their pose relative to `root`. Only valid for parts that never move relative to that group.
   */
  private mergeStatic(root: THREE.Object3D) {
    root.updateMatrixWorld(true)
    const inv = new THREE.Matrix4().copy(root.matrixWorld).invert()
    const buckets = new Map<THREE.Material, { meshes: THREE.Mesh[]; geos: THREE.BufferGeometry[] }>()
    root.traverse((o) => {
      const m = o as THREE.Mesh
      if (!m.isMesh || (m as THREE.SkinnedMesh).isSkinnedMesh || Array.isArray(m.material) || m === root) return
      const src = m.geometry
      const g = src.index ? src.toNonIndexed() : src.clone()
      for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name)
      if (!g.getAttribute('normal')) g.computeVertexNormals()
      if (!g.getAttribute('uv')) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.getAttribute('position').count * 2), 2))
      g.clearGroups()
      g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld))
      const b = buckets.get(m.material) ?? { meshes: [], geos: [] }
      b.meshes.push(m)
      b.geos.push(g)
      buckets.set(m.material, b)
    })
    for (const [material, b] of buckets) {
      if (b.meshes.length < 2) {
        b.geos.forEach((g) => g.dispose())
        continue
      }
      const merged = mergeGeometries(b.geos)
      b.geos.forEach((g) => g.dispose())
      if (!merged) continue
      for (const m of b.meshes) m.removeFromParent()
      root.add(new THREE.Mesh(this.geo(merged), material))
    }
  }

  private mat<T extends THREE.Material>(m: T): T {
    this.materials.push(m)
    return m
  }
  private geo<T extends THREE.BufferGeometry>(g: T): T {
    this.geometries.push(g)
    return g
  }
  private tex<T extends THREE.Texture>(t: T): T {
    this.textures.push(t)
    return t
  }
  /**
   * Scanned fabric / leather micro-surface (CC0, Poly Haven): normal + roughness only, the colour stays the
   * garment's. Returns false when the texture is unavailable (the procedural weave is kept then).
   */
  private realSurface(m: THREE.MeshStandardMaterial, slug: PHTexture, repeat: number, normalScale: number, roughMul = 1) {
    const set = phSet(slug, repeat)
    if (!set) return false
    this.tex(set.normalMap)
    this.tex(set.arm)
    set.map.dispose()
    m.normalMap = set.normalMap
    m.normalScale.setScalar(normalScale)
    m.roughnessMap = set.arm
    m.roughness = roughMul
    m.needsUpdate = true
    return true
  }
  private add(parent: THREE.Object3D, g: THREE.BufferGeometry, m: THREE.Material | THREE.Material[], x = 0, y = 0, z = 0) {
    const mesh = new THREE.Mesh(this.geo(g), m)
    mesh.position.set(x, y, z)
    parent.add(mesh)
    return mesh
  }

  // ------------------------------------------------------------------------------- skeleton
  private buildSkeleton() {
    for (let i = 0; i < BONE_COUNT; i++) {
      const b = new THREE.Bone()
      this.bones.push(b)
      this.body.add(b) // flat hierarchy: every bone is posed directly in root space
    }
    this.poseBones(restJoints())
    this.object.updateMatrixWorld(true)
    this.skeleton = new THREE.Skeleton(this.bones)
  }

  private poseBones(J: Joints, leftLower: V3 = J.left, leftUpper: V3 = J.left, headQ?: THREE.Quaternion) {
    const B = this.bones
    setBone(B[BONE.hips], J.pelvis, _hipsTo.copy(J.pelvis).add(J.hipsUp), leftLower)
    setBone(B[BONE.chest], J.waist, J.neck, leftUpper)
    B[BONE.head].position.copy(J.head)
    if (headQ) B[BONE.head].quaternion.copy(headQ)
    else B[BONE.head].quaternion.setFromEuler(J.headTilt)
    setBone(B[BONE.upperL], J.shL, J.elL, leftUpper)
    setBone(B[BONE.foreL], J.elL, J.handL, leftUpper)
    setBone(B[BONE.upperR], J.shR, J.elR, leftUpper)
    setBone(B[BONE.foreR], J.elR, J.handR, leftUpper)
    setBone(B[BONE.thighL], J.hipL, J.kneeL, leftLower)
    setBone(B[BONE.shinL], J.kneeL, J.ankleL, leftLower)
    setBone(B[BONE.thighR], J.hipR, J.kneeR, leftLower)
    setBone(B[BONE.shinR], J.kneeR, J.ankleR, leftLower)
  }

  // ------------------------------------------------------------------------------- clothing
  private buildBody(look: SkierLook) {
    const C: SkierColors = {
      jacket: new THREE.Color(look.jacket),
      accent: new THREE.Color(look.jacketAccent),
      reflective: new THREE.Color('#b9c0c8'),
      pants: new THREE.Color(look.pants),
      pantsAccent: new THREE.Color(look.pantsAccent),
      gaiter: new THREE.Color(look.gaiter),
    }
    const weave = makeFabric(12, 0)
    this.tex(weave.normalMap)
    weave.normalMap.wrapS = weave.normalMap.wrapT = THREE.RepeatWrapping
    weave.normalMap.repeat.set(5, 5) // UVs are in metres: ~3 mm weave
    this.tex(weave.map)
    weave.roughnessMap?.dispose()

    // nylon shell with a soft sheen (down jacket), matte softshell trousers, fleece gaiter
    const jacketMat = this.mat(new THREE.MeshPhysicalMaterial({
      vertexColors: true, roughness: 0.48, sheen: 0.6, sheenRoughness: 0.45, sheenColor: new THREE.Color('#ffffff').multiplyScalar(0.35),
      normalMap: weave.normalMap, normalScale: new THREE.Vector2(0.25, 0.25), clearcoat: 0.12, clearcoatRoughness: 0.5,
    }))
    const pantsMat = this.mat(new THREE.MeshPhysicalMaterial({
      vertexColors: true, roughness: 0.78, sheen: 0.35, sheenRoughness: 0.7, sheenColor: new THREE.Color('#8a94a3'),
      normalMap: weave.normalMap, normalScale: new THREE.Vector2(0.45, 0.45),
    }))
    const gaiterMat = this.mat(new THREE.MeshPhysicalMaterial({
      vertexColors: true, roughness: 0.95, sheen: 1, sheenRoughness: 0.8, sheenColor: new THREE.Color('#aab3c0'),
      normalMap: weave.normalMap, normalScale: new THREE.Vector2(0.8, 0.8),
    }))

    // garment UVs are in metres
    this.realSurface(pantsMat, 'denim_fabric', 3.2, 0.8, 1.05) // softshell twill
    this.realSurface(gaiterMat, 'jersey_melange', 5, 1.2, 1.1) // knitted fleece
    const skinned = (g: THREE.BufferGeometry, m: THREE.Material) => {
      const mesh = new THREE.SkinnedMesh(this.geo(g), m)
      mesh.frustumCulled = false
      this.body.add(mesh)
      mesh.bind(this.skeleton)
      return mesh
    }
    skinned(buildJacket(C), jacketMat)
    skinned(buildPants(C), pantsMat)
    this.gaiterMesh = skinned(buildGaiter(C), gaiterMat)

    // chest logo (rigid decal on the chest bone)
    const logoTex = this.tex(canvasTexture(256, 64, (g) => {
      g.clearRect(0, 0, 256, 64)
      g.fillStyle = 'rgba(255,255,255,0.92)'
      g.beginPath()
      g.moveTo(8, 50); g.lineTo(26, 18); g.lineTo(36, 34); g.lineTo(44, 24); g.lineTo(60, 50)
      g.closePath()
      g.fill()
      g.font = '600 30px Inter, Arial, sans-serif'
      g.fillText('ALPENGLÜHEN', 70, 45)
    }))
    const logoMat = this.mat(new THREE.MeshStandardMaterial({
      map: logoTex, transparent: true, alphaTest: 0.3, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2,
    }))
    const chest = this.bones[BONE.chest]
    const logo = this.add(chest, new THREE.PlaneGeometry(0.085, 0.021), logoMat, 0.078, 0.235, 0.147)
    logo.rotation.y = 0.33
    // jacket zip puller at the collar
    const metal = this.mat(new THREE.MeshStandardMaterial({ color: '#2b2e33', metalness: 0.8, roughness: 0.35 }))
    const pull = this.add(chest, new THREE.BoxGeometry(0.008, 0.028, 0.004), metal, 0, 0.455, 0.09)
    pull.rotation.x = 0.25
  }

  // ------------------------------------------------------------------------------- helmet & goggles
  private buildHead(look: SkierLook) {
    const head = this.bones[BONE.head]
    head.add(this.headGear)
    const H = this.headGear
    const helmetMat = this.mat(new THREE.MeshPhysicalMaterial({ color: look.helmet, roughness: 0.55, clearcoat: 0.35, clearcoatRoughness: 0.4 }))
    const dark = this.mat(new THREE.MeshStandardMaterial({ color: '#1b1d21', roughness: 0.7 }))
    const balaclava = this.mat(new THREE.MeshStandardMaterial({ color: '#1a1c20', roughness: 0.95 }))
    const strapTex = this.tex(canvasTexture(512, 32, (g) => {
      g.fillStyle = '#16181b'
      g.fillRect(0, 0, 512, 32)
      g.fillStyle = look.lens
      g.font = 'bold 20px Arial, sans-serif'
      for (let i = 0; i < 4; i++) g.fillText('ALPEN · OPTICS', 8 + i * 128, 23)
    }))
    strapTex.wrapS = THREE.RepeatWrapping
    const strapMat = this.mat(new THREE.MeshStandardMaterial({ map: strapTex, roughness: 0.8, side: THREE.DoubleSide }))
    const lensMat = this.mat(new THREE.MeshPhysicalMaterial({
      color: look.lens, metalness: 0.75, roughness: 0.06, emissive: look.lens, emissiveIntensity: 0.04, iridescence: 1, iridescenceIOR: 1.6,
      iridescenceThicknessMinimum: 220, iridescenceThicknessMaximum: 560, envMapIntensity: 1.8,
    }))

    // head filler under the helmet (dark balaclava)
    const filler = this.add(H, new THREE.SphereGeometry(0.086, 20, 14), balaclava, 0, 0.005, -0.008)
    filler.scale.set(0.93, 1.08, 1.02)
    // shell: smooth dome, longer at the back
    const shell = this.add(H, new THREE.SphereGeometry(0.128, 48, 24, 0, Math.PI * 2, 0, Math.PI * 0.58), helmetMat, 0, 0.026, -0.016)
    shell.scale.set(1, 1.0, 1.16)
    const rim = this.add(H, new THREE.TorusGeometry(0.1255, 0.0075, 8, 48), dark, 0, -0.006, -0.016)
    rim.rotation.x = Math.PI / 2
    rim.scale.set(1, 1.16, 1)
    // vents on the top
    for (const x of [-0.045, -0.015, 0.015, 0.045]) {
      const vent = this.add(H, new RoundedBoxGeometry(0.011, 0.012, 0.075, 2, 0.004), dark, x, 0.149 - Math.abs(x) * 0.25, -0.025)
      vent.rotation.z = -x * 2
    }
    // ear pads
    for (const s of [1, -1]) {
      const ear = this.add(H, new THREE.SphereGeometry(0.05, 18, 12), dark, s * 0.111, -0.03, -0.014)
      ear.scale.set(0.36, 1, 0.85)
    }
    // chin strap running down the cheeks over the gaiter
    const chin = this.add(H, new THREE.TorusGeometry(0.12, 0.0042, 6, 32, Math.PI), dark, 0, -0.032, -0.006)
    chin.rotation.z = Math.PI
    chin.scale.set(1, 0.85, 1)
    // goggles: spherical mirror lens in a moulded frame with face foam, printed strap round the helmet
    const GY = -0.03 // goggle centre height under the helmet brim
    const strap = this.add(H, new THREE.CylinderGeometry(0.1345, 0.1345, 0.034, 48, 1, true, 0.98, Math.PI * 2 - 1.96), strapMat, 0, GY + 0.006, -0.018)
    strap.scale.set(1, 1, 1.15)
    strap.rotation.x = -0.12 // rises towards the back of the helmet
    const frameMat = this.mat(new THREE.MeshPhysicalMaterial({ color: '#15171a', roughness: 0.5, clearcoat: 0.4, side: THREE.DoubleSide }))
    const foamMat = this.mat(new THREE.MeshStandardMaterial({ color: '#0b0c0d', roughness: 1, side: THREE.DoubleSide }))
    this.add(H, goggleShell(0.0, 1.13, 0.016), frameMat, 0, GY, 0) // frame (outline grown, set back)
    this.add(H, goggleWall(1.13, 0.016, 0.03), foamMat, 0, GY, 0) // frame body + foam back to the face
    this.add(H, goggleShell(0.004, 1.0, 0.0), lensMat, 0, GY, 0) // lens
    this.add(H, goggleRim(1.07, 0.006), frameMat, 0, GY, 0) // rolled frame edge around the lens
  }

  // ------------------------------------------------------------------------------- gloves & poles
  private buildHandsAndPoles() {
    const gloveMat = this.mat(new THREE.MeshPhysicalMaterial({ color: '#17191c', roughness: 0.6, sheen: 0.5, sheenRoughness: 0.5, sheenColor: new THREE.Color('#555b63') }))
    const leather = this.mat(new THREE.MeshStandardMaterial({ color: '#3a3027', roughness: 0.55 }))
    this.realSurface(gloveMat, 'fabric_leather_02', 0.6, 0.9, 0.75)
    this.realSurface(leather, 'fabric_leather_02', 0.25, 1, 0.7)
    const cord = this.mat(new THREE.MeshStandardMaterial({ color: '#8b939e', roughness: 0.6 }))
    const gripMat = this.mat(new THREE.MeshStandardMaterial({ color: '#202226', roughness: 0.75 }))
    const shaftMat = this.mat(new THREE.MeshPhysicalMaterial({ color: '#9aa3ad', metalness: 0.9, roughness: 0.25, clearcoat: 0.5 }))
    const basketMat = this.mat(new THREE.MeshStandardMaterial({ color: '#15171a', roughness: 0.6, transparent: true, opacity: 0.92 }))
    const tipMat = this.mat(new THREE.MeshStandardMaterial({ color: '#cfd3d8', metalness: 1, roughness: 0.3 }))

    for (const s of ['L', 'R'] as const) {
      const side = s === 'L' ? 1 : -1
      // ---- gauntlet cuff (local +Y runs from the wrist up the forearm)
      const gl = this.gauntlet[s]
      this.body.add(gl)
      this.add(gl, lathe([[0.04, -0.012], [0.046, 0.0], [0.053, 0.03], [0.06, 0.09], [0.063, 0.125], [0.059, 0.13], [0.052, 0.12]], 22), gloveMat)
      const band = this.add(gl, new THREE.TorusGeometry(0.061, 0.0035, 6, 22), cord, 0, 0.115, 0)
      band.rotation.x = Math.PI / 2

      // ---- hand closed around the grip. Local: +Y up the pole, +Z outward (back of the hand)
      const hand = this.hand[s]
      this.body.add(hand)
      const F = side > 0 ? -1 : 1 // local X sign that points forward for this hand
      const fist = this.add(hand, new RoundedBoxGeometry(0.052, 0.105, 0.092, 3, 0.022), gloveMat, -F * 0.026, 0.012, 0.004)
      fist.rotation.y = 0.05 * side
      // four fingers wrapping the front of the grip, index on top
      for (let i = 0; i < 4; i++) {
        const y = 0.046 - i * 0.022
        const r = 0.027 - i * 0.0015
        const pts: V3[] = []
        for (let k = 0; k <= 8; k++) {
          const b = -0.35 + (k / 8) * (Math.PI + 0.45)
          pts.push(v(F * Math.sin(b) * r, y - k * 0.0006, Math.cos(b) * r))
        }
        const finger = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 12, 0.0118 - i * 0.0007, 8, false)
        this.add(hand, finger, gloveMat)
        const tip = this.add(hand, new THREE.SphereGeometry(0.0118 - i * 0.0007, 8, 6), gloveMat)
        tip.position.copy(pts[pts.length - 1])
      }
      // thumb over the top of the fingers on the inner side
      const thumbPts = [v(-F * 0.022, 0.055, -0.03), v(F * 0.004, 0.068, -0.03), v(F * 0.024, 0.062, -0.012)]
      this.add(hand, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(thumbPts), 8, 0.012, 8, false), gloveMat)
      const thumbTip = this.add(hand, new THREE.SphereGeometry(0.012, 8, 6), gloveMat)
      thumbTip.position.copy(thumbPts[2])
      // leather palm patch
      const palm = this.add(hand, new RoundedBoxGeometry(0.03, 0.085, 0.004, 2, 0.0018), leather, -F * 0.03, 0.008, -0.044)
      palm.rotation.y = 0.2 * side

      // ---- pole (group origin at the hand, +Y up the pole)
      const pole = this.pole[s]
      this.body.add(pole)
      this.add(pole, lathe([[0.0001, -0.12], [0.014, -0.12], [0.0158, -0.1], [0.0166, -0.05], [0.0152, -0.01], [0.0176, 0.02], [0.0205, 0.042], [0.0165, 0.058], [0.0001, 0.062]], 16), gripMat)
      const shaftLen = POLE - 0.17
      this.add(pole, new THREE.CylinderGeometry(0.0088, 0.0062, shaftLen, 10), shaftMat, 0, -0.12 - shaftLen / 2, 0)
      const basket = this.add(pole, lathe([[0.008, 0.004], [0.044, -0.002], [0.046, -0.008], [0.012, -0.004]], 20), basketMat, 0, -POLE + 0.1, 0)
      basket.rotation.y = side
      this.add(pole, new THREE.ConeGeometry(0.0065, 0.035, 8), tipMat, 0, -POLE + 0.03, 0).rotation.x = Math.PI
    }
  }

  // ------------------------------------------------------------------------------- skis & boots
  private buildSkisAndBoots(look: SkierLook) {
    const skiTop = this.tex(canvasTexture(64, 512, (g) => {
      const grd = g.createLinearGradient(0, 0, 0, 512)
      grd.addColorStop(0, '#10151d')
      grd.addColorStop(0.45, '#1b2433')
      grd.addColorStop(1, '#10151d')
      g.fillStyle = grd
      g.fillRect(0, 0, 64, 512)
      g.fillStyle = look.jacket
      g.fillRect(0, 300, 64, 12)
      g.fillRect(0, 318, 64, 4)
      g.fillStyle = '#e8ecf1'
      g.fillRect(30, 40, 4, 220)
      g.save()
      g.translate(40, 470)
      g.rotate(-Math.PI / 2)
      g.font = 'bold 30px Arial, sans-serif'
      g.fillText('ALPENGLÜHEN', 0, 0)
      g.restore()
    }))
    skiTop.flipY = false
    const skiTopMat = this.mat(new THREE.MeshPhysicalMaterial({ map: skiTop, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.08 }))
    const skiBase = this.mat(new THREE.MeshStandardMaterial({ color: '#0b0c0e', roughness: 0.35, metalness: 0.45 }))
    const bindMat = this.mat(new THREE.MeshPhysicalMaterial({ color: '#c3c9d1', metalness: 0.75, roughness: 0.3, clearcoat: 0.5 }))
    const bindDark = this.mat(new THREE.MeshStandardMaterial({ color: '#1a1c20', roughness: 0.5 }))
    const bootMat = this.mat(new THREE.MeshPhysicalMaterial({ color: '#23272e', roughness: 0.3, clearcoat: 0.8, clearcoatRoughness: 0.2 }))
    const bootAccent = this.mat(new THREE.MeshPhysicalMaterial({ color: look.jacket, roughness: 0.35, clearcoat: 0.8 }))
    const buckleMat = this.mat(new THREE.MeshStandardMaterial({ color: '#c8ced6', metalness: 0.9, roughness: 0.25 }))
    const soleMat = this.mat(new THREE.MeshStandardMaterial({ color: '#121315', roughness: 0.85 }))
    const strapMat = this.mat(new THREE.MeshStandardMaterial({ color: '#111216', roughness: 0.8 }))

    const skiGeo = this.geo(makeSkiGeometry())
    for (const s of ['L', 'R'] as const) {
      const side = s === 'L' ? 1 : -1
      const ski = s === 'L' ? this.skiL : this.skiR
      this.body.add(ski)
      ski.add(new THREE.Mesh(skiGeo, [skiTopMat, skiBase]))
      // binding: toe piece, heel piece with lever, plate and ski brakes
      this.add(ski, new RoundedBoxGeometry(0.08, 0.05, 0.1, 2, 0.012), bindMat, 0, 0.046, 0.205)
      this.add(ski, new RoundedBoxGeometry(0.084, 0.07, 0.13, 2, 0.014), bindMat, 0, 0.055, -0.2)
      const lever = this.add(ski, new RoundedBoxGeometry(0.04, 0.012, 0.09, 2, 0.005), bindDark, 0, 0.09, -0.235)
      lever.rotation.x = -0.35
      this.add(ski, new THREE.BoxGeometry(0.074, 0.02, 0.56), bindDark, 0, 0.026, 0.0)
      for (const b of [1, -1]) {
        const brake = this.add(ski, new THREE.BoxGeometry(0.006, 0.008, 0.09), bindDark, b * 0.05, 0.03, -0.12)
        brake.rotation.x = 0.25
      }
      // boot shell: sole, lower shell with toe box, tongue overlap and buckles
      this.add(ski, new RoundedBoxGeometry(0.098, 0.028, 0.31, 2, 0.01), soleMat, 0, 0.048, 0.02)
      const shell = this.add(ski, new RoundedBoxGeometry(0.104, 0.11, 0.3, 4, 0.04), bootMat, 0, 0.11, 0.02)
      shell.scale.set(1, 1, 1)
      const toeBox = this.add(ski, new THREE.SphereGeometry(0.052, 18, 12), bootMat, 0, 0.088, 0.12)
      toeBox.scale.set(0.98, 0.72, 1.15)
      const tongue = this.add(ski, new RoundedBoxGeometry(0.07, 0.05, 0.16, 3, 0.022), bootAccent, 0, 0.152, 0.07)
      tongue.rotation.x = 0.35
      for (let k = 0; k < 2; k++) {
        const buckle = this.add(ski, new RoundedBoxGeometry(0.01, 0.014, 0.05, 2, 0.004), buckleMat, side * 0.054, 0.13 + k * 0.03, 0.09 - k * 0.07)
        buckle.rotation.x = -0.35
      }

      // boot cuff follows the shin (local +Y from the ankle up the shin, +Z forward)
      const cuff = this.bootCuff[s]
      this.body.add(cuff)
      this.add(cuff, lathe([[0.071, -0.06], [0.075, 0.0], [0.074, 0.09], [0.071, 0.17], [0.069, 0.21], [0.062, 0.215]], 22, 1, 1.16), bootMat)
      for (let k = 0; k < 2; k++) {
        const b = this.add(cuff, new RoundedBoxGeometry(0.01, 0.014, 0.05, 2, 0.004), buckleMat, side * 0.072, 0.05 + k * 0.07, 0.01)
        b.rotation.x = 0.2
      }
      const power = this.add(cuff, new THREE.CylinderGeometry(0.073, 0.073, 0.035, 22, 1, true), strapMat, 0, 0.185, 0)
      power.scale.set(1, 1, 1.17)
    }
  }

  // ------------------------------------------------------------------------------- runtime
  setFirstPerson(fp: boolean) {
    this.headGear.visible = !fp
    this.gaiterMesh.visible = !fp
  }

  update(p: SkierPose, dt: number) {
    void dt
    const J = this.J
    solveSkier(p, J)

    // skis under the ankles: yaw (skid + wedge), pitch with the slope, roll on edge
    const wedge = p.plough * 0.3
    const edgeRoll = -p.edge * 0.85 * (1 - p.sitting)
    const pitch = p.slopePitch * (1 - p.sitting) + p.sitting * 0.35 + p.air * -0.08
    for (const s of ['L', 'R'] as const) {
      const ski = s === 'L' ? this.skiL : this.skiR
      const ank = s === 'L' ? J.ankleL : J.ankleR
      const yaw = p.skidAngle + (s === 'L' ? -wedge : wedge)
      ski.rotation.set(pitch, yaw, edgeRoll + p.slopeRoll * (1 - p.sitting), 'YXZ')
      ski.position.set(ank.x, ank.y - (p.sitting > 0 ? 0.12 : 0.1), ank.z - 0.02)
    }

    // ragdoll blend (falls and getting up)
    let leftLower: V3 = J.left, leftUpper: V3 = J.left
    let headQ: THREE.Quaternion | undefined
    const o = this.override
    const ragW = o ? Math.min(1, Math.max(0, o.w)) : 0
    if (o && ragW > 0) {
      const F = o.frame
      for (const k of JOINT_KEYS) J[k].lerp(F.J[k], ragW)
      leftLower = _ll.copy(J.left).lerp(F.leftLower, ragW).normalize()
      leftUpper = _lu.copy(J.left).lerp(F.leftUpper, ragW).normalize()
      J.left.copy(leftUpper)
      J.hipsUp.lerp(F.J.hipsUp, ragW).normalize()
      J.spine.lerp(F.J.spine, ragW).normalize()
      headQ = _hq.setFromEuler(J.headTilt).slerp(F.headQ, ragW)
      this.skiL.position.lerp(F.skiPos[0], ragW)
      this.skiR.position.lerp(F.skiPos[1], ragW)
      this.skiL.quaternion.slerp(F.skiQuat[0], ragW)
      this.skiR.quaternion.slerp(F.skiQuat[1], ragW)
    }

    this.poseBones(J, leftLower, leftUpper, headQ)
    this.eye.copy(J.head).add(_a.set(0, 0.02, 0.09))

    // gauntlets along the forearm, hands around the grips, poles from hand to tip
    for (const s of ['L', 'R'] as const) {
      const side = s === 'L' ? 1 : -1
      const hand = s === 'L' ? J.handL : J.handR
      const el = s === 'L' ? J.elL : J.elR
      const tip = s === 'L' ? J.tipL : J.tipR
      orientZ(this.gauntlet[s], hand, el, ragW > 0 ? _t1.crossVectors(leftUpper, _t2.subVectors(el, hand)).normalize() : _t1.set(0, 0, 1))
      this.gauntlet[s].position.lerp(el, 0.06)
      const up = _t2.subVectors(hand, tip).normalize()
      const outward = _t3.copy(J.left).multiplyScalar(side)
      orientZ(this.hand[s], hand, _t4.copy(hand).add(up), outward)
      orientZ(this.pole[s], hand, _t4.copy(hand).add(up), ragW > 0 ? outward : _t1.set(0, 0, 1))
      this.pole[s].position.addScaledVector(up, 0.02)
    }

    // boot cuffs hinge at the ankle and follow the shin forward lean
    for (const s of ['L', 'R'] as const) {
      const ski = s === 'L' ? this.skiL : this.skiR
      const ank = s === 'L' ? J.ankleL : J.ankleR
      const knee = s === 'L' ? J.kneeL : J.kneeR
      orientZ(this.bootCuff[s], ank, knee, _t1.set(0, 0, 1).applyQuaternion(ski.quaternion))
    }
    this.skiTails[0].set(0, 0.01, -SKI_LEN * 0.42).applyQuaternion(this.skiL.quaternion).add(this.skiL.position)
    this.skiTails[1].set(0, 0.01, -SKI_LEN * 0.42).applyQuaternion(this.skiR.quaternion).add(this.skiR.position)

    // simple fall (NPCs / ghosts without a ragdoll): roll the whole body onto its side
    if (p.fallen > 0.001 && ragW === 0) {
      const f = p.fallen
      this.body.rotation.set(0, 0, p.fallSide * 1.35 * f)
      this.body.position.set(-p.fallSide * 0.55 * f, -0.12 * f, 0)
    } else {
      this.body.rotation.set(0, 0, 0)
      this.body.position.set(0, 0, 0)
    }
  }

  /**
   * World-space start state for the ragdoll, from the pose drawn last frame: joints, ski tips and
   * tails, pole tips (indexed like physics/ragdoll P) and each ski's up vector.
   */
  ragdollPoints(out: V3[], skiUp: [V3, V3]) {
    const J = this.J
    const m = this.object.matrixWorld
    const order = [J.pelvis, J.waist, J.chest, J.neck, J.head, J.shL, J.shR, J.elL, J.elR, J.handL, J.handR, J.hipL, J.hipR, J.kneeL, J.kneeR, J.ankleL, J.ankleR]
    order.forEach((p, i) => out[i].copy(p).applyMatrix4(m))
    const skiPt = (ski: THREE.Object3D, z: number, o: V3) => o.set(0, 0, z).applyQuaternion(ski.quaternion).add(ski.position).applyMatrix4(m)
    skiPt(this.skiL, SKI_LEN / 2, out[17])
    skiPt(this.skiL, -SKI_LEN / 2, out[18])
    skiPt(this.skiR, SKI_LEN / 2, out[19])
    skiPt(this.skiR, -SKI_LEN / 2, out[20])
    out[21].copy(J.tipL).applyMatrix4(m)
    out[22].copy(J.tipR).applyMatrix4(m)
    out[23].set(0.09, 0.1, 0).applyQuaternion(this.skiL.quaternion).add(this.skiL.position).applyMatrix4(m)
    out[24].set(-0.09, 0.1, 0).applyQuaternion(this.skiR.quaternion).add(this.skiR.position).applyMatrix4(m)
    const q = _hq.setFromRotationMatrix(m)
    skiUp[0].set(0, 1, 0).applyQuaternion(this.skiL.quaternion).applyQuaternion(q)
    skiUp[1].set(0, 1, 0).applyQuaternion(this.skiR.quaternion).applyQuaternion(q)
  }

  dispose() {
    for (const g of this.geometries) g.dispose()
    for (const t of this.textures) t.dispose()
    for (const m of this.materials) m.dispose()
    this.skeleton.dispose()
  }
}

const _t1 = v(), _t2 = v(), _t3 = v(), _t4 = v(), _hipsTo = v(), _ll = v(), _lu = v(), _hq = new THREE.Quaternion()

// ------------------------------------------------------------------------------- goggle geometry
/** goggle surface: an ellipsoid patch in front of the face; (u, v) in [-1, 1] */
const G_RX = 0.112, G_RY = 0.085, G_RZ = 0.128, G_CZ = -0.012
const G_SPAN = 1.08 // half angle around the head (rad)
const G_H = 0.034 // half height at the centre
/** outline of the goggle in (angle, height): rounded rectangle with a nose cut-out */
function goggleOutline(u: number, grow: number) {
  const top = G_H * grow * (1 - 0.32 * Math.pow(Math.abs(u), 4))
  const bottom = -G_H * grow * (1 - 0.38 * Math.pow(Math.abs(u), 4)) + 0.016 * grow * Math.exp(-((u / 0.22) ** 2))
  return [bottom, top]
}
function gogglePoint(ang: number, y: number, inset: number, out: THREE.Vector3) {
  const k = Math.sqrt(Math.max(0.2, 1 - (y / G_RY) ** 2))
  return out.set(Math.sin(ang) * (G_RX + inset) * k, y, G_CZ + Math.cos(ang) * (G_RZ + inset) * k)
}
function goggleShell(inset: number, grow: number, back: number) {
  const NU = 40, NV = 8
  const pos: number[] = [], uv: number[] = [], idx: number[] = []
  const p = new THREE.Vector3()
  for (let i = 0; i <= NU; i++) {
    const u = (i / NU) * 2 - 1
    const [b0, t0] = goggleOutline(u, grow)
    for (let j = 0; j <= NV; j++) {
      const y = b0 + (t0 - b0) * (j / NV)
      gogglePoint(u * G_SPAN * (0.96 + 0.04 * grow), y, inset - back, p)
      pos.push(p.x, p.y, p.z)
      uv.push(i / NU, j / NV)
    }
  }
  for (let i = 0; i < NU; i++)
    for (let j = 0; j < NV; j++) {
      const a = i * (NV + 1) + j, b = a + NV + 1
      idx.push(a, b, a + 1, a + 1, b, b + 1)
    }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}
/** closed loop along the goggle outline */
function goggleLoop(grow: number, inset: number) {
  const pts: THREE.Vector3[] = []
  const N = 48
  for (let i = 0; i < N; i++) {
    const u = (i / N) * 2 - 1
    pts.push(gogglePoint(u * G_SPAN * (0.96 + 0.04 * grow), goggleOutline(u, grow)[1], inset, new THREE.Vector3()))
  }
  for (let i = 0; i < N; i++) {
    const u = 1 - (i / N) * 2
    pts.push(gogglePoint(u * G_SPAN * (0.96 + 0.04 * grow), goggleOutline(u, grow)[0], inset, new THREE.Vector3()))
  }
  return pts
}
function goggleRim(grow: number, r: number) {
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(goggleLoop(grow, 0.002), true), 160, r, 6, true)
}
/** frame body: a band from the frame outline back towards the face */
function goggleWall(grow: number, back: number, depth: number) {
  const front = goggleLoop(grow, -back), rear = goggleLoop(grow * 0.97, -back - depth)
  const pos: number[] = [], idx: number[] = []
  for (const p of front) pos.push(p.x, p.y, p.z)
  for (const p of rear) pos.push(p.x, p.y, p.z)
  const n = front.length
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    idx.push(i, n + i, j, j, n + i, n + j)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}
