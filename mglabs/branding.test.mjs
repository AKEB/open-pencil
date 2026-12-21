import { expect, test } from 'bun:test'

import { WHITE as white, BLACK as black } from '@open-pencil/scene-graph/constants'
test('two brands use the same input and button, keep their nested fonts and colors on export, and approve upgrades explicitly', async () => {
  const { SceneGraph } = await import('@open-pencil/scene-graph')
  const { createEditor } = await import('@open-pencil/core')
  const { exportFigFile, parseFigFile } = await import('@open-pencil/core/io/formats/fig')
  const { initCodec } = await import('@open-pencil/kiwi/fig/codec')
  const { insertOrder } = await import('@/app/editor/handoff/order-form')
  const { readKit, selectBrand, replaceKit } = await import('@/app/editor/handoff/design-kit')
  const { packKit } = await import('./themes.mjs')
  await initCodec()
  const g = new SceneGraph()
  const set = g.createCollection('Brands')
  g.renameMode(set.id, set.defaultModeId, 'Paper')
  const dark = g.createMode(set.id, 'Night')
  function pair(name, type, a, b) {
    const x = g.createVariable(name, type, set.id, a)
    x.valuesByMode[dark] = b
    return { aliasId: x.id }
  }
  function nested(name, type, a, b) {
    const first = pair('base/' + name, type, a, b)
    const second = pair('global/' + name, type, first, first)
    pair(name, type, second, second)
  }
  nested('background', 'COLOR', white, black)
  nested('foreground', 'COLOR', black, white)
  nested('accent', 'COLOR', black, white)
  nested('font', 'STRING', 'Arial', 'Inter')
  for (const [name, height, cornerRadius] of [
    ['Button', 50, 21],
    ['Input', 41, 4]
  ])
    g.createNode('COMPONENT', g.getPages()[0].id, {
      name,
      componentKey: 'shared' + name,
      height,
      cornerRadius
    })
  const source = await parseFigFile((await exportFigFile(g)).slice().buffer)
  const packaged = packKit(source, 'Brands', 'store', 2)
  const kit = readKit(JSON.stringify(packaged))
  const { checkKitRelease } = await import('@/app/editor/handoff/kit-release')
  const approved = {
    ...selectBrand(kit, 'Night'),
    library: { name: 'store', version: 2, brand: 'Night' }
  }
  const current = (release) =>
    checkKitRelease(approved, new AbortController().signal, async (url, options) => {
      expect(url).toBe('/form-kits/store.json')
      expect(options.cache).toBe('no-store')
      expect(options.redirect).toBe('error')
      return Response.json(release)
    })
  await current(kit)
  await expect(current({ ...kit, version: 3 })).rejects.toThrow('Stale library')
  await expect(
    current({
      ...kit,
      components: { ...kit.components, button: { ...kit.components.button, radius: 17 } }
    })
  ).rejects.toThrow('Replaced library')
  await expect(
    current({ ...kit, brands: kit.brands.filter((b) => b.name !== 'Night') })
  ).rejects.toThrow()
  expect(() => replaceKit(kit, { ...kit, version: 1 })).toThrow()
  expect(() => replaceKit(kit, { ...kit, version: 3 })).toThrow()
  expect(replaceKit(kit, { ...kit, version: 3 }, true).version).toBe(3)
  expect(() =>
    replaceKit(
      kit,
      { ...kit, components: { ...kit.components, input: kit.components.button } },
      true
    )
  ).toThrow()
  expect(() => readKit(JSON.stringify({ ...kit, script: 'run' }))).toThrow()
  const editor = createEditor()
  const plan = {
    title: 'Booking',
    fields: ['Name'],
    button: 'Submit',
    confirmation: { title: 'Review', receipt: 'Done', button: 'Pay' }
  }
  const ids = ['Paper', 'Night'].map((mode) =>
    insertOrder(editor, plan, { review: 'Check', back: 'Back' }, selectBrand(kit, mode))
  )
  const copy = await parseFigFile((await exportFigFile(editor.graph)).slice().buffer)
  for (const [i, id] of ids.entries()) {
    const nodes = copy.getChildren(id)
    const submit = nodes.find((n) => n.name === 'Submit')
    expect(submit.height).toBe(50)
    expect(submit.cornerRadius).toBe(21)
    expect(submit.fills[0].color.r).toBe(i)
    expect(nodes.find((n) => n.name === 'Field 1').height).toBe(41)
    expect(nodes.find((n) => n.name === 'Heading').fontFamily).toBe(i ? 'Inter' : 'Arial')
    const confirm = copy.getChildren(submit.prototypeClick).find((n) => n.name === 'Confirm')
    const done = copy.getNode(confirm.prototypeClick)
    expect(done.fills[0].color.r).toBe(1 - i)
    expect(copy.getChildren(done.id)[0].fontFamily).toBe(i ? 'Inter' : 'Arial')
  }
})
