// An advisory wake-up for Home. Document data always comes from a fresh, authorized listing.
// Retain recent cursors across the small gap between requests, never the document contents.
export function createImportNotifications(waitMs = 15_000) {
  const cursors = new Map<string, string>()
  const listeners = new Map<string, Set<() => void>>()
  const current = (id: string) => cursors.get(id) ?? '0'

  function notify(id: string) {
    cursors.delete(id)
    cursors.set(id, crypto.randomUUID())
    if (cursors.size > 4096) cursors.delete(cursors.keys().next().value!)
    listeners.get(id)?.forEach((finish) => finish())
  }

  function wait(id: string, after: string, signal?: AbortSignal): Promise<string> {
    if (signal?.aborted || current(id) !== after) return Promise.resolve(current(id))
    return new Promise((resolve) => {
      const group = listeners.get(id) ?? new Set<() => void>()
      listeners.set(id, group)
      function finish() {
        clearTimeout(timer)
        signal?.removeEventListener('abort', finish)
        group.delete(finish)
        if (!group.size) listeners.delete(id)
        resolve(current(id))
      }
      const timer = setTimeout(finish, waitMs)
      group.add(finish)
      signal?.addEventListener('abort', finish, { once: true })
    })
  }

  return { notify, wait }
}
