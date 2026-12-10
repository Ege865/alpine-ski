// Builds game-ready LODs of the scanned Poly Haven rocks (assets-src/polyhaven/models → public/assets/polyhaven/rocks).
// The scans are 15k–100k triangles; the game instances hundreds of rocks, so each one is welded and simplified with
// meshoptimizer to a near LOD (~2000 triangles, keeps the 1k PBR textures), a mid LOD (~300) and a far LOD (~80, geometry only).
import { NodeIO } from '@gltf-transform/core'
import { weld, simplify, prune, dedup, cloneDocument } from '@gltf-transform/functions'
import { MeshoptSimplifier } from 'meshoptimizer'
import fs from 'node:fs'
import path from 'node:path'

const SRC = 'assets-src/polyhaven/models'
const OUT = 'public/assets/polyhaven/rocks'
const TARGETS = { lod0: 2000, lod1: 300, lod2: 80 }

await MeshoptSimplifier.ready
const io = new NodeIO()
fs.mkdirSync(OUT, { recursive: true })

const triCount = (doc) => {
  let n = 0
  for (const m of doc.getRoot().listMeshes())
    for (const p of m.listPrimitives()) n += (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3
  return n
}

for (const name of fs.readdirSync(SRC)) {
  const file = path.join(SRC, name, `${name}_1k.gltf`)
  if (!fs.existsSync(file)) continue
  const src = await io.read(file)
  await src.transform(weld())
  const full = triCount(src)
  for (const [lod, target] of Object.entries(TARGETS)) {
    const doc = cloneDocument(src)
    if (lod === 'lod2') {
      // far LOD: drop UV / normal seams so the scan can collapse to ~80 triangles (the game regenerates both)
      for (const m of doc.getRoot().listMeshes())
        for (const p of m.listPrimitives()) for (const a of ['TEXCOORD_0', 'NORMAL']) p.getAttribute(a)?.dispose()
      await doc.transform(weld())
    }
    await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio: Math.min(1, target / full), error: lod === 'lod2' ? 0.4 : 0.1, lockBorder: false }))
    if (lod !== 'lod0') for (const t of doc.getRoot().listTextures()) t.dispose()
    await doc.transform(prune(), dedup())
    const out = path.join(OUT, `${name}_${lod}.glb`)
    await io.write(out, doc)
    console.log(`${name} ${lod}: ${full} → ${Math.round(triCount(doc))} triangles, ${(fs.statSync(out).size / 1024).toFixed(0)} KB`)
  }
}
