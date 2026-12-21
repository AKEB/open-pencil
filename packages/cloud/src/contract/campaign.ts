import * as v from 'valibot'

const label = (length: number) =>
  v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(length), v.regex(/^[^\p{Cc}\p{Cf}]+$/u))
export const campaignSchema = v.pipe(
  v.string(),
  v.maxLength(63000),
  v.parseJson(),
  v.strictObject({
    version: v.literal(1),
    style: v.picklist(['night', 'paper', 'leaf']),

    format: v.optional(
      v.strictObject({
        width: v.pipe(v.number(), v.integer(), v.minValue(240), v.maxValue(4096)),
        height: v.pipe(v.number(), v.integer(), v.minValue(180), v.maxValue(4096)),
        margin: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(200))
      })
    ),
    font: v.optional(v.picklist(['Inter', 'Roboto', 'Arial'])),
    lockAction: v.optional(v.boolean()),
    lockTitle: v.optional(v.boolean()),
    lockPhoto: v.optional(v.boolean()),
    artwork: v.optional(v.pipe(v.string(), v.maxLength(60000), v.regex(/^[A-Za-z0-9+/]+=*$/))),
    brand: label(19),
    title: label(28),
    action: label(19)
  }),
  v.check(
    (kit) =>
      !kit.format || kit.format.margin <= Math.min(kit.format.width, kit.format.height) * 0.15
  )
)
