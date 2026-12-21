import { readKit, selectBrand } from './design-kit'
import type { DesignAssets } from './form-assets'

// Give a cold internal proxy time to return the small kit without stalling generation.
const KIT_FETCH_TIMEOUT_MS = 8000

/** Fetch the publisher's approved copy, never an address supplied inside a document. */
export async function checkKitRelease(
  assets: DesignAssets,
  signal: AbortSignal,
  load: (url: string, init: RequestInit) => Promise<Response> = fetch
) {
  const { library } = assets
  if (!library) return
  const url = '/form-kits/' + encodeURIComponent(library.name) + '.json'
  const response = await load(url, {
    cache: 'no-store',
    redirect: 'error',
    mode: 'same-origin',
    credentials: 'same-origin',
    signal: AbortSignal.any([signal, AbortSignal.timeout(KIT_FETCH_TIMEOUT_MS)])
  })
  if (!response.ok || !response.body) throw new Error('Library unavailable')
  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let data = '',
    size = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.length
      if (size > 65536) throw new Error('Oversize library')
      data += decoder.decode(value, { stream: true })
    }
  } finally {
    await reader.cancel()
  }
  signal.throwIfAborted()
  const kit = readKit(data + decoder.decode())
  if (kit.name !== library.name || kit.version !== library.version) throw new Error('Stale library')
  const approved = selectBrand(kit, library.brand)
  if (
    approved.theme !== assets.theme ||
    JSON.stringify(approved.components) !== JSON.stringify(assets.components)
  )
    throw new Error('Replaced library')
}
