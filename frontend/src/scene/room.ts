import * as T from 'three'
import { openings, walls, wallFrame, type Room } from '../domain'
import { batch, box, canvasTexture, cyl, group, mesh, rng, tint, type Parent } from './shapes'

const trim = '#faf8f0'
function flooring(r: Room) {
  const tex = canvasTexture(1536, 1536, (c) => {
    const rand = rng(444)
    c.fillStyle = r.floor
    c.fillRect(0, 0, 1536, 1536)
    if (r.flooring === 'plain') return
    c.lineWidth = 1
    if (r.flooring === 'wood') {
      c.strokeStyle = 'rgba(78,45,17,.27)'
      const h = 1536 / Math.round(r.depth / 0.188),
        length = (1536 * 1.18) / r.width
      for (let row = 0; row < Math.round(r.depth / 0.188); row++) {
        let s = -length * rand()
        while (s < 1536) {
          const w = length * (0.82 + rand() * 0.5)
          c.fillStyle = tint(r.floor, 0.84 + rand() * 0.25)
          c.fillRect(s, row * h, w, h)
          c.strokeRect(s, row * h, w, h)
          for (let i = 0; i < Math.max(8, h * 0.86); i++) {
            const left = s + rand() * w * 0.52,
              y = row * h + rand() * h
            c.strokeStyle = rand() < 0.34 ? 'rgba(91,38,5,.063)' : 'rgba(255,248,222,.112)'
            c.beginPath()
            c.moveTo(left, y)
            c.bezierCurveTo(
              left + rand() * w * 0.25,
              y + rand() * 4 - 2,
              s + w * 0.69,
              y + rand() * 4 - 2,
              s + w * (0.56 + 0.42 * rand()),
              y,
            )
            c.stroke()
          }
          c.strokeStyle = 'rgba(78,45,17,.26)'
          s += w
        }
      }
    } else {
      const x = 1536 / Math.max(2, Math.round(r.width / 0.6)),
        y = 1536 / Math.max(2, Math.round(r.depth / 0.6))
      c.fillStyle = tint(r.floor, 0.64)
      c.fillRect(0, 0, 1536, 1536)
      for (let i = 0; i < 1536; i += x)
        for (let j = 0; j < 1536; j += y) {
          c.fillStyle = tint(r.floor, 0.96 + 0.08 * rand())
          c.fillRect(i + 1, j + 1, x - 2, y - 2)
        }
    }
    for (let i = 0; i < 45000; i++) {
      c.fillStyle = rand() > 0.5 ? 'rgba(255,249,230,.12)' : 'rgba(38,19,4,.035)'
      c.fillRect(rand() * 1536, rand() * 1536, 2, 2)
    }
  })
  return new T.MeshStandardMaterial({ map: tex, roughness: 0.88 })
}
function painting(parent: Parent, x: number, y: number, z: number, k: number, w: number) {
  const a = group(parent, x, y, z),
    h = w * 1.32
  box(a, w + 0.045, h + 0.045, 0.054, 0, 0, 0, '#835638', 0.008)
  box(a, w, h, 0.014, 0, 0, 0.027, '#fff6e2')
  const texture = canvasTexture(360, 480, (c) => {
    c.fillStyle = k ? '#e8dec7' : '#f6eedc'
    c.fillRect(0, 0, 360, 480)
    c.fillStyle = k ? '#d48d5f' : '#d88958'
    c.beginPath()
    c.arc(k ? 132 : 232, k ? 147 : 135, k ? 87 : 71, 0, Math.PI * 2)
    c.fill()
    if (!k) {
      c.fillStyle = '#beaa87'
      c.beginPath()
      c.moveTo(-4, 122)
      c.bezierCurveTo(154, 205, 197, 374, 399, 218)
      c.lineTo(380, 504)
      c.lineTo(-4, 501)
      c.fill()
      c.fillStyle = '#678378'
      c.beginPath()
      c.moveTo(-4, 361)
      c.bezierCurveTo(128, 405, 278, 162, 400, 204)
      c.lineTo(380, 500)
      c.lineTo(-4, 501)
      c.fill()
      c.fillStyle = '#354d40'
      c.beginPath()
      c.moveTo(-8, 290)
      c.bezierCurveTo(201, 244, 201, 466, 390, 368)
      c.lineTo(380, 500)
      c.lineTo(-4, 501)
      c.fill()
    } else {
      c.strokeStyle = '#42594b'
      c.lineWidth = 6
      c.beginPath()
      c.moveTo(52, 486)
      c.bezierCurveTo(68, 343, 249, 305, 260, 42)
      c.stroke()
      c.fillStyle = '#496652'
      for (let j = 0; j < 7; j++) {
        const cx = 83 + j * 27,
          cy = 401 - j * 48,
          side = j % 2 ? 1 : -1
        c.beginPath()
        c.moveTo(cx, cy)
        c.quadraticCurveTo(cx + side * 124, cy - 6, cx + side * 86, cy - 91)
        c.quadraticCurveTo(cx + side * 44, cy - 97, cx, cy)
        c.fill()
      }
    }
  })
  mesh(a, new T.PlaneGeometry(w * 0.833, h * 0.867), new T.MeshBasicMaterial({ map: texture }), 0, 0, 0.035)
}
function windowUnit(p: Parent, w: number, bottom: number, h: number) {
  const sky = canvasTexture(512, 384, (c) => {
    const grad = c.createLinearGradient(0, 0, 0, 384)
    grad.addColorStop(0, '#cbdfeb')
    grad.addColorStop(0.54, '#fdfff7')
    grad.addColorStop(1, '#b3c4a1')
    c.fillStyle = grad
    c.fillRect(0, 0, 512, 384)
    const rand = rng(19)
    for (let i = 0; i < 1300; i++) {
      const x = rand() * 512,
        y = rand() * 191 + 197 - Math.pow(Math.abs(x - 238) / 227, 2) * 122
      c.fillStyle = rand() > 0.5 ? 'rgba(102,143,86,.112)' : 'rgba(210,231,171,.21)'
      c.beginPath()
      c.arc(x, y, rand() * 22, 0, Math.PI * 2)
      c.fill()
    }
  })
  const pane = mesh(
    p,
    new T.PlaneGeometry(w, h),
    new T.MeshBasicMaterial({ map: sky }),
    0,
    bottom + h / 2,
    -0.116,
  )
  pane.castShadow = false
  for (let i = 0; i <= 3; i++)
    box(p, 0.05, h + 0.06, 0.123, (i / 3 - 0.5) * w, bottom + h / 2, -0.027, trim, 0.006)
  for (const v of [0, 0.7, 1]) box(p, w + 0.054, 0.056, 0.124, 0, bottom + h * v, -0.027, trim, 0.006)
  box(p, w + 0.16, 0.067, 0.254, 0, bottom, 0.036, '#faf7eb', 0.006)
  cyl(p, 0.017, 0.017, w + 0.564, 0, bottom + h + 0.162, 0.106, '#a18e71').rotation.z = Math.PI / 2
  for (const sign of [-1, 1]) {
    const drape = group(p, sign * (w / 2 + 0.041), 0, 0.147)
    const ht = bottom + h + 0.06
    const geo = new T.PlaneGeometry(0.365, ht, 52, 16)
    const pos = geo.getAttribute('position')
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i),
        y = pos.getY(i),
        q = 1 - y / ht
      pos.setXYZ(
        i,
        x * (q * 0.362 + 0.673) + sign * 0.033 * q,
        y + ht * 0.5 + 0.068 + Math.cos(x * 37) * 0.009,
        Math.cos(x * 103) * 0.033 * q + Math.sin(x * 37) * 0.009,
      )
    }
    geo.computeVertexNormals()
    mesh(drape, geo, new T.MeshStandardMaterial({ color: '#efe6d7', roughness: 1, side: T.DoubleSide }))
  }
}
function door(p: Parent, w: number, h: number) {
  const wood = '#bc946e'
  box(p, w + 0.103, h + 0.07, 0.088, 0, h * 0.5, 0.025, '#967552', 0.008)
  box(p, w, h, 0.066, 0, h * 0.5, 0.067, wood, 0.006)
  for (const x of [-w * 0.41, w * 0.41]) box(p, 0.01, h, 0.004, x, h * 0.5, 0.101, '#ac815b')
  box(p, 0.044, 0.134, 0.016, w * 0.343, h * 0.48, 0.108, '#63594f', 0.005)
  cyl(p, 0.015, 0.015, 0.062, w * 0.345, h * 0.485, 0.132, '#494039').rotation.x = Math.PI / 2
  box(p, 0.129, 0.022, 0.025, w * 0.303, h * 0.485, 0.162, '#383a34', 0.009)
}

export function roomShell(r: Room) {
  const p = new T.Group(),
    w = r.width,
    d = r.depth,
    h = r.height
  const cut = group(p)
  const base = group(p)
  box(base, w + 0.18, 0.188, d + 0.18, -0.076, -0.105, -0.076, '#e3ddd2', 0.014)
  box(base, w + 0.006, 0.047, d + 0.006, 0, -0.024, 0, tint(r.floor, 0.9), 0.004)
  const floor = mesh(base, new T.PlaneGeometry(w, d), flooring(r))
  floor.rotation.x = -Math.PI / 2
  floor.castShadow = false
  const makeWall = (obj: Parent, width: number, x: number, y: number, height: number, col: string) => {
    if (width <= 0.006 || height <= 0.006) return
    box(obj, width, height, 0.145, x, y + height / 2, -0.073, col)
  }
  const openingsByType = openings(r)
  const panels = walls.map((side) => {
    const frame = wallFrame(r, side)
    const angle = (frame.yaw * Math.PI) / 180
    const panel = group(p, frame.x, 0, frame.z, angle)
    const plan = group(cut, frame.x, 0, frame.z, angle)
    const length = frame.length
    const hasWindow = r.window && openingsByType.window.wall === side
    const hasDoor = r.door && openingsByType.door.wall === side
    const color = side === 'back' || side === 'front' ? tint(r.wall, 0.95) : r.wall
    const edge = side === 'back' || side === 'front' ? 0.145 : 0
    const half = length / 2 + edge
    const { offset: wx, width: ww } = openingsByType.window
    if (hasWindow) {
      const bottom = Math.min(h * 0.37, 0.949),
        wh = Math.min(h - bottom - 0.315, 1.324)
      const start = wx - ww / 2,
        end = wx + ww / 2
      makeWall(panel, half + start, (-half + start) / 2, 0, h, color)
      makeWall(panel, half - end, (end + half) / 2, 0, h, color)
      makeWall(panel, ww, wx, 0, bottom, color)
      makeWall(panel, ww, wx, bottom + wh, h - wh - bottom, color)
      windowUnit(group(panel, wx, 0, 0), ww, bottom, wh)
      box(plan, ww, 0.04, 0.08, wx, 0.062, -0.073, '#b0ddea')
    } else makeWall(panel, half * 2, 0, 0, h, color)
    box(panel, length, 0.105, 0.026, 0, 0.053, 0.012, trim, 0.006)
    box(panel, half * 2, 0.025, 0.159, 0, h + 0.003, -0.074, trim, 0.006)
    box(plan, half * 2, 0.055, 0.145, 0, 0.02, -0.073, '#9da99e')
    if (hasDoor) {
      const { offset, width } = openingsByType.door
      door(group(panel, offset, 0, 0.009), width, Math.min(2.14, h - 0.112))
      const hinge = offset - width / 2
      const arc = Array.from(
        { length: 37 },
        (_, i) =>
          new T.Vector3(
            hinge + width * Math.cos((i * Math.PI) / 72),
            0.036,
            width * Math.sin((i * Math.PI) / 72),
          ),
      )
      const path = new T.Line(
        new T.BufferGeometry().setFromPoints(arc),
        new T.LineDashedMaterial({ color: 0x526958, dashSize: 0.05, gapSize: 0.032 }),
      )
      path.computeLineDistances()
      plan.add(path)
      box(plan, 0.034, 0.014, width, hinge, 0.032, width / 2, '#788272')
    }
    if (side === 'back' && r.decor && h > 2.19 && w > 3.1) {
      const k = Math.min(0.569, w * 0.119, (h - 1.4) * 0.58)
      for (const sign of [-1, 1]) {
        const x = w * 0.121 + sign * k * 0.616
        if (hasWindow && Math.abs(x - wx) < ww / 2 + k / 2 + 0.26) continue
        if (hasDoor && Math.abs(x - openingsByType.door.offset) < 0.51 + k / 2) continue
        painting(panel, x, Math.max(1.63, h * 0.681), 0.005, sign === -1 ? 1 : 0, k)
      }
    }
    batch(panel)
    return { panel, normal: new T.Vector3(Math.sin(angle), 0, Math.cos(angle)) }
  })
  // Ground shadow around the cutaway. Drawn on a transparent plane so the editor grid remains visible.
  const shadowMap = canvasTexture(512, 512, (c) => {
    const d = c.createImageData(512, 512)
    for (let i = 0; i < 512 * 512; i++) {
      const dx = Math.abs((i % 512) - 254) - 178,
        dy = Math.abs(Math.floor(i / 512) - 258) - 178
      const f = Math.hypot(Math.max(0, dx), Math.max(0, dy))
      const alpha = 0.2 * Math.exp(-(f * f) / 330) + 0.102 * Math.exp(-(f * f) / 1900)
      d.data.set([72, 56, 38, alpha * 255], i * 4)
    }
    c.putImageData(d, 0, 0)
  })
  const shade = mesh(
    base,
    new T.PlaneGeometry((w + 0.13) * 1.43, (d + 0.13) * 1.43),
    new T.MeshBasicMaterial({ map: shadowMap, transparent: true, depthWrite: false }),
    -0.074,
    -0.211,
    -0.06,
  )
  shade.rotation.x = -Math.PI * 0.5
  shade.castShadow = false
  shade.userData.pass = true
  batch(base)
  batch(cut)
  const interior = group(p)
  box(interior, w + 0.32, 0.12, d + 0.32, 0, h + 0.06, 0, '#f9f7f0')
  for (const sign of [-1, 1]) {
    box(interior, w, 0.04, 0.04, 0, h - 0.02, sign * (d / 2 - 0.02), trim, 0.006)
    box(interior, 0.04, 0.04, d, sign * (w / 2 - 0.02), h - 0.02, 0, trim, 0.006)
  }
  cyl(interior, 0.21, 0.21, 0.048, 0, h - 0.024, 0, '#d2cec3', 36)
  cyl(interior, 0.195, 0.185, 0.032, 0, h - 0.056, 0, new T.MeshBasicMaterial({ color: '#fffced' }), 36)
  batch(interior)
  interior.traverse((o) => {
    o.castShadow = false
  })
  interior.visible = false
  return { p, panels, cut, interior }
}
export function illuminate(scene: T.Scene, quality = 1536) {
  const ambient = new T.HemisphereLight(0xfffcf5, 0xf3e7da, 1.89)
  const sun = new T.DirectionalLight(0xfff2db, 2.16)
  sun.position.set(-4.3, 6, 2.35)
  sun.castShadow = true
  sun.shadow.mapSize.set(quality, quality)
  Object.assign(sun.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, near: 0.1, far: 21 })
  sun.shadow.camera.updateProjectionMatrix()
  sun.shadow.normalBias = 0.012
  sun.shadow.bias = -0.00025
  sun.shadow.radius = 3.3
  const fill = new T.DirectionalLight(0xf7fcff, 1.03)
  fill.position.set(3, 5, 4)
  scene.add(ambient, sun, fill)
  return sun
}
