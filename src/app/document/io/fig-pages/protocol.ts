import type { FigPageManifestEntry } from '@open-pencil/kiwi/fig'

export type PageOption = Pick<FigPageManifestEntry, 'name' | 'sourceId'>
export type ImportRequest =
  | { type: 'inspect'; size: number }
  | { type: 'bytes'; bytes: Uint8Array }
  | { type: 'select'; ids: string[] }
export type ImportResponse =
  | { type: 'read'; start: number; end: number }
  | { type: 'pages'; pages: PageOption[] }
  | { type: 'subset'; blob: Blob }
  | { type: 'error'; message: string }
