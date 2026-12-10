/// <reference lib="webworker" />
import { generateWorld } from './worldgen'

self.onmessage = () => {
  const data = generateWorld((p, label) => self.postMessage({ type: 'progress', p, label }))
  self.postMessage({ type: 'done', data }, [
    data.heights.buffer, data.surface.buffer, data.pisteId.buffer, data.trees.buffer, data.rocks.buffer, data.far.buffer,
  ] as Transferable[])
}
