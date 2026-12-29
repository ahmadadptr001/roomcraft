import * as T from 'three'
import type { Item } from '../domain'

export async function loadMesh(id: string, signal: AbortSignal) {
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js')
  const response = await fetch('/api/assets/' + id, { signal })
  if (!response.ok) throw new Error('Model 3D tidak tersedia.')
  const bytes = await response.arrayBuffer()
  signal.throwIfAborted()
  // Roomcraft accepts self-contained GLBs only. Three uses blob URLs to decode embedded textures.
  const manager = new T.LoadingManager()
  manager.setURLModifier((url) => {
    if (!url.startsWith('blob:')) throw new Error('Sumber eksternal tidak diizinkan.')
    return url
  })
  const { scene } = await new GLTFLoader(manager).parseAsync(bytes, '')
  const box = new T.Box3().setFromObject(scene, true)
  const span = box.getSize(new T.Vector3())
  if (!Number.isFinite(span.length()) || Math.min(span.x, span.y, span.z) < 1e-6) {
    releaseMesh(scene)
    throw new Error('Model tidak memiliki volume.')
  }
  const center = box.getCenter(new T.Vector3())
  scene.position.sub(new T.Vector3(center.x, box.min.y, center.z))
  scene.traverse((node) => {
    if (node instanceof T.Mesh) {
      node.castShadow = true
      node.receiveShadow = true
    }
  })
  const pivot = new T.Group()
  pivot.add(scene)
  return { pivot, span }
}

export type RoomMesh = Awaited<ReturnType<typeof loadMesh>>
export function fitMesh({ pivot, span }: RoomMesh, item: Item) {
  pivot.scale.set(item.w / span.x, (item.kind === 'rug' ? 0.019 : item.h) / span.y, item.d / span.z)
}

export function releaseMesh(scene: T.Object3D) {
  const textures = new Set<T.Texture>()
  const materials = new Set<T.Material>()
  scene.traverse((node) => {
    if (!(node instanceof T.Mesh)) return
    node.geometry.dispose()
    for (const mat of Array.isArray(node.material) ? node.material : [node.material]) materials.add(mat)
  })
  for (const mat of materials) {
    for (const value of Object.values(mat)) if (value instanceof T.Texture) textures.add(value)
    mat.dispose()
  }
  for (const tex of textures) {
    tex.dispose()
    if (typeof ImageBitmap !== 'undefined' && tex.image instanceof ImageBitmap) tex.image.close()
  }
  scene.removeFromParent()
}
