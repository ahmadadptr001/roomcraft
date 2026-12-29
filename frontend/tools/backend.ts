import { existsSync, readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import path from 'node:path'
import { loadEnv, type ProxyOptions, type Plugin, type Connect } from 'vite'

export function readBackendUrl(mode: string, root = process.cwd()) {
  const configured = loadEnv(mode, root, 'BACKEND_').BACKEND_URL
  if (configured?.trim()) return configured
  const template = path.join(root, '.env.example')
  return existsSync(template) ? parseEnv(readFileSync(template, 'utf8')).BACKEND_URL || '' : ''
}

export function destination(value: string) {
  try {
    const url = new URL(value.trim())
    const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    if (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) throw Error()
    if (url.username || url.password || url.hash || !/^\/(api\/?)?$/.test(url.pathname)) throw Error()
    if ([...url.searchParams.keys()].some((k) => k !== 'access')) throw Error()
    const keys = url.searchParams.getAll('access')
    if (keys.length > 1 || (keys.length === 1 && !/^[a-zA-Z0-9_-]{32,128}$/.test(keys[0]))) throw Error()
    return { origin: url.origin, access: keys[0] || '' }
  } catch {
    // Never echo the original value into the Vite log or error overlay.
    throw new Error(
      'BACKEND_URL tidak valid. Salin satu baris lengkap dari terminal Roomcraft di ModelScope.',
    )
  }
}

function requireUrl({ middlewares }: { middlewares: Connect.Server }) {
  middlewares.use('/api', (_req, res) => {
    res
      .writeHead(503, { 'Content-Type': 'application/json' })
      .end(JSON.stringify({ detail: 'Isi BACKEND_URL di frontend/.env lalu jalankan kembali npm run dev.' }))
  })
}

export const missingBackend: Plugin = {
  name: 'roomcraft-missing-backend',
  configureServer: requireUrl,
  configurePreviewServer: requireUrl,
}

export function apiProxy(value: string): Record<string, ProxyOptions> {
  if (!value.trim()) return {}
  const backend = destination(value)
  return {
    '^/api(?:/|$)': {
      target: backend.origin,
      changeOrigin: true,
      secure: true,
      followRedirects: false,
      bypass(req, res) {
        const { origin, host } = req.headers
        if (
          (origin && origin !== 'http://' + host && origin !== 'https://' + host) ||
          req.headers['sec-fetch-site'] === 'cross-site'
        ) {
          res
            ?.writeHead(403, { 'Content-Type': 'application/json' })
            .end(JSON.stringify({ detail: 'Permintaan lintas situs ditolak.' }))
          return req.url ?? '/api'
        }
        delete req.headers.origin
        delete req.headers.referer
        delete req.headers.authorization
        const workspace = req.headers.cookie
          ?.split(';')
          .map((part) => part.trim())
          .find((part) => /^rc_space=[a-zA-Z0-9_-]{43}$/.test(part))
        if (workspace) req.headers.cookie = workspace
        else delete req.headers.cookie
        if (backend.access) req.headers.authorization = 'Bearer ' + backend.access
      },
    },
  }
}
