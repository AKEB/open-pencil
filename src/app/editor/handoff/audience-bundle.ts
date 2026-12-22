import { bytesToHex } from '@noble/hashes/utils.js'
import { strToU8, zipSync } from 'fflate'

import { slidePackage } from './slide-package'

async function checksum(data: Uint8Array) {
  const digest = await crypto.subtle.digest('SHA-256', data.slice())
  return bytesToHex(new Uint8Array(digest))
}

/** Only for the generated audience export. A speaker file must never be forwarded as the portable copy. */
export async function audienceBundle(pptx: Uint8Array, html: string, count: number) {
  const deck = slidePackage(pptx)
  if (
    deck.external.length ||
    deck.order.length !== count ||
    deck.order.some((name) => deck.notes(name))
  )
    throw new Error('Check audience slides')
  const page = strToU8(html)
  const sums =
    (await checksum(page)) + '  index.html\n' + (await checksum(pptx)) + '  slides.pptx\n'
  return zipSync(
    { 'index.html': page, 'slides.pptx': pptx, SHA256SUMS: strToU8(sums) },
    { level: 1 }
  )
}
