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
import { fromDetections } from './photoLayout'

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

describe('photo import', () => {
  it('uses relative placements in the room coordinate system', () => {
    const item = {
      kind: 'armchair' as const,
      id: 'chair',
      name: 'Kursi merah',
      photo: 'one',
      box: [0, 0, 1, 1] as [number, number, number, number],
      mask: 'cut',
      color: '#ad6639',
    }
    const design = fromDetections([item], 'Kamar', 4, 5, { views: [], placements: { chair: [0.75, 0.3] } })
    expect(design.items[0]).toMatchObject({
      name: 'Kursi merah',
      x: 1,
      z: -1,
      image: 'cut',
      color: '#ad6639',
    })
    expect(design.room).toMatchObject({ width: 4, depth: 5 })
  })
  it('preserves the dimensions, position and asset from an AI-assisted import', () => {
    const sample = fromDetections(
      [
        {
          kind: 'chair',
          id: 'seat',
          photo: 'two',
          name: '',
          box: [0, 0, 1, 1],
          dimensions: [0.56, 0.93, 0.72],
          yaw: 90,
          position: [0.75, 0.75],
          splat: 'model',
        },
      ],
      '',
      4,
      4,
    )
    expect(sample.items[0]).toMatchObject({ x: 1, z: 1, w: 0.56, h: 0.93, d: 0.72, yaw: 90, splat: 'model' })
  })
  it('keeps separate objects editable if all vision models are offline', () => {
    const items = fromDetections(
      ['A', 'B'].map((id) => ({ id, name: 'A', kind: 'chair', box: [0, 0, 1, 1], photo: 'one' })),
      'Manual',
      3,
      3,
    ).items
    expect(items).toHaveLength(2)
    expect(overlap(items[0], items[1])).toBe(false)
  })
})
