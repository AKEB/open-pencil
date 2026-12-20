import { test, expect } from 'bun:test'

import { toUint8Array } from 'js-base64'

import { createEditor } from '@open-pencil/core'
import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'

import { campaignPreview, copySlots, photoSlots } from '@/app/editor/handoff/brand'
import {
  campaignKits,
  readKit,
  insertKit,
  checkSafeArea
} from '@/app/editor/handoff/campaign-presets'

test('a studio reuses each bundled layout, replaces its photo and heading, keeps earlier artwork and blocks a clipped export', async () => {
  await initCodec()
  const editor = createEditor(),
    g = editor.graph
  const page = editor.state.currentPageId
  const png = toUint8Array(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  )
  for (const kit of campaignKits) {
    const old = insertKit(editor, JSON.stringify(kit))
    const next = insertKit(editor, JSON.stringify({ ...kit, title: 'Осеннее меню' }), png)
    expect(copySlots(g, old[0]).some((s) => s.text === kit.title)).toBe(true)
    for (const [i, id] of next.entries()) {
      const root = g.getNode(id)
      expect(root?.width).toBe([768, 1440][i])
      const title = copySlots(g, id).find((s) => s.label === 'title')
      if (!title) throw new Error('Missing title')
      expect(title.text).toBe('Осеннее меню')
      const photo = photoSlots(g, id)[0]
      expect(photo).toBeDefined()
      const { scene } = campaignPreview(
        g,
        id,
        root?.width ?? 0,
        { [title.id]: 'Зимнее меню' },
        new Map([[photo.id, png]])
      )
      checkSafeArea(scene, id, 32)
      expect(g.getNode(title.id)?.text).toBe('Осеннее меню')
      scene.updateNode(title.id, { x: 12 })
      expect(() => checkSafeArea(scene, id, 32)).toThrow()
    }
    editor.undoAction()
    expect(g.getNode(next[0])).toBeFalsy()
    expect(g.getNode(next[1])).toBeFalsy()
    editor.redoAction()
  }
  const reopened = await parseFigFile((await exportFigFile(g)).slice().buffer)
  expect(reopened.getChildren(reopened.getPages()[0].id)).toHaveLength(campaignKits.length * 4)
  expect(g.getChildren(page)).toHaveLength(campaignKits.length * 4)
  expect(() => readKit(JSON.stringify({ ...campaignKits[0], title: '   ' }))).toThrow()
  expect(() => readKit(JSON.stringify({ ...campaignKits[0], script: 'run' }))).toThrow()
  editor.setReadOnly(true)
  expect(() => insertKit(editor, JSON.stringify(campaignKits[0]))).toThrow()
})
