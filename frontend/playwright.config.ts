import { defineConfig } from '@playwright/test'
import path from 'node:path'
import { randomBytes } from 'node:crypto'

const baseURL = 'http://127.0.0.1:8098'
const apiURL = 'http://127.0.0.1:8099'
const testKey = randomBytes(32).toString('base64url')
const backend = path.resolve('../backend')
const python = process.platform === 'win32' ? path.join('.venv', 'Scripts', 'python.exe') : '.venv/bin/python'

export default defineConfig({
  testDir: './e2e',
  timeout: 90_000,
  expect: { timeout: 20000 },
  reporter: 'list',
  workers: 1,
  webServer: [
    {
      cwd: backend,
      command:
        python + ' -m uvicorn --app-dir tests browser_fixture:build --factory --host 127.0.0.1 --port 8099',
      url: apiURL + '/api/health',
      reuseExistingServer: false,
      env: {
        ROOMCRAFT_DATA: path.resolve('../.artifacts/e2e'),
        ROOMCRAFT_MODELS: path.join(backend, '.cache', 'models'),
        ROOMCRAFT_DEVICE: 'cpu',
        ROOMCRAFT_SECURE_COOKIE: 'false',
        ROOMCRAFT_ACCESS_KEY: testKey,
        ROOMCRAFT_MIRA: 'off',
        HF_TOKEN: '',
        GEMINI_API_KEY: '',
      },
      timeout: 45000,
    },
    {
      command: 'node node_modules/vite/bin/vite.js preview --strictPort --host 127.0.0.1 --port 8098',
      env: { BACKEND_URL: apiURL + '?access=' + testKey },
      url: baseURL,
      reuseExistingServer: false,
      timeout: 45000,
    },
  ],
  use: {
    baseURL,
    viewport: { width: 1440, height: 900 },
    browserName: 'chromium',
    launchOptions: {
      executablePath: process.env.CHROMIUM_PATH || undefined,
      args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'],
    },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
})
