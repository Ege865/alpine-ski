import type { WorldData } from './worldgen'
import { World, setWorld } from './World'

/** Generates the world in a Web Worker (keeps the loading screen responsive). */
export function loadWorld(onProgress: (p: number, label: string) => void): Promise<World> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./worldgen.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (e: MessageEvent) => {
      if (e.data.type === 'progress') onProgress(e.data.p, e.data.label)
      else if (e.data.type === 'done') {
        const w = new World(e.data.data as WorldData)
        setWorld(w)
        worker.terminate()
        resolve(w)
      }
    }
    worker.onerror = (e) => reject(e)
    worker.postMessage('go')
  })
}
