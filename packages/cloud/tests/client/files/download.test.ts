import { expect, test } from 'bun:test'

import { cloudChecksum } from '#cloud/client/files/checksum'
import { downloadCloudDocument } from '#cloud/client/files/download'
import type { DocumentDownload } from '#cloud/contract'
import { unzipSync, zipSync, strToU8 } from 'fflate'

async function project() {
  const lean = zipSync({ 'canvas.fig': strToU8('design') })
  const photo = strToU8('photo')
  const time = new Date().toISOString()
  const link = (name: string) => ({
    url: 'https://objects.local/' + name,
    headers: {},
    method: 'GET' as const,
    expiresAt: new Date(Date.now() + 300000).toISOString()
  })
  const revisionId = crypto.randomUUID()
  const current: DocumentDownload = {
    cover: null,
    document: {
      id: crypto.randomUUID(),
      workspaceId: crypto.randomUUID(),
      name: 'Shop',
      kind: 'design',
      description: null,
      license: null,
      credits: [],
      version: 1,
      currentRevisionId: revisionId,
      createdAt: time,
      updatedAt: time
    },
    revisionId,
    byteSize: lean.length,
    checksum: await cloudChecksum(lean),
    contentType: 'application/octet-stream',
    download: link('canvas'),
    images: Array.from({ length: 13 }, (_, i) => ({
      name: 'img' + i,
      download: link('new' + i),
      byteSize: photo.length,
      checksum: ''
    }))
  }
  const checksum = await cloudChecksum(photo)
  for (const item of current.images) item.checksum = checksum
  const old = structuredClone(current)
  for (const item of old.images) item.download.url = item.download.url.replace('/new', '/old')
  return { lean, photo, current, old }
}
test('a slow team download renews expired image access once and keeps the verified canvas', async () => {
  const { lean, photo, current, old } = await project()
  let reads = 0,
    refreshes = 0
  const bytes = await downloadCloudDocument(
    old,
    async (url) => {
      if (url.endsWith('canvas')) {
        reads++
        return new Response(lean)
      }
      return url.includes('/old') ? new Response(null, { status: 403 }) : new Response(photo)
    },
    {
      refresh: async () => {
        refreshes++
        return current
      }
    }
  )
  expect(Object.keys(unzipSync(bytes))).toHaveLength(14)
  expect(reads).toBe(1)
  expect(refreshes).toBe(1)
})
test.each(['revoked', 'new revision', 'changed image', 'cancelled'])(
  'incomplete designs are never opened after access expires (%s)',
  async (reason) => {
    const { lean, current, old } = await project()
    const controller = new AbortController()
    let reads = 0,
      attempts = 0
    for (const item of old.images) item.download.expiresAt = new Date(0).toISOString()
    await expect(
      downloadCloudDocument(
        old,
        async (url) => {
          if (!url.endsWith('canvas')) reads++
          return new Response(lean)
        },
        {
          signal: controller.signal,
          refresh: async () => {
            attempts++
            if (reason === 'revoked') throw new Error('Forbidden')
            if (reason === 'new revision') current.revisionId = crypto.randomUUID()
            if (reason === 'changed image') current.images.reverse()
            if (reason === 'cancelled') controller.abort()
            return current
          }
        }
      )
    ).rejects.toThrow()
    expect(attempts).toBe(1)
    expect(reads).toBe(0)
  }
)
