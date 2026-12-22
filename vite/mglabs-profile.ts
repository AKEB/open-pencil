import type { Plugin } from 'vite'

function validateBudget(value: string | undefined) {
  const daily = Number(value ?? 50)
  if (!Number.isSafeInteger(daily) || daily < 1 || daily > 10000)
    throw new Error('Invalid local generation budget')
}
function validateEndpoints(photo: string | undefined, site: string | undefined, media: boolean) {
  if (photo !== undefined) {
    const url = new URL(photo)
    if (
      !media ||
      url.origin !== photo ||
      url.hostname !== '127.0.0.1' ||
      !['http:', 'https:'].includes(url.protocol)
    )
      throw new Error('Invalid local retouch service')
  }
  if (site !== undefined && (!site.startsWith('https://') || new URL(site).origin !== site))
    throw new Error('Invalid publishing service')
}
export function capabilities(env: Record<string, string | undefined>, target: 'cloud' | 'desktop') {
  const setting = (key: string) => env['VITE_MGLABS_' + key]
  const enabled = (name: string, fallback = false) => {
    const value = setting(name)
    if (value === undefined) return fallback
    if (value !== 'on' && value !== 'off') throw new Error('Invalid ' + name)
    return value === 'on'
  }
  enabled('EXTERNAL_VIDEO', true)
  const generation = enabled('AI_LOCAL_ONLY'),
    media = enabled('AI_ALLOW_MEDIA')
  if (generation) validateBudget(setting('AI_DAILY_REQUESTS'))
  const site = setting('SITE_ORIGIN'),
    photo = setting('INPAINT_ORIGIN')
  if (media && !generation) throw new Error('Media requires the local profile')
  validateEndpoints(photo, site, media)
  const signer = setting('WIDGET_SIGNER'),
    catalog = setting('WIDGET_CATALOG')
  if (
    (signer !== undefined || catalog !== undefined || setting('WIDGET_REVOKED') !== undefined) &&
    (!signer || !catalog)
  )
    throw new Error('Signed catalog incomplete')
  const flags = {
    prototype: enabled('PROTOTYPE_EDIT'),
    inspect: enabled('INSPECT', true),
    compare: enabled('COMPARE', true),
    play: enabled('PROTOTYPE_PLAY', true),
    assets: enabled('HANDOFF_EXPORT', true),
    fonts: enabled('TEAM_FONTS') && target === 'cloud',
    generation,
    media,
    retouch: !!photo,
    catalog: !!catalog && !!signer,
    publish: !!site,
    kits: enabled('FORM_KITS')
  }
  const supported = new Set(
    Object.entries(flags)
      .filter(([, on]) => on)
      .map(([name]) => name)
  )
  for (const feature of setting('REQUIRED')?.split(',') ?? []) {
    if (!supported.has(feature.trim())) throw new Error('Missing required workflow: ' + feature)
  }
  return flags
}
export function profilePlugin(
  env: Record<string, string>,
  cloud: boolean,
  version: string
): Plugin {
  const target = cloud ? 'cloud' : 'desktop'
  return {
    name: 'mglabs-profile',
    apply: 'build',
    transformIndexHtml(html) {
      const name = env.VITE_MGLABS_DEPLOYMENT_NAME
      if (name === undefined) return html
      if (!/^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,63}$/u.test(name))
        throw new Error('Invalid deployment title')
      return html.replace('<title>OpenPencil</title>', '<title>' + name + '</title>')
    },
    generateBundle() {
      if (env.VITE_MGLABS_PROTOTYPE_EDIT === undefined && env.VITE_MGLABS_REQUIRED === undefined)
        return
      this.emitFile({
        type: 'asset',
        fileName: 'mglabs-profile.json',
        source: JSON.stringify(
          {
            version,
            target,
            licenses: { editor: 'MIT', cloud: 'Apache-2.0' },
            features: capabilities(env, target)
          },
          null,
          2
        )
      })
    }
  }
}
