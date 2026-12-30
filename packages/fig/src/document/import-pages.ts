import { inflateSync } from 'fflate'

import { extractFigPageManifest } from '@open-pencil/kiwi/fig'
import type { NodeChange } from '@open-pencil/kiwi/fig/codec'
import { buildFigKiwi, figFileKind, loadFigDataDecompressor } from '@open-pencil/kiwi/fig/container'
import { parseFigKiwiContainer } from '@open-pencil/kiwi/fig/parse'
import {
  ByteBuffer,
  compileSchema,
  decodeBinarySchema,
  decodeWhole,
  type RuntimeMessage
} from '@open-pencil/kiwi/schema-runtime'

import { createSourceIndex, idOf, isActiveRecord } from '../instance-overrides/source-index'
import { mapBlobIndices } from '../node-change/blobs'
import { mediaEntries } from '../node-change/images'
import {
  LOCAL_HEADER_BYTES,
  ZIP_TAIL_BYTES,
  zipDirectoryEntries,
  zipDirectoryRange,
  zipEntryDataOffset,
  type FigRangeReader,
  type ZipEntry
} from '../zip/directory'
import { zipStream, type ZipStreamEntry } from '../zip/stream'
import { collectSceneDependencies, createSceneDocument } from './dependency-closure'
import { RECORD_HEADER_FIELDS } from './read'

async function directory(reader: FigRangeReader) {
  // Most archives have no ZIP comment. Avoid reading the last image to find the directory.
  const size = reader.size
  const range =
    zipDirectoryRange(await reader.read(Math.max(0, size - 22), size)) ??
    zipDirectoryRange(await reader.read(Math.max(0, size - ZIP_TAIL_BYTES), size))
  if (!range || range.offset + range.size > size) return null
  return zipDirectoryEntries(await reader.read(range.offset, range.offset + range.size))
}

async function contents(reader: FigRangeReader, entry: ZipEntry) {
  const start = zipEntryDataOffset(
    entry,
    await reader.read(entry.localOffset, entry.localOffset + LOCAL_HEADER_BYTES)
  )
  if (start === null || start + entry.compressedSize > reader.size)
    throw new Error('Invalid ZIP entry')
  const bytes = await reader.read(start, start + entry.compressedSize)
  if (entry.method !== 0 && entry.method !== 8) throw new Error('Unknown ZIP compression')
  const data = entry.method === 0 ? bytes : inflateSync(bytes)
  if (data.length !== entry.size) throw new Error('Incomplete ZIP entry')
  return data
}

function whole(header: NodeChange): NodeChange {
  const record = decodeWhole(header)
  if (!record) throw new Error('Missing FIG record')
  return record as NodeChange
}

/** Index the shared Kiwi stream first. No layer graph or external images are read for the picker. */
export async function inspectFigImport(reader: FigRangeReader) {
  const entries = await directory(reader)
  const canvas =
    entries?.find((e) => e.name === 'canvas.fig') ?? entries?.find((e) => e.name === 'canvas')
  if (!canvas && !figFileKind(await reader.read(0, Math.min(12, reader.size)))) return null
  await loadFigDataDecompressor()
  const payload = parseFigKiwiContainer(
    canvas ? await contents(reader, canvas) : await reader.read(0, reader.size)
  )
  if (!payload) return null
  const codec = compileSchema(
    decodeBinarySchema(new ByteBuffer(inflateSync(payload.schemaDeflated))),
    { NodeChange: RECORD_HEADER_FIELDS }
  )
  const pages = extractFigPageManifest(codec.schema, payload.dataRaw).filter((p) => !p.internalOnly)

  const select = async (ids: ReadonlySet<string>) => {
    if (!ids.size || pages.filter((p) => ids.has(p.sourceId)).length !== ids.size)
      throw new Error('Invalid FIG page selection')
    const message = codec.decodeMessage?.(payload.dataRaw)
    if (!message || !Array.isArray(message.nodeChanges)) throw new Error('Missing FIG records')
    const headers = (message.nodeChanges as NodeChange[]).filter(isActiveRecord)
    const index = createSourceIndex(headers)
    // Keep document-wide variables, plus only the components, styles and ancestors reached by the selection.
    const resources = headers.flatMap((h) =>
      h.type === 'VARIABLE' || h.type === 'VARIABLE_SET' ? (idOf(h) ?? []) : []
    )
    const closure = collectSceneDependencies(
      createSceneDocument(headers, index),
      ids,
      whole,
      resources
    )
    if (closure.missingIds.size) throw new Error('Missing FIG dependencies')
    const changes: NodeChange[] = []
    const original = Array.isArray(message.blobs) ? message.blobs : []
    const blobs: RuntimeMessage[] = []
    const remap = new Map<number, number>()
    function blob(old: number) {
      const existing = remap.get(old)
      if (existing !== undefined) return existing
      if (!original[old]) throw new Error('Missing FIG blob')
      remap.set(old, blobs.length)
      return blobs.push(original[old] as RuntimeMessage) - 1
    }
    for (const header of headers) {
      const id = idOf(header)
      if (!id || (!closure.contentIds.has(id) && !closure.ancestorIds.has(id))) continue
      const record = mapBlobIndices(whole(header), blob)
      // A referenced master on an unselected page still needs its owner, but no visible page.
      if (record.type === 'CANVAS' && !ids.has(id)) record.internalOnly = true
      changes.push(record)
    }
    const media = mediaEntries(changes)
    const data = codec.encodeMessage?.({
      ...message,
      nodeChanges: changes,
      blobs
    } as RuntimeMessage)
    if (!data) throw new Error('Cannot encode FIG selection')
    const result: ZipStreamEntry[] = [
      {
        name: 'canvas.fig',
        data: buildFigKiwi(payload.schemaDeflated, data, payload.version, undefined, payload.kind)
      }
    ]
    for (const entry of entries ?? []) {
      if (media.has(entry.name)) {
        result.push({ name: entry.name, data: await contents(reader, entry) })
      }
    }
    return new Response(zipStream(result)).blob()
  }
  return { pages, select }
}
