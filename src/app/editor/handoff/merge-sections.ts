export interface SectionMerge {
  heading: string
  local: string
  remote: string
  conflict: boolean
  choice?: 'local' | 'remote'
}
function split(value: string) {
  return value
    .split(/\n(?=# )/)
    .map((text) => ({ text, heading: text.startsWith('# ') ? text.split('\n')[0] : '' }))
}
function resolve(heading: string, original: string, local: string, remote: string): SectionMerge {
  if (local === remote || original === remote)
    return { heading, local, remote, conflict: false, choice: 'local' }
  if (original === local) return { heading, local, remote, conflict: false, choice: 'remote' }
  return { heading, local, remote, conflict: true }
}
export function mergeSections(original: string, local: string, remote: string): SectionMerge[] {
  const before = split(original),
    mine = split(local),
    theirs = split(remote)
  const names = new Set(before.map((s) => s.heading))
  if (
    names.size !== before.length ||
    [mine, theirs].some(
      (list) =>
        list.length !== before.length ||
        list.some((item, index) => item.heading !== before[index].heading)
    )
  )
    return [resolve('', original, local, remote)]
  return before.map((s, i) => resolve(s.heading, s.text, mine[i].text, theirs[i].text))
}
export function combineSections(items: SectionMerge[]) {
  const result = items
    .map((item) => {
      if (!item.choice) throw new Error('Resolve conflict')
      return item[item.choice]
    })
    .join('\n')
  if (result.length > 4000 || result.split('\n').length > 100) throw new Error('Brief too long')
  return result
}
