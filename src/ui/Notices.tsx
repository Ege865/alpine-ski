import { useGame } from '../game/store'

export function Notices() {
  const notices = useGame((s) => s.notices)
  return (
    <div className="notices">
      {notices.map((n) => (
        <div key={n.id} className={`notice ${n.kind}`}>
          <div className="t">{n.title}</div>
          <div className="d">{n.text}</div>
        </div>
      ))}
    </div>
  )
}
