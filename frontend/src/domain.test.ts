import { describe, it, expect } from 'vitest'
import {
  makeItem,
  example,
  defaultRoom,
  footprint,
  bound,
  overlap,
  place,
  issues,
  withRoom,
  catalog,
} from './domain'

describe('room geometry', () => {
  it('fits the initial catalog and keeps the door clear', () => {
    const design = example()
    expect(new Set(catalog.map((m) => m.kind)).size).toBe(16)
    expect(new Set(design.items.map((i) => i.id)).size).toBe(design.items.length)
    expect(design.items.map((i) => [i.name, issues(i, design)]).filter(([, error]) => error)).toEqual([])
  })
  it('uses side clearance after a 90 degree rotation', () => {
    const desk = makeItem('desk', { x: 10, z: 10, yaw: -90 })
    const { x, z, yaw } = bound(desk, defaultRoom)
    expect(x).toBeCloseTo((defaultRoom.width - desk.d) / 2)
    expect(z).toBeCloseTo((defaultRoom.depth - desk.w) / 2)
    expect(yaw).toBe(270)
    expect(footprint({ ...desk, yaw: 45 }).w).toBeCloseTo((desk.d + desk.w) / Math.sqrt(2))
  })
  it('detects collisions separating rotated footprints while ignoring rugs', () => {
    const seat = makeItem('bench', { yaw: 45, d: 0.3, w: 2 })
    expect(overlap(seat, makeItem('rug'))).toBe(false)
    expect(overlap(seat, { ...seat, z: 0.2 })).toBe(true)
    expect(overlap(seat, { ...seat, z: 0.5 })).toBe(false)
    expect(overlap(seat, { ...seat, yaw: 135, z: 0.5 })).toBe(true)
    const chair = makeItem('chair')
    expect(overlap(chair, { ...chair, x: chair.w })).toBe(false)
  })
  it('finds free space near a duplicate, then rebases edits to a smaller room', () => {
    const design = example()
    const bench = place(makeItem('chair'), design)
    expect(issues(bench, design)).toBe('')
    const small = withRoom(design, { ...defaultRoom, width: 3 })
    expect(design.room.width).toBe(5.4)
    for (const item of small.items) {
      expect(Math.abs(item.x) + footprint(item).w / 2).toBeLessThanOrEqual(1.501)
    }
    expect(issues(makeItem('lamp', { x: -2.45, z: 1.75 }), design)).toContain('pintu')
  })
  it('surfaces sizes that cannot safely fit', () => {
    expect(issues(makeItem('bed', { d: 11 }), example())).toContain('melebihi')
  })
})
