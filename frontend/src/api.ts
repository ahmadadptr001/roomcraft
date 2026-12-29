import type { Design, Listing, Project, Stamp, Status, Kind } from './domain'
export type Box = [number, number, number, number]
export type Point = [number, number, 0 | 1]
export type Photo = { id: string; width: number; height: number }
export type Detection = {
  name: string
  kind: Kind
  photo: string
  box: Box
  position?: [number, number]
  dimensions?: [number, number, number]
  color?: string
  yaw?: number
}
export type Cut = { box: Box; mask: string; score: number; color: string }
export type DepthReply = {
  views: { photo: string; map: string }[]
  placements: Record<string, [number, number]>
}
export type Job = {
  id: string
  status: 'queued' | 'running' | 'ready' | 'failed'
  splat?: string
  error?: string
  metrics?: { allocated_mib?: number; reserved_mib?: number; duration_ms?: number }
}
export function jobSummary(job: Job) {
  const { allocated_mib, duration_ms } = job.metrics ?? {}
  return allocated_mib && duration_ms
    ? ' · ' +
        (duration_ms / 1000).toLocaleString('id-ID', { maximumFractionDigits: 1 }) +
        ' dtk · ' +
        (allocated_mib / 1024).toLocaleString('id-ID', { maximumFractionDigits: 2 }) +
        ' GiB tensor'
    : ''
}
export class RequestError extends Error {
  constructor(
    public code: number,
    message: string,
  ) {
    super(message)
  }
}
export async function request<T>(uri: string, method = 'GET', body?: unknown): Promise<T> {
  const form = body instanceof FormData
  let res: Response
  try {
    res = await fetch('/api' + uri, {
      method,
      headers: form || !body ? undefined : { 'Content-Type': 'application/json' },
      body: form ? body : body ? JSON.stringify(body) : undefined,
    })
  } catch {
    throw new RequestError(0, 'Koneksi ke server terputus. Periksa backend Roomcraft.')
  }
  const data = await res.json().catch(() => null)
  if (!res.ok || !data)
    throw new RequestError(res.status, data?.detail || 'Server Roomcraft belum merespons.')
  return data
}
export const asset = (id: string) => '/api/assets/' + id
export const errorText = (err: unknown) =>
  err instanceof Error ? err.message : 'Terjadi kesalahan. Coba lagi.'
export const api = {
  list: () => request<Listing[]>('/projects'),
  get: (id: string) => request<Project>('/projects/' + id),
  save: (id: string, d: Design, revision: number) =>
    request<Stamp>('/projects/' + id, 'PUT', { ...d, revision }),
  create: (d: Design) => request<Stamp>('/projects', 'POST', d),
  delete: (id: string) => request('/projects/' + id, 'DELETE'),
  status: () => request<Status>('/status'),
  upload: (file: File) => {
    const f = new FormData()
    f.append('file', file)
    return request<Photo>('/photos', 'POST', f)
  },
  drop: (id: string) => request('/assets/' + id, 'DELETE').catch(() => undefined),
  analyze: (photos: string[], width: number, depth: number, consent: boolean) =>
    request<{ items: Detection[] }>('/analyze', 'POST', { photos, width, depth, consent }),
  segment: (photo: string, box?: Box, points?: Point[]) =>
    request<Cut>('/segment', 'POST', { photo, box, points }),
  depth: (
    photos: string[],
    objects: { id: string; photo: string; box: Box; position?: [number, number]; object_depth?: number }[],
    roomDepth: number,
  ) => request<DepthReply>('/depth', 'POST', { photos, objects, room_depth: roomDepth }),
  generate: (mask: string, detail: number) => request<{ id: string }>('/generate', 'POST', { mask, detail }),
  job: (id: string) => request<Job>('/jobs/' + id),
}
