import { bytesToHex } from '@noble/hashes/utils.js'
import * as v from 'valibot'

import { fontManager, type HostFontFamily } from '@open-pencil/core/text'

const CATALOG_TIMEOUT_MS = 5000
const FACE_TIMEOUT_MS = 10000
const indexSchema = v.pipe(
  v.array(
    v.strictObject({
      family: v.pipe(v.string(), v.regex(/^Team · [\p{L}\d][\p{L}\d ._-]{0,59}$/u)),
      style: v.picklist(['Regular', 'Bold', 'Italic', 'Bold Italic']),
      id: v.pipe(v.string(), v.regex(/^[a-f0-9]{64}$/))
    })
  ),
  v.maxLength(200)
)
const options = {
  mode: 'same-origin',
  credentials: 'same-origin',
  cache: 'no-store',
  redirect: 'error'
} as const
const maxBytes = 16 * 1024 * 1024

async function catalog() {
  const response = await fetch('/team-fonts/index.json', {
    ...options,
    signal: AbortSignal.timeout(CATALOG_TIMEOUT_MS)
  })
  if (!response.ok || !response.headers.get('content-type')?.startsWith('application/json'))
    return []
  return v.parse(indexSchema, await response.json())
}
function attributes(style: string) {
  return { weight: style.startsWith('Bold') ? 700 : 400, italic: style.endsWith('Italic'), style }
}
let ready: Promise<HostFontFamily[]> | undefined
let revision = 0
const activeFaces = new Map<FontFace, { family: string; style: string; id: string }>()
function reconcileFaces(entries: v.InferOutput<typeof indexSchema>) {
  for (const [face, entry] of activeFaces) {
    if (
      entries.some((e) => e.id === entry.id && e.style === entry.style && e.family === entry.family)
    )
      continue
    document.fonts.delete(face)
    activeFaces.delete(face)
    fontManager.withdrawHostFace(entry.family, entry.style)
  }
}

/** The authenticated same-origin service is opt-in. Never persist a font or a credential here. */
export function teamFonts(refresh = false): Promise<HostFontFamily[]> {
  if (ready && !refresh) return ready
  const request = ++revision
  fontManager.setHostFontCatalog([])
  ready = catalog()
    .then((entries) => {
      if (request !== revision) return []
      reconcileFaces(entries)
      const families = new Set(entries.map((entry) => entry.family))
      const result = [...families].map((family) => ({
        family,
        faces: entries
          .filter((entry) => entry.family === family)
          .map((entry) => attributes(entry.style))
      }))
      fontManager.setHostFontCatalog(result)
      return result
    })
    .catch(() => {
      if (request === revision) {
        reconcileFaces([])
        fontManager.setHostFontCatalog([])
      }
      return []
    })
  fontManager.setHostFontLoader(async (family, style = 'Regular') => {
    if (!family.startsWith('Team · ')) return null
    // Recheck membership before each new face, even if the picker was opened earlier.
    const entry = (await catalog()).find((item) => item.family === family && item.style === style)
    if (!entry || request !== revision) return null
    const response = await fetch('/team-fonts/' + entry.id + '.ttf', {
      ...options,
      signal: AbortSignal.timeout(FACE_TIMEOUT_MS)
    })
    if (
      !response.ok ||
      response.headers.get('content-type') !== 'font/ttf' ||
      Number(response.headers.get('content-length')) > maxBytes
    )
      return null
    const bytes = await response.arrayBuffer()
    if (!bytes.byteLength || bytes.byteLength > maxBytes) return null
    const hash = bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
    if (hash !== entry.id) return null
    const face = attributes(style)
    if (request !== revision) return null
    const loaded = await new FontFace(family, bytes, {
      weight: String(face.weight),
      style: face.italic ? 'italic' : 'normal'
    }).load()
    if (request !== revision) return null
    document.fonts.add(loaded)
    activeFaces.set(loaded, entry)
    return bytes
  })
  return ready
}
