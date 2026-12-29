export type Kind =
  | 'bed'
  | 'wardrobe'
  | 'desk'
  | 'chair'
  | 'sofa'
  | 'armchair'
  | 'plant'
  | 'lamp'
  | 'rug'
  | 'table'
  | 'shelf'
  | 'nightstand'
  | 'dresser'
  | 'tv'
  | 'bench'
  | 'custom'
export type Category = 'Tidur' | 'Duduk' | 'Meja' | 'Penyimpanan' | 'Dekorasi'
export interface Model {
  kind: Kind
  name: string
  category: Category
  w: number
  h: number
  d: number
  color: string
}
export interface Item extends Omit<Model, 'category'> {
  x: number
  z: number
  yaw: number
  id: string
  locked: boolean
  image?: string
  splat?: string
}
export interface Room {
  width: number
  depth: number
  height: number
  wall: string
  floor: string
  flooring: 'wood' | 'tile' | 'plain'
  window: boolean
  door: boolean
  decor: boolean
}
export interface Design {
  name: string
  room: Room
  items: Item[]
}
export interface Stamp {
  id: string
  revision: number
  updated: number
}
export type Project = Design & Stamp
export interface Listing extends Stamp {
  name: string
  width: number
  depth: number
  count: number
}
export interface Status {
  gemini: boolean
  sam: boolean
  depth: boolean
  idol: boolean
  device: string
}
export type Mode = 'orbit' | 'select' | 'ruler'
export type View = 'plan' | 'space'

const model = (
  kind: Kind,
  name: string,
  category: Category,
  w: number,
  d: number,
  h: number,
  color: string,
): Model => ({ kind, name, category, w, d, h, color })
export const catalog: Model[] = [
  model('bed', 'Tempat tidur', 'Tidur', 1.8, 2.1, 1.12, '#829989'),
  model('armchair', 'Kursi santai', 'Duduk', 0.86, 0.84, 0.83, '#d6b493'),
  model('desk', 'Meja kerja', 'Meja', 1.4, 0.65, 0.76, '#bb8757'),
  model('wardrobe', 'Lemari pakaian', 'Penyimpanan', 1.4, 0.6, 2.16, '#c69c70'),
  model('chair', 'Kursi kayu', 'Duduk', 0.51, 0.54, 0.83, '#996f4e'),
  model('plant', 'Tanaman pot', 'Dekorasi', 0.64, 0.64, 1.22, '#50845b'),
  model('nightstand', 'Nakas', 'Meja', 0.51, 0.46, 0.54, '#bd9063'),
  model('lamp', 'Lampu lantai', 'Dekorasi', 0.43, 0.43, 1.63, '#ebd7b6'),
  model('sofa', 'Sofa dua dudukan', 'Duduk', 1.78, 0.84, 0.81, '#98a58b'),
  model('table', 'Meja bundar', 'Meja', 0.72, 0.72, 0.42, '#ad774d'),
  model('shelf', 'Rak buku', 'Penyimpanan', 0.89, 0.35, 1.7, '#bc9169'),
  model('rug', 'Karpet tenun', 'Dekorasi', 2.6, 1.9, 0.05, '#ded3bb'),
  model('dresser', 'Lemari laci', 'Penyimpanan', 1.35, 0.47, 0.8, '#b78a63'),
  model('bench', 'Bangku panjang', 'Duduk', 1.18, 0.42, 0.46, '#deb783'),
  model('tv', 'Meja TV', 'Penyimpanan', 1.65, 0.41, 1.32, '#9e754e'),
  model('custom', 'Objek lainnya', 'Dekorasi', 0.65, 0.55, 0.8, '#a5b6ab'),
]
export const models = Object.fromEntries(catalog.map((m) => [m.kind, m])) as Record<Kind, Model>
export const uid = () => crypto.randomUUID().replaceAll('-', '')
export const clamp = (n: number, a: number, b: number) => Math.max(a, Math.min(b, n))
export const round = (n: number) => Math.round(n * 1000) / 1000
export const angle = (n: number) => ((n % 360) + 360) % 360
export const fmt = (n: number) => n.toLocaleString('id-ID', { maximumFractionDigits: 2 })
export const cm = (n: number) => Math.round(n * 100)
export const defaultRoom: Room = {
  width: 5.4,
  depth: 4.4,
  height: 2.8,
  wall: '#ede9df',
  floor: '#d3ae84',
  flooring: 'wood',
  window: true,
  door: true,
  decor: true,
}
export function makeItem(kind: Kind, values: Partial<Item> = {}): Item {
  const { category, ...base } = models[kind]
  return { ...base, id: uid(), x: 0, z: 0, yaw: 0, locked: false, ...values }
}
export function example(): Design {
  const furniture = (kind: Kind, x: number, z: number, yaw = 0, extra: Partial<Item> = {}) =>
    makeItem(kind, { x, z, yaw, ...extra })
  return {
    name: 'Kamar Utama',
    room: { ...defaultRoom },
    items: [
      furniture('rug', 0.67, -0.02, 0, { w: 2.86, d: 2.18 }),
      furniture('wardrobe', -1.72, -1.85, 0, { w: 1.55 }),
      furniture('bed', 0.65, -1.1),
      furniture('nightstand', -0.58, -1.9),
      furniture('nightstand', 1.9, -1.9),
      furniture('desk', -2.32, -0.29, 90),
      furniture('chair', -1.64, -0.27, 270),
      furniture('plant', -2.26, 0.82, 0),
      furniture('armchair', 1.95, 1.14, 222),
      furniture('table', 0.91, 1.44, 0, { w: 0.63, d: 0.63 }),
      furniture('lamp', 2.39, 0.31),
    ],
  }
}
export function emptyRoom(name: string): Design {
  return { name, room: { ...defaultRoom, decor: false }, items: [] }
}
export function footprint(item: Item) {
  const rad = (item.yaw * Math.PI) / 180,
    c = Math.abs(Math.cos(rad)),
    s = Math.abs(Math.sin(rad))
  return { w: c * item.w + s * item.d, d: c * item.d + s * item.w }
}
export function bound(item: Item, room: Room): Item {
  const { w, d } = footprint(item)
  const dx = Math.max(0, (room.width - w) / 2),
    dz = Math.max(0, (room.depth - d) / 2)
  return { ...item, x: round(clamp(item.x, -dx, dx)), z: round(clamp(item.z, -dz, dz)), yaw: angle(item.yaw) }
}
function axes(i: Item) {
  const r = (i.yaw * Math.PI) / 180
  return [
    [Math.cos(r), -Math.sin(r)],
    [Math.sin(r), Math.cos(r)],
  ]
}
export function overlap(a: Item, b: Item, gap = 0.002) {
  if ((a.kind === 'rug') !== (b.kind === 'rug')) return false
  const u = axes(a),
    v = axes(b)
  for (const [x, z] of [...u, ...v]) {
    const extent = (i: Item, q: number[][]) =>
      (Math.abs(q[0][0] * x + q[0][1] * z) * i.w + Math.abs(q[1][0] * x + q[1][1] * z) * i.d) * 0.5
    if (Math.abs(x * (a.x - b.x) + z * (a.z - b.z)) >= extent(a, u) + extent(b, v) - gap) return false
  }
  return true
}
export function issues(item: Item, design: Design) {
  const { room } = design,
    { w, d } = footprint(item)
  if (w > room.width + 0.001 || d > room.depth + 0.001 || item.h > room.height)
    return 'Ukuran melebihi ruangan'
  const other = design.items.find((b) => item.id !== b.id && overlap(item, b))
  if (other) return 'Bertumpuk dengan ' + other.name
  if (
    room.door &&
    item.kind !== 'rug' &&
    item.x - w / 2 < -room.width / 2 + 0.8 &&
    item.z + d / 2 > room.depth / 2 - 1.0
  )
    return 'Menghalangi area pintu'
  return ''
}
// Search outwards from the requested placement for the first vacant footprint.
export function place(item: Item, design: Design) {
  const fit = (x: number, z: number) => bound({ ...item, x, z }, design.room)
  const initial = fit(item.x, item.z)
  if (!issues(initial, design)) return initial
  for (let i = 1; i <= 32; i++) {
    for (let step = 0; step < 12 + i * 2; step++) {
      const t = (step * Math.PI * 2) / (12 + i * 2)
      const p = fit(initial.x + 0.16 * i * Math.cos(t), initial.z + 0.16 * i * Math.sin(t))
      if (!issues(p, design)) return p
    }
  }
  return initial
}
export function withRoom(design: Design, room: Room): Design {
  return { ...design, room, items: design.items.map((i) => bound(i, room)) }
}
