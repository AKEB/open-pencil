import { writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'

import { companyMappings, linkedCode, mappingTarget } from '@/app/editor/handoff/mapping'

// CI compiles these files against its own package in a separate job.
// Never execute an imported component or use a layer label as a file path here.
export async function examples(graph, page, manifest, directory) {
  const updates = companyMappings(graph, page, manifest)
  const links = new Map(updates.map((change) => [change.id, change.value]))
  const files = []
  for (const node of graph.getAllNodes()) {
    if (!['COMPONENT', 'INSTANCE'].includes(node.type)) continue
    const data = mappingTarget(graph, node)
    if (!data) continue
    const mapping = links.get(data.target.id)
    if (!mapping) continue
    for (const vue of [false, true]) {
      const code = linkedCode(mapping, data.values, vue)
      if (!code) throw new Error('Invalid props in component example')
      if (files.length >= 1000) throw new Error('Split the library into smaller batches')
      files.push([String(Math.floor(files.length / 2) + 1) + (vue ? '.vue' : '.tsx'), code])
    }
  }
  if (!files.length) throw new Error('No components to build')
  await mkdir(directory)
  for (const [name, code] of files) await writeFile(join(directory, name), code, { flag: 'wx' })
  return files.length
}
