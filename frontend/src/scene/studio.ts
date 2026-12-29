import * as T from 'three'
import {
  bound,
  clamp,
  cm,
  issues,
  round,
  type Design,
  type Mode,
  type View,
  type Item,
  makeItem,
  type Kind,
} from '../domain'
import { furniture, fitFurniture } from './furniture'
import { roomShell, illuminate } from './room'
import { dispose } from './shapes'
import { fitMesh, loadMesh, releaseMesh, type RoomMesh } from './mesh'
import { Walker, blocked, type Step } from './walk'
import { framePerspective } from './perspective'
export type MeshState = 'loading' | 'ready' | 'failed'

interface Callbacks {
  select: (id: string | null) => void
  move: (id: string, x: number, z: number, yaw?: number) => void
  zoom: (n: number) => void
  message: (s: string) => void
  hover: (s: string) => void
  carry: (active: boolean) => void
  meshState: (id: string, state: MeshState) => void
}
interface StageOptions {
  design: Design
  mode: Mode
  view: View
  selected: string | null
  snap: boolean
  walls: boolean
  dimensions: boolean
}
interface Bundle {
  root: T.Group
  visual: T.Group
  key: string
  model?: RoomMesh
  download?: AbortController
}
type Action = 'move' | 'orbit' | 'pan' | 'measure' | 'click'
type Gesture = {
  action: Action
  start: T.Vector2
  last: T.Vector2
  point: T.Vector3 | null
  object?: Item
  moved: boolean
}
const shift = new T.Vector3()
const zero = new T.Vector3()
const floor = new T.Plane(new T.Vector3(0, 1, 0), 0)
const rad = Math.PI / 180
const visibleHit = (o: T.Object3D) => {
  let node: T.Object3D | null = o
  while (node) {
    if (!node.visible || node.userData.pass) return false
    node = node.parent
  }
  return true
}

export class Studio {
  canvas: HTMLCanvasElement
  container: HTMLElement
  dims: HTMLDivElement
  measureLabel: HTMLDivElement
  scene = new T.Scene()
  plan = new T.OrthographicCamera(-5, 5, 5, -5, 0.01, 200)
  perspective = new T.PerspectiveCamera(32, 1, 0.015, 200)
  camera: T.PerspectiveCamera | T.OrthographicCamera = this.perspective
  renderer: T.WebGLRenderer
  light: T.DirectionalLight
  root?: ReturnType<typeof roomShell>
  map = new Map<string, Bundle>()
  raycaster = new T.Raycaster()
  resize: ResizeObserver
  frame = 0
  disposed = false
  azimuth = 0.636
  elevation = 0.553
  pan = new T.Vector3()
  eyes = new T.PerspectiveCamera(69, 1, 0.025, 90)
  walker = new Walker()
  private held?: { item: Item; distance: number }
  private walkFrame = 0
  private lastWalk = 0
  scale = 1
  frameWidth = 10
  viewWidth = 1
  viewHeight = 1
  gesture?: Gesture
  activeTouches = new Map<number, T.Vector2>()
  sel = new T.Group()
  meas = new T.Group()
  m1: T.Vector3 | null = null
  m2: T.Vector3 | null = null
  state!: StageOptions
  callbacks: Callbacks

  constructor(element: HTMLElement, cbs: Callbacks) {
    this.container = element
    this.callbacks = cbs
    this.renderer = new T.WebGLRenderer({
      alpha: true,
      antialias: true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    })
    const canvas = (this.canvas = this.renderer.domElement)
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = T.PCFShadowMap
    canvas.setAttribute('aria-label', 'Studio interaktif Roomcraft')
    canvas.setAttribute('role', 'application')
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1))
    element.append(canvas)
    this.dims = document.createElement('div')
    this.dims.className = 'dimensions'
    for (let n = 0; n < 2; n++) this.dims.appendChild(document.createElement('span'))
    this.measureLabel = document.createElement('div')
    this.measureLabel.className = 'measured'
    this.measureLabel.hidden = true
    element.append(this.dims, this.measureLabel)
    this.light = illuminate(this.scene, 2048)
    this.scene.add(this.sel, this.meas)
    window.addEventListener('blur', this.stopWalking)
    this.resize = new ResizeObserver(this.size)
    this.resize.observe(element)
    this.size()
    canvas.addEventListener('pointerdown', this.down)
    canvas.addEventListener('pointermove', this.move)
    canvas.addEventListener('pointerup', this.up)
    canvas.addEventListener('pointercancel', this.cancel)
    canvas.addEventListener('contextmenu', this.noMenu)
    canvas.addEventListener('wheel', this.wheel, { passive: false })
  }
  private noMenu = (e: MouseEvent) => e.preventDefault()
  private size = () => {
    const { clientWidth: w, clientHeight: h } = this.container
    if (w === this.viewWidth && h === this.viewHeight) return
    this.viewWidth = Math.max(1, w)
    this.viewHeight = Math.max(1, h)
    this.renderer.setSize(this.viewWidth, this.viewHeight)
    this.adjust()
  }
  private schedule = () => {
    if (!this.frame && !this.disposed)
      this.frame = requestAnimationFrame(() => {
        this.frame = 0
        if (this.disposed) return
        this.renderer.render(this.scene, this.camera)
      })
  }
  private async attachMesh(entry: Bundle, item: Item) {
    if (!item.mesh) return
    const request = (entry.download = new AbortController())
    this.callbacks.meshState(item.id, 'loading')
    try {
      const model = await loadMesh(item.mesh, request.signal)
      if (this.disposed || this.map.get(item.id) !== entry) {
        releaseMesh(model.pivot)
        return
      }
      entry.model = model
      const current = this.state.design.items.find((i) => i.id === item.id) ?? item
      fitMesh(model, current)
      for (const part of entry.visual.children) part.visible = !!part.userData.pass
      entry.root.add(model.pivot)
      this.callbacks.meshState(item.id, 'ready')
      this.schedule()
    } catch {
      if (!this.disposed && this.map.get(item.id) === entry) {
        this.callbacks.meshState(item.id, 'failed')
        this.callbacks.message('Model ' + item.name + ' gagal dimuat. Tampilan sementara memakai katalog.')
      }
    } finally {
      entry.download = undefined
    }
  }
  private release(entry: Bundle) {
    entry.download?.abort()
    if (entry.model) releaseMesh(entry.model.pivot)
    dispose(entry.root)
  }
  retryMesh(id: string) {
    const item = this.state.design.items.find((i) => i.id === id)
    const entry = this.map.get(id)
    if (item?.mesh && entry && !entry.download && !entry.model) void this.attachMesh(entry, item)
  }
  private updateEyes() {
    if (!this.root) return
    for (const wall of this.root.panels) wall.panel.visible = true
    this.root.cut.visible = false
    this.dims.hidden = true
    const eyes = this.eyes
    this.camera = eyes
    const { x, z, pitch, yaw } = this.walker
    eyes.position.set(x, Math.min(1.58, this.state.design.room.height - 0.25), z)
    eyes.rotation.set(pitch, yaw, 0, 'YXZ')
    eyes.aspect = this.viewWidth / this.viewHeight
    eyes.fov = eyes.aspect < 1 ? 83 : 69
    eyes.updateProjectionMatrix()
    eyes.updateMatrixWorld(true)
    this.previewMove()
    this.schedule()
  }
  private travel = (time: number) => {
    this.walkFrame = 0
    if (this.disposed || !this.walker.keys.size || this.state.view !== 'walk') return
    const dt = (time - this.lastWalk) / 1000
    this.lastWalk = time
    this.walker.advance(dt, this.state.design, this.held?.item.id)
    this.updateEyes()
    this.walkFrame = requestAnimationFrame(this.travel)
  }
  step(key: Step, down: boolean) {
    if (!down) {
      this.walker.keys.delete(key)
      return
    }
    if (this.state.view !== 'walk') return
    this.walker.keys.add(key)
    if (!this.walkFrame) {
      this.lastWalk = performance.now()
      this.walkFrame = requestAnimationFrame(this.travel)
    }
  }
  stopWalking = () => {
    this.walker.keys.clear()
    if (this.walkFrame) cancelAnimationFrame(this.walkFrame)
    this.walkFrame = 0
  }
  private previewMove() {
    if (!this.held) return
    const { item, distance } = this.held
    const { x, z, yaw } = this.walker
    const snap = (n: number) => (this.state.snap ? Math.round(n * 20) / 20 : round(n))
    const next = bound(
      { ...item, x: snap(x - Math.sin(yaw) * distance), z: snap(z - Math.cos(yaw) * distance) },
      this.state.design.room,
    )
    this.held.item = next
    const bundle = this.map.get(item.id)
    if (!bundle) return
    bundle.root.position.set(next.x, next.lift ?? 0, next.z)
    bundle.root.rotation.y = next.yaw * rad
    this.mark(next)
    this.callbacks.hover(issues(next, this.state.design))
  }
  grab() {
    if (this.state.view !== 'walk') return
    if (this.held) {
      const { item } = this.held
      if (blocked(this.walker.x, this.walker.z, [item])) {
        this.callbacks.message('Geser barang lebih jauh sebelum meletakkannya.')
        return
      }
      this.held = undefined
      this.callbacks.carry(false)
      this.callbacks.hover('')
      this.callbacks.move(item.id, item.x, item.z, item.yaw)
      return
    }
    const chosen =
      this.state.design.items.find((i) => i.id === this.state.selected) ??
      this.pick(new T.Vector2(this.viewWidth / 2, this.viewHeight / 2))
    if (!chosen) {
      this.callbacks.message('Arahkan titik tengah ke furnitur atau klik barangnya.')
      return
    }
    if (chosen.locked) {
      this.callbacks.message('Buka kunci furnitur dulu.')
      return
    }
    this.callbacks.select(chosen.id)
    const near = Math.max(0.7, Math.hypot(chosen.w, chosen.d) / 2 + 0.32)
    this.held = {
      item: { ...chosen },
      distance: Math.max(near, Math.min(2.2, Math.hypot(this.walker.x - chosen.x, this.walker.z - chosen.z))),
    }
    this.callbacks.carry(true)
    this.previewMove()
    this.schedule()
  }
  cancelGrab() {
    if (!this.held) return
    const current = this.state.design.items.find((i) => i.id === this.held!.item.id)
    const bundle = this.map.get(this.held.item.id)
    if (current && bundle) {
      bundle.root.position.set(current.x, current.lift ?? 0, current.z)
      bundle.root.rotation.y = current.yaw * rad
    }
    this.held = undefined
    this.callbacks.carry(false)
    this.callbacks.hover('')
    this.mark(current)
    this.schedule()
  }
  turnGrab() {
    if (!this.held) return
    this.held.item.yaw = (this.held.item.yaw + 90) % 360
    this.previewMove()
  }
  reach(delta: number) {
    if (!this.held) return
    this.held.distance = clamp(
      this.held.distance + delta,
      0.45,
      Math.hypot(this.state.design.room.width, this.state.design.room.depth),
    )
    this.previewMove()
  }
  update(next: StageOptions) {
    const previous = this.state
    if (
      this.held &&
      (next.selected !== this.held.item.id || previous?.design !== next.design || next.view !== 'walk')
    )
      this.cancelGrab()
    this.state = next
    const { room, items } = next.design
    const changed = JSON.stringify(room) !== JSON.stringify(previous?.design.room)
    if (!this.root || changed) {
      if (this.root) dispose(this.root.p)
      this.root = roomShell(room)
      this.scene.add(this.root.p)
      const sunWidth = Math.max(5, Math.hypot(room.width, room.depth) * 0.65)
      Object.assign(this.light.shadow.camera, {
        left: -sunWidth,
        right: sunWidth,
        top: sunWidth,
        bottom: -sunWidth,
        near: 0.05,
        far: 90,
      })
      this.light.shadow.camera.updateProjectionMatrix()
      this.light.position
        .set(-4.3, 6, 2.35)
        .normalize()
        .multiplyScalar(sunWidth * 2.1)
    }
    for (const [id, entry] of this.map)
      if (!items.some((i) => i.id === id)) {
        this.release(entry)
        this.map.delete(id)
      }
    for (const i of items) {
      let b = this.map.get(i.id)
      const key = [i.kind, i.color, i.mesh].join('|')
      if (!b || b.key !== key) {
        if (b) this.release(b)
        const root = new T.Group(),
          visual = furniture(i)
        root.name = i.name
        root.add(visual)
        root.userData.item = i.id
        this.scene.add(root)
        b = { root, visual, key }
        this.map.set(i.id, b)
        if (i.mesh) void this.attachMesh(b, i)
      }
      fitFurniture(b.visual, i)
      if (b.model) fitMesh(b.model, i)
      b.root.position.set(i.x, i.lift ?? 0, i.z)
      b.root.rotation.y = i.yaw * rad
    }
    const resized = previous?.design.room.width !== room.width || previous?.design.room.depth !== room.depth
    if (
      previous?.view !== next.view ||
      resized ||
      (next.view === 'walk' &&
        previous?.design !== next.design &&
        blocked(this.walker.x, this.walker.z, items))
    ) {
      this.stopWalking()
      if (next.view === 'walk') this.walker.enter(next.design)
    }
    if (previous?.view !== next.view) {
      this.scale = 1
      this.pan.set(0, 0, 0)
      this.callbacks.zoom(100)
    }
    if (previous?.mode !== next.mode || previous?.view !== next.view) this.clearMeasurement()
    this.canvas.style.cursor =
      next.mode === 'ruler' ? 'crosshair' : next.mode === 'orbit' ? 'grab' : 'default'
    this.mark(items.find((i) => i.id === next.selected))
    this.adjust()
  }
  private mark(i?: Item) {
    if (!i) {
      this.sel.visible = false
      return
    }
    this.sel.visible = true
    const hue = issues(i, this.state.design) ? 0xd65e34 : 0x008966
    this.sel.position.set(i.x, i.lift ?? 0, i.z)
    this.sel.rotation.y = i.yaw * rad
    this.schedule()
    const key = [i.w, i.d, i.kind, hue].join('|')
    if (this.sel.userData.key === key) return
    this.sel.userData.key = key
    for (const child of [...this.sel.children]) dispose(child)
    const h = i.kind === 'rug' ? 0.029 : 0.032
    const w = i.w / 2 + 0.035,
      d = i.d / 2 + 0.035
    const lines = new T.LineLoop(
      new T.BufferGeometry().setFromPoints([
        new T.Vector3(-w, h, -d),
        new T.Vector3(-w, h, d),
        new T.Vector3(w, h, d),
        new T.Vector3(w, h, -d),
      ]),
      new T.LineBasicMaterial({ color: hue, depthTest: false, transparent: true, opacity: 0.94 }),
    )
    lines.renderOrder = 12
    this.sel.add(lines)
    for (const x of [-w, w])
      for (const z of [-d, d]) {
        const bead = new T.Mesh(
          new T.SphereGeometry(0.036, 10, 8),
          new T.MeshBasicMaterial({ color: hue, depthTest: false, transparent: true }),
        )
        bead.position.set(x, h, z)
        bead.renderOrder = 13
        this.sel.add(bead)
      }
  }
  private adjust() {
    if (!this.state || !this.root) return
    const { room } = this.state.design,
      { width: w, depth: d, height: h } = room
    this.root.interior.visible = this.state.view === 'walk'
    if (this.state.view === 'walk') {
      this.updateEyes()
      return
    }
    const isPlan = this.state.view === 'plan'
    const az = isPlan ? 0 : this.azimuth,
      el = isPlan ? Math.PI * 0.5 - 0.00001 : this.elevation
    const dir = new T.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el))
    const right = new T.Vector3(Math.cos(az), 0, -Math.sin(az))
    const up = new T.Vector3().crossVectors(dir, right)
    const show = this.state.walls && !isPlan
    for (const wall of this.root.panels) wall.panel.visible = show && wall.normal.dot(dir) > 0.005
    this.root.cut.visible = !show
    const visibleHeight = show
      ? h
      : Math.max(0.03, ...this.state.design.items.map((i) => (i.lift ?? 0) + i.h))
    const aspect = this.viewWidth / this.viewHeight
    const small = this.viewWidth < 610
    const usedW = small ? 0.915 : 0.86
    const usedH = small ? 0.716 : 0.773
    const focus = new T.Vector3(-0.054, 0, -0.045)
    let distance = 49
    if (isPlan) {
      this.camera = this.plan
      this.frameWidth = Math.max((w + 0.21) / usedW, ((d + 0.32) * aspect) / usedH) / this.scale
      const halfW = this.frameWidth / 2,
        halfH = halfW / aspect
      Object.assign(this.plan, { left: -halfW, right: halfW, top: halfH, bottom: -halfH })
    } else {
      this.camera = this.perspective
      this.perspective.zoom = this.scale
      const frame = framePerspective(
        this.perspective,
        new T.Vector3(w + 0.21, visibleHeight + 0.24, d + 0.21),
        dir,
        right,
        up,
        aspect,
        usedW,
        usedH,
      )
      distance = frame.distance
      this.frameWidth = frame.width / this.scale
      focus.y = visibleHeight * 0.5 - 0.095
      focus.add(frame.offset)
    }
    focus.add(this.pan).addScaledVector(up, (this.frameWidth / (2 * aspect)) * (small ? -0.01 : -0.024))
    const cam = this.camera
    cam.position.copy(focus).addScaledVector(dir, distance)
    cam.lookAt(focus)
    cam.updateProjectionMatrix()
    cam.updateMatrixWorld(true)
    this.dims.hidden = !this.state.dimensions
    if (!this.dims.hidden) {
      const sx = dir.x >= 0 ? 1 : -1,
        sz = dir.z >= 0 ? 1 : -1
      const edge1 = new T.Vector3(0, -0.13, sz * (d * 0.5 + 0.21))
      const edge2 = new T.Vector3(sx * (w * 0.5 + 0.21), -0.13, 0)
      for (const [index, pt] of [edge1, edge2].entries()) {
        const tag = this.dims.children[index] as HTMLSpanElement
        const { x, y } = this.project(pt)
        const tilt = index ? Math.atan2(up.z, right.z) : Math.atan2(up.x, right.x)
        tag.style.left = x + 'px'
        tag.style.top = y + 'px'
        tag.style.transform = 'translate(-50%,-50%) rotate(' + -Math.atan(Math.tan(tilt)) + 'rad)'
        tag.textContent = (index ? d : w).toLocaleString('id-ID', { minimumFractionDigits: 2 }) + ' m'
      }
    }
    this.container.style.setProperty('--azimuth', -az + 'rad')
    this.labelMeasurement()
    this.schedule()
  }
  private project(pt: T.Vector3) {
    const v = pt.clone().project(this.camera)
    return { x: ((v.x + 1) * this.viewWidth) / 2, y: ((1 - v.y) * this.viewHeight) / 2 }
  }
  private cursor(e: { clientX: number; clientY: number }) {
    const rect = this.canvas.getBoundingClientRect()
    return new T.Vector2(e.clientX - rect.left, e.clientY - rect.top)
  }
  private ray(p: T.Vector2) {
    this.raycaster.setFromCamera(
      new T.Vector2((p.x / this.viewWidth) * 2 - 1, 1 - (p.y / this.viewHeight) * 2),
      this.camera,
    )
    return this.raycaster
  }
  private location(p: T.Vector2) {
    return this.ray(p).ray.intersectPlane(floor, new T.Vector3())
  }
  atPosition(x: number, y: number) {
    const p = this.location(this.cursor({ clientX: x, clientY: y }))
    return p ? { x: p.x, z: p.z } : undefined
  }
  private pick(p: T.Vector2) {
    const roots = [...this.map.values()].map((b) => b.root)
    const hits = this.ray(p).intersectObjects(roots, true)
    for (const h of hits) {
      if (!visibleHit(h.object)) continue
      let obj: T.Object3D | null = h.object
      while (obj && !obj.userData.item) obj = obj.parent
      if (obj) return this.state.design.items.find((i) => i.id === obj!.userData.item)
    }
  }

  private down = (e: PointerEvent) => {
    if (!this.state) return
    const p = this.cursor(e)
    this.canvas.setPointerCapture(e.pointerId)
    if (e.pointerType === 'touch') this.activeTouches.set(e.pointerId, p)
    if (this.activeTouches.size > 1) {
      if (this.gesture?.object) this.resetGesture()
      this.gesture = undefined
      return
    }
    const pan = this.state.view !== 'walk' && (e.button !== 0 || e.shiftKey)
    const hit = !pan && this.state.mode === 'select' ? this.pick(p) : undefined
    const object = hit ? { ...hit } : undefined
    const action: Action =
      this.state.view === 'walk'
        ? 'orbit'
        : pan
          ? 'pan'
          : this.state.mode === 'ruler'
            ? 'measure'
            : object
              ? object.locked
                ? 'click'
                : 'move'
              : this.state.view === 'plan'
                ? 'pan'
                : 'orbit'
    this.gesture = { start: p, last: p, point: this.location(p), action, object, moved: false }
    if (action !== 'measure') this.canvas.style.cursor = action === 'move' ? 'move' : 'grabbing'
  }
  private move = (e: PointerEvent) => {
    if (!this.state) return
    const p = this.cursor(e)
    if (this.activeTouches.size === 2) {
      const other = [...this.activeTouches].find(([id]) => id !== e.pointerId)?.[1]
      const prev = this.activeTouches.get(e.pointerId)
      if (other && prev) {
        if (this.state.view === 'walk') this.reach((prev.distanceTo(other) - p.distanceTo(other)) * 0.006)
        else this.zoom(p.distanceTo(other) / Math.max(1, prev.distanceTo(other)))
        this.activeTouches.set(e.pointerId, p)
      }
      return
    }
    if (e.pointerType === 'touch' && this.activeTouches.has(e.pointerId))
      this.activeTouches.set(e.pointerId, p)
    const drag = this.gesture
    if (!drag) {
      if (this.state.mode === 'ruler') {
        if (this.m1 && !this.m2) this.measure(this.location(p))
      } else if (this.state.mode === 'select' && e.pointerType !== 'touch') {
        const hit = this.pick(p)
        this.canvas.style.cursor = hit
          ? hit.locked || this.state.view === 'walk'
            ? 'pointer'
            : 'move'
          : 'grab'
      }
      return
    }
    if (!drag.moved && p.distanceTo(drag.start) < 3) return
    drag.moved = true
    const dx = p.x - drag.last.x,
      dy = p.y - drag.last.y
    drag.last = p
    if (this.state.view === 'walk') {
      this.walker.look(dx, dy)
      this.updateEyes()
    } else if (drag.action === 'orbit') {
      this.azimuth -= dx * 0.008
      this.elevation = clamp(this.elevation + dy * 0.007, 0.145, 1.515)
      this.adjust()
    } else if (drag.action === 'pan') {
      shift
        .set((-dx * this.frameWidth) / this.viewWidth, (dy * this.frameWidth) / this.viewWidth, 0)
        .applyQuaternion(this.camera.quaternion)
      this.pan.add(shift)
      this.adjust()
    } else if (drag.action === 'move' && drag.point && drag.object) {
      const location = this.location(p),
        item = drag.object
      if (!location) return
      const snap = (v: number) => (this.state.snap && !e.altKey ? Math.round(v * 20) / 20 : round(v))
      const next = bound(
        { ...item, x: snap(item.x + location.x - drag.point.x), z: snap(item.z + location.z - drag.point.z) },
        this.state.design.room,
      )
      this.map.get(item.id)?.root.position.set(next.x, next.lift ?? 0, next.z)
      this.mark(next)
      this.callbacks.hover(
        issues(next, this.state.design) ||
          'X ' +
            cm(next.x + this.state.design.room.width / 2) +
            ' cm  ·  Z ' +
            cm(next.z + this.state.design.room.depth / 2) +
            ' cm',
      )
    } else if (drag.action === 'measure' && drag.point) {
      this.m1 = drag.point
      this.measure(this.location(p))
    }
  }
  private up = (e: PointerEvent) => {
    this.activeTouches.delete(e.pointerId)
    this.canvas.style.cursor = this.state.mode === 'ruler' ? 'crosshair' : 'grab'
    const drag = this.gesture
    this.gesture = undefined
    if (!drag) return
    if (this.state.view === 'walk' && this.held) {
      if (!drag.moved && e.button === 0) this.grab()
      return
    }
    this.callbacks.hover('')
    if (drag.action === 'measure') {
      const cur = this.location(this.cursor(e))
      if (!cur) return
      if (drag.moved || (this.m1 && !this.m2)) {
        this.m2 = cur
        this.measure(cur)
      } else {
        this.clearMeasurement()
        this.m1 = cur
        this.measure(cur)
      }
    } else if (drag.action === 'move' && drag.moved && drag.object) {
      const v = this.map.get(drag.object.id)?.root.position
      if (v) this.callbacks.move(drag.object.id, v.x, v.z)
    } else if (!drag.moved && this.state.mode === 'select' && e.button === 0) {
      this.callbacks.select(drag.object?.id ?? null)
    }
  }
  private resetGesture() {
    const i = this.gesture?.object
    if (i) this.map.get(i.id)?.root.position.set(i.x, i.lift ?? 0, i.z)
    this.mark(this.state.design.items.find((i) => i.id === this.state.selected))
    this.callbacks.hover('')
    this.schedule()
  }
  private cancel = (e: PointerEvent) => {
    this.activeTouches.delete(e.pointerId)
    this.resetGesture()
    this.gesture = undefined
  }
  private wheel = (e: WheelEvent) => {
    e.preventDefault()
    if (this.state.view === 'walk') {
      this.reach(clamp(e.deltaY * 0.0025, -0.4, 0.4))
      return
    }
    this.zoom(Math.exp(clamp(-e.deltaY * 0.0014, -0.24, 0.24)))
  }
  zoom(factor: number) {
    this.scale = clamp(this.scale * factor, 0.38, 3.8)
    this.callbacks.zoom(Math.round(this.scale * 100))
    this.adjust()
  }
  reset() {
    this.scale = 1
    this.pan.copy(zero)
    if (this.state?.view === 'walk') this.walker.enter(this.state.design)
    this.azimuth = 0.636
    this.elevation = 0.553
    this.callbacks.zoom(100)
    this.adjust()
  }
  rotate() {
    this.azimuth += Math.PI / 2
    this.adjust()
  }
  private end: T.Vector3 | null = null
  private labelMeasurement() {
    this.measureLabel.hidden = !(this.m1 && this.end)
    if (!this.m1 || !this.end) return
    const center = this.project(this.m1.clone().lerp(this.end, 0.5))
    this.measureLabel.style.left = center.x + 'px'
    this.measureLabel.style.top = center.y + 'px'
    this.measureLabel.textContent = cm(this.m1.distanceTo(this.end)) + ' cm'
  }
  private measure(q: T.Vector3 | null) {
    if (!q || !this.m1) return
    for (const m of [...this.meas.children]) dispose(m)
    this.end = q
    for (const v of [this.m1, q]) {
      const dot = new T.Mesh(
        new T.SphereGeometry(0.044, 16, 8),
        new T.MeshBasicMaterial({ color: 0x036952, transparent: true, depthTest: false }),
      )
      dot.position.copy(v)
      dot.renderOrder = 51
      this.meas.add(dot)
    }
    const l = new T.Line(
      new T.BufferGeometry().setFromPoints([this.m1, q]),
      new T.LineBasicMaterial({ color: 0x036952, transparent: true, depthTest: false }),
    )
    l.renderOrder = 50
    this.meas.add(l)
    this.labelMeasurement()
    this.schedule()
  }
  clearMeasurement() {
    this.end = null
    this.m1 = null
    this.m2 = null
    for (const m of [...this.meas.children]) dispose(m)
    this.labelMeasurement()
    this.schedule()
  }
  exportImage() {
    const selected = this.sel.visible
    this.sel.visible = false
    this.meas.visible = false
    try {
      this.renderer.setClearColor(0xf0f1ee, 1)
      this.renderer.render(this.scene, this.camera)
      return this.canvas.toDataURL('image/png')
    } finally {
      this.renderer.setClearColor(0x000000, 0)
      this.sel.visible = selected
      this.meas.visible = true
      this.schedule()
    }
  }
  close() {
    this.disposed = true
    if (this.frame) cancelAnimationFrame(this.frame)
    this.resize.disconnect()
    this.stopWalking()
    window.removeEventListener('blur', this.stopWalking)
    for (const entry of this.map.values()) this.release(entry)
    this.map.clear()
    dispose(this.scene)
    this.light.shadow.dispose()
    this.renderer.dispose()
    this.canvas.remove()
    this.dims.remove()
    this.measureLabel.remove()
  }
}

// Reuse the editor's model, lighting and camera for catalog previews.
export function thumbnailMaker() {
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true })
  renderer.setSize(320, 230)
  const scene = new T.Scene()
  const light = illuminate(scene, 512)
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.01, 60)
  camera.position.set(5, 3, 8)
  camera.lookAt(0, 0.15, 0)
  camera.updateMatrixWorld(true)
  return {
    make(kind: Kind) {
      const obj = furniture(makeItem(kind))
      scene.add(obj)
      const bb = new T.Box3()
      obj.updateMatrixWorld(true)
      obj.traverse((m) => {
        if (!(m instanceof T.Mesh) || m.userData.pass) return
        const mat = new T.Matrix4().multiplyMatrices(camera.matrixWorldInverse, m.matrixWorld)
        const pos = m.geometry.getAttribute('position')
        for (let i = 0; i < pos.count; i++)
          bb.expandByPoint(shift.fromBufferAttribute(pos, i).applyMatrix4(mat))
      })
      const center = bb.getCenter(new T.Vector3())
      const span = bb.getSize(new T.Vector3())
      const radius = Math.max(span.x / 1.3913, span.y) * 0.609
      camera.left = center.x - radius * 1.3913
      camera.right = center.x + radius * 1.3913
      camera.bottom = center.y - radius
      camera.top = center.y + radius
      camera.updateProjectionMatrix()
      renderer.render(scene, camera)
      const url = renderer.domElement.toDataURL('image/webp', 0.95)
      dispose(obj)
      return url
    },
    close() {
      light.shadow.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
    },
  }
}
