import type { Plugin } from 'vite'

// Only exact HTTPS origins. An empty list keeps local assets but blocks external content.
export function mediaPolicy(input: string | undefined) {
  if (input === undefined) return ''
  const origins = new Set<string>()
  if (input.trim()) {
    for (const entry of input.split(',')) {
      const origin = entry.trim()
      const url = new URL(origin)
      if (url.protocol !== 'https:' || url.origin !== origin || !/^[a-z0-9.-]+$/.test(url.hostname))
        throw new Error('Expected an exact HTTPS origin in VITE_MGLABS_MEDIA_ORIGINS')
      origins.add(origin)
    }
  }
  const sites = ["'self'", ...origins].join(' ')
  return (
    'img-src data: blob: ' +
    sites +
    '; media-src data: blob: ' +
    sites +
    '; frame-src ' +
    sites +
    "; object-src 'none'"
  )
}

export function mediaPolicyPlugin(input: string | undefined): Plugin {
  const policy = mediaPolicy(input)
  return {
    name: 'mglabs-media-policy',
    transformIndexHtml() {
      if (!policy) return []
      return [
        {
          tag: 'meta',
          attrs: { 'http-equiv': 'Content-Security-Policy', content: policy },
          injectTo: 'head-prepend'
        }
      ]
    }
  }
}
