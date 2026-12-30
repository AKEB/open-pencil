type Link = { to: number; overlay?: boolean; swap?: boolean }

function parseStack(value: string, limit: number, count: number) {
  if (!value) return []
  if (value.length > limit * 3 || !/^\d{1,2}(?:,\d{1,2})*$/.test(value)) return null
  const ids = value.split(',').map(Number)
  return ids.length > limit || ids.some((id) => id >= count) ? null : ids
}

export function navigation(base: string, count: number, index: number, trail = '', layers = '') {
  const history = parseStack(trail, 100, count)
  const parents = parseStack(layers, 12, count)
  if (!history || !parents || new Set([...parents, index]).size !== parents.length + 1) return null
  return {
    parents,
    destination(link: Link, scroll = false) {
      const stack = history.slice()
      let under = parents.slice()
      let target = link.to
      if (target < 0) target = under.pop() ?? stack.pop() ?? 0
      else if (link.overlay) {
        if (target === index || under.includes(target)) return null
        if (!link.swap || !under.length) under.push(index)
        if (under.length > 12) return null
      } else if (!scroll) {
        stack.push(under[0] ?? index)
        under = []
      } else if (under.includes(target)) return null
      const params = []
      if (stack.length) params.push('trail=' + stack.slice(-100).join(','))
      if (under.length) params.push('layers=' + under.join(','))
      return base + target + (params.length ? '?' + params.join('&') : '')
    }
  }
}

export function guestBookmark(
  guest: boolean,
  dest: string | undefined,
  index: number,
  query: Record<string, string | undefined>
) {
  if (!guest || dest !== 'document') return undefined
  const params = new URLSearchParams({ start: String(index) })
  for (const key of ['trail', 'layers', 'auto']) {
    const value = query[key]
    if (value && /^\d+(,\d+)*$/.test(value)) params.set(key, value)
  }
  return params.toString()
}
