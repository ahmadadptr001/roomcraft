import { existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'

// On a fresh clone, let the user's first npm run dev install the locked packages.
if (!existsSync('node_modules/vite/bin/vite.js')) {
  console.log('Roomcraft akan memasang dependensi frontend dari package-lock.json.')
  const result = spawnSync(process.execPath, [process.env.npm_execpath, 'ci', '--no-audit', '--no-fund'], {
    stdio: 'inherit',
  })
  if (result.error) throw result.error
  process.exitCode = result.status ?? 1
}
