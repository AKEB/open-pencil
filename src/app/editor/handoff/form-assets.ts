import { imageHeader } from '@open-pencil/scene-graph/images'

import type { DesignKit } from './design-kit'
import { deckTheme } from './palette'

export interface DesignAssets {
  components?: DesignKit['components']
  theme?: string
  library?: { name: string; version: number; brand: string }
  banner?: Uint8Array
}
export function tableFields(source: string) {
  const [header, ...rows] = source
    .replace(/^\uFEFF/, '')
    .trimEnd()
    .split(/\r?\n/)
  if (header !== 'field\ttype' || !rows.length || rows.length > 8 || source.length > 4096)
    throw new Error('Expected a field and type table')
  const fields: string[] = []
  let dateField = ''
  for (const line of rows) {
    const row = line.split('\t')
    const name = row[0].trim()
    if (
      row.length !== 2 ||
      !['text', 'date'].includes(row[1]) ||
      !name ||
      name.length > 60 ||
      /[<>\p{Cc}]/u.test(name) ||
      fields.includes(name)
    )
      throw new Error('Invalid field')
    if (row[1] === 'date') {
      if (dateField) throw new Error('More than one calendar')
      dateField = name
    }
    fields.push(name)
  }
  return { fields, dateField: dateField || undefined }
}
export function inspectAssets({ theme, banner }: DesignAssets) {
  const colors = theme ? deckTheme(theme) : undefined
  if (!banner) return { colors }
  const info = imageHeader(banner)
  if (
    !info ||
    !['image/png', 'image/jpeg'].includes(info.type) ||
    info.width * info.height > 16000000 ||
    banner.length > 4194304
  )
    throw new Error('Unsupported banner')
  return { colors, image: { width: info.width, height: info.height } }
}
export function assetSummary(assets: DesignAssets, table?: ReturnType<typeof tableFields>) {
  const { colors, image } = inspectAssets(assets)
  return colors || image || table
    ? JSON.stringify({ table, colors, image, library: assets.library })
    : ''
}
