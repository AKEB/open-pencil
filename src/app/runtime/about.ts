import { arch, platform, version as osVersion } from '@tauri-apps/plugin-os'
import { shallowRef } from 'vue'

import { describeEnvironment, type NavigatorFacts } from '@/app/shell/support/detect'
import { BROWSER_LABELS } from '@/app/shell/support/guidance'
import { HAS_MGLABS_DOWNLOADS, IS_TAURI } from '@/constants'

import { APP_VERSION } from './version'

export const APP_BUILD = typeof __OPENPENCIL_BUILD__ === 'string' ? __OPENPENCIL_BUILD__ : '—'
const systems = {
  macos: 'macOS',
  windows: 'Windows',
  linux: 'Linux',
  ios: 'iOS',
  android: 'Android',
  unknown: ''
}

export function webPlatform(facts: NavigatorFacts) {
  const { os, browser, browserVersion } = describeEnvironment(facts)
  const name = browser === 'unknown' ? 'Web' : BROWSER_LABELS[browser]
  return [systems[os], [name, browserVersion].filter(Boolean).join(' ')].filter(Boolean).join(' · ')
}

function desktopPlatform(os: keyof typeof systems, version: string | undefined, cpu: string) {
  const architecture = os === 'macos' && cpu === 'aarch64' ? 'Apple Silicon' : cpu
  return [[systems[os], version].filter(Boolean).join(' '), architecture]
    .filter(Boolean)
    .join(' · ')
}

const about = shallowRef({
  name: HAS_MGLABS_DOWNLOADS ? 'OpenPencil MGLabs' : 'OpenPencil',
  version: APP_VERSION,
  platform: '',
  corporate: false
})
let initialized = false

export async function desktopInfo() {
  const { getName, getVersion, getIdentifier } = await import('@tauri-apps/api/app')
  const [name, version, identifier] = await Promise.all([
    getName().catch(() => about.value.name),
    getVersion().catch(() => APP_VERSION),
    getIdentifier().catch(() => '')
  ])
  let details = about.value.platform
  try {
    const env = describeEnvironment(navigator, { platform: platform(), osVersion: osVersion() })
    details = desktopPlatform(env.os, env.osVersion, arch())
  } catch {
    // Missing OS plugin data should not hide the version reported by the running app.
  }
  return {
    name,
    version,
    corporate: identifier === 'pro.mglabs.openpencil',
    platform: details
  }
}

/** Shared by the settings sidebar and General, including when another section opens first. */
export function useAppInfo() {
  if (!initialized && typeof navigator !== 'undefined') {
    initialized = true
    about.value = { ...about.value, platform: webPlatform(navigator) }
    if (IS_TAURI)
      void desktopInfo()
        .then((info) => {
          about.value = info
        })
        .catch((error: unknown) => console.warn('Desktop version unavailable', error))
  }
  return about
}
