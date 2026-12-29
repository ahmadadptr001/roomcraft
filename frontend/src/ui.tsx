import { useState, useEffect, useRef, type ReactNode } from 'react'
import { X, Check, ChevronDown, type LucideIcon } from 'lucide-react'
export function IconButton({
  icon: Icon,
  label,
  action,
  active,
  disabled,
  danger,
  children,
  extra = '',
}: {
  icon: LucideIcon
  label: string
  action: () => void
  active?: boolean
  disabled?: boolean
  danger?: boolean
  children?: ReactNode
  extra?: string
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={action}
      className={['icon-btn', active ? 'active' : '', danger ? 'danger' : '', extra].join(' ')}
    >
      <Icon size={18} />
      {children}
    </button>
  )
}
export function NumberField({
  label,
  value,
  min,
  max,
  unit = 'cm',
  onChange,
  step = 1,
  disabled = false,
}: {
  label: string
  value: number
  min: number
  max: number
  unit?: string
  step?: number
  onChange: (n: number) => void
  disabled?: boolean
}) {
  const [draft, setDraft] = useState(String(value))
  useEffect(() => setDraft(String(value)), [value])
  function commit() {
    const n = Number(draft.replace(',', '.'))
    if (!Number.isFinite(n) || !draft.trim()) {
      setDraft(String(value))
      return
    }
    const x = Math.min(max, Math.max(min, Number((Math.round(n / step) * step).toFixed(3))))
    if (value !== x) onChange(x)
    setDraft(String(x))
  }
  return (
    <label className="number-field">
      <span>{label}</span>
      <div>
        <input
          aria-label={label}
          type="text"
          inputMode="decimal"
          disabled={disabled}
          value={draft}
          onChange={(e) => setDraft(e.currentTarget.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
            if (e.key === 'Escape') {
              setDraft(String(value))
              e.stopPropagation()
            }
          }}
        />
        {unit}
      </div>
    </label>
  )
}
export function Editable({
  value,
  label,
  save,
  max = 55,
}: {
  value: string
  label: string
  save: (v: string) => void
  max?: number
}) {
  const [draft, set] = useState(value)
  useEffect(() => set(value), [value])
  return (
    <input
      className="text-field"
      aria-label={label}
      value={draft}
      maxLength={max}
      onChange={(e) => set(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
        if (e.key === 'Escape') {
          set(value)
          e.stopPropagation()
        }
      }}
      onBlur={() => {
        const text = draft.trim() || value
        set(text)
        if (text !== value) save(text)
      }}
    />
  )
}
export function Toggle({
  value,
  update,
  label,
}: {
  value: boolean
  update: (n: boolean) => void
  label: string
}) {
  return (
    <button
      type="button"
      className="toggle-line"
      aria-label={label}
      role="switch"
      aria-checked={value}
      onClick={() => update(!value)}
    >
      {label}
      <span className={'switch ' + (value ? 'on' : '')} />
    </button>
  )
}
export function Palette({
  value,
  onChange,
  colors,
}: {
  value: string
  onChange: (col: string) => void
  colors: string[]
}) {
  return (
    <div className="palette">
      {colors.map((c) => (
        <button
          key={c}
          className={'swatch ' + (value === c ? 'chosen' : '')}
          style={{ background: c }}
          title={c}
          onClick={() => onChange(c)}
          aria-label={'Warna ' + c}
        >
          {value === c && <Check size={14} />}
        </button>
      ))}
      <label className="custom-color" title="Pilih warna sendiri">
        <input
          type="color"
          aria-label="Pilih warna sendiri"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      </label>
    </div>
  )
}
export function Modal({
  title,
  children,
  close,
  wide = false,
}: {
  title: string
  children: ReactNode
  close: () => void
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={wide ? 'wide' : ''}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) {
          const r = ref.current.getBoundingClientRect()
          if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close()
        }
      }}
    >
      <div className="modal-head">
        <h2>{title}</h2>
        <IconButton label="Tutup dialog" icon={X} action={close} />
      </div>
      {children}
    </dialog>
  )
}
export function Select({
  value,
  choices,
  label,
  update,
}: {
  value: string
  choices: [string, string][]
  label: string
  update: (v: string) => void
}) {
  return (
    <div className="select">
      <select aria-label={label} value={value} onChange={(e) => update(e.currentTarget.value)}>
        {choices.map(([k, v]) => (
          <option key={k} value={k}>
            {v}
          </option>
        ))}
      </select>
      <ChevronDown size={16} />
    </div>
  )
}
