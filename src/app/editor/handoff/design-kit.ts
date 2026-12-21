import * as v from 'valibot'

import { deckTheme } from './palette'

const nameSchema = v.pipe(
  v.string(),
  v.trim(),
  v.minLength(1),
  v.maxLength(80),
  v.regex(/^[\p{L}\p{N}][\p{L}\p{N} ._-]*$/u)
)
const heightSchema = v.pipe(v.number(), v.minValue(36), v.maxValue(56))
const componentSchema = v.strictObject({
  key: v.pipe(v.string(), v.regex(/^[a-zA-Z0-9:_-]{1,128}$/)),
  height: heightSchema,
  radius: v.pipe(v.number(), v.minValue(0), v.maxValue(28))
})
const controlsSchema = v.pipe(
  v.strictObject({
    input: componentSchema,
    button: componentSchema,
    card: v.optional(
      v.strictObject({
        key: nameSchema,
        radius: v.pipe(v.number(), v.minValue(0), v.maxValue(32)),
        variant: v.picklist(['compact', 'regular'])
      })
    )
  }),
  v.check(
    (c) =>
      c.input.key !== c.button.key && c.card?.key !== c.input.key && c.card?.key !== c.button.key
  )
)
const kitSchema = v.strictObject({
  format: v.literal('form-kit/1'),
  name: nameSchema,
  version: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(2147483647)),
  components: controlsSchema,
  brands: v.pipe(
    v.array(
      v.strictObject({
        name: nameSchema,
        theme: v.pipe(
          v.unknown(),
          v.transform((t) => deckTheme(JSON.stringify(t)))
        )
      })
    ),
    v.minLength(1),
    v.maxLength(32),
    v.check((items) => new Set(items.map((i) => i.name)).size === items.length)
  )
})
export type DesignKit = v.InferOutput<typeof kitSchema>
export function readKit(source: string) {
  return v.parse(v.pipe(v.string(), v.maxLength(65536), v.parseJson(), kitSchema), source)
}
export function replaceKit(current: DesignKit | undefined, next: DesignKit, approved = false) {
  const kit = v.parse(kitSchema, next)
  if (current) {
    if (current.name === kit.name && current.version >= kit.version)
      throw new Error('Version conflict')
    if (!approved) throw new Error('Confirm replacement')
  }
  return kit
}
export function selectBrand(kit: DesignKit, mode: string) {
  const { brands, components } = v.parse(kitSchema, kit)
  const brand = brands.find((b) => b.name === mode)
  if (!brand) throw new Error('No matching brand')
  return { theme: JSON.stringify(brand.theme), components }
}
export function readComponents(input: unknown) {
  return v.parse(controlsSchema, input)
}
