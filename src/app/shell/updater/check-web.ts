import * as v from 'valibot'

import { APP_BUILD } from '@/app/runtime/about'
import { APP_VERSION } from '@/app/runtime/version'

const manifest = v.object({
  version: v.pipe(v.string(), v.nonEmpty()),
  build: v.pipe(v.string(), v.nonEmpty())
})

/** Compare the live deployment even when there is no service worker controlling this page. */
export async function checkWebBuild() {
  const response = await fetch('/app-build.json', {
    cache: 'no-store',
    signal: AbortSignal.timeout(10000)
  })
  if (!response.ok) throw new Error(String(response.status))
  const deployed = v.parse(manifest, await response.json())
  if (deployed.version === APP_VERSION && deployed.build === APP_BUILD) return 'current'
  // The existing worker prompts for a safe reload, including checks for unsaved edits.
  const registration = await navigator.serviceWorker?.getRegistration()
  if (registration && !registration.waiting) await registration.update()
  return 'available'
}
