import * as T from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

export type Parent = T.Object3D
export type Point = [number, number, number]
const materials = new Map<string, T.Material>()
const simple = new WeakSet<T.Material>()
export function material(c: string) {
  if (!materials.has(c)) {
    const m = new T.MeshStandardMaterial({ color: c, roughness: 0.85 })
    simple.add(m)
    materials.set(c, m)
  }
  return materials.get(c)!
}
export function group(parent: Parent, x = 0, y = 0, z = 0, yaw = 0) {
  const result = new T.Group()
  result.position.set(x, y, z)
  result.rotation.y = yaw
  parent.add(result)
  return result
}
export function tint(c: string, amount: number) {
  return '#' + new T.Color(c).multiplyScalar(amount).getHexString()
}
export function rng(seed = 42) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
}
export function mesh(parent: Parent, g: T.BufferGeometry, color: string | T.Material, x = 0, y = 0, z = 0) {
  const m = new T.Mesh(g, typeof color === 'string' ? material(color) : color)
  m.castShadow = true
  m.receiveShadow = true
  m.position.set(x, y, z)
  parent.add(m)
  return m
}
export function box(
  p: Parent,
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  c: string | T.Material,
  r = 0,
  s = 1,
) {
  return mesh(
    p,
    r > 0 ? new RoundedBoxGeometry(w, h, d, s, Math.min(r, w / 2, h / 2, d / 2)) : new T.BoxGeometry(w, h, d),
    c,
    x,
    y,
    z,
  )
}
export function cyl(
  p: Parent,
  rt: number,
  rb: number,
  h: number,
  x: number,
  y: number,
  z: number,
  c: string | T.Material,
  n = 24,
) {
  return mesh(p, new T.CylinderGeometry(rt, rb, h, n), c, x, y, z)
}
export function ball(
  p: Parent,
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  c: string | T.Material,
  n = 14,
) {
  const v = mesh(p, new T.SphereGeometry(1, n, Math.round(n * 0.72)), c, x, y, z)
  v.scale.set(w / 2, h / 2, d / 2)
  return v
}
export function rod(
  p: Parent,
  start: Point,
  end: Point,
  radius: number,
  c: string | T.Material,
  r2 = radius,
  n = 10,
) {
  const a = new T.Vector3(...start),
    b = new T.Vector3(...end)
  const m = cyl(p, r2, radius, a.distanceTo(b), (a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2, c, n)
  m.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), b.sub(a).normalize())
  return m
}
export function torus(p: Parent, x: number, y: number, z: number, r: number, t: number, c: string) {
  const m = mesh(p, new T.TorusGeometry(r, t, 7, 32), c, x, y, z)
  m.rotation.x = Math.PI * 0.5
  return m
}
export function canvasTexture(w: number, h: number, draw: (a: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  draw(canvas.getContext('2d')!)
  const tex = new T.CanvasTexture(canvas)
  tex.colorSpace = T.SRGBColorSpace
  tex.anisotropy = 8
  return tex
}
const combinedMaterial = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.88 })
// Batch solid details per item. A desk with 90 parts still uses one draw call.
export function batch(p: T.Group) {
  p.updateWorldMatrix(true, true)
  const inverse = p.matrixWorld.clone().invert()
  const source: T.Mesh[] = [],
    buffers: T.BufferGeometry[] = []
  p.traverse((o) => {
    if (!(o instanceof T.Mesh) || !simple.has(o.material)) return
    const b = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry
    b.applyMatrix4(new T.Matrix4().multiplyMatrices(inverse, o.matrixWorld))
    b.deleteAttribute('uv')
    const position = b.getAttribute('position'),
      normals = b.getAttribute('normal')
    const colors = new Float32Array(position.count * 3)
    const col = o.material.color
    for (let i = 0; i < position.count; i++) {
      const shade = 1 - 0.08 * Math.max(0, -normals.getY(i)) - 0.12 * Math.max(0, 1 - position.getY(i) * 6)
      colors[3 * i] = col.r * shade
      colors[3 * i + 1] = col.g * shade
      colors[3 * i + 2] = col.b * shade
    }
    b.setAttribute('color', new T.BufferAttribute(colors, 3))
    buffers.push(b)
    source.push(o)
  })
  if (buffers.length) {
    const baked = mergeGeometries(buffers)
    for (const o of source) {
      o.geometry.dispose()
      o.removeFromParent()
    }
    for (const b of buffers) b.dispose()
    mesh(p, baked, combinedMaterial)
  }
  return p
}
let ao: T.CanvasTexture
export function shadow(p: Parent, w: number, d: number, x = 0, z = 0, opacity = 0.21, y = 0.003) {
  ao ??= canvasTexture(128, 128, (ctx) => {
    const data = ctx.createImageData(128, 128)
    for (let i = 0; i < 128 * 128; i++) {
      const dx = Math.max(0, Math.abs((i % 128) - 63.5) - 27) / 36,
        dy = Math.max(0, Math.abs(Math.floor(i / 128) - 63.5) - 27) / 36
      data.data.set([46, 28, 17, Math.round(Math.exp(-5 * (dx * dx + dy * dy)) * 255)], i * 4)
    }
    ctx.putImageData(data, 0, 0)
  })
  const m = mesh(
    p,
    new T.PlaneGeometry(w * 1.85, d * 1.85),
    new T.MeshBasicMaterial({ map: ao, transparent: true, opacity, depthWrite: false }),
    x,
    y,
    z,
  )
  m.rotation.x = -Math.PI / 2
  m.receiveShadow = m.castShadow = false
  m.userData.pass = true
  return m
}
export function dispose(root: T.Object3D) {
  root.traverse((o) => {
    if (o.userData.spark) {
      o.userData.release?.()
      return
    }
    if (o instanceof T.Mesh || o instanceof T.Line || o instanceof T.Sprite) {
      if (!(o instanceof T.Sprite)) o.geometry?.dispose()
      const mats = Array.isArray(o.material) ? o.material : [o.material]
      for (const mat of mats) {
        if (mat === combinedMaterial || simple.has(mat)) continue
        if (mat?.map && mat.map !== ao) mat.map.dispose()
        mat?.dispose()
      }
    }
  })
  root.removeFromParent()
}
