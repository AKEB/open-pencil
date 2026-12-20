import * as v from 'valibot'

import { parseOrder } from './order-form'

export type TemplateKind =
  | 'form'
  | 'widget'
  | 'workshop'
  | 'paint'
  | 'motion'
  | 'copy'
  | 'name'
  | 'slides'
  | 'formPrompt'
const clean = (max: number) => v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(max))
const nameSchema = clean(60)
const key = (name: string) => v.parse(nameSchema, name).normalize('NFC').toLowerCase()
export function readTemplates(kind: TemplateKind, stored: string | null) {
  const content =
    kind === 'form'
      ? v.pipe(
          clean(4096),
          v.parseJson(),
          v.transform((input) => JSON.stringify(parseOrder(input)))
        )
      : clean(500)
  const item = v.strictObject({ kind: v.literal(kind), name: nameSchema, content })
  return v.parse(
    v.pipe(
      v.string(),
      v.maxLength(250000),
      v.parseJson(),
      v.array(item),
      v.maxLength(50),
      v.check((items) => new Set(items.map((i) => key(i.name))).size === items.length)
    ),
    stored ?? '[]'
  )
}
export function saveTemplate(
  kind: TemplateKind,
  stored: string | null,
  name: string,
  content: string
) {
  const items = readTemplates(kind, stored)
  return JSON.stringify(readTemplates(kind, JSON.stringify([...items, { name, content, kind }])))
}
export function removeTemplate(kind: TemplateKind, stored: string | null, name: string) {
  return JSON.stringify(readTemplates(kind, stored).filter((item) => item.name !== name))
}
