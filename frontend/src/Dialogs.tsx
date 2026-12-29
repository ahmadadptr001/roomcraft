import { useEffect, useState } from 'react'
import {
  Camera,
  Check,
  Copy,
  Download,
  FileImage,
  FolderPlus,
  LayoutTemplate,
  LoaderCircle,
  Plus,
  Trash2,
  SquareDashed,
  Keyboard,
  Shapes,
  Mouse,
  ScanLine,
} from 'lucide-react'
import { IconButton, Modal, NumberField } from './ui'
import { emptyRoom, example, fmt, type Listing, type Design } from './domain'
import { api, errorText } from './api'

export function Projects({
  close,
  current,
  select,
  create,
  doc,
  photo,
  flush,
}: {
  close: () => void
  current: string
  select: (id: string) => Promise<void>
  create: (d: Design, copy?: boolean) => Promise<void>
  doc: Design
  photo: () => void
  flush: () => Promise<void>
}) {
  const [list, setList] = useState<Listing[]>([]),
    [err, error] = useState(''),
    [busy, setBusy] = useState(true)
  const [newRoom, setNew] = useState(false),
    [name, rename] = useState('Ruang baru')
  const [width, setWidth] = useState(4),
    [depth, setDepth] = useState(3)
  const [remove, confirm] = useState('')
  useEffect(() => {
    flush()
      .catch(() => {})
      .then(api.list)
      .then(setList)
      .catch((e) => error(errorText(e)))
      .finally(() => setBusy(false))
  }, [])
  async function finish(fn: () => Promise<unknown>) {
    setBusy(true)
    error('')
    try {
      await fn()
      close()
    } catch (e) {
      error(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  function make() {
    const d = emptyRoom(name.trim() || 'Ruang baru')
    d.room.width = width
    d.room.depth = depth
    void finish(() => create(d))
  }
  async function discard(id: string) {
    setBusy(true)
    try {
      await api.delete(id)
      setList(list.filter((p) => p.id !== id))
    } catch (e) {
      error(errorText(e))
    } finally {
      setBusy(false)
      confirm('')
    }
  }
  return (
    <Modal title={newRoom ? 'Ruang baru' : 'Proyek saya'} close={close}>
      <div className="modal-body">
        {err && <div className="warn">{err}</div>}
        {newRoom ? (
          <>
            <label className="field">
              Nama ruangan
              <input
                className="text-field"
                maxLength={54}
                value={name}
                onChange={(e) => rename(e.target.value)}
                onFocus={(e) => e.target.select()}
              />
            </label>
            <div className="numbers">
              <NumberField
                label="Lebar"
                value={width}
                onChange={setWidth}
                min={2}
                max={20}
                unit="m"
                step={0.01}
              />
              <NumberField
                label="Panjang"
                value={depth}
                onChange={setDepth}
                min={2}
                max={20}
                unit="m"
                step={0.01}
              />
            </div>
            <p className="hint">Ukuran dan tampilan bisa diubah kapan saja di panel Ruang.</p>
            <footer>
              <button className="outline" onClick={() => setNew(false)}>
                Kembali
              </button>
              <button disabled={busy} className="action" onClick={make}>
                <Plus size={17} />
                Buat ruangan
              </button>
            </footer>
          </>
        ) : (
          <>
            <div className="new-grid">
              <button onClick={() => setNew(true)}>
                <FolderPlus /> Ruang kosong
              </button>
              <button onClick={photo}>
                <Camera /> Dari foto
              </button>
              <button onClick={() => void finish(() => create({ ...example(), name: 'Kamar contoh' }))}>
                <LayoutTemplate /> Kamar contoh
              </button>
            </div>
            <div className="row-title">
              <h4>Terakhir diedit</h4>
              <button
                className="link"
                disabled={busy}
                onClick={() =>
                  void finish(() => create({ ...doc, name: (doc.name + ' (salinan)').slice(0, 64) }, true))
                }
              >
                <Copy size={14} />
                Salin proyek aktif
              </button>
            </div>
            {busy && <LoaderCircle className="spin" size={22} />}
            <div className="project-list">
              {list.map((p) => (
                <div key={p.id} className={'object-row ' + (current === p.id ? 'chosen' : '')}>
                  <button
                    disabled={busy}
                    onClick={() => (current === p.id ? close() : void finish(() => select(p.id)))}
                  >
                    <SquareDashed size={26} />
                    <span>
                      <b>{p.name}</b>
                      <small>
                        {fmt(p.width)} × {fmt(p.depth)} m · {p.count} objek ·{' '}
                        {new Date(p.updated).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })}
                      </small>
                    </span>
                  </button>
                  {current === p.id ? (
                    <Check size={17} />
                  ) : remove === p.id ? (
                    <>
                      <button className="link danger" onClick={() => void discard(p.id)}>
                        Hapus
                      </button>
                      <button className="link" onClick={() => confirm('')}>
                        Batal
                      </button>
                    </>
                  ) : (
                    <IconButton
                      label={'Hapus proyek ' + p.name}
                      icon={Trash2}
                      danger
                      action={() => confirm(p.id)}
                    />
                  )}
                </div>
              ))}
            </div>
            <p className="hint">
              Daftar proyek tersimpan di server untuk browser ini. Menghapus cookie dapat memutus akses ke
              proyek.
            </p>
          </>
        )}
      </div>
    </Modal>
  )
}
export function ExportDialog({ close, doc, image }: { close: () => void; doc: Design; image: () => string }) {
  const [src] = useState(image)
  function download() {
    const a = document.createElement('a')
    a.download = (doc.name.replace(/[^\p{L}\p{N}\- ]/gu, '').trim() || 'Roomcraft') + ' – Roomcraft.png'
    a.href = src
    a.click()
    close()
  }
  return (
    <Modal title="Ekspor gambar" close={close}>
      <div className="modal-body">
        {src && <img className="export-preview" src={src} alt="Pratinjau tampilan ruangan" />}
        <div className="export-caption">
          <FileImage size={23} />
          <span>
            <b>{doc.name}</b>
            <small>
              PNG · {fmt(doc.room.width * doc.room.depth)} m² · {doc.items.length} objek
            </small>
          </span>
        </div>
        <footer>
          <button className="outline" onClick={close}>
            Batal
          </button>
          <button className="action" disabled={!src} onClick={download}>
            <Download size={16} />
            Unduh PNG
          </button>
        </footer>
      </div>
    </Modal>
  )
}
export function Help({ close }: { close: () => void }) {
  return (
    <Modal title="Cara menggunakan studio" close={close}>
      <div className="modal-body help">
        <h4>
          <Shapes size={18} /> Menata furnitur
        </h4>
        <p>
          Klik furnitur di katalog atau seret ke lantai. Pilih objek untuk mengatur ukuran, warna, dan sudut.
          Garis jingga menandai benturan atau batas ruangan.
        </p>
        <h4>
          <Mouse size={18} /> Mengatur sudut pandang
        </h4>
        <p>
          Di Jelajah, gunakan WASD atau tombol arah di layar dan seret untuk melihat sekeliling. Pilih barang,
          tekan E untuk mengambil, lalu E lagi untuk meletakkannya. Di tampilan 3D, seret area kosong untuk
          memutar kamera. Gunakan mode Ukur untuk memilih dua titik di lantai.
        </p>
        <h4>
          <ScanLine size={18} /> Memulai dari foto
        </h4>
        <p>
          Pilih Foto ke 3D, lalu tambahkan satu hingga delapan foto ruangan yang sama. Isi ukuran ruangan jika
          tahu. Setelah ruangan terbuka, periksa perkiraan ukuran dan posisi tiap barang sebelum menerapkannya
          di rumah.
        </p>
        <h4>
          <Keyboard size={18} /> Pintasan keyboard
        </h4>
        <div className="keys">
          {[
            ['Jalan', 'W A S D'],
            ['Ambil / letakkan', 'E'],
            ['Pilih / kamera / ukur', 'V · H · M'],
            ['Putar objek 90°', 'R'],
            ['Duplikat', 'Ctrl + D'],
            ['Batalkan / ulangi', 'Ctrl + Z / Y'],
            ['Geser objek 5 cm', '← ↑ ↓ →'],
            ['Atur ulang kamera', 'F'],
            ['Hapus objek', 'Delete'],
            ['Lepas pilihan', 'Esc'],
          ].map(([k, v]) => (
            <div key={k}>
              {k}
              <kbd>{v}</kbd>
            </div>
          ))}
        </div>
      </div>
    </Modal>
  )
}
