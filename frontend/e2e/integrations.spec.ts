import { expect, test, type Page } from '@playwright/test'
import path from 'node:path'

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const sample = path.resolve('public/contoh-kamar.webp')

// A test-only 3DGS file with the same property order used by Idol's save_ply.
// Its magenta splats are easy to identify separately from all catalog colors.
function splats() {
  const props = [
    'x',
    'y',
    'z',
    'nx',
    'ny',
    'nz',
    'f_dc_0',
    'f_dc_1',
    'f_dc_2',
    'opacity',
    'scale_0',
    'scale_1',
    'scale_2',
    'rot_0',
    'rot_1',
    'rot_2',
    'rot_3',
  ]
  const count = 9 ** 3
  const lines = [
    'ply',
    'format binary_little_endian 1.0',
    'element vertex ' + count,
    ...props.map((k) => 'property float ' + k),
    'end_header',
    '',
  ]
  const binary = Buffer.alloc(count * props.length * 4)
  let offset = 0
  for (let x = -4; x <= 4; x++)
    for (let y = -4; y <= 4; y++)
      for (let z = -4; z <= 4; z++) {
        const fields = [
          x * 0.1,
          y * 0.1,
          z * 0.1,
          0,
          0,
          0,
          1.7,
          -1.7,
          1.7,
          4,
          -2.65,
          -2.65,
          -2.65,
          1,
          0,
          0,
          0,
        ]
        for (const f of fields) offset = binary.writeFloatLE(f, offset)
      }
  return Buffer.concat([Buffer.from(lines.join('\n')), binary])
}

test('Spark draws a synthetic binary Idol-compatible PLY and releases it', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text().slice(0, 380))
  })
  const design = {
    name: 'Splat',
    room: { width: 4, depth: 3, height: 2.8, wall: '#ffffff', floor: '#ededdd' },
    items: [],
  }
  const stamp = await (await page.request.post('/api/projects', { data: design })).json()
  await page.route('**/api/projects/' + stamp.id, async (route) => {
    if (route.request().method() !== 'GET') return route.continue()
    const response = await route.fetch()
    await route.fulfill({
      response,
      json: {
        ...(await response.json()),
        items: [
          {
            name: 'Model uji',
            id: 's1',
            kind: 'custom',
            w: 1,
            h: 1,
            d: 1,
            x: 0,
            z: 0,
            yaw: 0,
            color: '#afaabb',
            splat: 'stub',
            locked: false,
          },
        ],
      },
    })
  })
  await page.route('**/api/assets/stub', (route) =>
    route.fulfill({ contentType: 'application/octet-stream', body: splats() }),
  )
  await page.goto('/')
  await expect(button(page, 'Buka proyek')).toHaveText('Splat')
  const magenta = () =>
    page.locator('canvas').evaluate((c) => {
      const source = c as HTMLCanvasElement
      const copy = document.createElement('canvas')
      copy.width = 300
      copy.height = 220
      const gl = copy.getContext('2d')!
      gl.drawImage(source, 0, 0, 300, 220)
      const pixels = gl.getImageData(0, 0, 300, 220).data
      let n = 0
      for (let i = 0; i < pixels.length; i += 4)
        if (pixels[i] > 180 && pixels[i + 1] < 80 && pixels[i + 2] > 180) n++
      return n
    })
  try {
    await expect.poll(magenta, { timeout: 30000 }).toBeGreaterThan(50)
    await button(page, 'Objek').click()
    await page.getByText('Model uji', { exact: true }).click()
    await button(page, 'Pakai model katalog').click()
    await expect.poll(magenta).toBe(0)
    expect(errors).toEqual([])
  } catch (e) {
    console.error(errors, await page.locator('.toast').allTextContents())
    throw e
  }
})

test('five explicit example prompts, segmentation previews and estimated layout', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.save-state')).toContainText('Tersimpan')
  const status = await (await page.request.get('/api/status')).json()
  test.skip(!status.sam || !status.depth, 'Run download_models.py first')
  await button(page, 'Foto ke 3D').click()
  await page.locator('.example-photo').click()
  await button(page, 'Gunakan 5 penanda contoh').click()
  await expect(page.getByAltText('Potongan objek')).toHaveCount(5, { timeout: 45000 })
  await button(page, 'Peta kedalaman').click()
  await expect(page.getByAltText('Peta kedalaman relatif')).toBeVisible()
  await button(page, 'Lihat foto').click()
  await button(page, 'Buat studio (5)').click()
  await expect(page.locator('.sidebar .object-row')).toHaveCount(5)
  await expect(button(page, 'Buka proyek')).toHaveText('Kamar dari foto')
})

test('simulated Gemini on two uploads waits for consent and shows one merged detection', async ({ page }) => {
  let calls = 0
  await page.route('**/api/status', (route) =>
    route.fulfill({ json: { gemini: true, sam: false, depth: false, idol: false, device: 'cpu' } }),
  )
  await page.route('**/api/analyze', (route) => {
    const data = route.request().postDataJSON()
    expect(data.photos).toHaveLength(2)
    expect(data.consent).toBe(true)
    calls++
    return route.fulfill({
      json: {
        items: [
          {
            kind: 'chair',
            name: 'Kursi uji',
            photo: data.photos[1],
            box: [0.74, 0.49, 0.995, 0.91],
            position: [0.68, 0.75],
          },
        ],
      },
    })
  })
  await page.goto('/')
  await expect(page.locator('.save-state')).toContainText('Tersimpan')
  await button(page, 'Foto ke 3D').click()
  await page.locator('input[type=file]').setInputFiles([sample, sample])
  await expect(button(page, 'Foto 2')).toBeVisible()
  await expect(button(page, 'Gunakan 5 penanda contoh')).toHaveCount(0)
  await expect(button(page, 'Analisis Gemini')).toBeDisabled()
  expect(calls).toBe(0)
  await page.getByRole('checkbox').check()
  await button(page, 'Analisis Gemini').click()
  await expect(page.getByText('Kursi uji', { exact: true })).toBeVisible()
  await expect(page.locator('.pick-head')).toContainText('2 dari 2 foto')
  expect(calls).toBe(1)
  await button(page, 'Buat studio (1)').click()
  await expect(page.locator('.sidebar .object-row')).toHaveCount(1)
})
