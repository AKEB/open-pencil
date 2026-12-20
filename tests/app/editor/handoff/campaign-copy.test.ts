import { test, expect } from 'bun:test'

import { createEditor } from '@open-pencil/core'

import { campaignPreview, copySlots } from '@/app/editor/handoff/brand'
import { duplicateCampaign } from '@/app/editor/handoff/campaign-copy'
import { insertKit, campaignKits } from '@/app/editor/handoff/campaign-presets'

test('a marketer can redesign a campaign copy without changing the original or its locked logo', () => {
  const editor = createEditor()
  const { graph, state } = editor
  const root = graph.createNode('FRAME', state.currentPageId, { width: 960, height: 400 })
  const title = graph.createNode('TEXT', root.id, { name: '@slot/title', text: 'July' })
  const logo = graph.createNode('TEXT', root.id, {
    name: '@slot/logo',
    text: 'Brand',
    locked: true
  })
  editor.select([root.id])
  const copy = () => duplicateCampaign(editor, root.id, { [title.id]: 'August' }, new Map())
  expect(() => duplicateCampaign(editor, root.id, { [logo.id]: 'Other' }, new Map())).toThrow()
  editor.startInspect()
  expect(copy).toThrow()
  editor.leaveCanvasView()
  expect(graph.getChildren(state.currentPageId)).toHaveLength(1)
  copy()
  const [id] = state.selectedIds
  expect(id).not.toBe(root.id)
  expect(copySlots(graph, id)[0].text).toBe('August')
  expect(graph.getChildren(id).some((n) => n.locked && n.text === 'Brand')).toBe(true)
  expect(title.text).toBe('July')
  editor.undo.undo()
  expect(graph.getChildren(state.currentPageId)).toHaveLength(1)
  editor.undo.redo()
  expect(copySlots(graph, id)[0].text).toBe('August')
})

test('marketing distributes two versions of copy to another size by slot name and an older campaign keeps its original title', async () => {
  const { campaignTemplate, campaignFields } = await import('@/app/editor/handoff/brand')
  function master(width: number) {
    const editor = createEditor()
    const { graph, state } = editor
    const root = graph.createNode('FRAME', state.currentPageId, { width, height: 400 })
    const title = graph.createNode('TEXT', root.id, { name: '@slot/title', text: 'Original' })
    graph.createNode('TEXT', root.id, {
      name: '@slot/logo',
      text: 'Confidential logo',
      locked: true
    })
    editor.select([root.id])
    return { editor, graph, root, title }
  }
  const desktop = master(1440)
  const mobile = master(768)
  const publish = (title: string) =>
    campaignTemplate(desktop.graph, desktop.root.id, { [desktop.title.id]: title })
  const use = (payload: string) => campaignFields(mobile.graph, mobile.root.id, payload)
  const old = publish('Summer')
  expect(old).not.toContain('Confidential')
  duplicateCampaign(mobile.editor, mobile.root.id, use(old), new Map())
  const [id] = mobile.editor.state.selectedIds
  expect(use(publish('Autumn'))[mobile.title.id]).toBe('Autumn')
  expect(copySlots(mobile.graph, id)[0].text).toBe('Summer')
  expect(() => use(old.replace('title', 'logo'))).toThrow()
  expect(() => use('[{"label":"title","text":"Sale","script":"run"}]')).toThrow()
  expect(mobile.title.text).toBe('Original')
})

test('a reviewed background appears in both publications and the editable copy while the original logo and backdrop stay intact', () => {
  const editor = createEditor()
  const { graph: g, state } = editor
  const [source] = insertKit(editor, JSON.stringify(campaignKits[0]))
  editor.select([source])
  const original = structuredClone(g.getNode(source)?.fills)
  const description = (graph: typeof g, id: string) =>
    graph
      .getChildren(id)
      .filter((n) => n.locked)
      .map((n) => [n.name, n.text, n.fills])
  const protectedItems = structuredClone(description(g, source))
  const gradient = '{"hex":"#000022","end":"#223366"}'
  expect(protectedItems.length).toBeGreaterThan(1)
  for (const width of [768, 1440]) {
    const { scene } = campaignPreview(g, source, width, {}, new Map(), gradient)
    expect(scene.getNode(source)?.width).toBe(width)
    expect(scene.getNode(source)?.fills[0].type).toBe('GRADIENT_LINEAR')
    expect(description(scene, source)).toEqual(protectedItems)
  }
  expect(() =>
    duplicateCampaign(editor, source, {}, new Map(), '{"hex":"#000022","url":"external"}')
  ).toThrow()
  expect([...state.selectedIds]).toEqual([source])
  duplicateCampaign(editor, source, {}, new Map(), gradient)
  const [copy] = state.selectedIds
  expect(g.getNode(copy)?.fills[0].gradientStops).toHaveLength(2)
  expect(description(g, copy)).toEqual(protectedItems)
  expect(g.getNode(source)?.fills).toEqual(original)
  editor.undoAction()
  expect(g.getNode(copy)).toBeFalsy()
  expect(g.getNode(source)?.fills).toEqual(original)
})
