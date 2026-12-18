import { expect, test } from 'bun:test'

import { SceneGraph } from '@open-pencil/scene-graph'

import { generatedCodeAsync } from '@/app/code/generated'
import { inspectProperties } from '@/app/editor/handoff/inspect'

test('mixed typography keeps shared CSS and names the characters with overrides', () => {
  const g = new SceneGraph()
  const text = g.createNode('TEXT', g.getPages()[0].id, {
    text: 'Main item',
    fontSize: 16,
    fontWeight: 400,
    letterSpacing: { value: 2, unit: 'PERCENT' },
    lineHeight: { value: 140, unit: 'PERCENT' },
    styleRuns: [{ start: 0, length: 4, style: { fontWeight: 700, fontSize: 18 } }]
  })
  const { css, rows } = inspectProperties(g, text)
  expect(css).toContain('letter-spacing: 0.02em;')
  expect(css).toContain('line-height: 140%;')
  expect(css).not.toContain('font-weight:')
  expect(css).not.toContain('font-size:')
  expect(rows.find(([name]) => name === 'Main')?.[1]).toContain('font-weight: 700;')
  expect(rows.find(([name]) => name === ' item')?.[1]).toContain('font-size: 16px;')
})
test('Inspect resolves the inherited variable mode and an override without changing the token', () => {
  const g = new SceneGraph()
  const parent = g.createNode('FRAME', g.getPages()[0].id, { variableModes: { theme: 'dark' } })
  g.addCollection({
    id: 'theme',
    name: 'Theme',
    defaultModeId: 'light',
    variableIds: [],
    modes: [
      { modeId: 'light', name: 'Light' },
      { modeId: 'dark', name: 'Dark' }
    ]
  })
  g.addVariable({
    id: 'fg',
    collectionId: 'theme',
    type: 'COLOR',
    name: 'Text/Primary',
    valuesByMode: { light: { r: 0, g: 0, b: 0, a: 1 }, dark: { r: 1, g: 1, b: 1, a: 1 } },
    description: '',
    hiddenFromPublishing: false,
    codeSyntax: { WEB: '--fg' }
  })
  const label = g.createNode('TEXT', parent.id, { boundVariables: { 'fills/0/color': 'fg' } })
  const token = () =>
    inspectProperties(g, label).sections.find((s) => s.id === 'variables')?.properties[0]
  expect(token()?.value).toBe('#FFFFFF')
  expect(token()?.detail).toContain('Theme · Dark · --fg')
  g.updateNode(label.id, { variableModes: { theme: 'light' } })
  expect(token()?.value).toBe('#000000')
  expect(token()?.detail).toContain('Light')
})
test('independent corners, wrapping and shadows have copyable declarations', () => {
  const g = new SceneGraph()
  const n = g.createNode('FRAME', g.getPages()[0].id, {
    layoutMode: 'HORIZONTAL',
    layoutWrap: 'WRAP',
    itemSpacing: 12,
    counterAxisSpacing: 8,
    independentCorners: true,
    topLeftRadius: 2,
    topRightRadius: 4,
    bottomLeftRadius: 8,
    bottomRightRadius: 6,
    effects: [
      {
        type: 'DROP_SHADOW',
        radius: 4,
        spread: 2,
        offset: { x: 0, y: 3 },
        color: { r: 0, g: 0, b: 0, a: 1 },
        visible: true
      }
    ]
  })
  const { css } = inspectProperties(g, n)
  expect(css).toContain('border-radius: 2px 4px 6px 8px;')
  expect(css).toContain('gap: 12px;')
  expect(css).toContain('row-gap: 8px;')
  expect(css).toContain('box-shadow: 0px 3px 4px 2px #000000;')
})

test('B62–64 · price fills remaining space and a two-column catalog keeps distinct gutters', () => {
  const g = new SceneGraph()
  const catalog = g.createNode('FRAME', g.getPages()[0].id, {
    layoutMode: 'GRID',
    gridTemplateColumns: [
      { sizing: 'FIXED', value: 120 },
      { sizing: 'FR', value: 1 }
    ],
    gridRowGap: 16,
    gridColumnGap: 8
  })
  const row = g.createNode('FRAME', catalog.id, { layoutMode: 'HORIZONTAL' })
  const price = g.createNode('TEXT', row.id, { text: '€49', layoutGrow: 1 })
  expect(inspectProperties(g, price).css).toContain('flex: 1 1 0%')
  const css = inspectProperties(g, catalog).css
  expect(css).toContain('grid-template-columns: 120px 1fr')
  expect(css).toContain('gap: 16px 8px')
})

test('B68 · React and Vue delivery retains wrap and grid sizes without hidden draft content', async () => {
  const g = new SceneGraph()
  const root = g.createNode('FRAME', g.getPages()[0].id, {
    name: 'Offers',
    layoutMode: 'GRID',
    gridTemplateColumns: [
      { sizing: 'FIXED', value: 120 },
      { sizing: 'FR', value: 1 }
    ],
    gridColumnGap: 8
  })
  const row = g.createNode('FRAME', root.id, { layoutMode: 'HORIZONTAL', layoutWrap: 'WRAP' })
  g.createNode('TEXT', row.id, { text: 'Product' })
  g.createNode('TEXT', row.id, { text: 'SECRET DRAFT', visible: false })
  for (const target of ['react', 'vue'] as const) {
    const { code } = await generatedCodeAsync(target, 'css', g, [root.id])
    expect(code).toContain('grid-template-columns')
    expect(code).toContain('flex-wrap')
    expect(code).toContain('Product')
    expect(code).not.toContain('SECRET DRAFT')
  }
})
