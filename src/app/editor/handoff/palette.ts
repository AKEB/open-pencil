import * as v from 'valibot'

const hexSchema = v.pipe(v.string(), v.regex(/^#[a-f\d]{6}$/i))
const themeSchema = v.pipe(
  v.string(),
  v.maxLength(512),
  v.parseJson(),
  v.strictObject({
    layout: v.optional(v.picklist(['left', 'center', 'cover'])),
    size: v.optional(v.pipe(v.number(), v.integer(), v.minValue(24), v.maxValue(72))),
    background: hexSchema,
    foreground: hexSchema,
    accent: hexSchema,
    font: v.pipe(v.string(), v.trim(), v.regex(/^[\p{L}\d][\p{L}\d -]{0,59}$/u))
  })
)
export function pigment(input: string) {
  const color = v.parse(hexSchema, input)
  const channel = (n: number) => Number.parseInt(color.slice(n, n + 2), 16) / 255
  return { r: channel(1), g: channel(3), b: channel(5), a: 1 }
}
function luminance(hexColor: string) {
  const { r, g, b } = pigment(hexColor)
  const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
}
export function deckTheme(raw: string) {
  const theme = v.parse(themeSchema, raw)
  const bg = luminance(theme.background)
  for (const value of [theme.foreground, theme.accent]) {
    const fg = luminance(value)
    if ((Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05) < 4.5)
      throw new Error('Insufficient contrast')
  }
  return theme
}
