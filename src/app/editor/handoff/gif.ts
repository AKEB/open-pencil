/** Silent 3:3:2 GIF preview. Reset before LZW grows beyond nine bits.
 * The fixed palette and bounded frame budget avoid an unbounded quantization pass.
 */
export async function encodePreview(
  width: number,
  height: number,
  duration: number,
  render: (ms: number) => Uint8ClampedArray,
  signal: AbortSignal
) {
  const count = Math.ceil(duration / 100) + 1
  if (
    ![width, height, duration].every((n) => Number.isInteger(n) && n > 0) ||
    duration > 30000 ||
    width > 1024 ||
    height > 1024 ||
    width * height * count > 24000000
  )
    throw new Error('Preview budget exceeded')
  const pixels = width * height
  const buffer = new Uint8Array(1024 + count * (40 + Math.ceil(pixels * 1.16)))
  let pos = 0
  function write(...values: number[]) {
    for (const n of values) buffer[pos++] = n
  }
  const word = (n: number) => write(n, n >>> 8)
  write(...new TextEncoder().encode('GIF89a'))
  word(width)
  word(height)
  write(247, 0, 0)
  for (let i = 0; i < 256; i++)
    write(Math.round(((i >>> 5) * 255) / 7), Math.round((((i >>> 2) & 7) * 255) / 7), (i & 3) * 85)
  write(33, 255, 11, ...new TextEncoder().encode('NETSCAPE2.0'), 3, 1, 0, 0, 0)
  for (let frame = 0; frame < count; frame++) {
    signal.throwIfAborted()
    const ms = Math.min(duration, frame * 100)
    const rgba = render(ms)
    if (rgba.length !== 4 * pixels) throw new Error('Unexpected frame size')
    write(33, 249, 4, 4)
    word(frame === count - 1 ? 10 : Math.max(2, Math.round(Math.min(100, duration - ms) / 10)))
    write(0, 0, 44, 0, 0, 0, 0)
    word(width)
    word(height)
    write(0, 8)
    encodePixels(rgba)
    write(0)
    if (frame % 3 === 0)
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0)
      })
  }
  function encodePixels(rgba: Uint8ClampedArray) {
    let bits = 0,
      available = 0,
      block = pos++
    function byte(n: number) {
      if (pos - block === 256) {
        buffer[block] = 255
        block = pos++
      }
      buffer[pos++] = n
    }
    function code(value: number) {
      bits |= value << available
      available += 9
      while (available >= 8) {
        byte(bits & 255)
        bits >>>= 8
        available -= 8
      }
    }
    for (let i = 0; i < pixels; i++) {
      if (i % 250 === 0) code(256)
      code((rgba[i * 4] & 224) | ((rgba[i * 4 + 1] & 224) >>> 3) | (rgba[i * 4 + 2] >>> 6))
    }
    code(257)
    if (available) byte(bits)
    buffer[block] = pos - block - 1
  }
  write(59)
  if (pos > buffer.length) throw new Error('Unexpected preview length')
  return buffer.slice(0, pos)
}
