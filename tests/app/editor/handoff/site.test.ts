import { expect, test } from 'bun:test'

import { createEditor } from '@open-pencil/core'

import { buildSite } from '@/app/editor/handoff/site'
test('only approved pages ship, a phone gets its own image and the title stays plain text', async () => {
  const { graph } = createEditor(),
    page = graph.getPages()[0].id
  for (const slug of ['index/desktop', 'index/mobile', 'about/desktop', 'draft/desktop'])
    graph.createNode('FRAME', page, { name: '@site/' + slug, width: 320, height: 240 })
  const files = await buildSite(
    graph,
    page,
    new Map([
      ['index', '<Test>'],
      ['about', 'About']
    ]),
    async () => new Uint8Array([0])
  )
  expect(Object.keys(files)).toHaveLength(5)
  expect(JSON.stringify(Object.keys(files))).not.toContain('draft')
  const html = new TextDecoder().decode(files['index.html'])
  expect(html).toContain('index-mobile.png')
  expect(html).toContain('about.html')
  expect(html).toContain('href="#content"')
  expect(html).toContain('tabindex="-1" id="content"')
  expect(html).toContain('aria-current="page"')
  expect(html).toContain('&lt;Test&gt;')
})
