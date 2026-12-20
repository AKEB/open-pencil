import { toUint8Array } from 'js-base64'

import { expect } from '#tests/e2e/fixtures'
import type { setupHandoff } from '#tests/helpers/handoff'

async function photos() {
  const { createDocumentGraph } = await import('@open-pencil/core')
  const { exportFigFile } = await import('@open-pencil/core/io/formats/fig')
  const { initCodec } = await import('@open-pencil/kiwi/fig/codec')
  const { createSlide, slideRows } = await import('@open-pencil/scene-graph/slides')
  const { computeImageHash } = await import('@open-pencil/scene-graph/images')
  await initCodec()
  const graph = createDocumentGraph('slides', 'light')
  const first = slideRows(graph, graph.getPages()[0].id)[0][0]
  if (!first.parentId) throw new Error('Missing row')
  const second = createSlide(graph, first.parentId)
  const bytes = toUint8Array(
    'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEUlEQVR4nGP4z8DwH4QZYAwAR8oH+WdZbrcAAAAASUVORK5CYII='
  )
  const imageHash = computeImageHash(bytes)
  graph.images.set(imageHash, bytes)
  for (const slide of [first, second]) {
    graph.createNode('RECTANGLE', slide.id, {
      name: slide === first ? 'Product' : 'Original',
      x: 0,
      y: 0,
      width: slide.width,
      height: slide.height,
      fills: [
        { type: 'IMAGE', imageHash, color: { r: 1, g: 1, b: 1, a: 1 }, opacity: 1, visible: true }
      ]
    })
  }
  return exportFigFile(graph)
}
export async function slidePhoto({
  editor,
  id,
  drop
}: Pick<ReturnType<typeof setupHandoff>, 'editor' | 'id' | 'drop'>) {
  await drop(await photos(), 'Products.fig')
  await expect(id('deck')).toBeVisible()
  await editor.page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    const item = store && [...store.graph.getAllNodes()].find((n) => n.name === 'Product')
    if (!store || !item) throw new Error('Missing product')
    store.select([item.id])
  })
  const assistant = id('selection-assistant')
  await assistant.locator(':scope > summary').click()
  const panel = assistant.getByTestId('paint-assistant')
  await panel.getByText('Paint adjustments').click()
  await panel.getByLabel(/saturation/).press('Home')
  await panel.getByText('Preview paint').click()
  await panel.getByText('Apply paint', { exact: true }).click()
  await id('deck').getByText('Present slides').click()
  const audience = id('audience')
  const pixel = () =>
    audience.locator('img').evaluate(async (image) => {
      const img = image as HTMLImageElement
      await img.decode()
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('Canvas unavailable')
      ctx.drawImage(img, 0, 0, 100, 100)
      return [...ctx.getImageData(50, 50, 1, 1).data]
    })
  const [r, g, b] = await pixel()
  expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThan(5)
  expect(r).toBeGreaterThan(5)
  expect(r).toBeLessThan(250)
  await audience.getByText('Next').click()
  await expect(audience.getByText('2 / 2')).toBeVisible()
  expect(await pixel()).toEqual([255, 0, 0, 255])
}
