import * as T from 'three'

// Fit a box between pairs of frustum planes. The near floor edge needs more
// space than the far wall in perspective, especially on portrait displays.
export function framePerspective(
  camera: T.PerspectiveCamera,
  size: T.Vector3,
  direction: T.Vector3,
  right: T.Vector3,
  up: T.Vector3,
  aspect: number,
  useWidth: number,
  useHeight: number,
) {
  const tanY = Math.tan((camera.fov * Math.PI) / 360)
  const tx = tanY * aspect * useWidth
  const ty = tanY * useHeight
  let left = -Infinity,
    rightEdge = -Infinity,
    bottom = -Infinity,
    top = -Infinity
  const pt = new T.Vector3()
  for (const x of [-0.5, 0.5])
    for (const y of [-0.5, 0.5])
      for (const z of [-0.5, 0.5]) {
        pt.set(x, y, z).multiply(size)
        const depth = pt.dot(direction)
        const u = pt.dot(right),
          v = pt.dot(up)
        left = Math.max(left, tx * depth - u)
        rightEdge = Math.max(rightEdge, tx * depth + u)
        bottom = Math.max(bottom, ty * depth - v)
        top = Math.max(top, ty * depth + v)
      }
  const distance = Math.max((rightEdge + left) / (2 * tx), (top + bottom) / (2 * ty))
  const offset = right
    .clone()
    .multiplyScalar((rightEdge - left) / 2)
    .addScaledVector(up, (top - bottom) / 2)
  camera.aspect = aspect
  camera.far = Math.max(200, distance + size.length() * 2)
  return { distance, offset, width: 2 * distance * tanY * aspect }
}
