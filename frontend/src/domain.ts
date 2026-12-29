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
  mesh?: string
  lift?: number
}
export interface Room {
  width: number
  depth: number
  height: number
  wall: string
  floor: string
  flooring: 'wood' | 'tile' | 'plain'
  window_wall?: Wall
  door_wall?: Wall
  window_position?: number
  door_position?: number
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
  mira: boolean
  device: string
}
export type Mode = 'orbit' | 'select' | 'ruler'
export type View = 'plan' | 'space' | 'walk'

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
  if ((a.lift ?? 0) + a.h <= (b.lift ?? 0) + gap || (b.lift ?? 0) + b.h <= (a.lift ?? 0) + gap) return false
  const u = axes(a),
    v = axes(b)
  for (const [x, z] of [...u, ...v]) {
    const extent = (i: Item, q: number[][]) =>
      (Math.abs(q[0][0] * x + q[0][1] * z) * i.w + Math.abs(q[1][0] * x + q[1][1] * z) * i.d) * 0.5
    if (Math.abs(x * (a.x - b.x) + z * (a.z - b.z)) >= extent(a, u) + extent(b, v) - gap) return false
  }
  return true
}
// Coordinates run from left to right when facing each wall from inside the room.
export const walls = ['back', 'left', 'front', 'right'] as const
export type Wall = (typeof walls)[number]
export function wallFrame(room: Room, side: Wall) {
  const { width: w, depth: d } = room
  switch (side) {
    case 'back':
      return { x: 0, z: -d / 2, length: w, yaw: 0 }
    case 'left':
      return { x: -w / 2, z: 0, length: d, yaw: 90 }
    case 'front':
      return { x: 0, z: d / 2, length: w, yaw: 180 }
    case 'right':
      return { x: w / 2, z: 0, length: d, yaw: 270 }
  }
}
export function openings(room: Room) {
  const doorWall = room.door_wall ?? 'left',
    windowWall = room.window_wall ?? 'left'
  const dl = wallFrame(room, doorWall).length,
    wl = wallFrame(room, windowWall).length
  const shared = room.window && room.door && doorWall === windowWall
  const doorWidth = 0.842
  const requestedDoor = room.door_position === undefined ? 0.573 : room.door_position * dl
  let doorAt = clamp(requestedDoor, doorWidth / 2 + 0.1, dl - doorWidth / 2 - 0.1)
  let start = 0.27,
    end = wl - 0.27
  const preferred =
    room.window_position === undefined
      ? wl / 2 + (shared ? Math.min(wl * 0.117, 0.499) : 0)
      : room.window_position * wl
  if (shared) {
    // Keep room for the curtain and doorknob, including in narrow rooms.
    const reserve = doorWidth / 2 + 0.25 + 0.48 + 0.27
    const after = preferred >= doorAt
    if (
      (after && dl - doorAt >= reserve) ||
      (doorAt < reserve && (dl - doorAt >= reserve || doorAt <= dl / 2))
    ) {
      doorAt = Math.min(doorAt, dl - reserve)
      start = doorAt + doorWidth / 2 + 0.25
    } else {
      doorAt = Math.max(doorAt, reserve)
      end = doorAt - doorWidth / 2 - 0.25
    }
  }
  const width = Math.min(2.15, wl * 0.455, end - start)
  return {
    door: { wall: doorWall, offset: doorAt - dl / 2, width: doorWidth },
    window: {
      wall: windowWall,
      offset: clamp(preferred, start + width / 2, end - width / 2) - wl / 2,
      width,
    },
  }
}
function blocksDoor(item: Item, room: Room) {
  if (!room.door || item.kind === 'rug') return false
  const { door } = openings(room)
  const { x, z, yaw } = wallFrame(room, door.wall)
  const c = Math.cos((yaw * Math.PI) / 180),
    s = Math.sin((yaw * Math.PI) / 180)
  return overlap(item, {
    ...item,
    kind: 'custom',
    yaw,
    x: x + c * door.offset + (s * door.width) / 2,
    z: z - s * door.offset + (c * door.width) / 2,
    w: door.width,
    d: door.width,
    h: Math.min(2.14, room.height - 0.112),
    lift: 0,
  })
}

export function issues(item: Item, design: Design) {
  const { room } = design,
    { w, d } = footprint(item)
  if (w > room.width + 0.001 || d > room.depth + 0.001 || item.h + (item.lift ?? 0) > room.height)
    return 'Ukuran melebihi ruangan'
  const other = design.items.find((b) => item.id !== b.id && overlap(item, b))
  if (other) return 'Bertumpuk dengan ' + other.name
  if (blocksDoor(item, room)) return 'Menghalangi area pintu'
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
