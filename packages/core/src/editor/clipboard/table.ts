/** Only recognize rectangular multi-row clipboard data. Ambiguous input stays plain text. */
export function clipboardTable(text: string): string[][] | null {
  if (text.length > 256 * 1024 || !/[\r\n]/.test(text)) return null
  const separator = text.includes('\t') ? '\t' : ','
  if (!text.includes(separator)) return null
  const rows: string[][] = []
  let row: string[] = [],
    cell = '',
    quoted = false,
    closed = false
  const source = text.replace(/\r\n?/g, '\n').replace(/\n$/, '')
  for (let i = 0; i <= source.length; i++) {
    const ch = source[i] ?? '\n'
    if (quoted) {
      if (ch !== '"') cell += ch
      else if (source[i + 1] === '"') {
        cell += '"'
        i++
      } else {
        quoted = false
        closed = true
      }
      continue
    }
    if (ch === separator || ch === '\n') {
      if (overLimit(row, cell)) return null
      row.push(cell)
      cell = ''
      closed = false
      if (ch === '\n') {
        if (!validRow(rows, row)) return null
        rows.push(row)
        row = []
      }
    } else if (closed) return null
    else if (ch === '"') {
      if (cell) return null
      quoted = true
    } else cell += ch
  }
  return !quoted && rows.length > 1 ? rows : null
}

function validRow(rows: string[][], row: string[]) {
  return (
    row.length >= 2 &&
    (rows.length === 0 || row.length === rows[0].length) &&
    (rows.length + 1) * row.length <= 1000
  )
}

function overLimit(row: string[], cell: string) {
  return row.length >= 50 || cell.length > 4000
}
