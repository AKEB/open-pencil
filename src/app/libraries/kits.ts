import type { PublishLibraryInput } from '@open-pencil/core/library'
import { SceneGraph } from '@open-pencil/scene-graph'

export type Kit = 'checkout' | 'inbox'
function rgb(hex: number) {
  return { r: (hex >>> 16) / 255, g: ((hex >>> 8) & 255) / 255, b: (hex & 255) / 255, a: 1 }
}
export const kitId = (kit: Kit) => 'mglabs-starter-' + kit + '-v1'
export function starterKit(kit: Kit): PublishLibraryInput {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  const shop = kit === 'checkout'
  const name = shop ? 'Checkout UI' : 'Inbox UI'
  const theme = graph.createCollection(name)
  graph.renameMode(theme.id, theme.defaultModeId, 'Light')
  const mode = graph.createMode(theme.id, 'Dark')
  if (!mode) throw new Error('Missing theme')
  const dark = mode
  function paint(role: string, day: number, night: number) {
    const color = rgb(day)
    const variable = graph.createVariable(role, 'COLOR', theme.id, color)
    variable.valuesByMode[dark] = rgb(night)
    return {
      id: variable.id,
      fills: [{ type: 'SOLID' as const, visible: true, opacity: 1, color }]
    }
  }
  const accent = paint('Action', shop ? 0x3341aa : 0x09694f, shop ? 0xacbaff : 0x71e4b5)
  const surface = paint('Surface', shop ? 0xf0f2ff : 0xeaf5ef, shop ? 0x222744 : 0x12302b)
  const ink = paint('Text', 0x141d32, 0xf7f9ff)
  const onAccent = paint('Action text', 0xffffff, 0x101829)
  const error = paint('Error text', 0x9b1831, 0xffb2b9)
  const quiet = paint('Disabled', 0xe2e5ec, 0x393d4f)
  let top = 0
  function part(
    key: string,
    title: string,
    width: number,
    height: number,
    label: string,
    detail = '',
    primary = false
  ) {
    const active = primary && key !== 'disabled'
    const base = key === 'disabled' ? quiet : surface
    const labelColor = key === 'invalid' ? error : ink
    const background = active ? accent : base
    const foreground = active ? onAccent : labelColor
    const node = graph.createNode('COMPONENT', page, {
      componentKey: kit + '-' + key,
      name: title,
      width,
      height,
      y: top,
      cornerRadius: shop ? 10 : 16,
      fills: background.fills
    })
    graph.bindVariable(node.id, 'fills/0/color', background.id)
    top += height + 24
    for (const [i, text] of (detail ? [label, detail] : [label]).entries()) {
      const child = graph.createNode('TEXT', node.id, {
        name: i ? 'Detail' : 'Label',
        text,
        x: 16,
        y: detail ? 16 + 30 * i : (height - 20) / 2,
        width: width - 32,
        height: 22,
        fontSize: i ? 14 : 16,
        fontWeight: i || key === 'field' ? 400 : 600,
        textAlignHorizontal: primary ? 'CENTER' : 'LEFT',
        fills: foreground.fills
      })
      graph.bindVariable(child.id, 'fills/0/color', foreground.id)
    }
  }
  part('primary', 'Primary button', 192, 48, shop ? 'Pay now' : 'New message', '', true)
  part('disabled', 'Disabled button', 192, 48, shop ? 'Pay now' : 'New message', '', true)
  part(
    'invalid',
    'Field error',
    312,
    80,
    shop ? 'Delivery address' : 'Recipient',
    shop ? 'Enter a valid postcode' : 'Enter a valid email address'
  )
  part('secondary', 'Secondary button', 192, 48, shop ? 'View basket' : 'Save draft')
  part('field', 'Text field', 312, 48, shop ? 'Delivery address' : 'Search messages')
  part(
    'card',
    shop ? 'Order card' : 'Message card',
    312,
    88,
    shop ? 'Your order' : 'Design review',
    shop ? '2 items · €24.00' : 'The latest revision is ready'
  )
  part('badge', 'Status badge', 144, 36, shop ? 'In stock' : 'Unread', '', true)
  return { libraryId: kitId(kit), name, graph }
}
