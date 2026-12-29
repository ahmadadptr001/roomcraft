import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { apiProxy, backendLogger, readBackendUrl, missingBackend } from './tools/backend.ts'

export default defineConfig(({ mode, command }) => {
  const configured = readBackendUrl(mode).trim()
  const proxy = apiProxy(configured)
  return {
    customLogger: command === 'serve' && configured ? backendLogger() : undefined,
    plugins: [react(), !configured && missingBackend],
    server: { port: 5173, strictPort: true, proxy, cors: false },
    preview: { proxy, cors: false },
    build: { target: 'es2022', chunkSizeWarningLimit: 1100 },
  }
})
