import * as v from 'valibot'
export const guidSchema = v.object({ sessionID: v.number(), localID: v.number() })
export const actionSchema = v.looseObject({
  connectionType: v.picklist([
    'BACK',
    'CLOSE',
    'URL',
    'INTERNAL_NODE',
    'SET_VARIABLE',
    'SET_VARIABLE_MODE',
    'CONDITIONAL'
  ]),
  navigationType: v.optional(
    v.picklist(['OVERLAY', 'SWAP', 'SWAP_STATE', 'SCROLL_TO', 'NAVIGATE'])
  ),
  transitionNodeID: v.optional(guidSchema),
  connectionURL: v.optional(v.string())
})
