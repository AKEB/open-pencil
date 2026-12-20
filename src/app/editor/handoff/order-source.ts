import * as v from 'valibot'

import { parseRows } from './fields'

const columnSchema = v.pipe(
  v.string(),
  v.trim(),
  v.minLength(1),
  v.maxLength(100),
  v.regex(/^[^\p{Cc}]+$/u)
)
const sourceSchema = v.pipe(
  v.string(),
  v.maxLength(131072),
  v.parseJson(),
  v.strictObject({
    columns: v.pipe(v.array(columnSchema), v.minLength(1), v.maxLength(8)),
    items: v.pipe(v.array(v.record(v.string(), v.unknown())), v.maxLength(50))
  })
)
export function orderSource(source: string) {
  const { columns, items } = v.parse(sourceSchema, source)
  const rows = items.map((item) =>
    columns.map((key) => {
      if (!Object.hasOwn(item, key)) throw new Error('Missing order property')
      const value = item[key]
      if (typeof value === 'string' && !/[\p{Cc}]/u.test(value)) return value.trim()
      if (typeof value === 'boolean' || Number.isFinite(value)) return String(value)
      throw new Error('Unsupported cell')
    })
  )
  const table = [columns, ...rows].map((row) => row.join('\t')).join('\n')
  if (!parseRows(table, true) || rows.some((row) => row.every((cell) => !cell)))
    throw new Error('Invalid orders')
  return table
}
