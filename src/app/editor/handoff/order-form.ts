import * as v from 'valibot'

import type { createEditor } from '@open-pencil/core'
import { generateId, type PrototypeAction } from '@open-pencil/scene-graph'
import { computeImageHash } from '@open-pencil/scene-graph/images'

import { readComponents } from './design-kit'
import { asField } from './fields'
import { inspectAssets, type DesignAssets } from './form-assets'
import { pigment } from './palette'
export const appointmentExample =
  '{"title":"Booking","fields":["Name","Day"],"dateField":"Day","button":"Next","confirmation":{"title":"Review","button":"Confirm","receipt":"Booked"}}'
const labelSchema = v.pipe(
  v.string(),
  v.trim(),
  v.minLength(1),
  v.maxLength(60),
  v.regex(/^[^<>\r\n]+$/)
)
export const catalogExample = JSON.stringify({
  title: 'Shop',
  fields: ['Items', 'Name'],
  button: 'Order',
  products: ['Coffee', 'Tea'],
  confirmation: { title: 'Review', button: 'Confirm', receipt: 'Thank you' }
})
const formSchema = v.strictObject({
  title: labelSchema,
  products: v.optional(
    v.pipe(
      v.array(labelSchema),
      v.minLength(1),
      v.maxLength(24),
      v.check(
        (items) => new Set(items).size === items.length && items.every((s) => !s.includes(' | '))
      )
    )
  ),
  fields: v.pipe(
    v.array(labelSchema),
    v.minLength(1),
    v.maxLength(8),
    v.check((arr) => new Set(arr).size === arr.length)
  ),
  button: labelSchema,
  dateField: v.optional(labelSchema),
  confirmation: v.optional(
    v.strictObject({ title: labelSchema, button: labelSchema, receipt: labelSchema })
  )
})
export type OrderForm = v.InferOutput<typeof formSchema>
export function parseOrder(value: unknown) {
  const parsed = v.parse(formSchema, value)
  if (parsed.dateField && !parsed.fields.includes(parsed.dateField))
    throw new Error('Unknown date field')
  if (parsed.products && parsed.dateField === parsed.fields[0])
    throw new Error('Cart needs a text field')
  return parsed
}
// A calendar day has no time zone. Reject rollover dates such as February 31.
export function calendarDay(value: string) {
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value) || value.startsWith('0000')) return false
  const date = new Date(value + 'T00:00:00Z')
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value
}
type Editor = Pick<
  ReturnType<typeof createEditor>,
  | 'addCollection'
  | 'addVariable'
  | 'createShape'
  | 'updateNodeWithUndo'
  | 'state'
  | 'graph'
  | 'undo'
>
function cartState(editor: Editor, title: string) {
  const id = generateId(),
    mode = generateId(),
    variableId = generateId()
  editor.addCollection({
    id,
    name: title + ' · Cart',
    defaultModeId: mode,
    modes: [{ name: 'Default', modeId: mode }],
    variableIds: []
  })
  editor.addVariable({
    id: variableId,
    collectionId: id,
    name: 'Items',
    type: 'STRING',
    valuesByMode: { [mode]: '' },
    description: '',
    hiddenFromPublishing: true,
    codeSyntax: {}
  })
  return variableId
}
function changeCart(variableId: string, target: string, product?: string) {
  const items = { aliasId: variableId }
  const assign = (value: PrototypeAction['value']): PrototypeAction => ({
    kind: 'SET_VARIABLE',
    variableId,
    value
  })
  const change: PrototypeAction = product
    ? {
        kind: 'CONDITIONAL',
        branches: [
          { condition: { operator: 'equal', operands: [items, ''] }, actions: [assign(product)] },
          { actions: [assign({ operator: 'add', operands: [items, ' | ' + product] })] }
        ]
      }
    : assign('')
  return [{ trigger: 'ON_CLICK', actions: [change, { kind: 'NAVIGATE', target }] }]
}
export function insertOrder(
  editor: Editor,
  input: OrderForm,
  demo?: { review: string; back: string },
  assets: DesignAssets = {},
  componentButtons = false
) {
  const buttonKind = componentButtons ? 'COMPONENT' : 'FRAME'
  const plan = parseOrder(input)
  const second = demo
    ? parseOrder({ ...plan, title: plan.confirmation?.title ?? demo.review, button: demo.back })
    : null
  const { colors } = inspectAssets(assets)
  const components = assets.components ? readComponents(assets.components) : undefined
  const button = components?.button,
    field = components?.input
  const fieldHeight = field?.height ?? 44,
    fieldRadius = field?.radius ?? 8
  const banner = assets.banner
  const offset = banner ? 112 : 0
  const page = editor.state.currentPageId
  let frame = ''
  let items: string | undefined
  const left = editor.graph
    .getChildren(page)
    .reduce((right, n) => Math.max(right, n.x + n.width + 48), 0)
  const x = left + (plan.products ? 816 : 0)
  editor.undo.runBatch('Insert order form', () => {
    const height = 144 + offset + plan.fields.length * (second ? 88 : 64)
    frame = editor.createShape('FRAME', x, 0, 360, height, page, plan.title)
    if (plan.products) {
      const cartId = cartState(editor, plan.title)
      items = cartId
      const pitch = components?.card?.variant === 'compact' ? 64 : 80
      const home = editor.createShape(
        'FRAME',
        left,
        0,
        360,
        128 + pitch * plan.products.length,
        page,
        plan.title + ' · Catalog'
      )
      const cart = editor.createShape('FRAME', left + 408, 0, 360, 376, page, 'Cart')
      editor.updateNodeWithUndo(home, { prototypeStart: plan.title })
      label(home, plan.title, 24, 16)
      label(home, 'Catalog', 24, 64)
      label(cart, 'Cart', 24, 16)
      editor.updateNodeWithUndo(label(cart, 'Items', 24, 56), { boundVariables: { text: cartId } })
      const row = (
        parent: string,
        name: string,
        top: number,
        target: string,
        action?: 'add' | 'clear'
      ) => {
        const card = editor.createShape(
          componentButtons ? 'COMPONENT' : 'FRAME',
          24,
          top,
          312,
          pitch - 16,
          parent,
          name
        )
        editor.updateNodeWithUndo(card, {
          ...(action
            ? { prototypeRules: changeCart(cartId, target, action === 'add' ? name : undefined) }
            : { prototypeClick: target }),
          cornerRadius: components?.card?.radius ?? 8,
          fills: [
            {
              type: 'SOLID',
              visible: true,
              opacity: 1,
              color: pigment(colors?.accent ?? '#4455cc')
            }
          ]
        })
        label(card, name, 12, 12, true)
      }
      row(cart, plan.button, 112, frame)
      row(cart, 'Catalog', 192, home)
      row(cart, 'Clear', 272, home, 'clear')
      for (const [index, product] of plan.products.entries())
        row(home, product, 112 + index * pitch, cart, 'add')
    }
    if (!second) {
      build(frame, plan)
      return
    }
    const review = editor.createShape(
      'FRAME',
      x + 408,
      0,
      360,
      height + (plan.confirmation ? 64 : 0),
      page,
      second.title
    )
    if (!plan.products) editor.updateNodeWithUndo(frame, { prototypeStart: plan.title })
    build(frame, plan, review)
    build(review, second, frame)
    if (plan.confirmation) {
      const done = editor.createShape(
        'FRAME',
        x + 816,
        0,
        360,
        160,
        page,
        plan.confirmation.receipt
      )
      if (colors)
        editor.updateNodeWithUndo(done, {
          fills: [{ type: 'SOLID', color: pigment(colors.background), visible: true, opacity: 1 }]
        })
      label(done, plan.confirmation.receipt, 24, 32)
      const confirm = editor.createShape(
        buttonKind,
        24,
        height - 4,
        312,
        button?.height ?? 48,
        review,
        'Confirm'
      )
      editor.updateNodeWithUndo(confirm, {
        prototypeClick: done,
        cornerRadius: button?.radius ?? 8,
        fills: [
          {
            type: 'SOLID',
            color: colors ? pigment(colors.accent) : { r: 0.14, g: 0.27, b: 0.66, a: 1 },
            opacity: 1,
            visible: true
          }
        ]
      })
      label(confirm, plan.confirmation.button, 12, 12, true)
    }
  })
  return frame
  function label(parent: string, value: string, x: number, y: number, light = false) {
    const id = editor.createShape('TEXT', x, y, 288, 48, parent, 'Label')
    const c = light ? 1 : 0.08
    editor.updateNodeWithUndo(id, {
      text: value,
      ...(colors ? { fontFamily: colors.font } : {}),
      fontSize: 16,
      fills: [
        {
          type: 'SOLID',
          visible: true,
          opacity: 1,
          color: colors
            ? pigment(light ? colors.background : colors.foreground)
            : { r: c, g: c, b: c, a: 1 }
        }
      ]
    })
    return id
  }
  function build(root: string, screen: OrderForm, go?: string) {
    if (colors)
      editor.updateNodeWithUndo(root, {
        fills: [{ type: 'SOLID', color: pigment(colors.background), visible: true, opacity: 1 }]
      })
    if (banner) {
      const imageHash = computeImageHash(banner)
      editor.graph.images.set(imageHash, banner.slice())
      const id = editor.createShape('RECTANGLE', 24, 16, 312, 96, root, 'Banner')
      editor.updateNodeWithUndo(id, {
        fills: [
          {
            type: 'IMAGE',
            imageHash,
            imageScaleMode: 'FILL',
            visible: true,
            opacity: 1,
            color: pigment('#ffffff')
          }
        ]
      })
    }
    const text = (
      parent: string,
      name: string,
      value: string,
      left: number,
      y: number,
      white = false
    ) => {
      const id = editor.createShape('TEXT', left, y, 288, 26, parent, name)
      const shade = white ? 1 : 0.08
      let ink = { r: shade, g: shade, b: shade, a: 1 }
      if (colors && (white || name === 'Heading' || go))
        ink = pigment(white ? colors.background : colors.foreground)
      editor.updateNodeWithUndo(id, {
        text: value,
        ...(colors ? { fontFamily: colors.font } : {}),
        fontSize: 16,
        fills: [
          {
            type: 'SOLID',
            visible: true,
            opacity: 1,
            color: ink
          }
        ]
      })
    }
    function renderCartItems(index: number, caption: string, top: number) {
      if (index !== 0 || !items) return false
      if (go) text(root, 'Label', caption, 24, top)
      const value = label(root, caption, 24, top + (go ? 28 : 0))
      editor.updateNodeWithUndo(value, { boundVariables: { text: items } })
      return true
    }
    text(root, 'Heading', screen.title, 24, 20 + offset)
    const buttonColor = colors ? pigment(colors.accent) : { r: 0.12, g: 0.22, b: 0.66, a: 1 }
    for (const [i, caption] of [...screen.fields, screen.button].entries()) {
      const submit = i === plan.fields.length
      const top = 64 + offset + i * (go ? 88 : 64)
      if (renderCartItems(i, caption, top)) continue
      if (go && !submit) {
        text(root, 'Label', caption, 24, top)
        const id = editor.createShape(
          'RECTANGLE',
          24,
          top + 28,
          312,
          fieldHeight,
          root,
          'Field ' + (i + 1)
        )
        const node = editor.graph.getNode(id)
        if (!node) throw new Error('Field creation failed')
        editor.updateNodeWithUndo(id, {
          cornerRadius: fieldRadius,
          pluginData: asField(node, true, i + 1),
          fills: [
            { type: 'SOLID', visible: true, opacity: 1, color: { r: 0.93, g: 0.94, b: 0.96, a: 1 } }
          ]
        })
        continue
      }
      const block = editor.createShape(
        submit ? buttonKind : 'FRAME',
        24,
        top,
        312,
        (submit ? button : field)?.height ?? 48,
        root,
        submit ? 'Submit' : 'Field ' + (i + 1)
      )
      editor.updateNodeWithUndo(block, {
        ...(go ? { prototypeClick: go } : {}),
        cornerRadius: (submit ? button : field)?.radius ?? 8,
        fills: [
          {
            type: 'SOLID',
            visible: true,
            opacity: 1,
            color: submit ? buttonColor : { r: 0.93, g: 0.94, b: 0.96, a: 1 }
          }
        ]
      })
      text(block, 'Label', caption, 12, 12, submit)
    }
  }
}
