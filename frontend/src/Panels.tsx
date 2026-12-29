import { useState, useRef, useEffect } from 'react'
import {
  ChevronRight,
  Plus,
  Search,
  X,
  Lock,
  LockOpen,
  Box,
  Copy,
  RotateCw,
  Trash2,
  TriangleAlert,
  Undo2,
  Check,
  SlidersHorizontal,
} from 'lucide-react'
import { angle, catalog, fmt, cm, issues, type Design, type Room, type Item, type Kind } from './domain'
import { Editable, IconButton, NumberField, Palette, Select, Toggle } from './ui'
import { api, asset } from './api'

export type Thumbs = Partial<Record<Kind, string>>
const itemColors = ['#eee4d4', '#ceb190', '#a77552', '#849889', '#566976', '#373b37']
const floorColors = ['#d3ae84', '#e2caa1', '#b28c68', '#986748', '#c0b6a4', '#ece6db']
const wallColors = ['#ede9df', '#f8f7f3', '#d6d9c6', '#aec1b0', '#c8d7df', '#e6c9b9']
const categories = ['Semua', 'Tidur', 'Duduk', 'Meja', 'Penyimpanan', 'Dekorasi']

export function Library({ thumbs, add }: { thumbs: Thumbs; add: (k: Kind) => void }) {
  const [q, search] = useState(''),
    [filter, choose] = useState('Semua')
  const tabs = useRef<HTMLDivElement>(null)
  const [order, setOrder] = useState('default'),
    [sort, setSort] = useState(false)
  const list = catalog.filter(
    (m) =>
      (filter === 'Semua' || filter === m.category) &&
      (m.name + ' ' + m.category + ' ' + m.kind).toLowerCase().includes(q.trim().toLowerCase()),
  )
  if (order === 'alpha') list.sort((a, b) => a.name.localeCompare(b.name))
  if (order === 'width') list.sort((a, b) => a.w - b.w)
  useEffect(() => {
    const focus = (e: KeyboardEvent) => {
      if (
        e.key === '/' &&
        !(e.target instanceof HTMLInputElement) &&
        !document.querySelector('dialog[open]')
      ) {
        e.preventDefault()
        document.querySelector<HTMLInputElement>('#search')?.focus()
      }
    }
    window.addEventListener('keydown', focus)
    return () => window.removeEventListener('keydown', focus)
  }, [])
  return (
    <div className="library">
      <div className="panel-head">
        <h2>Katalog furnitur</h2>
        <IconButton
          icon={SlidersHorizontal}
          label="Urutkan furnitur"
          active={sort || order !== 'default'}
          action={() => setSort(!sort)}
        />
      </div>
      {sort && (
        <div className="sort-box">
          <Select
            label="Urutan"
            value={order}
            choices={[
              ['default', 'Rekomendasi'],
              ['alpha', 'Nama A–Z'],
              ['width', 'Terkecil dahulu'],
            ]}
            update={(n) => {
              setOrder(n)
              setSort(false)
            }}
          />
        </div>
      )}
      <div className="search">
        <Search size={17} />
        <input
          id="search"
          type="search"
          placeholder="Cari furnitur..."
          value={q}
          aria-label="Cari furnitur"
          onChange={(e) => search(e.target.value)}
        />
        {q ? (
          <button aria-label="Bersihkan pencarian" onClick={() => search('')}>
            <X size={15} />
          </button>
        ) : (
          <kbd>/</kbd>
        )}
      </div>
      <div className="category-row">
        <div className="chips" ref={tabs}>
          {categories.map((f) => (
            <button
              key={f}
              className={filter === f ? 'selected' : ''}
              onClick={(e) => {
                choose(f)
                e.currentTarget.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'smooth' })
              }}
            >
              {f}
            </button>
          ))}
        </div>
        <button
          className="more-cat"
          aria-label="Geser kategori"
          onClick={() => {
            const t = tabs.current!
            t.scrollTo({
              left:
                t.scrollLeft + t.clientWidth >= t.scrollWidth - 5 ? 0 : t.scrollLeft + t.clientWidth * 0.75,
              behavior: 'smooth',
            })
          }}
        >
          <ChevronRight size={15} />
        </button>
      </div>
      <div className="catalog-scroll">
        {list.length === 0 ? (
          <div className="nothing">
            <Search />
            <h3>Tidak ada hasil</h3>
            <button
              className="link"
              onClick={() => {
                search('')
                choose('Semua')
              }}
            >
              Atur ulang pencarian
            </button>
          </div>
        ) : (
          <div className="catalog-grid">
            {list.map((m) => (
              <button
                key={m.kind}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData('application/x-roomcraft', m.kind)
                  e.dataTransfer.effectAllowed = 'copy'
                }}
                onClick={() => add(m.kind)}
                className="catalog-item"
                title={'Tambahkan ' + m.name}
                aria-label={'Tambahkan ' + m.name}
              >
                <div className="model-preview">
                  {thumbs[m.kind] ? (
                    <img draggable={false} src={thumbs[m.kind]} alt="" />
                  ) : (
                    <Box size={23} className="placeholder" />
                  )}
                  <i>
                    <Plus size={14} />
                  </i>
                </div>
                <strong>{m.name}</strong>
                <span>
                  {cm(m.w)} × {cm(m.d)} cm
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
export function RoomPanel({
  room: r,
  update,
  name,
  rename,
}: {
  room: Room
  update: (patch: Partial<Room>) => void
  name: string
  rename: (v: string) => void
}) {
  return (
    <div className="pad-panel">
      <div className="panel-head">
        <h2>Pengaturan ruang</h2>
      </div>
      <section>
        <label className="field">
          Nama proyek
          <Editable label="Nama proyek" value={name} save={rename} />
        </label>
      </section>
      <section>
        <h4>Ukuran ruangan</h4>
        <div className="numbers">
          <NumberField
            label="Lebar"
            min={2}
            max={20}
            unit="m"
            step={0.01}
            value={r.width}
            onChange={(width) => update({ width })}
          />
          <NumberField
            label="Panjang"
            min={2}
            max={20}
            unit="m"
            step={0.01}
            value={r.depth}
            onChange={(depth) => update({ depth })}
          />
          <NumberField
            label="Tinggi"
            min={2}
            max={6}
            unit="m"
            step={0.01}
            value={r.height}
            onChange={(height) => update({ height })}
          />
        </div>
        <div className="surface-area">
          Luas lantai <strong>{fmt(r.width * r.depth)} m²</strong>
        </div>
      </section>
      <section>
        <h4>Warna dinding</h4>
        <Palette value={r.wall} onChange={(wall) => update({ wall })} colors={wallColors} />
      </section>
      <section>
        <h4>Lantai</h4>
        <Select
          value={r.flooring}
          label="Jenis lantai"
          update={(v) => update({ flooring: v as Room['flooring'] })}
          choices={[
            ['wood', 'Parket kayu'],
            ['tile', 'Ubin'],
            ['plain', 'Polos'],
          ]}
        />
        <Palette value={r.floor} onChange={(floor) => update({ floor })} colors={floorColors} />
      </section>
      <section>
        <h4>Elemen ruang</h4>
        <Toggle label="Jendela & tirai" value={r.window} update={(window) => update({ window })} />
        <Toggle label="Pintu" value={r.door} update={(door) => update({ door })} />
        <Toggle label="Hiasan dinding" value={r.decor} update={(decor) => update({ decor })} />
        {r.window && r.depth < 2.6 && (
          <p className="hint">Jendela tampil pada ruangan sepanjang 2,6 m atau lebih.</p>
        )}
      </section>
    </div>
  )
}
export function Objects({
  doc,
  selected,
  thumbs,
  select,
  patch,
}: {
  doc: Design
  selected: string | null
  thumbs: Thumbs
  select: (id: string) => void
  patch: (id: string, p: Partial<Item>) => void
}) {
  return (
    <div className="pad-panel">
      <div className="panel-head">
        <h2>Objek ruangan</h2>
        <span className="count">{doc.items.length}</span>
      </div>
      {doc.items.length === 0 && (
        <p className="hint">Pilih furnitur dari katalog atau tambahkan dari foto.</p>
      )}
      {doc.items.map((i, index) => (
        <div key={i.id} className={'object-row ' + (i.id === selected ? 'chosen' : '')}>
          <button onClick={() => select(i.id)}>
            <img src={i.image ? asset(i.image) : thumbs[i.kind]} alt="" />
            <span>
              <b>{i.name}</b>
              <small>
                {cm(i.w)} × {cm(i.d)} cm
              </small>
            </span>
          </button>
          <IconButton
            action={() => patch(i.id, { locked: !i.locked })}
            icon={i.locked ? Lock : LockOpen}
            label={(i.locked ? 'Buka kunci ' : 'Kunci ') + i.name + ' ' + index}
          />
        </div>
      ))}
    </div>
  )
}
interface InspectorProps {
  item: Item
  doc: Design
  thumbs: Thumbs
  close: () => void
  duplicate: () => void
  remove: () => void
  patch: (data: Partial<Item>) => void
  onIdol: (id: string) => void
}
export function Inspector({ item: i, doc, thumbs, close, duplicate, remove, patch, onIdol }: InspectorProps) {
  const trouble = issues(i, doc)
  const reset = catalog.find((m) => m.kind === i.kind)!
  const [advanced, show] = useState(false)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    setReady(false)
    if (!i.image || i.splat) return
    let current = true
    void api
      .status()
      .then((s) => {
        if (current) setReady(s.idol)
      })
      .catch(() => {})
    return () => {
      current = false
    }
  }, [i.image, i.splat])
  function resize(key: 'w' | 'h' | 'd', size: number) {
    if (i.splat) {
      const scale = size / i[key]
      const dims = { w: i.w * scale, h: i.h * scale, d: i.d * scale }
      if (Object.values(dims).every((v) => v >= 0.05 && v <= 30)) patch(dims)
    } else patch({ [key]: size })
  }
  return (
    <aside className="inspector" aria-label="Properti furnitur">
      <div className="inspector-head">
        <img src={i.image ? asset(i.image) : thumbs[i.kind]} alt="" />
        <div>
          <Editable label="Nama furnitur" value={i.name} save={(name) => patch({ name })} />
          <small>{i.splat ? 'Model Idol' : i.image ? 'Foto · model katalog' : 'Model katalog'}</small>
        </div>
        <IconButton label="Tutup properti" icon={X} action={close} />
      </div>
      {trouble && (
        <div className="warn">
          <TriangleAlert size={15} />
          {trouble}
        </div>
      )}
      <div className="editbar">
        <IconButton
          label="Putar 90° (R)"
          icon={RotateCw}
          action={() => patch({ yaw: angle(i.yaw + 90) })}
          disabled={i.locked}
        />
        <IconButton label="Duplikat (Ctrl+D)" icon={Copy} action={duplicate} />
        <IconButton
          label={i.locked ? 'Buka kunci' : 'Kunci'}
          icon={i.locked ? Lock : LockOpen}
          active={i.locked}
          action={() => patch({ locked: !i.locked })}
        />
        <IconButton label="Hapus objek (Del)" icon={Trash2} action={remove} disabled={i.locked} danger />
      </div>
      {!i.locked && (
        <>
          <section>
            <h4>
              Ukuran{' '}
              <button
                className="link"
                title="Kembalikan ukuran katalog"
                onClick={() => patch({ w: reset.w, d: reset.d, h: reset.h })}
              >
                <Undo2 size={13} /> Reset
              </button>
            </h4>
            <div className="numbers">
              <NumberField
                label="Lebar"
                min={5}
                max={2000}
                value={cm(i.w)}
                onChange={(v) => resize('w', v / 100)}
              />
              <NumberField
                label="Panjang"
                min={5}
                max={2000}
                value={cm(i.d)}
                onChange={(v) => resize('d', v / 100)}
              />
              <NumberField
                label="Tinggi"
                min={5}
                max={600}
                value={cm(i.h)}
                onChange={(v) => resize('h', v / 100)}
              />
            </div>
            {i.splat && <p className="hint">Ukuran model Idol berubah proporsional.</p>}
          </section>
          {!i.splat && (
            <section>
              <h4>Warna</h4>
              <Palette value={i.color} onChange={(color) => patch({ color })} colors={itemColors} />
            </section>
          )}
          <section>
            <button className="disclosure" aria-expanded={advanced} onClick={() => show(!advanced)}>
              Posisi & rotasi
              <ChevronRight size={15} />
            </button>
            {advanced && (
              <div className="numbers">
                <NumberField
                  label="Sumbu X"
                  min={0}
                  max={cm(doc.room.width)}
                  value={cm(i.x + doc.room.width / 2)}
                  onChange={(n) => patch({ x: n / 100 - doc.room.width / 2 })}
                />
                <NumberField
                  label="Sumbu Z"
                  min={0}
                  max={cm(doc.room.depth)}
                  value={cm(i.z + doc.room.depth / 2)}
                  onChange={(n) => patch({ z: n / 100 - doc.room.depth / 2 })}
                />
                <NumberField
                  label="Sudut"
                  min={0}
                  max={360}
                  value={Math.round(i.yaw)}
                  unit="°"
                  onChange={(yaw) => patch({ yaw })}
                />
              </div>
            )}
          </section>
        </>
      )}
      {i.image && !i.splat && ready && (
        <button className="action full" onClick={() => onIdol(i.id)}>
          <Box size={15} />
          Kirim ke GPU Idol
        </button>
      )}
      {i.image && !i.splat && !ready && (
        <p className="hint">Potongan foto tersimpan. Model baru bisa dibuat saat server Idol tersambung.</p>
      )}
      {i.splat && (
        <button className="outline full" onClick={() => patch({ splat: undefined })}>
          <Box size={15} />
          Pakai model katalog
        </button>
      )}
      {i.locked && (
        <p className="hint lock-note">
          <Check size={14} /> Posisi dan ukuran terkunci.
        </p>
      )}
    </aside>
  )
}
