import { clamp, type Design, type Item } from '../domain'

export type Step = 'w' | 'a' | 's' | 'd'
const radius = 0.19
const rad = Math.PI / 180

// A standing person is a vertical capsule. Measure against each rotated footprint.
export function blocked(x: number, z: number, items: Item[], ignore?: string) {
  return items.some((i) => {
    if (i.kind === 'rug' || i.h + (i.lift ?? 0) < 0.075 || (i.lift ?? 0) > 1.8 || i.id === ignore)
      return false
    const dx = x - i.x,
      dz = z - i.z,
      c = Math.cos(i.yaw * rad),
      s = Math.sin(i.yaw * rad)
    const u = Math.max(0, Math.abs(dx * c - dz * s) - i.w / 2)
    const v = Math.max(0, Math.abs(dx * s + dz * c) - i.d / 2)
    return u * u + v * v < radius * radius
  })
}

export class Walker {
  x = 0
  z = 0
  yaw = 0
  pitch = -0.22
  keys = new Set<Step>()

  enter({ room, items }: Design) {
    this.keys.clear()
    const maxX = room.width / 2 - radius,
      maxZ = room.depth / 2 - radius
    let found = false
    for (let row = 0; row <= 24 && !found; row++) {
      for (let col = 0; col <= 32; col++) {
        const x = ((maxX * Math.ceil(col / 2)) / 16) * (col % 2 ? -1 : 1),
          z = maxZ * (1 - row / 12)
        if (!blocked(x, z, items)) {
          this.x = x
          this.z = z
          found = true
          break
        }
      }
    }
    if (!found) {
      this.x = 0
      this.z = maxZ
    }
    this.yaw = Math.atan2(this.x, this.z)
    this.pitch = -0.26
  }

  look(dx: number, dy: number) {
    this.yaw -= dx * 0.004
    this.pitch = clamp(this.pitch - dy * 0.004, -1.35, 1.22)
  }

  advance(seconds: number, design: Design, ignore?: string) {
    const stepX = Number(this.keys.has('d')) - Number(this.keys.has('a'))
    const stepZ = Number(this.keys.has('s')) - Number(this.keys.has('w'))
    if (!stepX && !stepZ) return
    const c = Math.cos(this.yaw),
      s = Math.sin(this.yaw)
    const distance = (1.85 * Math.min(seconds, 0.06)) / Math.hypot(stepX, stepZ)
    const halfX = design.room.width / 2 - radius,
      halfZ = design.room.depth / 2 - radius
    const x = clamp(this.x + (stepX * c + stepZ * s) * distance, -halfX, halfX)
    const z = clamp(this.z + (stepZ * c - stepX * s) * distance, -halfZ, halfZ)
    // Independent tests let the camera slide along a wall instead of sticking.
    if (!blocked(x, this.z, design.items, ignore)) this.x = x
    if (!blocked(this.x, z, design.items, ignore)) this.z = z
  }
}
