/**
 * CC0 assets from Poly Haven (https://polyhaven.com), downloaded by scripts/fetch-polyhaven.sh into
 * public/assets/polyhaven. They are preloaded behind the loading screen; every consumer falls back to the
 * procedural textures in world/textures.ts when a file is missing, so the game still runs without them.
 */
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'

export const PH_TEXTURES = [
  'snow_02', 'dry_riverbed_rock', 'cliff_side',
  'weathered_planks', 'wood_planks', 'plastered_wall', 'stone_wall', 'roof_slates_02', 'concrete_wall_004',
  'denim_fabric', 'jersey_melange', 'fabric_leather_02',
] as const
export type PHTexture = (typeof PH_TEXTURES)[number]
export const PH_ROCKS = ['namaqualand_boulder_02', 'rock_07', 'rock_09'] as const

/** albedo (sRGB), OpenGL normal map and packed AO (R) / roughness (G) / metalness (B) */
export interface PHSet {
  map: THREE.Texture
  normalMap: THREE.Texture
  arm: THREE.Texture
}
export interface PHRock {
  name: string
  /** near (~2000 triangles), mid (~300) and far (~80) LODs; base at y = 0, unit horizontal radius */
  lod0: THREE.BufferGeometry
  lod1: THREE.BufferGeometry
  lod2: THREE.BufferGeometry
  map: THREE.Texture | null
  normalMap: THREE.Texture | null
  arm: THREE.Texture | null
}

const BASE = `${import.meta.env.BASE_URL}assets/polyhaven/`
const sets = new Map<PHTexture, PHSet>()
const rocks: PHRock[] = []
let preload: Promise<boolean> | null = null

function loadTex(loader: THREE.TextureLoader, url: string, srgb: boolean) {
  return loader.loadAsync(url).then((t) => {
    t.wrapS = t.wrapT = THREE.RepeatWrapping
    t.anisotropy = 8
    if (srgb) t.colorSpace = THREE.SRGBColorSpace
    return t
  })
}

async function loadSet(loader: THREE.TextureLoader, slug: PHTexture) {
  const p = `${BASE}textures/${slug}/${slug}_`
  const [map, normalMap, arm] = await Promise.all([
    loadTex(loader, `${p}diff_1k.jpg`, true),
    loadTex(loader, `${p}nor_gl_1k.jpg`, false),
    loadTex(loader, `${p}arm_1k.jpg`, false),
  ])
  sets.set(slug, { map, normalMap, arm })
}

function firstMesh(root: THREE.Object3D) {
  let mesh: THREE.Mesh | null = null
  root.traverse((o) => {
    if (!mesh && (o as THREE.Mesh).isMesh) mesh = o as THREE.Mesh
  })
  if (!mesh) throw new Error('model has no mesh')
  return mesh as THREE.Mesh
}

async function loadRock(gltf: GLTFLoader, name: string) {
  const scenes = await Promise.all([0, 1, 2].map((l) => gltf.loadAsync(`${BASE}rocks/${name}_lod${l}.glb`)))
  const m0 = firstMesh(scenes[0].scene)
  const [g0, g1, g2] = scenes.map((s) => {
    const m = firstMesh(s.scene)
    m.updateWorldMatrix(true, false)
    return m.geometry.clone().applyMatrix4(m.matrixWorld)
  })
  // normalise: base at y = 0, centred in xz, largest horizontal half-extent = 1
  g0.computeBoundingBox()
  const bb = g0.boundingBox!
  const c = bb.getCenter(new THREE.Vector3())
  const s = 1 / Math.max(bb.max.x - c.x, bb.max.z - c.z)
  for (const g of [g0, g1, g2]) {
    g.translate(-c.x, -bb.min.y, -c.z)
    g.scale(s, s, s)
    if (!g.getAttribute('normal')) g.computeVertexNormals()
    if (!g.getAttribute('uv')) {
      // far LOD has no UVs: planar projection is enough at that distance
      const p = g.getAttribute('position'), uv = new Float32Array(p.count * 2)
      for (let i = 0; i < p.count; i++) { uv[i * 2] = p.getX(i) * 0.5 + 0.5; uv[i * 2 + 1] = p.getZ(i) * 0.5 + 0.5 + p.getY(i) * 0.3 }
      g.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
    }
    g.computeBoundingSphere()
  }
  const mat = m0.material as THREE.MeshStandardMaterial
  for (const t of [mat.map, mat.normalMap, mat.roughnessMap]) if (t) t.anisotropy = 8
  rocks.push({
    name, lod0: g0, lod1: g1, lod2: g2,
    map: mat.map ?? null, normalMap: mat.normalMap ?? null, arm: mat.roughnessMap ?? null,
  })
}

/** Starts (once) loading every Poly Haven texture and rock; resolves true when all of them loaded. */
export function preloadPolyHaven(onProgress?: (p: number) => void): Promise<boolean> {
  if (preload) return preload
  const loader = new THREE.TextureLoader()
  const gltf = new GLTFLoader()
  const jobs: Promise<unknown>[] = [
    ...PH_TEXTURES.map((s) => loadSet(loader, s)),
    ...PH_ROCKS.map((r) => loadRock(gltf, r)),
  ]
  let done = 0
  for (const j of jobs) j.then(() => onProgress?.(++done / jobs.length), () => {})
  preload = Promise.allSettled(jobs).then((r) => {
    const failed = r.filter((x) => x.status === 'rejected')
    if (failed.length) console.warn(`Poly Haven: ${failed.length} asset(s) missing, using procedural fallbacks`, failed)
    // keep the rock order stable regardless of load order
    rocks.sort((x, y) => PH_ROCKS.indexOf(x.name as never) - PH_ROCKS.indexOf(y.name as never))
    return failed.length === 0
  })
  return preload
}

/**
 * A Poly Haven texture set with its own UV repeat (textures are clones sharing one GPU upload),
 * or null when it is not available.
 */
export function phSet(slug: PHTexture, repeatU = 1, repeatV = repeatU): PHSet | null {
  const s = sets.get(slug)
  if (!s) return null
  const c = (t: THREE.Texture) => {
    const k = t.clone()
    k.repeat.set(repeatU, repeatV)
    return k
  }
  return { map: c(s.map), normalMap: c(s.normalMap), arm: c(s.arm) }
}

/** Scanned rocks (empty when unavailable). */
export function phRocks(): readonly PHRock[] {
  return rocks
}

/** Apply a set to a standard material: albedo, normal, roughness (G) and ambient occlusion (R). */
export function applySet(mat: THREE.MeshStandardMaterial, set: PHSet, opts: { albedo?: boolean; ao?: number; normalScale?: number } = {}) {
  if (opts.albedo !== false) mat.map = set.map
  mat.normalMap = set.normalMap
  mat.normalScale.setScalar(opts.normalScale ?? 1)
  mat.roughnessMap = set.arm
  mat.roughness = 1
  if (opts.ao) {
    mat.aoMap = set.arm
    mat.aoMapIntensity = opts.ao
  }
  mat.needsUpdate = true
  return mat
}
