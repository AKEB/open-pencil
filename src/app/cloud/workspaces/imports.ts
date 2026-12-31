import { sleep } from '@open-pencil/std/timing'

type WaitForImport = (after: string, signal: AbortSignal) => Promise<string>

/** One outstanding request per visible workspace. The regular listing remains the fallback
 * when the server is older, has restarted, or a different replica handled the upload. */
export async function watchWorkspaceImports(
  wait: WaitForImport,
  invalidate: () => void,
  signal: AbortSignal
) {
  let cursor = '0'
  while (!signal.aborted) {
    try {
      const next = await wait(cursor, signal)
      if (signal.aborted) return
      if (next !== cursor) {
        cursor = next
        invalidate()
        // Coalesce a burst of imports, and bound retries across different replicas.
        await sleep(500, signal)
      }
    } catch (error) {
      if (signal.aborted) return
      if (error instanceof Error && 'code' in error && error.code === 'not_found') return
      await sleep(5000, signal).catch(() => undefined)
    }
  }
}
