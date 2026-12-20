import { test, expect } from 'bun:test'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { exportFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph } from '@open-pencil/scene-graph'

test('library MR publishes a compatible build and blocks a breaking rename with the affected checkout and immutable revisions', async () => {
  await initCodec()
  const repo = await mkdtemp(join(tmpdir(), 'library-'))
  try {
    const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim()
    git('init', '--quiet')
    const commit = async (prop) => {
      const mapping = { version: 1, from: '@team/ui', name: 'Buy', props: { [prop]: '$name' } }
      await writeFile(
        join(repo, 'ui.json'),
        JSON.stringify({ version: 1, components: [{ layer: 'Buy', mapping }] })
      )
      git('add', 'ui.json')
      git(
        '-c',
        'user.email=ci@example.invalid',
        '-c',
        'user.name=CI',
        '-c',
        'commit.gpgsign=false',
        'commit',
        '--allow-empty',
        '-qm',
        prop
      )
      return git('rev-parse', 'HEAD')
    }
    const base = await commit('label'),
      compatible = await commit('label'),
      breaking = await commit('caption')
    const graph = new SceneGraph()
    const library = graph.getPages()[0]
    const buy = graph.createNode('COMPONENT', library.id, { name: 'Buy' })
    const checkout = graph.addPage('Checkout')
    graph.createNode('INSTANCE', checkout.id, { name: 'Pay now', componentId: buy.id })
    const design = join(repo, 'Order desk.fig')
    await writeFile(design, await exportFigFile(graph))
    const job = (head) =>
      spawnSync(
        process.execPath,
        [join(import.meta.dir, 'library-impact.mjs'), '--gitlab', 'ui.json', library.name, design],
        {
          env: {
            ...process.env,
            CI_PROJECT_DIR: repo,
            CI_MERGE_REQUEST_DIFF_BASE_SHA: base,
            CI_COMMIT_SHA: head
          },
          encoding: 'utf8'
        }
      )
    const result = job(compatible)
    expect(result.status).toBe(0)
    expect(JSON.parse(result.stdout).affected).toEqual([])
    const denied = job(breaking)
    expect(denied.status).toBe(1)
    const report = JSON.parse(denied.stdout)
    expect(report.file).toBe(design)
    expect(report.revisions).toEqual({ base, head: breaking })
    expect(
      report.affected.some(
        (v) => v.layer === 'Pay now' && v.pageName === 'Checkout' && v.reason === 'changed'
      )
    ).toBe(true)
    expect(job('main').status).not.toBe(0)
  } finally {
    await rm(repo, { recursive: true, force: true })
  }
}, 30000)
