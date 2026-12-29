import { describe, expect, it } from 'vitest'
import * as T from 'three'
import { makeItem, emptyRoom, defaultRoom, issues, openings, overlap, walls } from '../domain'
import { Walker, blocked } from './walk'
import { framePerspective } from './perspective'
import { fitMesh, releaseMesh } from './mesh'

describe('Jelajah', () => {
  it('spawns clear of furniture, obeys the walls and keeps walking speed independent of direction', () => {
    const walker = new Walker()
    const d = emptyRoom('Test')
    d.items.push(makeItem('wardrobe', { x: 0, z: 2 }))
    walker.enter(d)
    expect(blocked(walker.x, walker.z, d.items)).toBe(false)
    const distance = Math.hypot(walker.x, walker.z)
    walker.keys.add('w')
    walker.advance(0.05, d)
    expect(distance - Math.hypot(walker.x, walker.z)).toBeCloseTo(0.05 * 1.85)
    walker.enter(emptyRoom('Reset'))
    walker.keys.add('w')
    walker.keys.add('d')
    const start = walker.z
    walker.advance(0.05, emptyRoom('Test'))
    expect(Math.hypot(walker.x, walker.z - start)).toBeCloseTo(0.05 * 1.85)
    for (let i = 0; i < 100; i++) walker.advance(0.1, emptyRoom('Test'))
    expect(walker.x).toBeCloseTo(defaultRoom.width / 2 - 0.19)
    expect(walker.z).toBeCloseTo(-defaultRoom.depth / 2 + 0.19)
    walker.look(30, -9000)
    expect(walker.yaw).toBeLessThan(0)
    expect(walker.pitch).toBeLessThan(Math.PI / 2)
  })
  it('collides with rotated furniture, ignores the held object, rugs and high shelves', () => {
    const bench = makeItem('bench', { w: 2, d: 0.35, yaw: 90 })
    expect(blocked(0.1, 0.85, [bench])).toBe(true)
    expect(blocked(0.85, 0.1, [bench])).toBe(false)
    expect(blocked(0.1, 0.85, [bench], bench.id)).toBe(false)
    expect(blocked(0, 0, [makeItem('rug'), makeItem('shelf', { lift: 1.94 })])).toBe(false)
    const chair = makeItem('chair')
    expect(overlap(chair, { ...bench, lift: chair.h })).toBe(false)
    expect(overlap(chair, { ...bench, lift: chair.h - 0.1 })).toBe(true)
  })
  it('stops before crossing an obstacle even on a slow frame', () => {
    const d = emptyRoom('Room')
    d.items.push(makeItem('bench', { w: 4, d: 0.1 }))
    const w = new Walker()
    w.enter(d)
    w.keys.add('w')
    for (let i = 0; i < 100; i++) w.advance(2, d)
    expect(w.z).toBeGreaterThanOrEqual(0.24)
    expect(w.z).toBeLessThan(0.36)
  })
})

describe('room layout', () => {
  it('keeps openings separate on short walls and warns when a door is blocked', () => {
    for (const side of walls) {
      for (const center of [0, 0.25, 0.5, 0.75, 1]) {
        const room = {
          ...defaultRoom,
          width: 2,
          depth: 2,
          window_wall: side,
          door_wall: side,
          door_position: center,
          window_position: center,
        }
        const { door, window } = openings(room)
        expect(Math.abs(door.offset - window.offset)).toBeGreaterThan((door.width + window.width) / 2)
        expect(Math.abs(door.offset) + door.width / 2).toBeLessThan(1)
        expect(Math.abs(window.offset) + window.width / 2).toBeLessThan(1)
        expect(window.width).toBeGreaterThan(0.47)
      }
      const d = emptyRoom('Test')
      d.room = { ...d.room, window: false, door_wall: side, door_position: 0.5 }
      const [x, z] = { left: [-2.4, 0], right: [2.4, 0], back: [0, -1.9], front: [0, 1.9] }[side]
      expect(issues(makeItem('chair', { x, z }), d)).toContain('pintu')
      expect(issues(makeItem('chair', { x: -x, z: -z }), d)).toBe('')
    }
  })
  it('fits a loaded mesh exactly to the edited volume without cumulative scaling', () => {
    const pivot = new T.Group()
    pivot.add(new T.Mesh(new T.BoxGeometry(2, 3, 1), new T.MeshStandardMaterial()))
    const model = { pivot, span: new T.Vector3(2, 3, 1) }
    fitMesh(model, makeItem('desk'))
    fitMesh(model, makeItem('wardrobe', { w: 1, h: 2, d: 0.48 }))
    const v = new T.Box3().setFromObject(pivot).getSize(new T.Vector3())
    expect(v.toArray()).toEqual([1, 2, 0.48])
    releaseMesh(pivot)
  })
  it.each([0.45, 1, 1.8, 3])('keeps all eight corners in perspective at aspect ratio %s', (aspect) => {
    const camera = new T.PerspectiveCamera(38, aspect, 0.02, 100)
    const dir = new T.Vector3(0.42, 0.57, 0.72).normalize(),
      right = new T.Vector3(dir.z, 0, -dir.x).normalize(),
      up = new T.Vector3().crossVectors(dir, right)
    const size = new T.Vector3(5, 2.7, 3)
    const { offset, distance } = framePerspective(camera, size, dir, right, up, aspect, 0.88, 0.75)
    camera.position.copy(offset).addScaledVector(dir, distance)
    camera.lookAt(offset)
    camera.updateMatrixWorld()
    camera.updateProjectionMatrix()
    for (const x of [-0.5, 0.5])
      for (const y of [-0.5, 0.5])
        for (const z of [-0.5, 0.5]) {
          const point = new T.Vector3(x, y, z).multiply(size).project(camera)
          expect(Math.abs(point.x)).toBeLessThanOrEqual(0.88001)
          expect(Math.abs(point.y)).toBeLessThanOrEqual(0.75001)
          expect(point.z).toBeLessThan(1)
        }
  })
})
