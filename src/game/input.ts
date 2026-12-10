/**
 * Keyboard + mouse input manager. Uses physical key codes (layout independent, works on Turkish Q/F).
 * Continuous actions are polled, one-shot actions are consumed.
 */

export type Action =
  | 'forward' | 'brake' | 'left' | 'right' | 'jump' | 'tuck'
  | 'camera' | 'reset' | 'pause' | 'interact' | 'fastForward' | 'map' | 'ghost'

const BINDINGS: Record<Action, string[]> = {
  forward: ['KeyW', 'ArrowUp'],
  brake: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  jump: ['Space'],
  tuck: ['ShiftLeft', 'ShiftRight'],
  camera: ['KeyC'],
  reset: ['KeyR'],
  pause: ['Escape', 'KeyP'],
  interact: ['KeyE', 'Enter'],
  fastForward: ['KeyF'],
  map: ['KeyM'],
  ghost: ['KeyG'],
}

class InputManager {
  private down = new Set<string>()
  private pressed = new Set<string>()
  mouseDX = 0
  mouseDY = 0
  dragging = false
  wheel = 0
  private attached = false

  attach() {
    if (this.attached) return
    this.attached = true
    window.addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault()
      if (!this.down.has(e.code)) this.pressed.add(e.code)
      this.down.add(e.code)
    })
    window.addEventListener('keyup', (e) => this.down.delete(e.code))
    window.addEventListener('blur', () => this.down.clear())
    window.addEventListener('mousedown', (e) => {
      if ((e.target as HTMLElement)?.tagName === 'CANVAS') this.dragging = true
    })
    window.addEventListener('mouseup', () => (this.dragging = false))
    window.addEventListener('mousemove', (e) => {
      if (this.dragging) {
        this.mouseDX += e.movementX
        this.mouseDY += e.movementY
      }
    })
    window.addEventListener('wheel', (e) => {
      if ((e.target as HTMLElement)?.tagName === 'CANVAS') this.wheel += Math.sign(e.deltaY)
    }, { passive: true })
  }

  isDown(a: Action): boolean {
    for (const k of BINDINGS[a]) if (this.down.has(k)) return true
    return false
  }

  /** true once per key press */
  consume(a: Action): boolean {
    let hit = false
    for (const k of BINDINGS[a]) {
      if (this.pressed.has(k)) {
        this.pressed.delete(k)
        hit = true
      }
    }
    return hit
  }

  takeMouse(): [number, number] {
    const r: [number, number] = [this.mouseDX, this.mouseDY]
    this.mouseDX = 0
    this.mouseDY = 0
    return r
  }

  takeWheel(): number {
    const w = this.wheel
    this.wheel = 0
    return w
  }

  /** forget edge-triggered presses (e.g. when leaving a menu) */
  flush() {
    this.pressed.clear()
  }
}

export const input = new InputManager()

export const CONTROL_LIST: { keys: string; label: string }[] = [
  { keys: 'W', label: 'Hızlan / öne eğil (düzlükte baton itişi)' },
  { keys: 'S', label: 'Fren (kar sabanı / yan kayma)' },
  { keys: 'A / D', label: 'Sola / sağa dönüş (kenar açısı)' },
  { keys: 'Space', label: 'Zıpla' },
  { keys: 'Shift', label: 'Aerodinamik (tuck) pozisyon' },
  { keys: 'E', label: 'Teleferiğe bin / sonraki istasyonda in' },
  { keys: 'F', label: 'Teleferik yolculuğunu hızlandır' },
  { keys: 'C', label: 'Kamera modu (3. şahıs / 1. şahıs)' },
  { keys: 'M', label: 'Büyük harita' },
  { keys: 'Fare sürükle / tekerlek', label: 'Kamerayı döndür / yakınlaştır' },
  { keys: 'R', label: 'Başlangıç noktasına dön' },
  { keys: 'ESC', label: 'Duraklat' },
]
