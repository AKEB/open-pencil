import { resolveEditorProfile, type createEditor } from '@open-pencil/core'

import { campaignPreview, copySlots, photoSlots } from './brand'
import { requireNode } from './require-node'

type Editor = Pick<
  ReturnType<typeof createEditor>,
  'duplicateSelected' | 'state' | 'graph' | 'undo' | 'updateNodeWithUndo'
>

export function duplicateCampaign(
  editor: Editor,
  id: string,
  changes: Record<string, string>,
  photos: ReadonlyMap<string, Uint8Array>,
  background?: string
) {
  const { state, graph } = editor
  const root = requireNode(graph, id)
  const profile = resolveEditorProfile(state)
  if (
    !profile.edits ||
    profile.layerEdits !== 'all' ||
    root.type !== 'FRAME' ||
    root.parentId !== state.currentPageId ||
    root.locked ||
    root.internalOnly ||
    !root.visible ||
    state.selectedIds.size !== 1 ||
    !state.selectedIds.has(id)
  )
    throw new Error('Select an editable top-level campaign frame')
  const { scene } = campaignPreview(graph, id, 768, changes, photos, background)
  const texts = copySlots(graph, id)
  const pictures = photoSlots(graph, id)
  editor.undo.runBatch('Create editable campaign', () => {
    editor.duplicateSelected()
    const [copy] = state.selectedIds
    if (!copy || copy === id) throw new Error('Frame was not duplicated')
    if (background)
      editor.updateNodeWithUndo(copy, { fills: requireNode(scene, id).fills }, 'Replace background')
    const targets = copySlots(graph, copy)
    const images = photoSlots(graph, copy)
    if (
      texts.length !== targets.length ||
      pictures.length !== images.length ||
      texts.some((item, i) => item.label !== targets[i].label) ||
      pictures.some((item, i) => item.label !== images[i].label)
    )
      throw new Error('Campaign structure changed')
    for (const [i, item] of texts.entries()) {
      if (Object.hasOwn(changes, item.id))
        editor.updateNodeWithUndo(
          targets[i].id,
          { text: changes[item.id], derivedTextGlyphs: null },
          'Change copy'
        )
    }
    for (const [i, item] of pictures.entries()) {
      if (!photos.has(item.id)) continue
      const fills = requireNode(scene, item.id).fills
      const hash = fills[0].imageHash
      const bytes = hash && scene.images.get(hash)
      if (!hash || !bytes) throw new Error('Missing photo')
      graph.images.set(hash, bytes)
      editor.updateNodeWithUndo(images[i].id, { fills }, 'Change photo')
    }
  })
}
