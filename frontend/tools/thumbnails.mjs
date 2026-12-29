import { chromium } from 'playwright'
import { mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'vite'

const vite = await createServer({ server: { host: '127.0.0.1', port: 0, strictPort: false, open: false } })
await vite.listen()
let browser
try {
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ['--enable-unsafe-swiftshader'],
  })
  const page = await browser.newPage()
  await page.route('**/blank.html', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Roomcraft</title>' }),
  )
  await page.goto(vite.resolvedUrls.local[0] + 'blank.html')
  const renders = await page.evaluate(async () => {
    const { thumbnailMaker } = await import('/src/scene/studio.ts')
    const { catalog } = await import('/src/domain.ts')
    const maker = thumbnailMaker()
    try {
      return catalog.map((m) => [m.kind, maker.make(m.kind).split(',')[1]])
    } finally {
      maker.close()
    }
  })
  await mkdir('public/catalog', { recursive: true })
  for (const [kind, b64] of renders)
    await writeFile('public/catalog/' + kind + '.webp', Buffer.from(b64, 'base64'))
  console.log(renders.length, 'pratinjau disimpan.')
} finally {
  await browser?.close()
  await vite.close()
}
