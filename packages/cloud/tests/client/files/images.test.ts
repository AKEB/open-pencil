import { describe, expect, test } from 'bun:test'

import {
  cloudChecksum,
  imageCommitBatches,
  saveCloudDocument,
  uploadCloudImages
} from '#cloud/client'
import { CLOUD_API_MAX_BODY_BYTES, CLOUD_MAX_DOCUMENT_IMAGES } from '#cloud/contract'

import { expectDefined } from '@open-pencil/test-support/assert'

describe('image commit batches', () => {
  test('keep every commit under the server’s body limit, in order', () => {
    // The most a save may add: every image a multipart upload with long ETags.
    const uploads = Array.from({ length: CLOUD_MAX_DOCUMENT_IMAGES }, (_, index) => ({
      uploadId: crypto.randomUUID(),
      checksum: `${'A'.repeat(43)}=`,
      multipart: {
        uploadId: `upload-${index}`,
        parts: Array.from({ length: 10 }, (_, part) => ({
          partNumber: part + 1,
          // As S3 sends them, quoted, so each quote is escaped once sent.
          etag: `"${'e'.repeat(253)}"`
        }))
      }
    }))
    const batches = imageCommitBatches(uploads)
    expect(batches.length).toBeGreaterThan(1)
    expect(batches.flat()).toEqual(uploads)
    for (const batch of batches) {
      const body = JSON.stringify({ uploads: batch })
      expect(new TextEncoder().encode(body).byteLength).toBeLessThan(CLOUD_API_MAX_BODY_BYTES)
    }
  })

  test('send a usual save in one commit', () => {
    const uploads = [{ uploadId: crypto.randomUUID(), checksum: `${'A'.repeat(43)}=` }]
    expect(imageCommitBatches(uploads)).toEqual([uploads])
  })
})

test('a large save commits each image batch before asking for the next one', async () => {
  const images = Array.from({ length: 2064 }, (_, index) => ({
    bytes: Uint8Array.of(index),
    checksum: String(index)
  }))
  const committed: string[] = []
  let requested = 0
  await uploadCloudImages({
    documentId: 'doc',
    images: [...images, expectDefined(images[0])],
    objectFetch: async () => new Response(null),
    cloud: {
      async requestImageUploads(_, input) {
        expect(committed.length).toBe(requested)
        expect(input.images.length).toBeLessThanOrEqual(64)
        requested += input.images.length
        return input.images.map(({ checksum }) => ({
          checksum,
          uploadId: checksum,
          upload: {
            kind: 'single' as const,
            url: 'https://storage.example/image',
            method: 'PUT' as const,
            headers: {},
            expiresAt: new Date().toISOString()
          }
        }))
      },
      async commitImageUploads(_, uploads) {
        for (const upload of uploads) committed.push(upload.checksum)
      }
    }
  })
  expect(committed).toEqual(images.map((image) => image.checksum))
})

test('a document without embedded images commits its cover before uploading the revision', async () => {
  const cover = Uint8Array.of(1, 2, 3)
  const checksum = await cloudChecksum(cover)
  const committed: string[] = []
  const stop = new Error('Reached document upload')
  const save = saveCloudDocument({
    documentId: 'doc',
    name: 'slots',
    kind: 'design',
    baseRevision: null,
    document: { lean: Uint8Array.of(4), checksum: 'file', images: [] },
    cover,
    objectFetch: async (_, init) => {
      expect(new Uint8Array(await new Response(init.body).arrayBuffer())).toEqual(cover)
      return new Response(null)
    },
    cloud: {
      async requestImageUploads(_, input) {
        expect(input.images).toEqual([{ checksum, byteSize: cover.byteLength }])
        return [
          {
            checksum,
            uploadId: 'cover',
            upload: {
              kind: 'single' as const,
              url: 'https://storage.example/cover',
              method: 'PUT' as const,
              headers: {},
              expiresAt: new Date().toISOString()
            }
          }
        ]
      },
      async commitImageUploads(_, uploads) {
        for (const upload of uploads) committed.push(upload.checksum)
      },
      async createUpload() {
        expect(committed).toEqual([checksum])
        throw stop
      },
      async commitUpload() {
        throw new Error('Unexpected revision commit')
      }
    }
  })
  await expect(save).rejects.toBe(stop)
})
