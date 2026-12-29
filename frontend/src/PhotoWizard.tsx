import { useEffect, useRef, useState, type PointerEvent } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Box,
  ChevronRight,
  CloudUpload,
  Images,
  Layers,
  LoaderCircle,
  ScanLine,
  Sparkles,
  Trash2,
  X,
  MousePointerClick,
  ShieldCheck,
} from 'lucide-react'
import {
  api,
  asset,
  errorText,
  type Box as Bounds,
  type Detection,
  type Photo,
  type DepthReply,
  type Point,
} from './api'
import { catalog, clamp, models, uid, type Kind, type Status, type Design } from './domain'
import { Modal, NumberField, Select } from './ui'

import { fromDetections, sampleMarkers, type Choice } from './photoLayout'
type Draft = { photo: string; x: number; y: number; box?: Bounds }
const kinds = catalog.map((c) => [c.kind, c.name] as [string, string])
function rect(b: Bounds) {
  return {
    left: b[0] * 100 + '%',
    top: b[1] * 100 + '%',
    width: (b[2] - b[0]) * 100 + '%',
    height: (b[3] - b[1]) * 100 + '%',
  }
}
function at(e: PointerEvent) {
  const r = e.currentTarget.getBoundingClientRect()
  return { x: clamp((e.clientX - r.left) / r.width, 0, 1), y: clamp((e.clientY - r.top) / r.height, 0, 1) }
}
const order = (a: number, b: number) => [Math.min(a, b), Math.max(a, b)]
const cutData = (obj: Choice) => (obj.points?.length ? undefined : obj.box)

export function PhotoWizard({ close, create }: { close: () => void; create: (d: Design) => Promise<void> }) {
  const [status, setStatus] = useState<Status>()
  const [phase, setPhase] = useState<'add' | 'objects'>('add')
  const [consent, agree] = useState(false)
  const [photos, setPhotos] = useState<Photo[]>([])
  const [sampleId, setSampleId] = useState('')
  const onlySample = !!sampleId && photos.length === 1 && photos[0].id === sampleId
  const [active, focus] = useState('')
  const [name, rename] = useState('Kamar dari foto')
  const [width, changeWidth] = useState(4),
    [depth, changeDepth] = useState(3.5)
  const [objects, assign] = useState<Choice[]>([])
  const [draft, sketch] = useState<Draft>()
  const [selected, pick] = useState('')
  const [kind, type] = useState<Kind>('bed')
  const [busy, loading] = useState(''),
    [err, error] = useState('')
  const [drag, setDrag] = useState(false)
  const [projection, project] = useState<DepthReply>()
  const [showDepth, toggleMap] = useState(false)
  const [useIdol, idol] = useState(false)
  const [useDepth, enableDepth] = useState(true)
  const [tweak, refine] = useState<'new' | 'add' | 'remove'>('new')
  const files = useRef<HTMLInputElement>(null)
  const cleanup = useRef(new Set<string>())
  const image = photos.find((p) => p.id === active)
  const selectedObject = objects.find((o) => o.id === selected)
  const depthMap = projection?.views.find((o) => o.photo === active)?.map
  const [dismiss, setDismiss] = useState(false)
  const dialogClose = () => {
    if (busy) return
    if (photos.length && !dismiss) {
      setDismiss(true)
      return
    }
    close()
  }
  useEffect(() => {
    void api
      .status()
      .then(setStatus)
      .catch((e) => error(errorText(e)))
    return () => {
      for (const id of cleanup.current) void api.drop(id)
    }
  }, [])
  function select(id: string) {
    pick(id)
    refine('new')
    const o = objects.find((o) => o.id === id)
    if (o) {
      focus(o.photo)
      type(o.kind)
    }
  }
  function update(id: string, patch: Partial<Choice>) {
    assign((all) => all.map((o) => (o.id === id ? { ...o, ...patch } : o)))
  }
  function resetProjection() {
    if (projection) {
      project(undefined)
      toggleMap(false)
    }
  }
  function removePhoto(id: string) {
    const left = photos.filter((p) => p.id !== id)
    setPhotos(left)
    assign(objects.filter((o) => o.photo !== id))
    if (active === id) focus(left[0]?.id || '')
    void api.drop(id)
    cleanup.current.delete(id)
    resetProjection()
  }
  async function upload(input: File[], fromSample = false) {
    if (!input.length || busy) return
    error('')
    if (input.length + photos.length > 8) {
      error('Pilih maksimal 8 foto untuk satu ruangan.')
      return
    }
    try {
      loading('Menyiapkan foto…')
      for (const file of input) {
        if (file.size > 12 * 1024 * 1024) throw new Error('Ukuran maksimal 12 MB per foto.')
        const data = await api.upload(file)
        if (fromSample) setSampleId(data.id)
        agree(false)
        cleanup.current.add(data.id)
        setPhotos((arr) => [...arr, data])
        focus(data.id)
      }
      resetProjection()
    } catch (e) {
      error(errorText(e))
    } finally {
      loading('')
      if (files.current) files.current.value = ''
    }
  }
  async function sample() {
    try {
      loading('Membuka foto contoh…')
      const r = await fetch('/contoh-kamar.webp')
      if (!r.ok) throw new Error('Foto contoh belum dimuat.')
      await upload([new File([await r.blob()], 'contoh-kamar.webp', { type: 'image/webp' })], true)
    } catch (e) {
      error(errorText(e))
      loading('')
    }
  }
  async function analyze(demo = false) {
    if (!photos.length || (demo ? !onlySample : !consent)) return
    error('')
    loading(demo ? 'Menyiapkan penanda contoh…' : 'Gemini sedang mencari furnitur pada semua foto…')
    try {
      const items: Detection[] = demo
        ? sampleMarkers(sampleId)
        : (
            await api.analyze(
              photos.map((p) => p.id),
              width,
              depth,
              consent,
            )
          ).items
      const found: Choice[] = items.map((i) => ({ ...i, id: uid() }))
      if (!found.length)
        throw new Error('Belum ada furnitur terdeteksi. Pilih Tandai sendiri untuk melanjutkan.')
      assign(found)
      focus(found[0].photo)
      pick(found[0].id)
      type(found[0].kind)
      refine('new')
      resetProjection()
      setPhase('objects')
      if (status?.sam) {
        // Keep one photo's embeddings hot while segmenting all its detections.
        const ordered = [...found].sort((a, b) => a.photo.localeCompare(b.photo))
        let failures = 0
        for (const [n, object] of ordered.entries()) {
          loading('SAM memisahkan ' + object.name + ' (' + (n + 1) + '/' + ordered.length + ')')
          try {
            const cut = await api.segment(object.photo, object.box)
            update(object.id, { ...cut, color: object.color || cut.color })
          } catch {
            failures++
          }
        }
        if (failures)
          error(failures + ' objek belum terpotong. Koreksi dengan + Area atau hapus dan tandai ulang.')
      }
    } catch (e) {
      error(errorText(e))
    } finally {
      loading('')
    }
  }
  const start = (e: PointerEvent) => {
    if (busy || !active || e.button !== 0 || showDepth) return
    e.currentTarget.setPointerCapture(e.pointerId)
    sketch({ photo: active, ...at(e) })
  }
  const move = (e: PointerEvent) => {
    if (!draft || tweak !== 'new') return
    const { x, y } = at(e)
    const [x1, x2] = order(x, draft.x),
      [y1, y2] = order(y, draft.y)
    sketch({ ...draft, box: [x1, y1, x2, y2] })
  }
  const finish = async (e: PointerEvent) => {
    if (!draft || busy) return
    sketch(undefined)
    error('')
    const p = at(e)
    const box =
      draft.box && draft.box[2] - draft.box[0] > 0.012 && draft.box[3] - draft.box[1] > 0.012
        ? draft.box
        : undefined
    if (objects.length >= 30 && tweak === 'new') {
      error('Maksimal 30 potongan per impor.')
      return
    }
    if (!status?.sam && !box) {
      error('Buat kotak dengan menyeret kursor di sekeliling objek.')
      return
    }
    try {
      if (tweak !== 'new' && selectedObject) {
        const pts: Point[] = [...(selectedObject.points ?? []), [p.x, p.y, tweak === 'add' ? 1 : 0]]
        // The current bounding rectangle provides the positive prompt for a correction.
        loading('Memperbaiki potongan…')
        const cut = await api.segment(active, selectedObject.box, pts)
        update(selectedObject.id, { ...cut, points: undefined, splat: undefined })
        resetProjection()
        return
      }
      const points: Point[] = box ? [] : [[p.x, p.y, 1]]
      let res: { box: Bounds; mask?: string; color?: string }
      if (status?.sam) {
        loading('SAM sedang memisahkan objek…')
        res = await api.segment(active, box, points)
      } else if (box) res = { box }
      else return
      const id = uid()
      const obj: Choice = {
        id,
        photo: active,
        kind,
        name: models[kind].name,
        box: res.box,
        mask: res.mask,
        color: res.color,
        points,
      }
      assign((prev) => [...prev, obj])
      pick(id)
      resetProjection()
    } catch (e) {
      error(errorText(e))
    } finally {
      loading('')
    }
  }
  async function estimateDepth(choices: Choice[]) {
    loading('Depth Anything 3 sedang menghitung jarak relatif…')
    error('')
    const result = await api.depth(
      photos.map((p) => p.id),
      choices.map(({ id, photo, box, position, dimensions }) => ({
        id,
        photo,
        box,
        position,
        object_depth: dimensions?.[2],
      })),
      depth,
    )
    for (const view of result.views) cleanup.current.add(view.map)
    project(result)
    return result
  }
  async function runDepth() {
    if (projection) {
      toggleMap(!showDepth)
      return
    }
    try {
      await estimateDepth(objects)
      toggleMap(true)
    } catch (e) {
      error(errorText(e))
    } finally {
      loading('')
    }
  }
  async function build() {
    if (!objects.length || busy) return
    error('')
    loading('Menyiapkan studio…')
    const all = [...objects]
    try {
      for (let n = 0; n < all.length; n++) {
        let o = all[n]
        if (!o.mask && status?.sam) {
          loading('Memotong ' + o.name + ' (' + (n + 1) + '/' + all.length + ')')
          const cut = await api.segment(o.photo, cutData(o), o.points)
          o = all[n] = { ...o, ...cut, color: o.color || cut.color }
          assign([...all])
        }
        if (useIdol && status?.idol && o.mask && !o.splat) {
          const { id } = await api.generate(o.mask, 65536)
          while (true) {
            const job = await api.job(id)
            if (job.status === 'failed')
              throw new Error('Idol belum berhasil. Coba lagi atau matikan Idol untuk memakai model katalog.')
            if (job.splat) {
              all[n] = { ...o, splat: job.splat }
              assign([...all])
              break
            }
            loading(
              (job.status === 'queued' ? 'Antrean GPU' : 'Idol membentuk') +
                ' · ' +
                o.name +
                ' (' +
                (n + 1) +
                '/' +
                all.length +
                ')',
            )
            await new Promise((r) => setTimeout(r, 1600))
          }
        }
      }
      const placement = useDepth && status?.depth ? (projection ?? (await estimateDepth(all))) : undefined
      await create(fromDetections(all, name, width, depth, placement, onlySample))
    } catch (e) {
      error(errorText(e))
    } finally {
      loading('')
    }
  }

  const strip = (
    <div className="strip">
      {photos.map((p, n) => (
        <div className={p.id === active ? 'current' : ''} key={p.id}>
          <button
            disabled={!!busy}
            onClick={() => {
              focus(p.id)
              pick('')
              refine('new')
            }}
            aria-label={'Foto ' + (n + 1)}
          >
            <img src={asset(p.id)} alt={'Foto ' + (n + 1)} />
          </button>
          {phase === 'add' && (
            <button
              disabled={!!busy}
              className="remove-pic"
              aria-label={'Hapus foto ' + (n + 1)}
              onClick={() => removePhoto(p.id)}
            >
              <X size={12} />
            </button>
          )}
          {phase === 'objects' && <i>{objects.filter((o) => o.photo === p.id).length}</i>}
        </div>
      ))}
    </div>
  )
  return (
    <Modal title={phase === 'add' ? 'Buat ruangan dari foto' : 'Tandai furnitur'} close={dialogClose} wide>
      {dismiss ? (
        <div className="modal-body">
          <p>Tutup impor dan hapus foto sumber dari sesi ini?</p>
          <footer>
            <button className="outline" onClick={() => setDismiss(false)}>
              Lanjutkan impor
            </button>
            <button className="action" onClick={close}>
              Tutup impor
            </button>
          </footer>
        </div>
      ) : (
        <>
          <div className="wizard">
            {phase === 'add' ? (
              <>
                <div className="upload-area">
                  <input
                    ref={files}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    multiple
                    hidden
                    onChange={(e) => void upload(Array.from(e.target.files ?? []))}
                  />
                  <button
                    className={'dropzone ' + (drag ? 'highlight' : '')}
                    disabled={!!busy || photos.length >= 8}
                    onDragOver={(e) => {
                      e.preventDefault()
                      setDrag(true)
                    }}
                    onDragLeave={() => setDrag(false)}
                    onDrop={(e) => {
                      e.preventDefault()
                      setDrag(false)
                      void upload(Array.from(e.dataTransfer.files))
                    }}
                    onClick={() => files.current?.click()}
                  >
                    <span>
                      <CloudUpload size={26} />
                    </span>
                    <b>{photos.length ? 'Tambahkan foto' : 'Pilih atau seret foto ke sini'}</b>
                    <small>JPG, PNG, atau WebP · Maks. 12 MB per foto</small>
                  </button>
                  {photos.length > 0 ? (
                    strip
                  ) : (
                    <button className="example-photo" onClick={() => void sample()} disabled={!!busy}>
                      <img src="/contoh-kamar.webp" alt="Contoh kamar" />
                      <span>
                        <b>Coba foto contoh</b>
                        <small>Pilih furnitur tanpa mengunggah foto sendiri</small>
                      </span>
                      <ChevronRight size={17} />
                    </button>
                  )}
                  {onlySample && (
                    <button
                      disabled={!!busy || !status}
                      className="outline"
                      onClick={() => void analyze(true)}
                    >
                      <ScanLine size={17} />
                      Gunakan 5 penanda contoh
                    </button>
                  )}
                  <p className="privacy">
                    <ShieldCheck size={17} />
                    Foto disimpan sementara di server Roomcraft. Hanya analisis Gemini yang mengirim salinan
                    foto ke Google. Hindari foto berisi data pribadi.
                  </p>
                </div>
                <div className="import-config">
                  <label className="field">
                    Nama proyek
                    <input
                      className="text-field"
                      value={name}
                      maxLength={55}
                      onChange={(e) => rename(e.target.value)}
                    />
                  </label>
                  <div className="numbers">
                    <NumberField
                      label="Lebar"
                      min={2}
                      max={20}
                      unit="m"
                      step={0.01}
                      value={width}
                      onChange={changeWidth}
                    />
                    <NumberField
                      label="Panjang"
                      min={2}
                      max={20}
                      unit="m"
                      step={0.01}
                      value={depth}
                      onChange={(value) => {
                        changeDepth(value)
                        resetProjection()
                      }}
                    />
                  </div>
                  <p className="hint">
                    Pilih 1–8 foto dengan sudut yang saling bertumpang tindih. Gunakan ukuran kamar asli
                    sebagai acuan.
                  </p>
                  <h4>
                    <Sparkles size={16} /> Analisis Gemini
                  </h4>
                  {status?.gemini ? (
                    <label className="consent">
                      <input type="checkbox" checked={consent} onChange={(e) => agree(e.target.checked)} />
                      Saya setuju mengirim foto ini ke Google untuk mendeteksi furnitur.
                    </label>
                  ) : (
                    <p className="hint">
                      {status
                        ? 'Kunci Gemini belum dikonfigurasi. Kamu tetap bisa menandai furnitur sendiri.'
                        : 'Memeriksa layanan…'}
                    </p>
                  )}
                  <div className="service-list">
                    {[
                      ['SAM', status?.sam],
                      ['Depth Anything 3', status?.depth],
                      ['Idol', status?.idol],
                    ].map(([title, ready]) => (
                      <span key={String(title)} className={ready ? 'ready' : ''}>
                        <i />
                        {title}
                      </span>
                    ))}
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="pick-area">
                  <div className="pick-head">
                    <span>
                      <Images size={16} />
                      {photos.findIndex((p) => p.id === active) + 1} dari {photos.length} foto
                    </span>
                    {status?.depth && (
                      <button
                        disabled={!!busy}
                        className={'link ' + (showDepth ? 'selected' : '')}
                        onClick={() => void runDepth()}
                      >
                        <Layers size={15} />
                        {showDepth ? 'Lihat foto' : 'Peta kedalaman'}
                      </button>
                    )}
                  </div>
                  <div className="selection-area">
                    {image && (
                      <div
                        className={'markable ' + (showDepth ? 'static' : '')}
                        style={{
                          aspectRatio: image.width + '/' + image.height,
                          width: 'min(100%, ' + (image.width / image.height) * 340 + 'px)',
                        }}
                        onPointerDown={start}
                        onPointerMove={move}
                        onPointerUp={(e) => void finish(e)}
                        onPointerCancel={() => sketch(undefined)}
                        data-testid="photo-selection"
                      >
                        <img
                          draggable={false}
                          src={asset(showDepth && depthMap ? depthMap : active)}
                          alt={showDepth ? 'Peta kedalaman relatif' : 'Foto ruangan aktif'}
                        />
                        {!showDepth &&
                          objects.map(
                            (o, n) =>
                              o.photo === active && (
                                <div
                                  key={o.id}
                                  className={'bounds ' + (o.id === selected ? 'current' : '')}
                                  style={rect(o.box)}
                                >
                                  <span>{n + 1}</span>
                                </div>
                              ),
                          )}
                        {draft?.box && <div className="bounds drawing" style={rect(draft.box)} />}
                      </div>
                    )}
                  </div>
                  {strip}
                  <p className="hint">
                    {showDepth
                      ? 'Warna terang berarti dekat, biru berarti jauh. Kedalaman dan posisi objek merupakan perkiraan.'
                      : tweak !== 'new'
                        ? 'Klik bagian yang ingin ' + (tweak === 'add' ? 'dimasukkan.' : 'dikeluarkan.')
                        : status?.sam
                          ? 'Klik satu barang atau seret kotak mengelilinginya. Pilih sudut terbaik sekali saja untuk setiap barang.'
                          : 'Seret kotak di sekeliling objek untuk menandai posisinya.'}
                  </p>
                </div>
                <div className="import-config choices">
                  <label className="field">
                    Jenis objek berikutnya
                    <Select
                      label="Jenis furnitur"
                      value={kind}
                      choices={kinds}
                      update={(v) => {
                        type(v as Kind)
                        pick('')
                        refine('new')
                        toggleMap(false)
                      }}
                    />
                  </label>
                  <h4>
                    Furnitur terpilih <span className="count">{objects.length}</span>
                  </h4>
                  <div className="detected">
                    {!objects.length && <p className="hint">Hasil pilihan dari semua foto muncul di sini.</p>}
                    {objects.map((o, i) => (
                      <div key={o.id} className={'detection ' + (selected === o.id ? 'selected' : '')}>
                        <button onClick={() => select(o.id)} disabled={!!busy}>
                          <b>{i + 1}</b>
                          {o.mask ? <img src={asset(o.mask)} alt="Potongan objek" /> : <Box size={19} />}
                          <span>{o.name}</span>
                        </button>
                        <button
                          disabled={!!busy}
                          aria-label={'Buang ' + o.name}
                          onClick={() => {
                            assign(objects.filter((a) => a.id !== o.id))
                            pick('')
                            refine('new')
                          }}
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    ))}
                  </div>
                  {selectedObject && (
                    <div className="correction">
                      <Select
                        value={selectedObject.kind}
                        choices={kinds}
                        label="Koreksi jenis objek"
                        update={(v) =>
                          update(selectedObject.id, { kind: v as Kind, name: models[v as Kind].name })
                        }
                      />
                      {status?.sam && (
                        <div className="tweak">
                          {(
                            [
                              ['new', 'Tandai baru'],
                              ['add', '+ Area'],
                              ['remove', '− Area'],
                            ] as const
                          ).map(([k, v]) => (
                            <button
                              disabled={!!busy}
                              key={k}
                              className={tweak === k ? 'selected' : ''}
                              onClick={() => {
                                toggleMap(false)
                                refine(k)
                              }}
                            >
                              {v}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                  {status?.depth && (
                    <label className="consent">
                      <input
                        type="checkbox"
                        disabled={!!busy}
                        checked={useDepth}
                        onChange={(e) => enableDepth(e.target.checked)}
                      />
                      Perkirakan posisi dengan Depth Anything 3
                    </label>
                  )}
                  {status?.idol && status.sam ? (
                    <label className="consent">
                      <input
                        type="checkbox"
                        disabled={!!busy}
                        checked={useIdol}
                        onChange={(e) => idol(e.target.checked)}
                      />
                      Buat model 3D dari potongan foto dengan Idol di A10
                    </label>
                  ) : (
                    <p className="hint">
                      Idol belum aktif. Studio memakai model katalog berdasarkan jenis yang dipilih. Ukuran
                      dan posisi bisa dikoreksi.
                    </p>
                  )}
                </div>
              </>
            )}
          </div>
          {err && (
            <div role="alert" className="warn wizard-warn">
              {err}
            </div>
          )}
          <footer className="wizard-foot">
            {busy ? (
              <span className="working" role="status">
                <LoaderCircle className="spin" size={18} />
                {busy}
              </span>
            ) : phase === 'add' ? (
              <>
                <span className="photo-count">{photos.length} / 8 foto</span>
                <button
                  className={status?.gemini ? 'outline' : 'action'}
                  disabled={!photos.length || !status}
                  onClick={() => {
                    setPhase('objects')
                    error('')
                  }}
                >
                  <MousePointerClick size={17} />
                  Tandai sendiri
                </button>
                {status?.gemini && (
                  <button
                    disabled={!photos.length || !consent}
                    className="action"
                    onClick={() => void analyze()}
                  >
                    <ScanLine size={17} />
                    Analisis Gemini
                  </button>
                )}
              </>
            ) : (
              <>
                <button
                  className="outline"
                  onClick={() => {
                    setPhase('add')
                    error('')
                  }}
                >
                  <ArrowLeft size={15} />
                  Kembali
                </button>
                <button className="action" disabled={objects.length === 0} onClick={() => void build()}>
                  Buat studio ({objects.length})<ArrowRight size={15} />
                </button>
              </>
            )}
          </footer>
        </>
      )}
    </Modal>
  )
}
