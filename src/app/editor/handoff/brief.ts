import * as v from 'valibot'

const partSchema = v.object({
  type: v.string(),
  text: v.optional(v.string()),
  content: v.optional(v.array(v.unknown()))
})
function part(value: unknown, depth = 0): string {
  if (depth > 12) throw new Error('Too many levels')
  const item = v.parse(partSchema, value)
  if (item.type === 'text' && item.text !== undefined) return item.text
  if (item.type === 'hardBreak') return '\n'
  if (
    !item.content ||
    !['doc', 'paragraph', 'heading', 'bulletList', 'orderedList', 'listItem'].includes(item.type)
  )
    throw new Error('Unsupported ticket content')
  let prefix = ''
  if (item.type === 'heading') prefix = '# '
  if (item.type === 'listItem') prefix = '- '
  return (
    prefix +
    item.content
      .map((child) => part(child, depth + 1))
      .join(['paragraph', 'heading'].includes(item.type) ? '' : '\n')
  )
}
const titleSchema = v.pipe(v.string(), v.trim(), v.nonEmpty(), v.regex(/^[^\r\n]+$/))
const ticketSchema = v.pipe(
  v.string(),
  v.parseJson(),
  v.union([
    v.object({
      key: v.pipe(v.string(), v.regex(/^[A-Z][A-Z0-9_]{0,20}-[1-9][0-9]{0,9}$/)),
      fields: v.object({
        summary: titleSchema,
        description: v.nullish(
          v.union([v.string(), v.object({ type: v.literal('doc'), content: v.array(v.unknown()) })])
        )
      })
    }),
    v.object({
      iid: v.pipe(v.number(), v.integer(), v.minValue(1)),
      title: titleSchema,
      description: v.nullish(v.string())
    })
  ])
)
export function readBrief(name: string, input: string) {
  if (input.length > 131072 || !/\.(md|txt|json)$/i.test(name)) throw new Error('Invalid brief')
  let text = input,
    issue = ''
  if (/\.json$/i.test(name)) {
    const ticket = v.parse(ticketSchema, input)
    if ('key' in ticket) {
      issue = ticket.key
      const { summary, description } = ticket.fields
      text =
        '# ' +
        summary +
        '\n' +
        (description && typeof description !== 'string' ? part(description) : (description ?? ''))
    } else text = '# ' + ticket.title + ' (#' + ticket.iid + ')\n' + (ticket.description ?? '')
  }
  text = text.trim().replace(/\r\n?/g, '\n')
  if (!text || text.includes('\u0000') || text.length > 4000 || text.split('\n').length > 100)
    throw new Error('Brief exceeds card limits')
  return { text, issue }
}
