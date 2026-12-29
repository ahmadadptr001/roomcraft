import { test, expect, type Page } from '@playwright/test'
import path from 'node:path'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const sample = path.resolve('public/contoh-kamar.webp')
async function photo(page: Page) {
  await page.goto('/')
  await expect(page.locator('.save-state')).toContainText('Tersimpan')
  await button(page, 'Foto ke 3D').click()
  await expect(page.getByRole('dialog')).toBeVisible()
}
async function magentaPixels(page: Page) {
  return page.locator('canvas').evaluate((el: HTMLCanvasElement) => {
    const canvas = document.createElement('canvas')
    canvas.width = 256
    canvas.height = 160
    const context = canvas.getContext('2d')!
    context.drawImage(el, 0, 0, canvas.width, canvas.height)
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data
    let count = 0
    for (let n = 0; n < pixels.length; n += 4)
      if (pixels[n] > 190 && pixels[n + 1] < 75 && pixels[n + 2] > 190) count++
    return count
  })
}

test('consent, two views, GLB rendering, first-person grab, undo and persistence', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (err) => errors.push(err.message))
  const uploads: string[] = []
  page.on('response', async (res) => {
    if (res.url().endsWith('/api/photos') && res.status() === 201) uploads.push((await res.json()).id)
  })
  await photo(page)
  await page.locator('.example-photo').click()
  await expect(page.locator('.photo-grid img')).toHaveCount(1)
  await page.getByLabel('Pilih foto ruangan').setInputFiles(sample)
  await expect(page.locator('.photo-grid img')).toHaveCount(2)
  await page.getByLabel('Nama proyek').fill('Ruang belajar')
  await page.locator('summary').click()
  await page.getByLabel('Lebar ruangan (m)').fill('5.8')
  expect(uploads).toHaveLength(0)
  const create = button(page, 'Buat ruang 3D')
  await expect(create).toBeDisabled()
  await page.getByRole('checkbox').check()
  const submitted = page.waitForRequest((r) => r.url().endsWith('/api/reconstruct'))
  await create.click()
  const body = (await submitted).postDataJSON()
  expect(body).toMatchObject({ name: 'Ruang belajar', consent: true, width: 5.8 })
  expect(body.photos).toHaveLength(2)
  await expect(button(page, 'Buka proyek')).toHaveText('Ruang belajar')
  await expect(button(page, 'Jelajah')).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => magentaPixels(page)).toBeGreaterThan(500)
  await button(page, 'Objek').click()
  await page.getByText('Hasil dari foto', { exact: true }).click()
  await expect(page.locator('.job-result')).toContainText('15.1 GiB')
  await button(page, 'Objek').click()
  const before = await magentaPixels(page)
  await page.keyboard.down('w')
  try {
    await expect.poll(() => magentaPixels(page)).toBeGreaterThan(before + 100)
  } finally {
    await page.keyboard.up('w')
  }
  await button(page, 'Kembali ke posisi awal (F)').click()
  expect(uploads).toHaveLength(2)
  for (const aid of uploads) expect((await page.request.get('/api/assets/' + aid)).status()).toBe(404)
  await page.keyboard.press('e')
  await expect(button(page, 'Letakkan E')).toBeVisible()
  await page.keyboard.press('r')
  await page.keyboard.press('Escape')
  const inspector = page.locator('.inspector')
  await expect(inspector).toContainText('Mira-Scene')
  await button(page, 'Posisi & rotasi').click()
  await expect(inspector.getByLabel('Sudut')).toHaveValue('0')
  await button(page, 'Pindahkan E').click()
  await button(page, 'Putar barang (R)').click()
  await button(page, 'Dekatkan').click()
  await button(page, 'Letakkan E').click()
  await button(page, 'Posisi & rotasi').click()
  await expect(inspector.getByLabel('Sudut')).toHaveValue('90')
  await page.keyboard.press('Control+z')
  await expect(inspector.getByLabel('Sudut')).toHaveValue('0')
  await page.keyboard.press('Control+y')
  await inspector.getByLabel('Elevasi').fill('25')
  await inspector.getByLabel('Elevasi').press('Enter')
  await expect(page.locator('.save-state')).toContainText('Tersimpan')
  await button(page, '2D').click()
  await expect.poll(() => magentaPixels(page)).toBeGreaterThan(30)
  await button(page, '3D').click()
  await expect.poll(() => magentaPixels(page)).toBeGreaterThan(30)
  await page.reload()
  await expect(button(page, 'Buka proyek')).toHaveText('Ruang belajar')
  await expect.poll(() => magentaPixels(page)).toBeGreaterThan(500)
  await button(page, 'Objek').click()
  await expect(page.locator('.sidebar .object-row')).toHaveCount(2)
  await page.getByText('Kursi foto', { exact: true }).click()
  await button(page, 'Posisi & rotasi').click()
  await expect(inspector.getByLabel('Elevasi')).toHaveValue('25')
  await expect(inspector.getByLabel('Sudut')).toHaveValue('90')
  expect(errors).toEqual([])
})

test('GPU unavailable, limit on uploads, retry and clear', async ({ page }) => {
  await page.route('**/api/status', (route) =>
    route.fulfill({ json: { gemini: true, mira: false, device: 'cpu' } }),
  )
  await photo(page)
  await expect(page.getByRole('dialog')).toContainText('Mira-Scene belum siap')
  const input = page.getByLabel('Pilih foto ruangan')
  await input.setInputFiles(Array(9).fill(sample))
  await expect(page.getByRole('alert')).toContainText('maksimal 8 foto')
  await input.setInputFiles(sample)
  await page.getByRole('checkbox').check()
  await expect(button(page, 'Buat ruang 3D')).toBeDisabled()
  await page.unroute('**/api/status')
  await button(page, 'Periksa lagi').click()
  await expect(button(page, 'Buat ruang 3D')).toBeEnabled()
  await button(page, 'Hapus foto 1').click()
  await expect(button(page, 'Buat ruang 3D')).toBeDisabled()
})

test('job progress survives closing and refreshing, then handles cancellation', async ({ page }) => {
  let cancelled = false
  const task = { id: 'task', stage: 'Menyusun furnitur', progress: 65, peak_mib: 18944, duration_ms: 90000 }
  await page.route('**/api/reconstruct', (route) => route.fulfill({ json: { id: task.id } }))
  await page.route('**/api/jobs/task', (route) => {
    if (route.request().method() === 'DELETE') cancelled = true
    return route.fulfill({ json: { ...task, status: cancelled ? 'cancelled' : 'running' } })
  })
  await photo(page)
  await page.getByLabel('Pilih foto ruangan').setInputFiles(sample)
  await page.getByRole('checkbox').check()
  await button(page, 'Buat ruang 3D').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('18.5 GiB')
  await button(page, 'Lanjut di latar').click()
  await expect(dialog).toHaveCount(0)
  await button(page, 'Progres 3D').click()
  await expect(dialog).toContainText('Menyusun furnitur')
  await page.reload()
  await expect(dialog).toContainText('Menyusun furnitur')
  await button(page, 'Batalkan proses').click()
  await expect(dialog).toContainText('Pembuatan dibatalkan')
  expect(cancelled).toBeTruthy()
  await button(page, 'Tutup').click()
  await expect(button(page, 'Foto ke 3D')).toBeVisible()
})
