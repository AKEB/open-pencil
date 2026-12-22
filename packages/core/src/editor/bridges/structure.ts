import type { Vector } from '@open-pencil/scene-graph/primitives'

import type { createSelectionActions } from '#core/editor/selection'
import type { createStructureActions } from '#core/editor/structure'
import type { LayerType } from '#core/editor/structure/layer-type'

type SelectionActions = ReturnType<typeof createSelectionActions>
type StructureActions = ReturnType<typeof createStructureActions>

export function createStructureBridge(
  structure: StructureActions,
  selection: SelectionActions,
  flushNudge: () => void
) {
  // Finish the arrow-key step while the moved layers still have their original parents.
  function selectionForEdit() {
    flushNudge()
    return selection.getSelectedNodes()
  }
  return {
    wrapInAutoLayout: () => structure.wrapInAutoLayout(selectionForEdit()),
    groupSelected: () => structure.groupSelected(selectionForEdit()),
    frameSelection: () => structure.frameSelection(selectionForEdit()),
    /** Wraps the selection in a new section with room around it, as FigJam's toolbar does. */
    wrapSelectionInSection: () => structure.wrapInSection(selectionForEdit()),
    canWrapSelectionInSection: () => structure.canWrapInSection(selection.getSelectedNodes()),
    booleanOperationSelected: (operation: 'UNION' | 'SUBTRACT' | 'INTERSECT' | 'EXCLUDE') =>
      structure.booleanOperationSelected(selectionForEdit(), operation),
    flattenSelected: () => structure.flattenSelected(selectionForEdit()),
    outlineStrokeSelected: () => structure.outlineStrokeSelected(selectionForEdit()),
    /** Scales the selection evenly about a canvas point, as Figma's Scale tool does. */
    scaleSelected: (scale: number, anchor: Vector) =>
      structure.scaleLayers(selectionForEdit(), scale, anchor),
    ungroupSelected: () => structure.ungroupSelected(selectionForEdit()),
    canUngroupSelection: () => structure.canUngroup(selection.getSelectedNodes()),
    /** Switches a layer to another type in place, as Figma's layer type menu does. */
    convertLayerType: (nodeId: string, type: LayerType) => {
      flushNudge()
      return structure.convertLayerType(nodeId, type)
    }
  }
}
