import { test, expect } from 'bun:test'

import { createEditor } from '@open-pencil/core'
import { shaderOfPaint } from '@open-pencil/scene-graph/shaders'

import { auroraExample, applyAurora, validateAurora } from '@/app/editor/handoff/aurora'
import { paintKind } from '@/app/editor/handoff/retouch'

test('a campaign author keeps the original fill on invalid suggestions and can undo the reviewed shader without losing team metadata', () => {
  const editor = createEditor()
  const graph = editor.graph
  const page = graph.getPages()[0].id
  const data = { pluginId: 'team', key: 'campaign', value: 'summer' }
  const original = graph.createNode('FRAME', page, {
    name: 'Banner',
    width: 300,
    height: 100,
    pluginData: [data],
    fills: [{ type: 'SOLID', color: { r: 0.3, g: 0, b: 0, a: 1 }, opacity: 0.5, visible: true }]
  })
  const id = original.id
  const raw = JSON.parse(auroraExample)
  for (const invalid of [
    { script: 'remote' },
    { colorA: 'pink' },
    { balance: -1 },
    { waviness: 101 }
  ])
    expect(() => validateAurora(JSON.stringify({ ...raw, ...invalid }))).toThrow()
  const { patch } = applyAurora(original, auroraExample)
  expect(graph.getNode(id)?.fills[0].type).toBe('SOLID')
  editor.updateNodeWithUndo(id, patch, 'Apply Aurora')
  const after = graph.getNode(id)
  if (!after) throw new Error('Missing banner')
  expect(after.pluginData).toContainEqual(data)
  expect(after.fills[0].opacity).toBe(0.5)
  expect(shaderOfPaint(after, after.fills[0])?.preset.components[0].props).toEqual(raw)
  expect(paintKind(graph, page, id)).toBeUndefined()
  editor.undo.undo()
  expect(graph.getNode(id)?.fills[0].type).toBe('SOLID')
  expect(graph.getNode(id)?.pluginData).toEqual([data])
})

test('preview cannot start with a disabled GPU even if the browser exposes WebGPU', async () => {
  const { adapterAvailable } = await import('@/app/editor/handoff/aurora')
  expect(await adapterAvailable({})).toBe(false)
  expect(await adapterAvailable({ gpu: { requestAdapter: async () => null } })).toBe(false)
  expect(
    await adapterAvailable({
      gpu: {
        requestAdapter: async () => {
          throw new Error('denied')
        }
      }
    })
  ).toBe(false)
  expect(await adapterAvailable({ gpu: { requestAdapter: async () => ({}) } })).toBe(true)
})
