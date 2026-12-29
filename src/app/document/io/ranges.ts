import { open, SeekMode } from '@tauri-apps/plugin-fs'

import type { FigRangeReader } from '@open-pencil/fig'

export async function withDesktopFile<T>(
  path: string,
  use: (reader: FigRangeReader) => Promise<T>
): Promise<T> {
  const file = await open(path, { read: true })
  try {
    const info = await file.stat()
    return await use({
      size: info.size,
      async read(start, endExclusive) {
        await file.seek(start, SeekMode.Start)
        const bytes = new Uint8Array(endExclusive - start)
        let offset = 0
        while (offset < bytes.byteLength) {
          // Bound each native IPC reply even for a very large canvas.
          const count = await file.read(bytes.subarray(offset, offset + 4 * 1024 * 1024))
          if (!count) break
          offset += count
        }
        return offset === bytes.byteLength ? bytes : bytes.subarray(0, offset)
      }
    })
  } finally {
    await file.close()
  }
}
