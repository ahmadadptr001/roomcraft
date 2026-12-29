import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  ArrowRight,
  Box,
  Camera,
  Check,
  CloudUpload,
  ImagePlus,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
  TriangleAlert,
  X,
} from 'lucide-react'
import {
  api,
  errorText,
  pendingJob,
  rememberJob,
  RequestError,
  jobStats,
  type Job,
  type Measures,
} from './api'
import type { Status } from './domain'
import { IconButton, Modal } from './ui'

type PhotoFile = { file: File; preview: string }
type Props = { close: () => void; finished: (job: Job) => Promise<void> }
const fields = [
  ['width', 'Lebar', '4.0'],
  ['depth', 'Panjang', '5.0'],
  ['height', 'Tinggi', '2.8'],
] as const
const accept = 'image/jpeg,image/png,image/webp'
const sample = '/contoh-kamar.webp'

export function PhotoWizard({ close, finished }: Props) {
  const [id, setId] = useState(pendingJob)
  const [photos, setPhotos] = useState<PhotoFile[]>([])
  const [name, setName] = useState('Kamar dari foto')
  const [consent, setConsent] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [status, setStatus] = useState<Status>()
  const [statusError, setStatusError] = useState('')
  const [refresh, check] = useState(0)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const files = useRef<HTMLInputElement>(null)
  const camera = useRef<HTMLInputElement>(null)
  const urls = useRef(new Set<string>())
  const enabled = status?.mira && status.gemini
  useEffect(() => {
    if (id) return
    let disposed = false
    setStatus(undefined)
    setStatusError('')
    api
      .status()
      .then((v) => {
        if (!disposed) setStatus(v)
      })
      .catch((err) => {
        if (!disposed) setStatusError(errorText(err))
      })
    return () => {
      disposed = true
    }
  }, [refresh, id])
  useEffect(() => {
    const previews = urls.current
    return () => {
      previews.forEach((url) => URL.revokeObjectURL(url))
    }
  }, [])

  function add(incoming: File[]) {
    if (!incoming.length) return
    setError('')
    if (photos.length + incoming.length > 8) return setError('Pilih maksimal 8 foto dari ruangan yang sama.')
    for (const file of incoming) {
      if (!accept.split(',').includes(file.type)) return setError('Gunakan foto JPG, PNG, atau WebP.')
      if (file.size > 12 * 1024 * 1024) return setError('Ukuran maksimal 12 MB per foto.')
      if (!file.size) return setError('Foto yang dipilih kosong.')
    }
    const next = incoming.map((file) => {
      const preview = URL.createObjectURL(file)
      urls.current.add(preview)
      return { file, preview }
    })
    setPhotos((prev) => [...prev, ...next])
  }
  function remove(url: string) {
    URL.revokeObjectURL(url)
    urls.current.delete(url)
    setPhotos((prev) => prev.filter((p) => p.preview !== url))
    setError('')
  }
  async function example() {
    setBusy('Memuat foto contoh')
    try {
      const result = await fetch(sample)
      if (!result.ok) throw new Error('Foto contoh belum dimuat.')
      add([new File([await result.blob()], 'contoh-kamar.webp', { type: 'image/webp' })])
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy('')
    }
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy || !enabled || !consent || !photos.length || !name.trim()) return
    const data = new FormData(e.currentTarget)
    const measures: Measures = {}
    for (const [key] of fields) {
      const value = data.get(key)
      if (value) measures[key] = Number(value)
    }
    const uploaded: string[] = []
    setError('')
    let submitting = false
    try {
      for (const { file } of photos) {
        setBusy('Mengunggah foto ' + (uploaded.length + 1) + ' dari ' + photos.length)
        uploaded.push((await api.upload(file)).id)
      }
      setBusy('Menyiapkan ruangan')
      submitting = true
      const task = await api.reconstruct(uploaded, name.trim(), measures, consent)
      rememberJob(task.id)
      setId(task.id)
    } catch (err) {
      // A lost response can still mean the server queued the job. Its inputs expire automatically.
      if (!submitting || (err instanceof RequestError && err.code >= 400 && err.code < 500))
        await Promise.all(uploaded.map(api.drop))
      setError(errorText(err))
    } finally {
      setBusy('')
    }
  }
  if (id)
    return (
      <Progress
        id={id}
        close={close}
        finished={finished}
        reset={() => {
          rememberJob('')
          setId('')
          setError('')
        }}
      />
    )
  const missing =
    status && [!status.gemini && 'Gemini', !status.mira && 'Mira-Scene'].filter(Boolean).join(' dan ')
  return (
    <Modal
      title="Buat ruangan dari foto"
      wide
      close={() => {
        if (!busy) close()
      }}
    >
      <form onSubmit={submit}>
        <div className="wizard">
          <section
            className="upload-area"
            onDragOver={(e) => {
              e.preventDefault()
              setDragging(true)
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false)
            }}
            onDrop={(e) => {
              e.preventDefault()
              setDragging(false)
              if (!busy) add([...e.dataTransfer.files])
            }}
          >
            <input
              ref={files}
              aria-label="Pilih foto ruangan"
              type="file"
              multiple
              accept={accept}
              hidden
              onChange={(e) => {
                add([...(e.target.files ?? [])])
                e.target.value = ''
              }}
            />
            <input
              ref={camera}
              aria-label="Foto dengan kamera"
              type="file"
              capture="environment"
              accept={accept}
              hidden
              onChange={(e) => {
                add([...(e.target.files ?? [])])
                e.target.value = ''
              }}
            />
            {photos.length > 0 && (
              <div className="photo-grid">
                {photos.map(({ file, preview }, n) => (
                  <div key={preview}>
                    <img src={preview} alt={'Foto ' + (n + 1)} title={file.name} />
                    <IconButton
                      icon={X}
                      label={'Hapus foto ' + (n + 1)}
                      action={() => remove(preview)}
                      disabled={!!busy}
                    />
                  </div>
                ))}
              </div>
            )}
            {photos.length < 8 && (
              <button
                type="button"
                className={'dropzone ' + (dragging ? 'highlight ' : '') + (photos.length ? 'compact' : '')}
                onClick={() => files.current?.click()}
                disabled={!!busy}
              >
                <span>{photos.length ? <ImagePlus size={20} /> : <CloudUpload size={24} />}</span>
                <b>{photos.length ? 'Tambah sudut lain' : 'Pilih atau seret foto ke sini'}</b>
                {!photos.length && <small>1–8 foto JPG, PNG, atau WebP · maks. 12 MB per foto</small>}
              </button>
            )}
            {photos.length < 8 && (
              <button
                type="button"
                className="outline take-photo"
                onClick={() => camera.current?.click()}
                disabled={!!busy}
              >
                <Camera size={16} /> Ambil foto
              </button>
            )}
            {!photos.length && (
              <button type="button" className="example-photo" disabled={!!busy} onClick={example}>
                <img src={sample} alt="" />
                <span>
                  Gunakan foto contoh
                  <br />
                  <small>Kamar tidur</small>
                </span>
                <ArrowRight size={17} />
              </button>
            )}
            <p className="hint">
              Foto dari beberapa sudut dengan sebagian furnitur yang sama terlihat. Sertakan lantai dan
              pertemuan dinding.
            </p>
          </section>
          <section className="import-config">
            <label className="field">
              Nama proyek
              <input
                className="text-field"
                required
                maxLength={64}
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={!!busy}
              />
            </label>
            <details>
              <summary>
                Ukuran ruangan <small>Opsional</small>
              </summary>
              <div className="numbers">
                {fields.map(([key, label, placeholder]) => (
                  <label className="number-field" key={key}>
                    {label}
                    <div>
                      <input
                        aria-label={label + ' ruangan (m)'}
                        name={key}
                        type="number"
                        step=".01"
                        min="2"
                        max={key === 'height' ? 6 : 20}
                        placeholder={placeholder}
                        disabled={!!busy}
                      />
                      m
                    </div>
                  </label>
                ))}
              </div>
              <p className="hint">Isi ukuran yang diketahui agar skala lebih akurat.</p>
            </details>
            <div className="photo-explain">
              <h4>
                <Box size={16} /> Masuk dan tata ulang
              </h4>
              <p className="hint">
                Roomcraft memperkirakan bentuk ruang dan membuat model 3D tiap furnitur yang dikenali. Kamu
                bisa mengoreksi ukuran dan posisinya di studio.
              </p>
            </div>
            {!enabled && (
              <div className="photo-service" role="status">
                {statusError || (missing ? missing + ' belum siap di backend.' : 'Memeriksa layanan…')}
                {(statusError || missing) && (
                  <IconButton icon={RefreshCw} label="Periksa lagi" action={() => check((v) => v + 1)} />
                )}
              </div>
            )}
            <label className="consent">
              <input
                type="checkbox"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
                disabled={!!busy}
              />
              <span>
                Saya setuju foto dikirim ke server Roomcraft dan Google Gemini untuk memahami ruangan.
              </span>
            </label>
          </section>
        </div>
        {error && (
          <p role="alert" className="wizard-warn">
            <TriangleAlert size={16} />
            {error}
          </p>
        )}
        <footer className="wizard-foot">
          {busy ? (
            <span className="working" role="status">
              <LoaderCircle size={17} className="spin" />
              {busy}
            </span>
          ) : (
            <span className="photo-count">
              <ShieldCheck size={16} /> {photos.length} dari 8 foto dipilih
            </span>
          )}
          <button className="outline" type="button" disabled={!!busy} onClick={close}>
            Batal
          </button>
          <button
            className="action"
            type="submit"
            disabled={!!busy || !enabled || !consent || !photos.length || !name.trim()}
          >
            Buat ruang 3D <ArrowRight size={15} />
          </button>
        </footer>
      </form>
    </Modal>
  )
}

function Progress({ id, finished, close, reset }: Props & { id: string; reset: () => void }) {
  const [job, setJob] = useState<Job>()
  const [error, setError] = useState('')
  const [lost, setLost] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [retry, refresh] = useState(0)
  const complete = useRef(finished)
  complete.current = finished
  const terminal = lost || job?.status === 'failed' || job?.status === 'cancelled'
  useEffect(() => {
    let active = true
    let timer = 0
    async function poll() {
      try {
        const result = await api.job(id)
        if (!active) return
        setJob(result)
        if (result.status === 'ready') {
          await complete.current(result)
          rememberJob('')
        } else if (result.status === 'running' || result.status === 'queued') {
          timer = window.setTimeout(poll, 1300)
        } else {
          rememberJob('')
        }
      } catch (err) {
        if (!active) return
        if (err instanceof RequestError && err.code === 404) {
          rememberJob('')
          setLost(true)
        }
        setError(errorText(err))
      }
    }
    void poll()
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [id, retry])
  async function cancel() {
    setStopping(true)
    try {
      await api.cancel(id)
    } catch (err) {
      setError(errorText(err))
      setStopping(false)
    }
  }
  const stats = job && jobStats(job)
  const ready = job?.status === 'ready'
  const alert = error || job?.error
  return (
    <Modal title="Progres ruang 3D" close={close}>
      <div className="modal-body reconstruction">
        <div className="stage-heading" role="status">
          {terminal || alert ? (
            <TriangleAlert size={20} />
          ) : ready ? (
            <Check size={20} />
          ) : (
            <LoaderCircle className="spin" size={19} />
          )}
          <b>
            {terminal
              ? job?.status === 'cancelled'
                ? 'Pembuatan dibatalkan'
                : 'Ruangan belum selesai'
              : ready
                ? 'Membuka studio…'
                : stopping
                  ? 'Menghentikan proses…'
                  : job?.stage || 'Memeriksa progres…'}
          </b>
          <span>{job?.progress ?? 0}%</span>
        </div>
        <progress max={100} value={job?.progress ?? 0} aria-label="Progres" />
        <div className="job-stats">
          <span>Durasi {stats?.duration ?? '—'}</span>
          <span title="Sampel penggunaan seluruh GPU di server">Puncak VRAM {stats?.vram ?? '—'}</span>
        </div>
        {alert ? (
          <p role="alert" className="wizard-warn">
            {alert}
          </p>
        ) : (
          !terminal && (
            <p className="hint">
              Kamu bisa menutup panel ini dan kembali lewat Progres 3D. Ruangan akan tersimpan di Proyek
              setelah selesai.
            </p>
          )
        )}
        <footer>
          {terminal ? (
            <>
              <button className="outline" onClick={close}>
                Tutup
              </button>
              <button className="action" onClick={reset}>
                Kembali ke foto
              </button>
            </>
          ) : alert ? (
            <>
              <button className="outline" onClick={close}>
                Tutup
              </button>
              <button
                className="action"
                onClick={() => {
                  setError('')
                  refresh((n) => n + 1)
                }}
              >
                Coba lagi
              </button>
            </>
          ) : (
            <>
              <button className="outline" disabled={stopping || ready} onClick={cancel}>
                Batalkan proses
              </button>
              <button className="action" onClick={close}>
                Lanjut di latar
              </button>
            </>
          )}
        </footer>
      </div>
    </Modal>
  )
}
