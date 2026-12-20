import { readFile } from 'node:fs/promises'

import { fromUint8Array, toUint8Array } from 'js-base64'

import { expect, test } from '#tests/e2e/fixtures'
import { setupHandoff } from '#tests/helpers/handoff'

// Optional unmodified public PNGs are supplied locally. No network fixture loader.
const photos = process.env.MGLABS_PHOTO_FIXTURES
const { editor, id, drop } = setupHandoff()
if (photos)
  for (const file of ['astronaut', 'camera', 'coffee']) {
    test('F148 · repair a sticker on ' + file + ' offline and undo the exact layer', async () => {
      const { page } = editor
      const { SceneGraph } = await import('@open-pencil/scene-graph')
      const { computeImageHash } = await import('@open-pencil/scene-graph/images')
      const { initCodec } = await import('@open-pencil/kiwi/fig/codec')
      const { exportFigFile } = await import('@open-pencil/core/io/formats/fig')
      await initCodec()
      const input = await readFile(photos + '/' + file + '.png')
      const sample = await page.evaluate(async (data) => {
        const image = new Image()
        image.src = 'data:image/png;base64,' + data
        await image.decode()
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = 160
        const ctx = canvas.getContext('2d')
        if (!ctx) throw new Error('No canvas')
        ctx.drawImage(
          image,
          (image.width - 160) / 2,
          (image.height - 160) / 2,
          160,
          160,
          0,
          0,
          160,
          160
        )
        ctx.clearRect(0, 0, 2, 160)
        const reference = Array.from(ctx.getImageData(78, 78, 4, 4).data)
        ctx.fillStyle = '#ff00ff'
        ctx.fillRect(78, 78, 4, 4)
        ctx.clearRect(80, 80, 1, 1)
        return { reference, png: canvas.toDataURL().split(',')[1] }
      }, fromUint8Array(input))
      const bytes = toUint8Array(sample.png)
      const g = new SceneGraph()
      const hash = computeImageHash(bytes)
      g.images.set(hash, bytes)
      g.createNode('RECTANGLE', g.getPages()[0].id, {
        name: 'Sticker',
        width: 160,
        height: 160,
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
      await drop(await exportFigFile(g), 'Sticker.fig')
      await id('layers-item').filter({ hasText: 'Sticker' }).first().click()
      await id('mode-prototype').click()
      const paint = id('paint-assistant')
      await paint.locator('summary').first().click()
      const repair = paint.getByTestId('heal')
      const attempted: string[] = []
      await page.route('**/*', (route) => {
        const url = new URL(route.request().url())
        if (url.protocol.startsWith('http') && url.origin !== new URL(page.url()).origin) {
          attempted.push(url.origin)
          return route.abort()
        }
        return route.continue()
      })
      await repair.getByText('Remove a spot').click()
      const area = repair.locator('canvas')
      const read = () =>
        area.evaluate((el) => {
          const canvas = el as HTMLCanvasElement
          const ctx = canvas.getContext('2d')
          if (!ctx) throw new Error('Missing preview')
          const original = canvas.toDataURL()
          const center = Array.from(ctx.getImageData(78, 78, 4, 4).data)
          const alpha = ctx.getImageData(0, 0, 1, 1).data[3]
          const tmp = document.createElement('canvas')
          tmp.width = tmp.height = 160
          const copy = tmp.getContext('2d')
          copy?.drawImage(canvas, 0, 0)
          copy?.clearRect(72, 72, 16, 16)
          return { original, center, alpha, outside: tmp.toDataURL() }
        })
      await expect(area).toBeVisible()
      const before = await read()
      const error = (a: number[]) =>
        a.reduce((sum, v, i) => sum + Math.abs(v - sample.reference[i]), 0)
      await area.click()
      await repair.getByText('Preview repair').click()
      const after = await read()
      expect(after.center[43]).toBe(0)
      expect(error(after.center)).toBeLessThan(error(before.center) * 0.6)
      expect(after.alpha).toBe(0)
      expect(after.outside === before.outside).toBe(true)
      await repair.getByText('Apply to this layer').click()
      const reload = repair.getByText('Load original')
      await reload.click()
      await expect(area).toBeVisible()
      expect((await read()).center).toEqual(after.center)
      await page.keyboard.press('ControlOrMeta+z')
      await reload.click()
      await expect(area).toBeVisible()
      expect((await read()).original === before.original).toBe(true)
      expect(attempted).toEqual([])
    })
  }
