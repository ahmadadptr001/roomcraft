import { afterEach, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { mkdtempSync, writeFileSync, unlinkSync, rmdirSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { apiProxy, backendLogger, destination, readBackendUrl } from '../tools/backend.ts'

afterEach(() => vi.unstubAllEnvs())

it('reads a single BACKEND_URL from the local file with the example as a fallback', () => {
  vi.stubEnv('BACKEND_URL', undefined)
  const root = mkdtempSync(path.join(tmpdir(), 'roomcraft-'))
  const template = path.join(root, '.env.example')
  const local = path.join(root, '.env')
  try {
    writeFileSync(template, 'BACKEND_URL=https://sample.invalid\n')
    expect(readBackendUrl('development', root)).toBe('https://sample.invalid')
    writeFileSync(local, 'BACKEND_URL=\n')
    expect(readBackendUrl('development', root)).toBe('')
    writeFileSync(local, 'BACKEND_URL=https://second.invalid\n')
    expect(readBackendUrl('development', root)).toBe('https://second.invalid')
    vi.stubEnv('BACKEND_URL', 'https://third.invalid')
    expect(readBackendUrl('development', root)).toBe('https://third.invalid')
  } finally {
    if (existsSync(template)) unlinkSync(template)
    if (existsSync(local)) unlinkSync(local)
    rmdirSync(root)
  }
})

it('explains a missing tunnel to the browser and terminal without exposing credentials', () => {
  const key = 'a'.repeat(43)
  const [options] = Object.values(apiProxy('https://old.trycloudflare.com?access=' + key))
  const proxy = new EventEmitter()
  options.configure!(proxy as never, options)
  const response = { writeHead: vi.fn().mockReturnThis(), end: vi.fn() }
  const error = Object.assign(new Error('private ' + key), { code: 'ENOTFOUND' })
  proxy.emit('error', error, {}, response)
  expect(response.writeHead).toHaveBeenCalledWith(
    502,
    expect.objectContaining({ 'Cache-Control': 'no-store' }),
  )
  const { detail } = JSON.parse(response.end.mock.calls[0][0])
  expect(detail).toMatch(/Cloudflare.*BACKEND_URL.*frontend\/\.env/)
  expect(detail).not.toContain(key)
  const terminal = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    const logger = backendLogger()
    logger.error(error.message, { error })
    expect(terminal.mock.calls.flat().join(' ')).toContain(detail)
    expect(terminal.mock.calls.flat().join(' ')).not.toContain(key)
    logger.error('independent error', { error: new Error() })
    expect(terminal.mock.calls.flat().join(' ')).toContain('independent error')
  } finally {
    terminal.mockRestore()
  }
})

it('leaves unknown errors and already started responses to Vite', () => {
  const [options] = Object.values(apiProxy('https://demo.invalid'))
  const proxy = new EventEmitter()
  options.configure!(proxy as never, options)
  const response = { writeHead: vi.fn().mockReturnThis(), end: vi.fn() }
  proxy.emit('error', new Error(), {}, response)
  proxy.emit('error', { code: 'ENOTFOUND' }, {}, { ...response, headersSent: true })
  expect(response.writeHead).not.toHaveBeenCalled()
})

it('separates the short-lived credential from the URL used by the proxy', () => {
  const secret = 'x'.repeat(43)
  const url = 'https://calm-water.trycloudflare.com'
  expect(destination(url + '?access=' + secret)).toEqual({ origin: url, access: secret })
  expect(destination(url + '/api/').origin).toBe(url)
  expect(destination('http://127.0.0.1:8099').origin).toBe('http://127.0.0.1:8099')
  expect(apiProxy('')).toEqual({})
  for (const input of [
    'http://public.example',
    'https://x.invalid/unrelated',
    'https://x.invalid/?access=short',
    'bad',
  ]) {
    expect(() => destination(input)).toThrow(/BACKEND_URL/)
  }
})

it('forwards only the workspace cookie, rejects cross-site requests and replaces client auth', async () => {
  const secret = 'y'.repeat(43)
  const [proxy] = Object.values(apiProxy('https://demo.invalid?access=' + secret))
  expect(proxy.target).toBe('https://demo.invalid')
  const origin = 'http://127.0.0.1:5173'
  const baseHeaders = {
    origin,
    host: '127.0.0.1:5173',
    referer: origin + '/',
    authorization: 'fake',
    cookie: 'some=private; rc_space=' + 'a'.repeat(43) + '; unrelated=more',
  }
  const client = { url: '/api/projects', headers: { ...baseHeaders } }
  const response = { writeHead: vi.fn().mockReturnThis(), end: vi.fn() }
  await proxy.bypass!(client as never, response as never, proxy)
  expect(response.end).not.toHaveBeenCalled()
  expect(client.headers).toEqual({
    host: baseHeaders.host,
    cookie: 'rc_space=' + 'a'.repeat(43),
    authorization: 'Bearer ' + secret,
  })
  const hostile = { ...client, headers: { ...baseHeaders, origin: 'https://unrelated.invalid' } }
  await proxy.bypass!(hostile as never, response as never, proxy)
  expect(response.writeHead).toHaveBeenCalledWith(403, expect.anything())
  expect(hostile.headers.authorization).toBe('fake')
})
