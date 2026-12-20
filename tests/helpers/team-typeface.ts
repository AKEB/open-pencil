import { randomBytes } from 'node:crypto'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import type { Page } from '@playwright/test'

import { repoPath } from '@open-pencil/test-support/paths'

type FontTools = {
  publishFace: (
    root: string,
    family: string,
    style: string,
    file: string,
    approval: string
  ) => Promise<{ id: string }>
  fontService: (root: string, secret: string) => (req: Request) => Promise<Response>
}
// Only the reverse proxy is substituted. The editor reads the same manifest,
// binary and membership file that the team's font process serves.
export async function teamTypeface(
  page: Page,
  run: (counter: () => number, revoke: () => Promise<void>) => Promise<void>
) {
  const root = await mkdtemp(join(tmpdir(), 'typeface-'))
  try {
    const tools: FontTools = await import(pathToFileURL(repoPath('mglabs/fonts.mjs')).href)
    const { id } = await tools.publishFace(
      root,
      'Проект',
      'Regular',
      repoPath('packages/core/assets/InterVariable.ttf'),
      'Inter OFL test'
    )
    const secret = randomBytes(32).toString('hex')
    const service = tools.fontService(root, secret)
    const allow = (names: string[]) => writeFile(join(root, 'members.json'), JSON.stringify(names))
    await allow(['designer', 'engineer'])
    let downloads = 0
    await page.route('**/team-fonts/**', async (route) => {
      const url = route.request().url()
      const response = await service(
        new Request(url, { headers: { 'x-team-user': 'designer', 'x-team-key': secret } })
      )
      if (response.ok && url.endsWith(id + '.ttf')) downloads++
      await route.fulfill({
        status: response.status,
        headers: Object.fromEntries(response.headers),
        body: Buffer.from(await response.arrayBuffer())
      })
    })
    await run(
      () => downloads,
      () => allow(['engineer'])
    )
  } finally {
    await page.unroute('**/team-fonts/**')
    await rm(root, { recursive: true, force: true })
  }
}
