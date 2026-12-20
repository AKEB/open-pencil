import { parseFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'

import { readKit } from '../src/app/editor/handoff/design-kit.ts'
import { deckTheme } from '../src/app/editor/handoff/palette.ts'

function color(value) {
  if (!value || value.a !== 1) throw new Error('Expected opaque brand color')
  const channels = [value.r, value.g, value.b]
  if (channels.some((c) => !Number.isFinite(c) || c < 0 || c > 1))
    throw new Error('Invalid brand color')
  return (
    '#' +
    channels
      .map((c) =>
        Math.round(c * 255)
          .toString(16)
          .padStart(2, '0')
      )
      .join('')
  )
}
function resolve(items, item, mode) {
  const seen = new Set()
  let variable = item
  while (variable && !seen.has(variable.id)) {
    seen.add(variable.id)
    const value = variable.valuesByMode[mode]
    if (!value?.aliasId) return value
    variable = items.find((entry) => entry.id === value.aliasId && entry.type === item.type)
  }
  throw new Error('Missing, private or cyclic brand dependency')
}
export function themes(graph, name) {
  const sets = [...graph.variableCollections.values()].filter(
    (set) => set.name === name && !set.deleted
  )
  if (sets.length !== 1) throw new Error('Expected a single brand collection')
  const [set] = sets
  const items = graph
    .getVariablesForCollection(set.id)
    .filter((item) => !item.deleted && !item.hiddenFromPublishing)
  const names = new Set()
  return Object.fromEntries(
    set.modes.map(({ modeId, name }) => {
      if (!name.trim() || names.has(name)) throw new Error('Expected unique theme names')
      names.add(name)
      function token(key) {
        const found = items.filter((item) => item.name === key)
        if (found.length !== 1) throw new Error('Missing or ambiguous brand token ' + key)
        return resolve(items, found[0], modeId)
      }
      const palette = deckTheme(
        JSON.stringify({
          background: color(token('background')),
          foreground: color(token('foreground')),
          accent: color(token('accent')),
          font: token('font')
        })
      )
      return [name, palette]
    })
  )
}
export function packKit(graph, collection, name, version) {
  function component(role) {
    const matches = [...graph.getAllNodes()].filter(
      (n) => n.type === 'COMPONENT' && n.name === role && n.visible
    )
    if (matches.length !== 1) throw new Error('Expected one visible ' + role + ' component')
    const [node] = matches
    let parent = graph.getNode(node.parentId)
    while (parent) {
      if (!parent.visible) throw new Error('Hidden component')
      parent = parent.parentId ? graph.getNode(parent.parentId) : null
    }
    return { key: node.componentKey, height: node.height, radius: node.cornerRadius }
  }
  return readKit(
    JSON.stringify({
      format: 'form-kit/1',
      name,
      version,
      components: { button: component('Button'), input: component('Input') },
      brands: Object.entries(themes(graph, collection)).map(([name, theme]) => ({ name, theme }))
    })
  )
}
if (import.meta.main) {
  const [file, name, mode] = process.argv.slice(2)
  await initCodec()
  const graph = await parseFigFile(await Bun.file(file).arrayBuffer())
  if (mode === '--kit') {
    const kit = packKit(graph, name, process.argv[5], Number(process.argv[6]))
    process.stdout.write(JSON.stringify(kit) + '\n')
  } else {
    const result = themes(graph, name)
    if (mode && !Object.hasOwn(result, mode)) throw new Error('Unknown theme')
    process.stdout.write(JSON.stringify(mode ? result[mode] : result) + '\n')
  }
}
