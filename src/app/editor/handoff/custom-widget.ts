import * as v from 'valibot'

import { parseWidget } from './inspector-widget'
import { catalog } from './widget-catalog'

const taskRules = [
  [/dimensions|sizes?|размер/iu, ['width', 'height']],
  [/width|ширин/iu, ['width']],
  [/height|высот/iu, ['height']],
  [/spacings?|отступ/iu, ['padding', 'gap']],
  [/typography|типограф|шрифт/iu, ['font-family', 'font-size', 'line-height']],
  [/background|фон/iu, ['background-color']],
  [/colou?r|цвет/iu, ['color', 'background-color']],
  [/opacity|прозрач/iu, ['opacity']],
  [/radius|радиус|скруглен/iu, ['border-radius']],
  [/layout|расклад/iu, ['display', 'flex-direction']]
] as const

/** A deterministic offline option for common tasks, including when no model is installed. */
export function widgetForTask(input: string) {
  if (
    input.length > 240 ||
    /https?:|script|fetch|network|write|delete|отправ|удали|сеть|запиш/iu.test(input)
  )
    throw new Error('Unsupported instruction')
  const target = input.match(/(?:touch target|область нажатия)\s+(\d{1,3})(?:px)?$/iu)
  if (target && Number(target[1]) > 0)
    return parseWidget(
      JSON.stringify({
        version: 1,
        permission: 'inspect.selection',
        fields: ['width', 'height'],
        checks: ['width', 'height'].map((field) => ({
          field,
          label: 'Minimum ' + field,
          comparison: 'minimum',
          threshold: Number(target[1])
        }))
      })
    )
  const ratio = /aspect ratio|(?:со)?отношение сторон/iu.test(input)
  const area = /area|площадь/iu.test(input)
  if (area || ratio)
    return parseWidget(
      JSON.stringify({
        version: 1,
        permission: 'inspect.selection',
        fields: ['width', 'height'],
        program: {
          label: area ? 'Area' : 'Ratio',
          operations: ['width', 'height', area ? 'multiply' : 'divide']
        }
      })
    )
  const fields = new Set<string>()
  for (const [rule, keys] of taskRules)
    if (rule.test(input)) for (const key of keys) fields.add(key)
  return parseWidget(
    JSON.stringify({ version: 1, permission: 'inspect.selection', fields: [...fields] })
  )
}
const scopeSchema = v.pipe(
  v.string(),
  v.trim(),
  v.minLength(1),
  v.maxLength(60),
  v.check((s) => !/[\p{Cc}\p{Cf}]/u.test(s))
)
export function localWidgets(raw: string | null) {
  const entries = catalog(raw ?? '[]')
  if (entries.length > 12 || entries.some((entry) => !entry.id.startsWith('user-')))
    throw new Error('Bad catalog')
  return entries
}
export function changeLocalWidget(
  raw: string | null,
  change: string | { name: string; manifest: string }
) {
  const items = localWidgets(raw)
  if (typeof change === 'string') {
    const keep = items.filter((item) => item.id !== change)
    if (keep.length === items.length) throw new Error('Removed')
    return write(keep)
  }
  const name = v.parse(scopeSchema, change.name)
  if (items.length >= 12 || items.some((item) => item.name.toLowerCase() === name.toLowerCase()))
    throw new Error('Choose another name')
  const entry = { id: 'user-' + crypto.randomUUID(), name, manifest: parseWidget(change.manifest) }
  return write([...items, entry])
}
function write(items: ReturnType<typeof catalog>) {
  return JSON.stringify(items.map((item) => ({ ...item, manifest: JSON.parse(item.manifest) })))
}
