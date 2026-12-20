// Measure the actual browser face at a reference size. Keep word boundaries,
// including hard breaks. A URL or an unbroken identifier must fit as one unit.
export function fitTitle(
  text: string,
  font: string,
  maxSize: number,
  box: { width: number; height: number }
) {
  if (!(box.width > 0 && box.height > 0) || text.length > 4096) throw new Error('Invalid title box')
  const ctx =
    typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d')
  if (ctx) ctx.font = '100px "' + font + '"'
  const measure = (token: string) =>
    ctx
      ? ctx.measureText(token).width / 100
      : Array.from(token).reduce((w, c) => w + (/[\u3000-\u9fffMWЖЩ]/u.test(c) ? 1 : 0.62), 0)
  const paragraphs = text
    .split('\n')
    .map((line) => (line.match(/\S+\s*|^\s+/gu) ?? []).map(measure))
  const width = box.width * 0.96
  function fits(size: number) {
    let count = 0
    for (const paragraph of paragraphs) {
      count++
      let used = 0
      for (const token of paragraph) {
        if (token * size > width) return false
        if (used + token * size > width) {
          count++
          used = 0
        }
        used += token * size
      }
    }
    return count * Math.ceil(1.3 * size) <= box.height
  }
  for (let size = maxSize; size >= 16; size--)
    if (fits(size))
      return {
        fontSize: size,
        lineHeight: { unit: 'PIXELS' as const, value: Math.ceil(1.3 * size) }
      }
  throw new Error('Shorten the title or increase the text area')
}
