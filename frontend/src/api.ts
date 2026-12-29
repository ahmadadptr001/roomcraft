import type { Design, Listing, Project, Stamp, Status } from './domain'
export type Photo = { id: string; width: number; height: number }
export type Measures = { width?: number; depth?: number; height?: number }
export type Job = {
  id: string
  status: 'queued' | 'running' | 'ready' | 'failed' | 'cancelled'
  error?: string
  stage: string
  progress: number
  peak_mib: number
  duration_ms: number
  project_id?: string
  count?: number
  warnings?: string[]
}
const jobKey = 'roomcraft.mira.job'
export function jobStats(job: Job) {
  const seconds = Math.floor(job.duration_ms / 1000)
  return {
    duration: Math.floor(seconds / 60) + ' mnt ' + String(seconds % 60).padStart(2, '0') + ' dtk',
    vram: job.peak_mib ? (job.peak_mib / 1024).toFixed(1) + ' GiB' : '—',
  }
}
export function pendingJob() {
  try {
    return sessionStorage.getItem(jobKey) ?? ''
  } catch {
    return ''
  }
}
export function rememberJob(id: string) {
  try {
    if (id) sessionStorage.setItem(jobKey, id)
    else sessionStorage.removeItem(jobKey)
  } catch {}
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
  reconstruct: (photos: string[], name: string, measures: Measures, consent: boolean) =>
    request<{ id: string }>('/reconstruct', 'POST', { photos, name, ...measures, consent }),
  job: (id: string) => request<Job>('/jobs/' + encodeURIComponent(id)),
  cancel: (id: string) => request('/jobs/' + encodeURIComponent(id), 'DELETE'),
}
