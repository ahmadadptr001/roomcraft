import * as T from 'three'
import { models, type Kind, type Item } from '../domain'
import {
  box,
  ball,
  batch,
  cyl,
  group,
  mesh,
  rod,
  rng,
  shadow,
  tint,
  torus,
  canvasTexture,
  type Parent,
  type Point,
} from './shapes'

const dark = '#373934',
  oak = '#bc8c61',
  walnut = '#865c3e',
  linen = '#f5ecde',
  brass = '#c39a56'
const bookColors = ['#b46042', '#738b82', '#ead2aa', '#d7985f', '#445653', '#a99883', '#f9efdb']

function book(p: Parent, x: number, y: number, z: number, c: string, index: number) {
  const b = group(p, x, y, z, index % 2 ? 0.16 : -0.08)
  box(b, 0.204, 0.036, 0.158, 0, 0, 0, c, 0.004)
  box(b, 0.198, 0.028, 0.156, 0.006, 0, 0.002, linen, 0.002)
}
function books(p: Parent, x: number, y: number, z: number) {
  for (let i = 0; i < 3; i++) book(p, x, y + i * 0.038 + 0.018, z, bookColors[2 * i + 1], i)
}
function mug(p: Parent, x: number, y: number, z: number) {
  cyl(p, 0.047, 0.041, 0.089, x, y + 0.044, z, linen)
  cyl(p, 0.04, 0.04, 0.003, x, y + 0.089, z, walnut)
  torus(p, x + 0.048, y + 0.05, z, 0.026, 0.007, linen).rotation.x = 0
}
function slats(p: Parent, n: number, w: number, h: number, x: number, y: number, z: number, c: string) {
  for (let i = 0; i < n; i++)
    box(
      p,
      (w / n) * 0.68,
      h,
      0.018,
      x - w / 2 + ((i + 0.5) * w) / n,
      y,
      z,
      tint(c, 1 + (i % 3) * 0.045),
      0.004,
    )
}
function cushion(
  p: Parent,
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  c: string,
  lean = 0,
) {
  const b = box(p, w, h, d, x, y, z, c, Math.min(w, h, d) * 0.48, 3)
  const pos = b.geometry.getAttribute('position')
  for (let i = 0; i < pos.count; i++) {
    const u = pos.getX(i) / w,
      v = pos.getY(i) / h,
      s = pos.getZ(i) / d
    const t = 1 + 0.36 * Math.max(0, 1 - 4 * u * u) * Math.max(0, 1 - 4 * v * v)
    pos.setZ(i, s * d * t)
  }
  b.geometry.computeVertexNormals()
  b.rotation.x = lean
  return b
}
function cover(p: Parent, c: string) {
  const g = new T.PlaneGeometry(2.4, 1.94, 76, 56)
  const pos = g.getAttribute('position')
  for (let i = 0; i < pos.count; i++) {
    const xx = pos.getX(i),
      zz = pos.getY(i) + 0.35
    const ax = Math.abs(xx),
      az = zz
    const drop = Math.max(0, ax - 0.79),
      foot = Math.max(0, az - 0.94)
    const bend = (n: number) => Math.sin((Math.min(1, n / 0.19) * Math.PI) / 2) * 0.125
    const falls = (n: number) => (n < 0.19 ? 0.125 * (1 - Math.cos(((n / 0.19) * Math.PI) / 2)) : n - 0.065)
    const waves =
      0.009 * Math.sin(xx * 20 + 0.9 * Math.cos(zz * 4)) + 0.006 * Math.cos((zz + xx) * 6) * Math.sin(11 * xx)
    const x = Math.sign(xx) * (Math.min(0.79, ax) + bend(drop) + drop * 0.06 * Math.cos(zz * 14))
    const y = 0.58 - Math.hypot(falls(drop), falls(foot)) + waves - 0.012 * Math.cos(37 * xx) ** 12
    const z = Math.min(az, 0.94) + bend(foot) + 0.012 * Math.sin(xx * 8) + foot * 0.03 * Math.cos(xx * 30)
    pos.setXYZ(i, x, y, z)
  }
  g.computeVertexNormals()
  mesh(p, g, new T.MeshStandardMaterial({ color: c, side: T.DoubleSide, roughness: 0.99 }))
}
function bed(p: Parent, c: string) {
  for (const x of [-0.75, 0.75]) for (const z of [-0.82, 0.86]) cyl(p, 0.055, 0.044, 0.16, x, 0.08, z, walnut)
  box(p, 1.8, 0.22, 2.1, 0, 0.22, 0, oak, 0.065)
  box(p, 1.81, 0.055, 2.08, 0, 0.32, 0, tint(oak, 0.85), 0.02)
  box(p, 1.8, 1.02, 0.135, 0, 0.61, -0.982, oak, 0.062, 2)
  for (const side of [-1, 1]) {
    box(p, 0.853, 0.65, 0.115, 0.435 * side, 0.75, -0.898, '#ddc9ac', 0.056, 2)
    box(p, 0.852, 0.009, 0.01, 0.435 * side, 1.03, -0.84, '#f4e7d2', 0.004)
  }
  box(p, 1.75, 0.253, 1.936, 0, 0.433, 0.07, '#fff9f0', 0.105, 3)
  cover(p, '#f3ecdf')
  for (const sign of [-1, 1]) {
    const a = cushion(p, 0.814, 0.5, 0.21, 0.416 * sign, 0.755, -0.688, '#fffaf3', -0.29)
    a.rotation.y = -0.05 * sign
    const b = cushion(p, 0.65, 0.39, 0.212, 0.391 * sign, 0.701, -0.477, c, -0.16)
    b.rotation.z = sign * 0.075
    b.rotation.y = -0.04 * sign
  }
  const b = cushion(p, 0.52, 0.28, 0.13, 0.012, 0.679, -0.285, '#ce895c', -0.28)
  b.rotation.z = -0.07
  // A second draped blanket with rolled edge, stitched ribs and a loose fringe.
  const cloth = group(p, 0, 0.033, 0.21)
  const g = new T.PlaneGeometry(2.28, 0.735, 82, 26)
  const a = g.getAttribute('position')
  for (let i = 0; i < a.count; i++) {
    const x = a.getX(i),
      z = a.getY(i),
      f = Math.max(0, Math.abs(x) - 0.8)
    const fall = f < 0.2 ? 0.13 * (1 - Math.cos(((f / 0.2) * Math.PI) / 2)) : f - 0.07
    const u =
      Math.sign(x) *
      (Math.min(0.8, Math.abs(x)) +
        0.13 * Math.sin((Math.min(1, f / 0.2) * Math.PI) / 2) +
        0.07 * f * Math.sin(z * 25))
    const y =
      0.59 -
      fall +
      0.009 * Math.cos(z * 26 + Math.sin(x * 3)) +
      0.004 * Math.cos(x * 20) +
      Math.exp(-130 * (z + 0.32) ** 2) * 0.032
    a.setXYZ(i, u, y, z + 0.27 + 0.014 * Math.sin(x * 6))
  }
  g.computeVertexNormals()
  mesh(cloth, g, new T.MeshStandardMaterial({ color: c, roughness: 1, side: T.DoubleSide }))
  for (let i = -34; i <= 34; i++) {
    const x = i * 0.026
    const h = 0.589 - 0.055 * Math.max(0, (Math.abs(x) - 0.78) * 10)
    rod(
      cloth,
      [x, h, 0.626 + 0.014 * Math.sin(x * 6)],
      [x + 0.007, h - 0.012, 0.68 + 0.009 * Math.sin(i * 51)],
      0.0045,
      tint(c, 1.15),
      0.0035,
      5,
    )
  }
}
function plant(p: Parent, c: string, seed = 61) {
  const rand = rng(seed)
  cyl(p, 0.194, 0.142, 0.313, 0, 0.168, 0, '#decbb0', 36)
  cyl(p, 0.181, 0.181, 0.016, 0, 0.327, 0, '#5c4836')
  torus(p, 0, 0.327, 0, 0.184, 0.013, '#ead6b8')
  cyl(p, 0.156, 0.16, 0.026, 0, 0.013, 0, '#b58a63')
  for (let s = 0; s < 5; s++) {
    const phase = s * 2.39
    const high = 1.05 - s * 0.093
    const xc = 0.135 * Math.sin(phase),
      zc = 0.136 * Math.cos(phase)
    rod(p, [0, 0.32, 0], [xc, high, zc], 0.013, '#6f7642', 0.004)
    for (let j = 0; j < 6; j++) {
      const a = phase + j * 2.55,
        k = 0.36 + 0.122 * j
      const root: Point = [xc * k, 0.32 + k * (high - 0.32), zc * k]
      const x = root[0] + Math.cos(a) * 0.087,
        y = root[1] + 0.034,
        z = root[2] + Math.sin(a) * 0.087
      rod(p, root, [x, y, z], 0.005, '#597443', 0.003, 6)
      const leaf = group(p, x, y, z, -a)
      leaf.rotation.order = 'YXZ'
      leaf.rotation.z = 0.44 + rand() * 0.48
      const blade = ball(leaf, 0.233, 0.035, 0.122, 0.07, 0.016, 0, tint(c, 0.49 + rand() * 0.82), 10)
      blade.rotation.x = (rand() - 0.5) * 1.5
      rod(leaf, [-0.016, 0.034, 0], [0.151, 0.024, 0], 0.0023, '#8a995f', 0.0004, 5)
    }
  }
}
function lamp(p: Parent) {
  cyl(p, 0.121, 0.133, 0.021, 0, 0.01, 0, brass)
  cyl(p, 0.095, 0.113, 0.067, 0, 0.05, 0, '#d0b093')
  ball(p, 0.18, 0.22, 0.18, 0, 0.147, 0, '#d4ba9c')
  cyl(p, 0.039, 0.039, 0.105, 0, 0.278, 0, brass)
  cyl(p, 0.115, 0.176, 0.184, 0, 0.368, 0, '#ffefca', 32)
  torus(p, 0, 0.46, 0, 0.115, 0.004, '#e3ceac')
}
function nightstand(p: Parent, c: string) {
  for (const x of [-0.19, 0.19])
    for (const z of [-0.16, 0.16]) cyl(p, 0.026, 0.019, 0.13, x, 0.065, z, walnut)
  box(p, 0.5, 0.385, 0.445, 0, 0.314, 0, tint(c, 0.68), 0.02)
  for (const y of [0.229, 0.413]) {
    box(p, 0.482, 0.173, 0.023, 0, y, 0.226, c, 0.011)
    cyl(p, 0.013, 0.013, 0.03, 0, y, 0.25, brass).rotation.x = Math.PI * 0.5
  }
  box(p, 0.51, 0.037, 0.46, 0, 0.522, 0, c, 0.015)
  lamp(group(p, 0, 0.54, -0.015))
}
function desk(p: Parent, c: string) {
  for (const x of [-0.615, 0.615])
    for (const z of [-0.24, 0.24]) {
      rod(p, [x, 0.012, z], [x * 0.95, 0.714, z * 0.88], 0.024, tint(c, 0.85), 0.034)
    }
  box(p, 1.4, 0.064, 0.65, 0, 0.728, 0, c, 0.021)
  box(p, 1.225, 0.101, 0.515, 0, 0.653, -0.005, tint(c, 0.86), 0.012)
  for (let i = 0; i < 2; i++) box(p, 0.58, 0.084, 0.04, 0.3 * (i ? 1 : -1), 0.651, 0.248, tint(c, 1.03), 0.01)
  for (const x of [-0.3, 0.3]) box(p, 0.111, 0.014, 0.022, x, 0.658, 0.277, walnut, 0.004)
  box(p, 0.712, 0.007, 0.363, -0.003, 0.765, 0.057, '#847663', 0.003)
  const laptop = group(p, -0.028, 0.77, 0.049, -0.11)
  box(laptop, 0.394, 0.012, 0.257, 0, 0.007, 0, '#b7b8b2', 0.006)
  box(laptop, 0.355, 0.006, 0.122, 0, 0.016, -0.044, dark, 0.002)
  box(laptop, 0.134, 0.003, 0.077, 0, 0.015, 0.074, '#979d99', 0.002)
  const screen = group(laptop, 0, 0.017, -0.12)
  screen.rotation.x = -0.224
  box(screen, 0.394, 0.254, 0.013, 0, 0.127, 0, '#393e3a', 0.006)
  box(screen, 0.368, 0.226, 0.006, 0, 0.126, 0.008, '#607b76', 0.002)
  ball(screen, 0.079, 0.079, 0.003, 0.078, 0.173, 0.013, '#ecc89b')
  books(p, 0.486, 0.76, -0.104)
  mug(p, 0.47, 0.76, 0.159)
  cyl(p, 0.097, 0.099, 0.018, -0.55, 0.77, -0.13, dark)
  rod(p, [-0.55, 0.78, -0.13], [-0.64, 1.19, -0.15], 0.012, dark)
  rod(p, [-0.64, 1.19, -0.15], [-0.376, 1.335, -0.118], 0.013, dark)
  cyl(p, 0.048, 0.103, 0.125, -0.36, 1.294, -0.12, dark).rotation.z = 0.5
}
function chair(p: Parent, c: string) {
  for (const x of [-0.2, 0.2])
    for (const z of [-0.206, 0.206]) rod(p, [x, 0, z], [0.83 * x, 0.44, 0.85 * z], 0.021, c, 0.024)
  box(p, 0.478, 0.065, 0.458, 0, 0.43, 0, c, 0.031, 2)
  box(p, 0.453, 0.063, 0.432, 0, 0.469, 0.005, '#cfc2a6', 0.03, 2)
  for (const x of [-0.203, 0.203]) rod(p, [x, 0.41, -0.187], [x, 0.814, -0.24], 0.02, c)
  box(p, 0.51, 0.165, 0.07, 0, 0.75, -0.222, c, 0.032, 2).rotation.x = -0.12
  for (const x of [-0.22, 0.22]) {
    rod(p, [x, 0.42, 0.156], [x, 0.643, 0.171], 0.015, c)
    box(p, 0.044, 0.041, 0.454, x, 0.638, 0, c, 0.017)
  }
}

function sofa(p: Parent, c: string, single: boolean) {
  const w = single ? 0.86 : 1.78
  for (const x of [-1, 1])
    for (const z of [-0.31, 0.31]) cyl(p, 0.034, 0.027, 0.167, x * (w / 2 - 0.112), 0.084, z, walnut)
  box(p, w - 0.06, 0.124, 0.76, 0, 0.196, 0, tint(c, 0.83), 0.052, 2)
  box(p, w - 0.04, 0.5, 0.21, 0, 0.49, -0.318, c, 0.088, 2)
  for (const sign of [-1, 1]) box(p, 0.132, 0.397, 0.815, (w / 2 - 0.066) * sign, 0.38, 0, c, 0.066, 3)
  for (let i = 0; i < (single ? 1 : 2); i++) {
    const x = single ? 0 : (i - 0.5) * 0.754,
      span = single ? 0.58 : 0.746
    cushion(p, span, 0.177, 0.639, x, 0.328, 0.083, tint(c, 1.05))
    cushion(p, span + 0.018, 0.496, 0.198, x, 0.576, -0.243, c, -0.138)
  }
  const pillow = cushion(
    p,
    0.36,
    0.35,
    0.14,
    single ? -0.065 : -0.48,
    0.55,
    -0.094,
    single ? linen : '#d29761',
    -0.29,
  )
  pillow.rotation.z = 0.175
  pillow.rotation.y = 0.2
}
function wardrobe(p: Parent, c: string) {
  box(p, 1.33, 0.101, 0.547, 0, 0.051, 0, tint(c, 0.62), 0.015)
  box(p, 1.4, 2.034, 0.558, 0, 1.114, -0.021, tint(c, 0.82), 0.018)
  for (const x of [-0.46, 0, 0.46]) {
    box(p, 0.45, 2.006, 0.057, x, 1.115, 0.268, c, 0.009)
    if (x === -0.46) slats(p, 20, 0.442, 1.99, x, 1.113, 0.298, c)
    const px = x === 0.46 ? 0.275 : x + 0.18
    box(p, 0.017, 0.315, 0.027, px, 1.071, 0.315, walnut, 0.005)
  }
  box(p, 1.403, 0.042, 0.61, 0, 2.139, 0, c, 0.008)
}
function shelf(p: Parent, c: string) {
  const r = rng()
  for (const x of [-0.428, 0.428]) box(p, 0.033, 1.7, 0.35, x, 0.85, 0, c, 0.008)
  box(p, 0.844, 1.658, 0.018, 0, 0.858, -0.165, tint(c, 0.65))
  for (let i = 0; i < 6; i++) {
    const y = 0.076 + i * 0.321
    box(p, 0.884, 0.038, 0.35, 0, y, 0, c, 0.005)
    if (i === 5) break
    let x = -0.383
    for (let j = 0; j < (i % 2 ? 6 : 11); j++) {
      const h = 0.15 + r() * 0.102,
        w = 0.033 + r() * 0.035
      box(p, w, h, 0.183, x + w / 2, y + 0.02 + h / 2, 0.027, bookColors[Math.floor(r() * 7)], 0.004)
      x += w + 0.005
    }
    if (i % 2) books(p, 0.24, y + 0.02, 0.04)
  }
}
function dresser(p: Parent, c: string) {
  for (const x of [-0.529, 0.529])
    for (const z of [-0.17, 0.17]) cyl(p, 0.032, 0.019, 0.15, x, 0.075, z, walnut)
  box(p, 1.334, 0.616, 0.426, 0, 0.459, -0.018, tint(c, 0.7), 0.018)
  for (let y = 0; y < 3; y++)
    for (const x of [-0.328, 0.328]) {
      box(p, 0.645, 0.186, 0.045, x, 0.266 + y * 0.192, 0.211, c, 0.009)
      box(p, 0.13, 0.012, 0.02, x, 0.266 + y * 0.192, 0.242, brass, 0.004)
    }
  box(p, 1.35, 0.042, 0.47, 0, 0.779, 0, c, 0.01)
}
function tv(p: Parent, c: string) {
  const base = group(p)
  dresser(base, c)
  base.scale.set(1.222, 0.65, 0.87)
  box(p, 1.28, 0.74, 0.051, 0, 0.957, 0, '#262a29', 0.018)
  box(p, 1.255, 0.713, 0.004, 0, 0.956, 0.027, '#3c464c')
  for (const x of [-0.43, 0.43])
    for (const z of [-0.09, 0.09]) rod(p, [x, 0.611, 0], [1.1 * x, 0.52, z], 0.014, dark)
}
function rug(p: Parent, c: string) {
  const texture = canvasTexture(768, 512, (ctx) => {
    const rand = rng(112)
    ctx.fillStyle = c
    ctx.fillRect(0, 0, 768, 512)
    for (let i = 0; i < 92000; i++) {
      ctx.globalAlpha = rand() * 0.23
      ctx.fillStyle = rand() > 0.5 ? '#6e5137' : 'white'
      ctx.fillRect(rand() * 768, rand() * 512, 1 + rand() * 4, 1.5)
    }
    ctx.globalAlpha = 0.52
    ctx.strokeStyle = tint(c, 0.47)
    for (const offset of [9, 17, 29, 35]) {
      ctx.lineWidth = offset === 29 ? 3 : 1.5
      ctx.strokeRect(offset, offset, 768 - 2 * offset, 512 - 2 * offset)
    }
    ctx.globalAlpha = 0.22
    ctx.lineWidth = 2
    for (let i = 0; i < 9; i++)
      for (let j = 0; j < 5; j++) {
        const x = 80 + i * 76,
          y = 78 + j * 89
        ctx.beginPath()
        ctx.moveTo(x, y - 31)
        ctx.lineTo(x + 27, y)
        ctx.lineTo(x, y + 31)
        ctx.lineTo(x - 27, y)
        ctx.closePath()
        ctx.stroke()
      }
  })
  box(p, 2.6, 0.014, 1.9, 0, 0.011, 0, tint(c, 0.78), 0.006)
  const top = mesh(
    p,
    new T.PlaneGeometry(2.596, 1.899),
    new T.MeshStandardMaterial({ map: texture }),
    0,
    0.019,
    0,
  )
  top.rotation.x = -Math.PI / 2
  for (let i = 0; i < 80; i++)
    for (const side of [-1, 1]) box(p, 0.014, 0.007, 0.046, (i - 39.5) * 0.032, 0.01, 0.965 * side, c)
}
export function furniture(item: Item) {
  const p = new T.Group(),
    c = item.color
  switch (item.kind) {
    case 'bed':
      bed(p, c)
      break
    case 'plant':
      plant(p, c)
      break
    case 'lamp':
      cyl(p, 0.166, 0.187, 0.044, 0, 0.022, 0, dark)
      cyl(p, 0.015, 0.015, 1.468, 0, 0.755, 0, brass)
      cyl(p, 0.152, 0.218, 0.27, 0, 1.496, 0, c, 32)
      torus(p, 0, 1.63, 0, 0.153, 0.005, brass)
      break
    case 'nightstand':
      nightstand(p, c)
      break
    case 'desk':
      desk(p, c)
      break
    case 'chair':
      chair(p, c)
      break
    case 'sofa':
    case 'armchair':
      sofa(p, c, item.kind === 'armchair')
      break
    case 'wardrobe':
      wardrobe(p, c)
      break
    case 'shelf':
      shelf(p, c)
      break
    case 'dresser':
      dresser(p, c)
      break
    case 'tv':
      tv(p, c)
      break
    case 'table':
      cyl(p, 0.218, 0.227, 0.373, 0, 0.186, 0, tint(c, 0.8), 32)
      for (let i = 0; i < 32; i++) {
        const a = (2 * Math.PI * i) / 32
        cyl(p, 0.017, 0.018, 0.355, 0.219 * Math.cos(a), 0.19, 0.219 * Math.sin(a), c, 8)
      }
      cyl(p, 0.36, 0.35, 0.055, 0, 0.392, 0, c, 48)
      books(p, -0.105, 0.422, -0.05)
      mug(p, 0.133, 0.42, 0.062)
      break
    case 'bench':
      for (const x of [-0.479, 0.479])
        for (const z of [-0.156, 0.156]) rod(p, [x, 0, z], [x * 0.9, 0.39, z * 0.92], 0.028, walnut)
      box(p, 1.14, 0.07, 0.395, 0, 0.34, 0, oak, 0.024)
      box(p, 1.18, 0.104, 0.42, 0, 0.409, 0, c, 0.05, 2)
      break
    case 'rug':
      rug(p, c)
      break
    default:
      box(p, 0.65, 0.8, 0.55, 0, 0.4, 0, c, 0.055, 2)
      break
  }
  batch(p)
  const m = models[item.kind]
  if (item.kind !== 'rug') shadow(p, m.w, m.d, 0, 0, 0.22, 0.022)
  fitFurniture(p, item)
  return p
}
export function fitFurniture(p: T.Group, i: Item) {
  const m = models[i.kind as Kind]
  p.scale.set(i.w / m.w, i.h / m.h, i.d / m.d)
}
