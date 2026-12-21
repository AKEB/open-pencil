export async function demoDeck(brokenLink = true) {
  const { editableDeck } = await import('@/app/editor/handoff/outline')
  const { parseFigFile, exportFigFile } = await import('@open-pencil/core/io/formats/fig')
  const { initCodec } = await import('@open-pencil/kiwi/fig/codec')
  await initCodec()
  const bytes = await editableDeck(
    ['Demo', 'Discussion'].map((after) => ({ before: after, after, id: after })),
    { notes: ['Speaker confidential 124', 'Speaker confidential 258'] }
  )
  const graph = await parseFigFile(bytes.slice().buffer)
  const page = graph.getPages()[0].id
  const receipt = graph.createNode('FRAME', page, {
    name: 'Receipt',
    width: 240,
    height: 300,
    x: 700
  })
  graph.createNode('FRAME', page, {
    name: 'Customer',
    width: 240,
    height: 300,
    x: 400,
    prototypeStart: 'Checkout',
    prototypeClick: receipt.id
  })
  const other = graph.getAllNodes()
  const second = [...other].filter((n) => n.type === 'SLIDE')[1]
  if (brokenLink)
    graph.updateNode(second.id, {
      pluginData: [
        ...second.pluginData,
        { pluginId: 'mglabs-handoff', key: 'presentation-flow', value: 'Missing' }
      ]
    })
  return exportFigFile(graph)
}
