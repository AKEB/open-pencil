import { bytesToHex } from '@noble/hashes/utils.js'
import * as v from 'valibot'

const limit = 768 * 1024
export function validatePresentationSize(payload: string) {
  // Serialized slides contain only ASCII keys, base64, booleans and coordinates.
  if (payload.length > limit * 32) throw new Error('Presentation exceeds 24 MiB')
}

export async function postPresentation(
  payload: string,
  post: (body: string) => Promise<Response>,
  signal?: AbortSignal
) {
  validatePresentationSize(payload)
  signal?.throwIfAborted()
  if (payload.length <= limit) return post(payload)
  const uploadId = crypto.randomUUID()
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload))
  const checksum = bytesToHex(new Uint8Array(hash))
  for (let part = 0; part * limit < payload.length; part++) {
    signal?.throwIfAborted()
    const final = (part + 1) * limit >= payload.length
    const body = JSON.stringify({
      uploadId,
      checksum,
      part,
      final,
      chunk: payload.slice(part * limit, (part + 1) * limit)
    })
    // Never repeat the final replacement when the acknowledgement is ambiguous.
    const response = await post(body).catch((error) => {
      signal?.throwIfAborted()
      if (final || part === 0 || !(error instanceof TypeError)) throw error
      return post(body)
    })
    if (!response.ok || final) return response
    v.parse(v.object({ next: v.literal(part + 1) }), await response.json())
  }
  throw new Error('Incomplete presentation')
}
