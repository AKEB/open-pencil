import { imageSize } from 'image-size'

// PNG uses the standard CRC-32 of the chunk type and contents, in network byte order.
const table = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0)
  return value
})
function pngChunks(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a) return false
  let data = false
  for (let start = 8; start + 12 <= bytes.length;) {
    const size = view.getUint32(start)
    const end = start + 8 + size
    if (end + 4 > bytes.length) return false
    const kind = view.getUint32(start + 4)
    // The first and only IHDR is 13 bytes long.
    if ((start === 8) !== (kind === 0x49484452) || (start === 8 && size !== 13)) return false
    let crc = 0xffffffff
    for (let i = start + 4; i < end; i++)
      crc = (crc >>> 8) ^ (table[(crc ^ view.getUint8(i)) & 255] ?? 0)
    if (view.getUint32(end) !== ~crc >>> 0) return false
    start = end + 4
    if (kind === 0x49444154 && size > 0) data = true
    if (kind === 0x49454e44) return size === 0 && data && start === bytes.length
  }
  return false
}

/** Reject malformed containers before reserving credit. Never decompress user images here. */
export function validImageAttachment(bytes: Uint8Array, type: string) {
  const image = imageSize(bytes)
  if (!image.width || !image.height) return false
  if (type === 'image/png' && image.type === 'png') return pngChunks(bytes)
  return (
    type === 'image/jpeg' &&
    image.type === 'jpg' &&
    bytes[0] === 255 &&
    bytes[1] === 216 &&
    bytes[2] === 255 &&
    bytes.at(-2) === 255 &&
    bytes.at(-1) === 217
  )
}
