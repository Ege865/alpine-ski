/** Loading screen, main menu (over the live cinematic scene) and pause menu. */
import { useEffect } from 'react'
import { useGame } from '../game/store'
import { CONTROL_LIST, input } from '../game/input'
import { audio } from '../audio/AudioEngine'
import { SettingsPanel } from './SettingsPanel'
import { LIFTS, PISTES, POIS } from '../world/layout'

export function LoadingScreen() {
  const phase = useGame((s) => s.phase)
  const p = useGame((s) => s.loadProgress)
  const label = useGame((s) => s.loadLabel)
  return (
    <div className={`loading ${phase !== 'loading' ? 'done' : ''}`}>
      <div className="loading-inner">
        <h1 className="brand">Alpenglühen</h1>
        <div className="brand-sub">Açık dünya kayak simülatörü</div>
        <div className="progress">
          <div style={{ width: `${Math.round(p * 100)}%` }} />
        </div>
        <div className="loading-label">{label}</div>
      </div>
    </div>
  )
}

function MenuButton({ children, onClick, primary }: { children: string; onClick: () => void; primary?: boolean }) {
  return (
    <button
      type="button"
      className={`menu-btn ${primary ? 'primary' : ''}`}
      onMouseEnter={() => audio.uiHover()}
      onClick={() => {
        audio.init()
        audio.uiClick()
        onClick()
      }}
    >
      {children}
    </button>
  )
}

function Controls({ onBack }: { onBack: () => void }) {
  return (
    <div className="menu-panel">
      <h2>Kontroller</h2>
      <table className="controls-table">
        <tbody>
          {CONTROL_LIST.map((c) => (
            <tr key={c.keys}>
              <td>
                {c.keys.split(' / ').map((k, i) => (
                  <span key={k}>
                    {i > 0 && ' / '}
                    <kbd>{k}</kbd>
                  </span>
                ))}
              </td>
              <td>{c.label}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h3>İpuçları</h3>
      <p>
        Dönüşlerde A/D’yi bırakmadan basılı tutmak kayakları kenara yatırır (carving); yüksek hızda keskin dönüşler kar püskürtür ve
        sürtünmeyi artırır. Düzlüklerde W ile batonlarla itin. Teleferik istasyonlarına yaklaşınca E ile yukarı, Q ile aşağı yönlü
        binebilirsiniz.
      </p>
      <button type="button" className="back-btn" onClick={onBack}>
        Geri dön
      </button>
    </div>
  )
}

function About({ onBack }: { onBack: () => void }) {
  return (
    <div className="menu-panel">
      <h2>Hakkında</h2>
      <p>
        <b>Alpenglühen</b>, tamamen prosedürel olarak oluşturulan 4 × 4 km’lik bir Alp kayak merkezidir: {PISTES.length} işaretli pist,{' '}
        {LIFTS.length} asansör hattı, bir köy, dağ restoranları ve {POIS.filter((p) => p.kind === 'hidden').length} gizli keşif noktası.
        Çevredeki 26 km’lik dağ silsilesi ufku tamamlar.
      </p>
      <p>
        React, Three.js ve React Three Fiber ile geliştirildi. Kayak fiziği eğim ivmesi, sürtünme, hava direnci, kenar tutuşu (carving),
        yan kayma, momentum, atlama/iniş ve çarpışmayı 120 Hz sabit adımla simüle eder. Tüm dokular, modeller ve sesler çalışma anında
        üretilir.
      </p>
      <button type="button" className="back-btn" onClick={onBack}>
        Geri dön
      </button>
    </div>
  )
}

export function MainMenu() {
  const screen = useGame((s) => s.menuScreen)
  const setScreen = useGame((s) => s.setMenuScreen)
  const setPhase = useGame((s) => s.setPhase)
  const newSession = useGame((s) => s.newSession)

  const play = () => {
    newSession()
    input.flush()
    setPhase('playing')
  }

  return (
    <div className="menu-root">
      <div className="menu-col">
        <h1 className="brand">Alpenglühen</h1>
        <div className="brand-sub">Açık dünya kayak simülatörü</div>
        <nav className="menu-list">
          <MenuButton primary onClick={play}>
            Oyna
          </MenuButton>
          <MenuButton onClick={() => setScreen('settings')}>Ayarlar</MenuButton>
          <MenuButton onClick={() => setScreen('controls')}>Kontroller</MenuButton>
          <MenuButton onClick={() => setScreen('about')}>Hakkında</MenuButton>
        </nav>
        <div className="menu-foot">
          W/A/S/D kayak · Space zıpla · Shift tuck · E teleferik
          <br />
          Kulaklık önerilir
        </div>
      </div>
      {screen === 'settings' && <SettingsPanel onBack={() => setScreen('main')} />}
      {screen === 'controls' && <Controls onBack={() => setScreen('main')} />}
      {screen === 'about' && <About onBack={() => setScreen('main')} />}
    </div>
  )
}

export function PauseMenu() {
  const screen = useGame((s) => s.pauseScreen)
  const setScreen = useGame((s) => s.setPauseScreen)
  const setPhase = useGame((s) => s.setPhase)
  const setMenuScreen = useGame((s) => s.setMenuScreen)

  useEffect(() => {
    audio.setPaused(true)
    return () => audio.setPaused(false)
  }, [])

  return (
    <div className="menu-root pause">
      <div className="menu-col">
        <h1 className="brand" style={{ fontSize: 30 }}>
          Duraklatıldı
        </h1>
        <div className="brand-sub">Alpenglühen</div>
        <nav className="menu-list">
          <MenuButton
            primary
            onClick={() => {
              input.flush()
              setPhase('playing')
            }}
          >
            Devam et
          </MenuButton>
          <MenuButton onClick={() => setScreen('settings')}>Ayarlar</MenuButton>
          <MenuButton onClick={() => setScreen('controls')}>Kontroller</MenuButton>
          <MenuButton
            onClick={() => {
              setMenuScreen('main')
              setPhase('menu')
            }}
          >
            Ana menüye dön
          </MenuButton>
        </nav>
      </div>
      {screen === 'settings' && <SettingsPanel onBack={() => setScreen('main')} />}
      {screen === 'controls' && <Controls onBack={() => setScreen('main')} />}
    </div>
  )
}
