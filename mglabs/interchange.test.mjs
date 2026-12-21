import { test, expect } from 'bun:test'

import { strToU8, zipSync, unzipSync, strFromU8 } from 'fflate'
import { toUint8Array } from 'js-base64'

import { SceneGraph } from '@open-pencil/scene-graph'

import { penpotExport, penpotImport } from './interchange.mjs'
test('a nested button keeps its local position and brand colour, and unsupported labels are reported', () => {
  const g = new SceneGraph()
  const screen = g.createNode('FRAME', g.getPages()[0].id, { name: 'Checkout', x: 140, y: -12 })
  g.createNode('RECTANGLE', screen.id, {
    name: 'Buy',
    x: 16,
    y: 28,
    width: 90,
    height: 36,
    fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 }, visible: true, opacity: 0.5 }]
  })
  g.createNode('TEXT', screen.id, { name: 'Caption' })
  g.addPage('Second')
  const { bytes, warnings } = penpotExport(g, 'Shop')
  expect(warnings.some((w) => w.type === 'TEXT')).toBe(true)
  const { graph } = penpotImport(bytes)
  expect(graph.getPages()[1].name).toBe('Second')
  const card = graph.getChildren(graph.getPages()[0].id)[0]
  expect(graph.getChildren(card.id)[0]).toMatchObject({
    name: 'Buy',
    x: 16,
    y: 28,
    width: 90,
    height: 36,
    fills: [{ color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 0.5 }]
  })
  const files = unzipSync(bytes)
  for (const name of Object.keys(files)) {
    const value = JSON.parse(strFromU8(files[name]))
    if (value.name === 'Checkout') {
      value.shapes = [value.id]
      files[name] = strToU8(JSON.stringify(value))
    }
  }
  expect(() => penpotImport(zipSync(files))).toThrow()
})

test('A Sketch checkout preserves ordered pages, editable labels, offsets, brand paint and reports every unsupported layer', async () => {
  const { sketchImport } = await import('./interchange.mjs')
  const frame = { x: 16, y: 8, width: 120, height: 36 }
  const action = {
    _class: 'rectangle',
    frame,
    name: 'Buy',
    style: {
      fills: [{ fillType: 0, isEnabled: true, color: { red: 1, green: 0, blue: 0, alpha: 0.5 } }]
    }
  }
  const title = {
    _class: 'text',
    frame,
    name: 'Call to action',
    attributedString: { string: 'Купить' }
  }
  const art = {
    _class: 'artboard',
    frame: { ...frame, x: 300 },
    name: 'Basket',
    layers: [action, title, { _class: 'bitmap', frame, name: 'Product' }]
  }
  const json = (obj) => strToU8(JSON.stringify(obj))
  const files = {
    'document.json': json({
      _class: 'document',
      pages: [{ _ref: 'pages/B' }, { _ref: 'pages/A' }]
    }),
    'pages/A.json': json({ _class: 'page', name: 'Old', layers: [] }),
    'pages/B.json': json({ _class: 'page', name: 'Live', layers: [art] })
  }
  const { graph, warnings } = sketchImport(zipSync(files))
  expect(graph.getPages().map((p) => p.name)).toEqual(['Live', 'Old'])
  const basket = graph.getChildren(graph.getPages()[0].id)[0]
  expect(basket.x).toBe(300)
  const [button, label] = graph.getChildren(basket.id)
  expect(button).toMatchObject({
    type: 'RECTANGLE',
    x: 16,
    y: 8,
    fills: [{ color: { r: 1, g: 0, b: 0, a: 0.5 } }]
  })
  expect(label).toMatchObject({ type: 'TEXT', text: 'Купить' })
  expect(warnings.some((w) => w.type === 'bitmap')).toBe(true)
  files['document.json'] = json({ _class: 'document', pages: [{ _ref: 'pages/missing' }] })
  expect(() => sketchImport(zipSync(files))).toThrow()
})

test('A shared board reopens as a board with notes, connectors and editable shapes after a neighbouring edit', async () => {
  const { initCodec } = await import('@open-pencil/kiwi/fig/codec')
  const { parseFigFile, exportFigFile } = await import('@open-pencil/core/io/formats/fig')
  await initCodec()
  const graph = await parseFigFile(
    await Bun.file(
      new URL('../packages/docs/public/__board-probe.jam', import.meta.url)
    ).arrayBuffer()
  )
  const types = ['STICKY', 'SHAPE_WITH_TEXT', 'CONNECTOR']
  const counts = (g) =>
    types.map((type) => Array.from(g.getAllNodes()).filter((n) => n.type === type).length)
  expect(graph.documentKind).toBe('board')
  expect(counts(graph).every((n) => n > 0)).toBe(true)
  graph.createNode('RECTANGLE', graph.getPages()[0].id, { name: 'New order' })
  const copy = await parseFigFile((await exportFigFile(graph)).slice().buffer)
  expect(copy.documentKind).toBe('board')
  expect(counts(copy)).toEqual(counts(graph))
  expect(Array.from(copy.getAllNodes()).some((n) => n.name === 'New order')).toBe(true)
})

test('the same product photo on two Sketch cards stays embedded once after saving and reopening a fig file', async () => {
  const { sketchImport } = await import('./interchange.mjs')
  const { exportFigFile, parseFigFile } = await import('@open-pencil/core/io/formats/fig')
  const { initCodec } = await import('@open-pencil/kiwi/fig/codec')
  await initCodec()
  const image = toUint8Array(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  )
  const photo = {
    _class: 'bitmap',
    frame: { x: 0, y: 0, width: 32, height: 32 },
    image: { _ref: 'images/p1.png' },
    name: 'Product'
  }
  const json = (value) => strToU8(JSON.stringify(value))
  const files = {
    'document.json': json({ _class: 'document', pages: [{ _ref: 'pages/C' }] }),
    'pages/C.json': json({
      _class: 'page',
      name: 'Catalog',
      layers: [photo, { ...photo, name: 'Featured' }]
    }),
    'images/p1.png': image
  }
  const { graph } = sketchImport(zipSync(files))
  expect(graph.images.size).toBe(1)
  const saved = await parseFigFile((await exportFigFile(graph)).slice().buffer)
  const cards = saved.getChildren(saved.getPages()[0].id)
  expect(cards).toHaveLength(2)
  for (const card of cards) {
    const paint = card.fills[0]
    expect(paint.type).toBe('IMAGE')
    expect(saved.images.get(paint.imageHash)).toEqual(image)
  }
  const broken = sketchImport(zipSync({ ...files, 'images/p1.png': strToU8('not a raster') }))
  expect(broken.graph.images.size).toBe(0)
  expect(broken.warnings.filter((w) => w.type === 'bitmap')).toHaveLength(2)
})

test('a checkout reuses a button master from a later Sketch page and preserves the price emphasis after .fig reopen', async () => {
  const { sketchImport } = await import('./interchange.mjs')
  const { initCodec } = await import('@open-pencil/kiwi/fig/codec')
  const { parseFigFile, exportFigFile } = await import('@open-pencil/core/io/formats/fig')
  await initCodec()
  const frame = { x: 0, y: 0, width: 160, height: 40 }
  const instance = {
    _class: 'symbolInstance',
    name: 'Checkout',
    symbolID: 'button',
    frame,
    overrideValues: []
  }
  const font = (name, size) => ({
    MSAttributedStringFontAttribute: { attributes: { name, size } },
    MSAttributedStringColorAttribute: { red: 0.2, green: 0.4, blue: 0.6, alpha: 1 }
  })
  const price = {
    _class: 'text',
    name: 'Label',
    frame,
    attributedString: {
      string: 'Pay 120',
      attributes: [
        { location: 0, length: 4, attributes: font('Inter-Regular', 16) },
        { location: 4, length: 3, attributes: font('Inter-Bold', 22) }
      ]
    }
  }
  const master = {
    _class: 'symbolMaster',
    name: 'Button',
    symbolID: 'button',
    frame,
    layers: [price]
  }
  const json = (x) => strToU8(JSON.stringify(x))
  function project() {
    return zipSync({
      'document.json': json({
        _class: 'document',
        pages: [{ _ref: 'pages/shop' }, { _ref: 'pages/design' }]
      }),
      'pages/shop.json': json({
        _class: 'page',
        name: 'Shop',
        layers: [instance, { _class: 'rectangle', name: 'After', frame }]
      }),
      'pages/design.json': json({ _class: 'page', name: 'Design', layers: [master] })
    })
  }
  const { graph } = sketchImport(project())
  for (const g of [graph, await parseFigFile((await exportFigFile(graph)).slice().buffer)]) {
    const [shop, design] = g.getPages()
    const [button, after] = g.getChildren(shop.id)
    expect(button.type).toBe('INSTANCE')
    expect(after.name).toBe('After')
    const [source] = g.getChildren(design.id)
    expect(source.type).toBe('COMPONENT')
    expect(button.componentId).toBe(source.id)
    const [label] = g.getChildren(source.id)
    expect(label).toMatchObject({ fontFamily: 'Inter', fontSize: 16, text: 'Pay 120' })
    expect(
      label.styleRuns.some(
        (r) =>
          r.start === 4 && r.length === 3 && r.style.fontSize === 22 && r.style.fontWeight === 700
      )
    ).toBe(true)
  }
  price.do_objectID = 'price'
  instance.overrideValues = [{ overrideName: 'price_stringValue', value: 'Оплатить 200' }]
  const localized = sketchImport(project())
  for (const g of [
    localized.graph,
    await parseFigFile((await exportFigFile(localized.graph)).slice().buffer)
  ]) {
    const [shop, design] = g.getPages()
    const [button] = g.getChildren(shop.id)
    const [master] = g.getChildren(design.id)
    expect(g.getChildren(button.id)[0].text).toBe('Оплатить 200')
    expect(g.getChildren(master.id)[0].text).toBe('Pay 120')
    expect(button.componentId).toBe(master.id)
  }
  instance.overrideValues.push({ overrideName: 'unknown_stringValue', value: 'New' })
  const incomplete = sketchImport(project())
  expect(incomplete.warnings.some((w) => w.type === 'override')).toBe(true)
  expect(incomplete.graph.getChildren(incomplete.graph.getPages()[0].id)[0].type).toBe('INSTANCE')
  instance.symbolID = 'missing'
  expect(sketchImport(project()).warnings.some((w) => w.type === 'symbolInstance')).toBe(true)
  price.attributedString.attributes[1].location = 999
  expect(() => sketchImport(project())).toThrow()
})

test('a translator gets editable paragraphs, empty lines, emphasis and the locked legal label in both directions', () => {
  const graph = new SceneGraph()
  const text = 'Buy 🎁\n\nСегодня'
  graph.createNode('TEXT', graph.getPages()[0].id, {
    text,
    name: 'Legal',
    locked: true,
    fontFamily: 'Inter',
    fontSize: 20,
    fontWeight: 400,
    styleRuns: [{ start: 8, length: 7, style: { fontWeight: 700, italic: true } }]
  })
  const files = unzipSync(penpotExport(graph, 'Regional').bytes)
  const record = Object.values(files)
    .map((bytes) => JSON.parse(strFromU8(bytes)))
    .find((s) => s.type === 'text')
  expect(record.content.children[0].children).toHaveLength(3)
  const copy = penpotImport(zipSync(files)).graph
  const [label] = copy.getChildren(copy.getPages()[0].id)
  expect(label).toMatchObject({
    type: 'TEXT',
    text,
    locked: true,
    fontFamily: 'Inter',
    fontSize: 20
  })
  expect(label.styleRuns).toContainEqual(
    expect.objectContaining({
      start: 8,
      length: 7,
      style: expect.objectContaining({ fontWeight: 700, italic: true })
    })
  )
})

// Saved by an isolated Penpot server after renaming the component via update-file.
test('a Penpot cashier edits the shared button on page one and the checkout copy remains connected after reopening', async () => {
  const file = Bun.file(new URL('./fixtures/checkout-2.10.1.penpot', import.meta.url))
  const source = new Uint8Array(await file.arrayBuffer())
  const { graph } = penpotImport(source)
  const { initCodec } = await import('@open-pencil/kiwi/fig/codec')
  const { exportFigFile, parseFigFile } = await import('@open-pencil/core/io/formats/fig')
  await initCodec()
  const fileCopy = await parseFigFile((await exportFigFile(graph)).slice().buffer)
  for (const g of [graph, penpotImport(penpotExport(graph, 'Payment').bytes).graph, fileCopy]) {
    const [first, second] = g.getPages()
    expect(second.name).toBe('Checkout')
    const [master, photo] = g.getChildren(first.id)
    const [copy] = g.getChildren(second.id)
    expect(master).toMatchObject({ name: 'Payment V2', type: 'COMPONENT' })
    expect(copy).toMatchObject({ type: 'INSTANCE', componentId: master.id, x: 75 })
    expect(g.images.get(photo.fills[0].imageHash)).toEqual(
      toUint8Array(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
      )
    )
    const [caption] = g.getChildren(master.id)
    expect(g.getChildren(copy.id)[0].text).toBe('Оплатить')
    g.updateNode(caption.id, { text: 'Confirm' })
    g.syncInstances(master.id)
    expect(g.getChildren(copy.id)[0].text).toBe('Confirm')
  }
})

test('a Sketch product card keeps the crop and changes only its nested price. Circular symbols are rejected', async () => {
  const { sketchImport } = await import('./interchange.mjs')
  const frame = { x: 0, y: 0, width: 110, height: 45 }
  const symbol = (symbolID) => ({ _class: 'symbolInstance', symbolID, frame, do_objectID: 'part' })
  const master = (symbolID, layers) => ({ _class: 'symbolMaster', symbolID, frame, layers })
  const build = (child, swaps = []) =>
    zipSync({
      'document.json': strToU8(
        JSON.stringify({ _class: 'document', pages: [{ _ref: 'pages/page' }] })
      ),
      'pages/page.json': strToU8(
        JSON.stringify({
          _class: 'page',
          name: 'Products',
          layers: [
            {
              ...symbol('card'),
              overrideValues: [{ overrideName: 'part/amount_stringValue', value: '€90' }, ...swaps]
            },
            master('card', [
              { _class: 'oval', frame: { ...frame, x: 12 }, hasClippingMask: true },
              symbol('price'),
              {
                _class: 'rectangle',
                name: 'Badge',
                frame: { ...frame, x: 175 },
                shouldBreakMaskChain: true
              }
            ]),
            master('price', [child]),
            master('sale', [
              {
                _class: 'text',
                frame,
                do_objectID: 'discount',
                attributedString: { string: 'Sale', attributes: [] }
              }
            ])
          ]
        })
      )
    })
  const { graph: g } = sketchImport(
    build({
      _class: 'text',
      do_objectID: 'amount',
      frame,
      attributedString: { string: '€100', attributes: [] }
    })
  )
  const [copy, , price] = g.getChildren(g.getPages()[0].id)
  const [span, badge] = g.getChildren(copy.id)
  expect(badge).toMatchObject({ name: 'Badge', x: 175, isMask: false })
  const [crop, part] = g.getChildren(span.id)
  expect(span.x + part.x).toBe(0)
  expect(span.x + crop.x).toBe(12)
  expect(crop).toMatchObject({ isMask: true, maskType: 'VECTOR' })
  expect(g.getChildren(part.id)[0].text).toBe('€90')
  expect(g.getChildren(price.id)[0].text).toBe('€100')
  const alternate = sketchImport(
    build({ _class: 'rectangle', frame }, [
      { overrideName: 'part/discount_stringValue', value: 'Promo' },
      { overrideName: 'part_symbolID', value: 'sale' }
    ])
  )
  const swapped = alternate.graph
  const [placed, , , sale] = swapped.getChildren(swapped.getPages()[0].id)
  const changed = swapped.getChildren(swapped.getChildren(placed.id)[0].id)[1]
  expect(changed.componentId).toBe(sale.id)
  expect(swapped.getChildren(changed.id)[0].text).toBe('Promo')
  expect(swapped.getChildren(sale.id)[0].text).toBe('Sale')
  expect(alternate.warnings.filter((w) => w.type === 'override')).toHaveLength(1)
  expect(() => sketchImport(build(symbol('card')))).toThrow(/Cyclic/)
})

test('the designer receives a shop and its external Penpot library, then sends an editable bundled copy', async () => {
  const files = {}
  const save = (name, value) => {
    files[name + '.json'] = strToU8(JSON.stringify(value))
  }
  const zero = '00000000-0000-0000-0000-000000000000'
  save('manifest', {
    type: 'penpot/export-files',
    version: 1,
    files: [{ id: 'shop' }, { id: 'library' }]
  })
  for (const file of ['shop', 'library']) {
    const prefix = 'files/' + file + '/pages/page'
    save(prefix, { id: 'page', name: file, index: 0 })
    save(prefix + '/' + zero, { id: zero, shapes: ['buy'] })
    save(prefix + '/buy', {
      id: 'buy',
      type: 'frame',
      x: 0,
      y: 0,
      width: 96,
      height: 40,
      name: 'Action',
      componentId: 'btn',
      mainInstance: file === 'library',
      componentFile: 'library',
      shapes: ['badge', 'label']
    })
    save(prefix + '/label', {
      id: 'label',
      type: 'text',
      name: 'Price',
      x: 10,
      y: 6,
      width: 60,
      height: 24,
      ...(file === 'shop' ? { shapeRef: 'label' } : {}),
      content: {
        type: 'root',
        children: [
          {
            type: 'paragraph-set',
            children: [
              {
                type: 'paragraph',
                lineHeight: '1.5',
                children: [
                  {
                    text: file === 'shop' ? 'Оплата' : 'Pay',
                    fontSize: '16',
                    letterSpacing: '0.5',
                    fontFamily: 'Inter'
                  }
                ]
              }
            ]
          }
        ]
      }
    })
    save(prefix + '/badge', {
      id: 'badge',
      type: 'rect',
      name: 'Price badge',
      x: 8.5,
      y: 4.25,
      width: 64,
      height: 24,
      shapeRef: file === 'shop' ? 'badge' : undefined,
      componentFile: file === 'shop' ? 'library' : undefined
    })
  }
  const first = penpotImport(zipSync(files))
  expect(first.warnings.filter((w) => w.type !== 'TEXT')).toHaveLength(0)
  const { initCodec } = await import('@open-pencil/kiwi/fig/codec')
  const { exportFigFile, parseFigFile } = await import('@open-pencil/core/io/formats/fig')
  await initCodec()
  const returned = await parseFigFile((await exportFigFile(first.graph)).slice().buffer)
  for (const document of [first.graph, returned]) {
    const packed = penpotExport(document, 'Shop')
    const received = unzipSync(packed.bytes)
    const load = (name) => JSON.parse(strFromU8(received[name]))
    const manifest = load('manifest.json')
    expect(manifest.files).toHaveLength(2)
    const [shopId, libId] = manifest.files.map((file) => file.id)
    expect(manifest.relations).toEqual([[shopId, libId]])
    expect(load('files/' + libId + '.json').isShared).toBe(true)
    const shapes = Object.keys(received)
      .filter((path) => path.startsWith('files/' + shopId + '/pages/'))
      .map(load)
    const buy = shapes.find((item) => item.componentRoot)
    expect(buy.componentFile).toBe(libId)
    const component = load('files/' + libId + '/components/' + buy.componentId + '.json')
    expect(component.mainInstanceId).toBe(buy.shapeRef)
    const graph = penpotImport(packed.bytes).graph
    const [shop, library] = graph.getPages()
    const master = graph.getChildren(library.id)[0]
    expect(master.type).toBe('COMPONENT')
    expect(graph.getChildren(shop.id)[0]).toMatchObject({
      type: 'INSTANCE',
      componentId: master.id
    })
    const child = graph.getChildren(master.id)[0]
    expect(child).toMatchObject({ x: 8.5, y: 4.25, width: 64, height: 24 })
    graph.updateNode(child.id, { width: 80 })
    const caption = graph.getChildren(master.id)[1]
    graph.updateNode(caption.id, { text: 'Confirm' })
    graph.syncInstances(master.id)
    const instance = graph.getChildren(shop.id)[0]
    const translated = graph.getChildren(instance.id)[1]
    expect(translated.text).toBe('Оплата')
    expect(translated.lineHeight).toEqual({ unit: 'PIXELS', value: 24 })
    expect(translated.letterSpacing).toEqual({ unit: 'PIXELS', value: 0.5 })
    expect(graph.getChildren(instance.id)[0].width).toBe(80)
  }
})
