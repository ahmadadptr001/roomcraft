import {
  ArrowDown,
  ArrowUp,
  ArrowRight,
  ArrowLeft,
  Check,
  Hand,
  RotateCw,
  Undo2,
  Minus,
  Plus,
  MousePointer2,
} from 'lucide-react'
import type { Studio } from './scene/studio'
import type { Item } from './domain'
import { IconButton } from './ui'

export function WalkControls({
  studio,
  selected,
  carrying,
}: {
  studio: Studio | null
  selected?: Item
  carrying: boolean
}) {
  return (
    <>
      <div className="aim" aria-hidden="true" />
      <div className="walk-pad" aria-label="Arah jalan">
        {(
          [
            ['w', 'Maju', ArrowUp],
            ['a', 'Kiri', ArrowLeft],
            ['s', 'Mundur', ArrowDown],
            ['d', 'Kanan', ArrowRight],
          ] as const
        ).map(([key, name, Icon]) => (
          <button
            key={key}
            aria-label={name}
            title={name}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId)
              studio?.step(key, true)
            }}
            onPointerUp={() => studio?.step(key, false)}
            onPointerCancel={() => studio?.step(key, false)}
            onLostPointerCapture={() => studio?.step(key, false)}
            onContextMenu={(e) => e.preventDefault()}
          >
            <Icon size={17} />
          </button>
        ))}
      </div>
      {carrying ? (
        <div className="walk-actions float" aria-label="Pindahkan furnitur">
          <IconButton label="Batalkan pemindahan (Esc)" icon={Undo2} action={() => studio?.cancelGrab()} />
          <IconButton label="Dekatkan" icon={Minus} action={() => studio?.reach(-0.18)} />
          <IconButton label="Jauhkan" icon={Plus} action={() => studio?.reach(0.18)} />
          <IconButton label="Putar barang (R)" icon={RotateCw} action={() => studio?.turnGrab()} />
          <button className="action" onClick={() => studio?.grab()}>
            <Check size={16} /> Letakkan <kbd>E</kbd>
          </button>
        </div>
      ) : selected && !selected.locked ? (
        <div className="walk-actions float">
          <button className="action" onClick={() => studio?.grab()}>
            <Hand size={16} /> Pindahkan <kbd>E</kbd>
          </button>
        </div>
      ) : (
        <div className="walk-guide">
          <span>
            <kbd>WASD</kbd> Jalan
          </span>
          <span>
            <MousePointer2 size={14} />
            Seret untuk melihat
          </span>
          <span>
            <kbd>E</kbd> Ambil
          </span>
        </div>
      )}
    </>
  )
}
