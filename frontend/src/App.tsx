import { useEffect, useState, useLayoutEffect, useRef, useCallback } from 'react'
import {
  Armchair,
  BetweenVerticalEnd,
  Box,
  ChevronDown,
  ChevronLeft,
  CircleHelp,
  CloudCheck,
  CloudOff,
  Download,
  FolderOpen,
  Layers3,
  LoaderCircle,
  Magnet,
  Maximize,
  Minus,
  MousePointer2,
  Orbit,
  Plus,
  Redo2,
  RotateCw,
  Ruler,
  Scan,
  ScanLine,
  SquareDashed,
  Undo2,
  X,
  TriangleAlert,
  Grid2x2,
} from 'lucide-react'
import {
  angle,
  bound,
  catalog,
  fmt,
  makeItem,
  models,
  place,
  uid,
  withRoom,
  type Kind,
  type Item,
  type Mode,
  type View,
} from './domain'
import { api, errorText, jobSummary } from './api'
import { useDesign } from './useDesign'
import { Studio } from './scene/studio'
import { Library, RoomPanel, Objects, Inspector, type Thumbs } from './Panels'
import { ExportDialog, Projects, Help } from './Dialogs'
import { PhotoWizard } from './PhotoWizard'
import { IconButton } from './ui'

const tabs = [
  ['catalog', 'Katalog', Armchair],
  ['room', 'Ruang', Box],
  ['objects', 'Objek', Layers3],
  ['projects', 'Proyek', FolderOpen],
] as const
type Panel = 'catalog' | 'room' | 'objects' | null
type Popup = 'projects' | 'photo' | 'help' | 'export' | null
const thumbs: Thumbs = Object.fromEntries(catalog.map((m) => [m.kind, '/catalog/' + m.kind + '.webp']))
const mobile = () => window.matchMedia('(max-width: 850px)').matches
export default function App() {
  const design = useDesign()
  const { doc, pid, status, change } = design
  const [panel, setPanel] = useState<Panel>(() => (mobile() ? null : 'catalog'))
  const [popup, open] = useState<Popup>(null)
  const [view, viewAs] = useState<View>('space')
  const [selected, setSelected] = useState<string | null>(null)
  const [mode, setMode] = useState<Mode>('select')
  const [snap, setSnap] = useState(true)
  const [walls, setWalls] = useState(true)
  const [dimensions, setDim] = useState(false)
  const [zoom, setZoom] = useState(100)
  const [notice, say] = useState('')
  const [hint, setHint] = useState('')
  const [failure, setFailure] = useState(false)
  const [task, setTask] = useState('')
  const ticket = useRef(0)
  const stage = useRef<Studio | null>(null)
  const mount = useRef<HTMLDivElement>(null)
  const live = useRef({ doc, pid, change })
  live.current = { doc, pid, change }
  const target = doc.items.find((i) => i.id === selected)
  const message = useCallback((s: string) => {
    clearTimeout(ticket.current)
    say(s)
    ticket.current = window.setTimeout(() => say(''), 4200)
  }, [])
  const choose = useCallback((id: string | null) => {
    setSelected(id)
    if (id) setMode('select')
    if (id && window.matchMedia('(max-width: 1050px)').matches) setPanel(null)
  }, [])
  const patch = useCallback((id: string, p: Partial<Item>) => {
    live.current.change((d) => ({
      ...d,
      items: d.items.map((i) => (i.id === id ? bound({ ...i, ...p }, d.room) : i)),
    }))
  }, [])
  function add(kind: Kind, where?: { x: number; z: number }) {
    if (!models[kind]) return
    if (doc.items.length >= 150) {
      message('Maksimal 150 objek per ruang.')
      return
    }
    const item = makeItem(kind, where)
    const positioned = where ? bound(item, doc.room) : place(item, doc)
    change((d) => ({ ...d, items: [...d.items, positioned] }))
    choose(item.id)
    message(item.name + ' ditambahkan')
  }
  function duplicate() {
    if (!target) return
    if (doc.items.length >= 150) {
      message('Maksimal 150 objek per ruang.')
      return
    }
    const item = place({ ...target, locked: false, id: uid(), x: target.x + 0.25, z: target.z + 0.25 }, doc)
    change((d) => ({ ...d, items: [...d.items, item] }))
    choose(item.id)
  }
  function remove() {
    if (!target || target.locked) return
    change((d) => ({ ...d, items: d.items.filter((i) => i.id !== target.id) }))
    choose(null)
    message(target.name + ' dihapus')
  }
  async function idol(id: string) {
    const item = doc.items.find((i) => i.id === id)
    if (!item?.image || task) return
    const origin = pid
    setTask('Menghubungkan ke Idol…')
    try {
      const { id: jid } = await api.generate(item.image, 262144)
      while (true) {
        const job = await api.job(jid)
        if (job.status === 'failed') throw new Error(job.error)
        if (job.status === 'ready') {
          if (live.current.pid === origin && live.current.doc.items.some((i) => i.id === id)) {
            patch(id, { splat: job.splat })
            message('Model Idol siap' + jobSummary(job))
          } else message('Buka proyek asal dan pilih buat model lagi untuk mengambil hasilnya.')
          break
        }
        setTask(
          job.status === 'queued' ? 'Menunggu antrean GPU…' : 'Membentuk ' + item.name + ' dengan Idol…',
        )
        await new Promise((r) => setTimeout(r, 1400))
      }
    } catch (e) {
      message(errorText(e))
    } finally {
      setTask('')
    }
  }
  useLayoutEffect(() => {
    if (!mount.current) return
    try {
      const studio = new Studio(mount.current, {
        select: choose,
        move: (id, x, z) => {
          choose(id)
          patch(id, { x, z })
        },
        zoom: setZoom,
        message,
        hover: setHint,
      })
      stage.current = studio
      return () => {
        studio.close()
        stage.current = null
      }
    } catch (e) {
      console.error(e)
      setFailure(true)
    }
  }, [choose, patch, message])
  useLayoutEffect(() => {
    stage.current?.update({ design: doc, mode, view, selected, snap, walls, dimensions })
  }, [doc, mode, view, selected, snap, walls, dimensions])
  useEffect(() => {
    choose(null)
    stage.current?.reset()
    setMode('select')
    viewAs('space')
  }, [pid, choose])
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        popup ||
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement ||
        e.target instanceof HTMLTextAreaElement
      )
        return
      const k = e.key.toLowerCase(),
        mod = e.ctrlKey || e.metaKey
      if (mod) {
        if (k === 's') {
          e.preventDefault()
          if (!pid) void design.retry()
          else
            void design
              .flush()
              .then(() => message('Proyek tersimpan'))
              .catch(() => {})
        }
        if (k === 'd' && target) {
          e.preventDefault()
          duplicate()
        }
        if (k === 'z') {
          e.preventDefault()
          if (e.shiftKey) design.redo()
          else design.undo()
        }
        if (k === 'y') {
          e.preventDefault()
          design.redo()
        }
        return
      }
      if (k === 'escape') {
        choose(null)
        setMode('select')
        stage.current?.clearMeasurement()
        if (mobile()) setPanel(null)
      }
      if (k === 'f') stage.current?.reset()
      if (k === 'r' && target && !target.locked) patch(target.id, { yaw: angle(target.yaw + 90) })
      if (k === 'v') setMode('select')
      if (k === 'm') {
        setMode('ruler')
        choose(null)
      }
      if (k === 'h') {
        setMode('orbit')
        choose(null)
      }
      if (k === 'delete' || k === 'backspace') remove()
      if (target && !target.locked && k.startsWith('arrow')) {
        e.preventDefault()
        const n = e.shiftKey ? 0.01 : 0.05
        patch(target.id, {
          x: target.x + Number(k === 'arrowright') * n - Number(k === 'arrowleft') * n,
          z: target.z + Number(k === 'arrowdown') * n - Number(k === 'arrowup') * n,
        })
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  const viewButton = (v: View) => {
    viewAs(v)
    choose(null)
  }
  const changeMode = (m: Mode) => {
    setMode(m)
    if (m !== 'select') choose(null)
  }
  const showPanel = (p: Panel) => {
    if (window.matchMedia('(max-width: 1050px)').matches) choose(null)
    setPanel(panel === p ? null : p)
  }
  const pending = status === 'loading' || status === 'saving'
  const failed = status === 'failed' || status === 'conflict'
  return (
    <div className="app" inert={status === 'loading'} aria-busy={status === 'loading'}>
      <header className="topbar">
        <a
          href="./"
          className="brand"
          aria-label="Roomcraft"
          onClick={(e) => {
            e.preventDefault()
            open('projects')
          }}
        >
          <img src="/roomcraft.svg" alt="" />
          <span>Roomcraft</span>
        </a>
        <span className="divider" />
        <button className="project-name" aria-label="Buka proyek" onClick={() => open('projects')}>
          <span>{doc.name}</span>
          <ChevronDown size={15} />
        </button>
        <button
          className={'save-state ' + (failed ? 'offline' : '')}
          title={failed ? design.error : 'Perubahan disimpan otomatis'}
          disabled={!failed}
          onClick={() => void design.retry()}
        >
          {failed ? (
            <CloudOff size={16} />
          ) : pending ? (
            <LoaderCircle className="spin" size={15} />
          ) : (
            <CloudCheck size={17} />
          )}
          <span>
            {failed
              ? status === 'conflict'
                ? 'Simpan salinan'
                : 'Coba simpan'
              : status === 'loading'
                ? 'Memuat'
                : pending
                  ? 'Menyimpan'
                  : 'Tersimpan'}
          </span>
        </button>
        <div className="spacer" />
        <div className="history">
          <IconButton
            label="Batalkan (Ctrl+Z)"
            icon={Undo2}
            action={design.undo}
            disabled={!design.canUndo}
          />
          <IconButton label="Ulangi (Ctrl+Y)" icon={Redo2} action={design.redo} disabled={!design.canRedo} />
        </div>
        <span className="divider" />
        <button
          className="outline export-btn"
          aria-label="Ekspor"
          onClick={() => open('export')}
          disabled={failure}
        >
          <Download size={16} />
          <span>Ekspor</span>
        </button>
        <button className="action photo-btn" onClick={() => open('photo')}>
          <ScanLine size={18} />
          <span>Foto ke 3D</span>
        </button>
      </header>
      <main>
        <nav className="rail" aria-label="Alat studio">
          {tabs.map(([id, label, Icon]) => (
            <button
              key={id}
              onClick={() => (id === 'projects' ? open('projects') : showPanel(id))}
              className={panel === id ? 'active' : ''}
              aria-pressed={panel === id}
            >
              <Icon size={21} />
              <span>{label}</span>
            </button>
          ))}
          <div className="spacer" />
          <button onClick={() => open('help')}>
            <CircleHelp size={21} />
            <span>Bantuan</span>
          </button>
        </nav>
        {panel && (
          <aside className={'sidebar ' + panel}>
            <button className="close-panel" aria-label="Tutup panel" onClick={() => setPanel(null)}>
              <ChevronLeft size={15} />
            </button>
            <button className="mobile-x" aria-label="Tutup panel" onClick={() => setPanel(null)}>
              <X size={19} />
            </button>
            {panel === 'catalog' && <Library thumbs={thumbs} add={add} />}
            {panel === 'room' && (
              <RoomPanel
                name={doc.name}
                rename={(name) => change((d) => ({ ...d, name }))}
                room={doc.room}
                update={(p) => change((d) => withRoom(d, { ...d.room, ...p }))}
              />
            )}
            {panel === 'objects' && (
              <Objects doc={doc} selected={selected} select={choose} thumbs={thumbs} patch={patch} />
            )}
          </aside>
        )}

        <div className={'studio ' + (target ? 'picked' : '') + (mode === 'ruler' ? ' ruler' : '')}>
          <div
            className="viewport"
            ref={mount}
            data-testid="studio-canvas"
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes('application/x-roomcraft')) {
                e.preventDefault()
                e.dataTransfer.dropEffect = 'copy'
              }
            }}
            onDrop={(e) => {
              e.preventDefault()
              add(
                e.dataTransfer.getData('application/x-roomcraft') as Kind,
                stage.current?.atPosition(e.clientX, e.clientY),
              )
            }}
          />
          {failure && (
            <div className="render-failed">
              <TriangleAlert />
              WebGL 2 belum tersedia. Aktifkan akselerasi grafis di browser dan muat ulang.
            </div>
          )}
          <div className="view-switch float">
            <button aria-pressed={view === 'space'} onClick={() => viewButton('space')}>
              <Box size={16} />
              3D
            </button>
            <button aria-pressed={view === 'plan'} onClick={() => viewButton('plan')}>
              <Grid2x2 size={15} />
              2D
            </button>
          </div>
          <div className="view-options float">
            <IconButton
              label="Tampilkan dinding"
              icon={BetweenVerticalEnd}
              action={() => setWalls(!walls)}
              active={walls && view === 'space'}
              disabled={view === 'plan'}
            />
            <IconButton
              label="Tampilkan dimensi"
              icon={SquareDashed}
              action={() => setDim(!dimensions)}
              active={dimensions}
            />
            <IconButton label="Kisi magnet 5 cm" icon={Magnet} action={() => setSnap(!snap)} active={snap} />
          </div>
          {mode === 'ruler' && (
            <div className="ruler-note">
              <Ruler size={15} /> Pilih dua titik di lantai{' '}
              <button onClick={() => changeMode('select')}>
                <X size={14} />
              </button>
            </div>
          )}
          {target && (
            <Inspector
              item={target}
              thumbs={thumbs}
              doc={doc}
              close={() => choose(null)}
              patch={(p) => patch(target.id, p)}
              duplicate={duplicate}
              remove={remove}
              onIdol={idol}
            />
          )}
          <div className="room-label">
            <Scan size={15} />
            <span>
              {fmt(doc.room.width)} × {fmt(doc.room.depth)} m
            </span>
            <i />
            {fmt(doc.room.width * doc.room.depth)} m²
          </div>
          <div className="tools float">
            <IconButton
              icon={MousePointer2}
              label="Pilih dan geser (V)"
              action={() => changeMode('select')}
              active={mode === 'select'}
            />
            <IconButton
              icon={Orbit}
              label="Kamera (H)"
              action={() => changeMode('orbit')}
              active={mode === 'orbit'}
            />
            <IconButton
              icon={Ruler}
              label="Ukur jarak (M)"
              action={() => changeMode('ruler')}
              active={mode === 'ruler'}
            />
            <span className="divider" />
            <IconButton
              icon={RotateCw}
              label="Putar tampilan 90°"
              action={() => stage.current?.rotate()}
              disabled={view === 'plan'}
            />
          </div>
          <div className="zoom float">
            <IconButton icon={Minus} label="Perkecil" action={() => stage.current?.zoom(1 / 1.14)} />
            <button className="percentage" title="Reset zoom" onClick={() => stage.current?.zoom(100 / zoom)}>
              {zoom}%
            </button>
            <IconButton icon={Plus} label="Perbesar" action={() => stage.current?.zoom(1.14)} />
            <span className="divider" />
            <IconButton icon={Maximize} label="Pas ke layar (F)" action={() => stage.current?.reset()} />
          </div>
          {(notice || hint || task || failed) && (
            <div role="status" className={'toast ' + (failed ? 'failed' : '')}>
              {task && !hint && !notice && <LoaderCircle size={16} className="spin" />}
              {hint || notice || task || design.error}
              {failed && (
                <button onClick={() => void design.retry()}>
                  {status === 'conflict' ? 'Simpan salinan' : 'Coba lagi'}
                </button>
              )}
            </div>
          )}
        </div>
      </main>
      {popup === 'projects' && (
        <Projects
          close={() => open(null)}
          current={pid}
          doc={doc}
          flush={design.flush}
          select={design.selectProject}
          create={design.create}
          photo={() => open('photo')}
        />
      )}
      {popup === 'export' && (
        <ExportDialog close={() => open(null)} doc={doc} image={() => stage.current?.exportImage() ?? ''} />
      )}
      {popup === 'help' && <Help close={() => open(null)} />}
      {popup === 'photo' && (
        <PhotoWizard
          close={() => open(null)}
          create={async (d) => {
            await design.create(d)
            open(null)
            setPanel(mobile() ? null : 'objects')
            message('Ruangan baru tersimpan')
          }}
        />
      )}
    </div>
  )
}
