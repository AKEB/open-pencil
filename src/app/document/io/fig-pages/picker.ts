import { basename } from 'pathe'
import { shallowRef } from 'vue'

import type { FigRangeReader } from '@open-pencil/fig'
import { createDeferred, createMutex } from '@open-pencil/std/async'

import { withDesktopFile } from '@/app/document/io/ranges'

import type { ImportRequest, ImportResponse, PageOption } from './protocol'

interface Picker {
  name: string
  phase: 'reading' | 'choosing' | 'importing'
  pages: PageOption[]
  cancel: () => void
  submit: (ids: string[]) => void
}

export const figPagePicker = shallowRef<Picker | null>(null)
const queue = createMutex()
type Selection = 'all' | File | null

async function choose(reader: FigRangeReader, name: string): Promise<Selection> {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  const done = createDeferred<Selection>()
  const send = (message: ImportRequest) =>
    worker.postMessage(message, message.type === 'bytes' ? [message.bytes.buffer] : [])
  const picker: Picker = {
    name,
    phase: 'reading',
    pages: [],
    cancel: () => done.resolve(null),
    submit(ids) {
      if (!ids.length || figPagePicker.value?.phase !== 'choosing') return
      if (ids.length === picker.pages.length) return done.resolve('all')
      figPagePicker.value = { ...picker, phase: 'importing' }
      send({ type: 'select', ids })
    }
  }
  figPagePicker.value = picker
  worker.onerror = (e) => done.reject(new Error(e.message))
  worker.onmessageerror = () => done.reject(new Error('Invalid FIG worker message'))
  worker.onmessage = (e: MessageEvent<ImportResponse>) => {
    const msg = e.data
    if (msg.type === 'error') done.reject(new Error(msg.message))
    if (msg.type === 'pages') {
      if (msg.pages.length < 2) return done.resolve('all')
      picker.pages = msg.pages
      figPagePicker.value = { ...picker, phase: 'choosing' }
    }
    if (msg.type === 'subset')
      done.resolve(new File([msg.blob], name, { type: 'application/octet-stream' }))
    if (msg.type === 'read') {
      const { start, end } = msg
      if (
        !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(end) ||
        start < 0 ||
        end < start ||
        end > reader.size
      )
        return done.reject(new Error('Invalid FIG byte range'))
      void reader
        .read(start, end)
        .then((bytes) => send({ type: 'bytes', bytes }))
        .catch(done.reject)
    }
  }
  try {
    send({ type: 'inspect', size: reader.size })
    return await done.promise
  } finally {
    worker.terminate()
    figPagePicker.value = null
  }
}

/** A partial import is an independent file. Only a complete open may retain a write-back handle. */
export async function pickFigPages(input: File | string): Promise<Selection> {
  const name = typeof input === 'string' ? basename(input) : input.name
  if (!/\.fig$/i.test(name) || typeof document === 'undefined') return 'all'
  return queue.run(() =>
    typeof input === 'string'
      ? withDesktopFile(input, (reader) => choose(reader, name))
      : choose(
          {
            size: input.size,
            async read(start, end) {
              return new Uint8Array(await input.slice(start, end).arrayBuffer())
            }
          },
          name
        )
  )
}
