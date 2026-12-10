/**
 * Dev-only character lab (open /charlab.html on the dev server): renders the skier in isolation
 * with studio lighting so the model, skinning and poses can be inspected up close.
 * URL params: yaw, pitch (deg), dist (m), ty (target height), and any SkierPose field (e.g. crouch=0.6&edge=0.4).
 */
import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { SkierModel } from '../player/SkierModel'
import { defaultPose, type SkierPose } from '../player/pose'
import { preloadPolyHaven } from '../assets/polyhaven'

await preloadPolyHaven()

const q = new URLSearchParams(location.search)
const num = (k: string, d: number) => (q.has(k) ? Number(q.get(k)) : d)

const renderer = new THREE.WebGLRenderer({ antialias: true })
renderer.setPixelRatio(Math.min(2, devicePixelRatio))
renderer.setSize(innerWidth, innerHeight)
renderer.toneMapping = THREE.ACESFilmicToneMapping
renderer.toneMappingExposure = 0.9
renderer.shadowMap.enabled = true
renderer.shadowMap.type = THREE.PCFShadowMap
document.body.appendChild(renderer.domElement)

const scene = new THREE.Scene()
scene.background = new THREE.Color('#c9d5e2')
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture
scene.environmentIntensity = 0.6
scene.add(new THREE.HemisphereLight('#dfe9f5', '#b8c2cc', 1.1))
const sun = new THREE.DirectionalLight('#fff4e6', 2.6)
sun.position.set(3, 6, 4)
sun.castShadow = true
sun.shadow.mapSize.set(2048, 2048)
sun.shadow.camera.left = sun.shadow.camera.bottom = -3
sun.shadow.camera.right = sun.shadow.camera.top = 3
sun.shadow.bias = -0.0004
sun.shadow.normalBias = 0.02
scene.add(sun)
const ground = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.MeshStandardMaterial({ color: '#f2f5f8', roughness: 0.85 }))
ground.rotation.x = -Math.PI / 2
ground.receiveShadow = true
scene.add(ground)

const skier = new SkierModel()
skier.object.traverse((o) => {
  if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.receiveShadow = true }
})
scene.add(skier.object)

const pose: SkierPose = defaultPose()
for (const k of Object.keys(pose) as (keyof SkierPose)[]) pose[k] = num(k, pose[k])

const camera = new THREE.PerspectiveCamera(num('fov', 35), innerWidth / innerHeight, 0.05, 200)
let yaw = num('yaw', 180), pitch = num('pitch', 8), dist = num('dist', 3.6)
const ty = num('ty', 0.9)
function placeCam() {
  const y = THREE.MathUtils.degToRad(yaw), p = THREE.MathUtils.degToRad(pitch)
  camera.position.set(Math.sin(y) * Math.cos(p) * dist, ty + Math.sin(p) * dist, Math.cos(y) * Math.cos(p) * dist)
  camera.lookAt(0, ty, 0)
}
let drag = false, lx = 0, ly = 0
window.addEventListener('pointerdown', (e) => { drag = true; lx = e.clientX; ly = e.clientY })
window.addEventListener('pointerup', () => (drag = false))
window.addEventListener('pointermove', (e) => {
  if (!drag) return
  yaw -= (e.clientX - lx) * 0.4; pitch = Math.max(-20, Math.min(85, pitch + (e.clientY - ly) * 0.3))
  lx = e.clientX; ly = e.clientY
})
window.addEventListener('wheel', (e) => { dist = Math.max(0.6, Math.min(20, dist * (1 + e.deltaY * 0.001))) })
window.addEventListener('resize', () => {
  renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix()
})

const anim = q.has('anim')
let t = 0, last = performance.now()
function frame(now: number) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now
  if (anim) { t += dt; pose.time = t; pose.edge = Math.sin(t * 1.4) * 0.45; pose.crouch = 0.35 + 0.15 * Math.sin(t * 2.8) }
  skier.update(pose, dt)
  placeCam()
  renderer.render(scene, camera)
  requestAnimationFrame(frame)
}
requestAnimationFrame(frame)
;(window as unknown as { __lab: unknown }).__lab = { pose, skier, setCam: (a: number, b: number, c: number) => { yaw = a; pitch = b; dist = c } }
