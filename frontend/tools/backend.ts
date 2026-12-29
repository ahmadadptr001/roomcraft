import { existsSync, readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import path from 'node:path'
import { createLogger, loadEnv, type ProxyOptions, type Plugin, type Connect } from 'vite'

export function readBackendUrl(mode: string, root = process.cwd()) {
  const configured = loadEnv(mode, root, 'BACKEND_').BACKEND_URL
  // An explicitly cleared local URL must not reactivate a previous tunnel in the template.
  if (configured !== undefined) return configured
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

// Vite logs the same error after our proxy listener has sent the JSON response.
// Only replace the stack trace for failures we handled, leaving unrelated errors intact.
const proxyMessages = new WeakMap<Error, string>()

export function backendLogger() {
  const logger = createLogger()
  const log = logger.error
  logger.error = (message, options) => {
    const hint = options?.error instanceof Error && proxyMessages.get(options.error)
    log(hint || message, options)
  }
  return logger
}

function connectionHint(code: string | undefined, tunnel: boolean) {
  if (code === 'ENOTFOUND')
    return tunnel
      ? 'Alamat tunnel Cloudflare tidak ditemukan. Salin BACKEND_URL terbaru dari ModelScope ke frontend/.env lalu jalankan ulang npm run dev.'
      : 'Alamat backend tidak ditemukan. Periksa BACKEND_URL di frontend/.env dan koneksi DNS.'
  if (code === 'EAI_AGAIN') return 'DNS belum merespons. Periksa koneksi internet lalu coba lagi.'
  if (code === 'ECONNREFUSED' || code === 'ETIMEDOUT' || code === 'ECONNRESET')
    return 'Backend tidak dapat dihubungi. Pastikan python main.py masih berjalan dan BACKEND_URL sesuai.'
}

export function apiProxy(value: string): Record<string, ProxyOptions> {
  if (!value.trim()) return {}
  const backend = destination(value)
  const tunnel = new URL(backend.origin).hostname.endsWith('.trycloudflare.com')
  return {
    '^/api(?:/|$)': {
      target: backend.origin,
      changeOrigin: true,
      secure: true,
      followRedirects: false,
      configure(proxy) {
        proxy.on('error', (err: NodeJS.ErrnoException, _req, res) => {
          const detail = connectionHint(err.code, tunnel)
          if (!detail || !('writeHead' in res) || res.headersSent || res.writableEnded) return
          proxyMessages.set(err, '[Roomcraft] ' + err.code + ' · ' + detail)
          res
            .writeHead(502, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
            .end(JSON.stringify({ detail }))
        })
      },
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
