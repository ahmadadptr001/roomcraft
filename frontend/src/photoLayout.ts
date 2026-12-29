import { emptyRoom, makeItem, models, place, type Kind } from './domain'
import type { Box, DepthReply, Detection, Point } from './api'

export interface Choice extends Detection {
  id: string
  mask?: string
  points?: Point[]
  splat?: string
}

// Hand-labelled furniture in public/contoh-kamar.webp. Never applied to user uploads.
export function sampleMarkers(photo: string): Detection[] {
  const marker = (
    kind: Kind,
    box: Box,
    position: [number, number],
    dimensions: [number, number, number],
    yaw = 0,
    color?: string,
  ): Detection => ({ kind, box, photo, position, dimensions, yaw, color, name: models[kind].name })
  return [
    marker('bed', [0.001, 0.434, 0.453, 0.896], [0.224, 0.31], [1.57, 1.11, 2.04], 0, '#8f8e61'),
    marker('nightstand', [0.455, 0.406, 0.562, 0.702], [0.5, 0.08], [0.44, 0.54, 0.46]),
    marker('plant', [0.522, 0.194, 0.695, 0.7], [0.63, 0.11], [0.48, 1.59, 0.47], 0, '#687442'),
    marker('wardrobe', [0.69, 0.09, 0.955, 0.71], [0.855, 0.095], [1.09, 2.11, 0.56]),
    marker('armchair', [0.74, 0.49, 0.995, 0.91], [0.815, 0.77], [0.9, 0.91, 0.86], 330),
  ]
}

export function fromDetections(
  choices: Choice[],
  name: string,
  width: number,
  depth: number,
  projection?: DepthReply,
  examplePhoto = false,
) {
  const room = emptyRoom(name.trim() || 'Ruang dari foto')
  // An upload carries no reliable door or window information. These can be toggled in Ruang.
  room.room = { ...room.room, width, depth, window: examplePhoto, door: false }
  for (const object of choices) {
    const def = models[object.kind] || models.custom
    const [w, h, d] = object.dimensions || [def.w, def.h, def.d]
    const estimate = projection?.placements[object.id]
    const anchor = object.position
    // A depth sample hits the visible surface. Weight the semantic center more for deep furniture.
    const fraction = Math.min(0.45, (0.35 * depth) / Math.max(0.01, d * 3))
    const position =
      anchor && estimate
        ? anchor.map((value, axis) => value + (estimate[axis] - value) * fraction)
        : (anchor ?? estimate)
    const item = makeItem(def.kind, {
      id: object.id,
      name: object.name.trim() || def.name,
      color: object.color || def.color,
      x: ((position?.[0] ?? 0.5) - 0.5) * width,
      z: ((position?.[1] ?? 0.5) - 0.5) * depth,
      yaw: object.yaw ?? 0,
      w: Math.min(w, width),
      d: Math.min(d, depth),
      h: Math.min(h, room.room.height),
      image: object.mask,
      splat: object.splat,
    })
    room.items.push(place(item, room))
  }
  return room
}
