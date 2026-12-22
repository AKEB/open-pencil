// Only the stable ID becomes document data. Never round-trip embeds, tokens or tracking parameters.
export function playerURL(
  id?: string,
  policy: string = import.meta.env.VITE_MGLABS_EXTERNAL_VIDEO ?? 'on'
) {
  return policy === 'on' && id && /^[A-Za-z0-9_-]{11}$/.test(id)
    ? 'https://www.youtube-nocookie.com/embed/' + id
    : null
}
export function clipId(input: string) {
  if (!input.startsWith('https://') || /[\s\\]/.test(input)) return null
  try {
    const url = new URL(input)
    if (url.username || url.password || url.port) return null
    const host = url.hostname
    let id: string | null = null
    if (host === 'youtu.be') id = url.pathname.slice(1)
    else if (host === 'www.youtube.com' || host === 'youtube.com' || host === 'm.youtube.com') {
      if (url.pathname === '/watch' && url.searchParams.getAll('v').length === 1)
        id = url.searchParams.get('v')
      else id = url.pathname.match(/^\/(?:embed|shorts)\/([^/]+)$/)?.[1] ?? null
    } else if (host === 'www.youtube-nocookie.com' && url.pathname.startsWith('/embed/'))
      id = url.pathname.slice(7)
    return id && playerURL(id) ? id : null
  } catch {
    return null
  }
}
