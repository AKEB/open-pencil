import { inspectFigImport } from '@open-pencil/fig'
import { createDeferred, type Deferred } from '@open-pencil/std/async'
import { errorMessage } from '@open-pencil/std/errors'

import type { ImportRequest, ImportResponse } from './protocol'

function send(message: ImportResponse) {
  self.postMessage(message)
}
let source: Awaited<ReturnType<typeof inspectFigImport>>
let pending: Deferred<Uint8Array> | undefined

async function handle(request: ImportRequest) {
  if (request.type === 'bytes') {
    pending?.resolve(request.bytes)
    pending = undefined
  } else if (request.type === 'inspect') {
    source = await inspectFigImport({
      size: request.size,
      read(start, end) {
        pending = createDeferred<Uint8Array>()
        send({ type: 'read', start, end })
        return pending.promise
      }
    })
    send({ type: 'pages', pages: source?.pages ?? [] })
  } else if (source) {
    send({ type: 'subset', blob: await source.select(new Set(request.ids)) })
  }
}
self.onmessage = (e: MessageEvent<ImportRequest>) => {
  void handle(e.data).catch((error: unknown) =>
    send({ type: 'error', message: errorMessage(error) })
  )
}
