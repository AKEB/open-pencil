import { readFile } from 'node:fs/promises'

import { parseFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'

import { libraryImpact } from '../src/app/editor/handoff/library-impact'
import { examples } from './component-examples/examples.mjs'
import { manifests } from './manifest-revisions.mjs'
if (process.argv[2] === '--gitlab') {
  const { CI_PROJECT_DIR, CI_MERGE_REQUEST_DIFF_BASE_SHA, CI_COMMIT_SHA } = process.env
  if (!CI_PROJECT_DIR || !CI_MERGE_REQUEST_DIFF_BASE_SHA || !CI_COMMIT_SHA)
    throw new Error('A merge request checkout and both commits are required')
  process.argv.splice(2, 1, '--git', CI_PROJECT_DIR, CI_MERGE_REQUEST_DIFF_BASE_SHA, CI_COMMIT_SHA)
}
const ci = process.argv[2] === '--git'
const [repo, base, head, path] = process.argv.slice(3)
const [before, after] = process.argv.slice(2)
const [page, ...files] = process.argv.slice(ci ? 7 : 4)
if (!files.length)
  throw new Error(
    'Usage: bun mglabs/library-impact.mjs old.json next.json page-name design.fig ...'
  )
await initCodec()
const [previous, candidate] = ci
  ? await manifests(repo, base, head, path)
  : await Promise.all([readFile(before, 'utf8'), readFile(after, 'utf8')])
const output = process.env.MGLABS_EXAMPLES_DIR
if (output && files.length !== 1) throw new Error('Choose one design per example directory')
for (const file of files) {
  try {
    const graph = await parseFigFile(Uint8Array.from(await readFile(file)).buffer)
    const pages = graph.getPages().filter((n) => n.name === page)
    if (pages.length !== 1) throw new Error('Expected one design page')
    const affected = libraryImpact(graph, pages[0].id, previous, candidate)
    const exampleCount = output ? await examples(graph, pages[0].id, candidate, output) : undefined
    const revisions = ci ? { base, head } : undefined
    process.stdout.write(
      String(
        JSON.stringify({
          file,
          revisions,
          exampleCount,
          affected: affected.map((item) => ({ ...item, pageName: graph.getNode(item.page)?.name }))
        })
      ) + '\n'
    )
    if (affected.some((item) => item.reason !== 'added')) process.exitCode = 1
  } catch {
    console.error(JSON.stringify({ file, error: 'Cannot validate the design, page or manifest' }))
    process.exitCode = 1
  }
}
