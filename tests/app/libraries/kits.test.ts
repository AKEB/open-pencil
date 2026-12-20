import { expect, test } from 'bun:test'

import { MemoryLibraryCatalog, materializeLibraryAsset } from '@open-pencil/core/library'
import { SceneGraph } from '@open-pencil/scene-graph'

import { createEditorStore } from '@/app/editor/session'
import { starterKit } from '@/app/libraries/kits'
import { LibraryService } from '@/app/libraries/service'

for (const kit of ['checkout', 'inbox'] as const) {
  test(
    'a designer assembles ' +
      kit +
      ' offline and keeps the edited label while switching appearance',
    async () => {
      const service = new LibraryService(new MemoryLibraryCatalog())
      const graph = new SceneGraph()
      const page = graph.getPages()[0].id
      const editor = createEditorStore(graph)
      const revision = await service.publish(starterKit(kit))
      expect(graph.getChildren(page)).toHaveLength(0)
      await service.enable(editor, revision.manifest.libraryId)
      expect(service.enabledAssets.value.map((entry) => entry.asset.name)).toEqual(
        expect.arrayContaining(['Disabled button', 'Field error', 'Status badge'])
      )
      const published = await service.getRevision(revision.manifest.libraryId)
      const parts = ['primary', 'field', 'card'].map((key, i) => {
        const { componentId } = materializeLibraryAsset(graph, published, kit + '-' + key)
        const instance = graph.createInstance(componentId, page, { y: i * 150 })
        if (!instance) throw new Error('Cannot use starter component')
        return instance
      })
      const label = graph.getChildren(parts[0].id)[0]
      expect(label.type).toBe('TEXT')
      editor.updateNodeWithUndo(label.id, { text: 'Продолжить' })
      expect(graph.variableCollections.size).toBe(1)
      const [theme] = graph.variableCollections.values()
      const dark = theme.modes.find((mode) => mode.name === 'Dark')
      if (!dark) throw new Error('Expected a dark theme')
      const snapshot = () => JSON.stringify(parts.map((part) => graph.getNode(part.id)?.fills))
      const initial = snapshot()
      editor.updateNodeWithUndo(page, { variableModes: { [theme.id]: dark.modeId } })
      expect(snapshot()).not.toEqual(initial)
      expect(graph.getNode(label.id)?.text).toBe('Продолжить')
      editor.undo.undo()
      expect(snapshot()).toEqual(initial)
      expect(graph.getNode(label.id)?.text).toBe('Продолжить')
    }
  )
}
