import { expect, test } from '#tests/e2e/fixtures'
import { setupHandoff } from '#tests/helpers/handoff'

const { editor, id, drop } = setupHandoff()
const origin = 'http://127.0.0.1:17865'
type Sample = { init_images: string[]; mask: string; prompt: string; width: number; height: number }

// Infer the missing stripes from the undamaged left edge. Deliberately corrupt
// the unselected pixels so that accepting the whole response fails the test.
async function reconstruct({ init_images, mask, width, height }: Sample) {
  const decode = async (data: string) => {
    const image = new Image()
    image.src = 'data:image/png;base64,' + data
    await image.decode()
    const c = document.createElement('canvas')
    c.width = width
    c.height = height
    const ctx = c.getContext('2d')
    if (!ctx) throw new Error('Canvas required')
    ctx.drawImage(image, 0, 0)
    return { ctx, pixels: ctx.getImageData(0, 0, width, height) }
  }
  const { ctx, pixels } = await decode(init_images[0])
  const area = (await decode(mask)).pixels.data
  const src = pixels.data.slice()
  for (let i = 0; i < area.length; i += 4) {
    const start = i - (i % (width * 4))
    pixels.data.set(area[i] ? src.subarray(start, start + 4) : [255, 255, 255, 255], i)
  }
  ctx.putImageData(pixels, 0, 0)
  return ctx.canvas.toDataURL().split(',')[1]
}

for (const slide of [false, true]) {
  test(
    'F147 · remove the price sticker from a ' +
      (slide ? 'slide' : 'design') +
      ' without altering the underlying stripes',
    async () => {
      const { page } = editor
      const { SceneGraph } = await import('@open-pencil/scene-graph')
      const { computeImageHash } = await import('@open-pencil/scene-graph/images')
      const { initCodec } = await import('@open-pencil/kiwi/fig/codec')
      const { exportFigFile } = await import('@open-pencil/core/io/formats/fig')
      await initCodec()
      const bytes = Uint8Array.from(
        await page.evaluate(async () => {
          const c = document.createElement('canvas')
          c.width = c.height = 100
          const ctx = c.getContext('2d')
          if (!ctx) throw new Error('Canvas required')
          for (let y = 0; y < 100; y++) {
            ctx.fillStyle = y % 2 ? '#0044ff' : '#00ff44'
            ctx.fillRect(0, y, 100, 1)
          }
          ctx.fillStyle = '#ff0000'
          ctx.fillRect(49, 49, 2, 2)
          return Array.from(new Uint8Array(await (await fetch(c.toDataURL())).arrayBuffer()))
        })
      )
      const g = new SceneGraph()
      const root = g.getPages()[0].id
      const parent = slide
        ? g.createNode('SLIDE', root, {
            name: 'Slide 1',
            width: 1280,
            height: 720,
            slide: { skipped: false, notes: 'Prices', transition: null }
          }).id
        : root
      const hash = computeImageHash(bytes)
      g.images.set(hash, bytes)
      g.createNode('RECTANGLE', parent, {
        name: 'Striped product',
        width: 100,
        height: 100,
        fills: [
          {
            type: 'IMAGE',
            imageHash: hash,
            visible: true,
            opacity: 1,
            color: { r: 1, g: 1, b: 1, a: 1 }
          }
        ]
      })
      await drop(await exportFigFile(g), 'Product.fig')
      await expect(page.getByRole('tab', { name: 'Product', selected: true })).toBeVisible({
        timeout: 30000
      })
      await expect(page.getByRole('progressbar', { name: 'Preparing document' })).toHaveCount(0, {
        timeout: 30000
      })
      await expect(
        id('layers-item')
          .filter({ hasText: slide ? 'Slide 1' : 'Striped product' })
          .first()
      ).toBeVisible()
      expect(
        await page.evaluate(() => {
          const store = window.openPencil?.getStore?.()
          if (!store) throw new Error('Missing store')
          const root = store.graph.getChildren(store.state.currentPageId)[0]
          const photo = root.name === 'Slide 1' ? store.graph.getChildren(root.id)[0] : root
          store.select([photo.id])
          return root.type
        })
      ).toBe(slide ? 'SLIDE' : 'RECTANGLE')
      await id('mode-prototype').click()
      const deck = id('selection-assistant')
      if (slide) await deck.locator(':scope > summary').click()
      const paint = slide ? deck.getByTestId('paint-assistant') : id('paint-assistant')
      await paint.locator('summary').first().click()
      const repair = paint.getByTestId('heal')
      await repair.getByText('Remove a spot').click()
      const area = repair.locator('canvas')
      const differences = () =>
        area.evaluate((canvas: HTMLCanvasElement) => {
          const data = canvas.getContext('2d')?.getImageData(0, 0, 100, 100).data
          if (!data) throw new Error('No data')
          let count = 0
          for (let i = 0; i < data.length; i += 4) {
            const odd = Math.floor(i / 400) % 2
            if (
              data[i] ||
              data[i + 1] !== (odd ? 68 : 255) ||
              data[i + 2] !== (odd ? 255 : 68) ||
              data[i + 3] !== 255
            )
              count++
          }
          return count
        })
      await expect(area).toBeVisible()
      expect(await differences()).toBe(4)
      let calls = 0
      await page.route(origin + '/**', async (route) => {
        if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204 })
        const body: Sample = route.request().postDataJSON()
        expect(body.prompt).toBe('Remove price')
        calls++
        if (calls === 1) return route.fulfill({ status: 503 })
        const png = await page.evaluate(reconstruct, body)
        return route.fulfill({ json: { images: [png] } })
      })
      await area.click()
      const send = repair.getByText('Send to local model and preview')
      if (
        process.env.VITE_MGLABS_INPAINT_ORIGIN !== origin ||
        process.env.VITE_MGLABS_AI_LOCAL_ONLY !== 'on' ||
        process.env.VITE_MGLABS_AI_ALLOW_MEDIA !== 'on'
      ) {
        await expect(send).toHaveCount(0)
        return
      }
      await repair.locator('input[maxlength="500"]').fill('Remove price')
      expect(calls).toBe(0)
      await send.click()
      await expect(repair.getByText('Check size, selection and mask.')).toBeVisible()
      const apply = repair.getByText('Apply to this layer')
      await expect(apply).toHaveCount(0)
      const start = Date.now()
      await send.click()
      await expect(apply).toBeVisible({ timeout: 15000 })
      expect(calls).toBe(2)
      expect(await differences()).toBe(0)
      test
        .info()
        .annotations.push({ type: 'local-preview-ms', description: String(Date.now() - start) })
      await apply.click()
      const load = repair.getByText('Load original')
      await load.click()
      await expect(area).toBeVisible()
      expect(await differences()).toBe(0)
      await page.keyboard.press('ControlOrMeta+z')
      await load.click()
      await expect(area).toBeVisible()
      expect(await differences()).toBe(4)
    }
  )
}
