import { isValid, fromUint8Array, toUint8Array } from 'js-base64'
import * as v from 'valibot'

import type { ServicesConfig } from './config'
import { validImageAttachment } from './image-attachment'
// Restrict structured attachments at the relay, independently of the editor's settings.
const textMessagesSchema = v.array(
  v.object({
    content: v.union([
      v.string(),
      v.null(),
      v.array(v.strictObject({ type: v.literal('text'), text: v.string() }))
    ])
  })
)
function permitsText(input: unknown) {
  if (!v.is(textMessagesSchema, input)) return false
  const queue: unknown[] = [input]
  while (queue.length) {
    const item = queue.pop()
    if (
      typeof item === 'string' &&
      /data:(?:(?:image|audio|video|application)\/|[^,\s]*;base64,)/i.test(item)
    )
      return false
    if (!item || typeof item !== 'object') continue
    for (const [key, value] of Object.entries(item)) {
      if (/^(?:(?:input_)?(?:image|file|audio|video)(?:_url|_data|_id)?|attachments)$/i.test(key))
        return false
      queue.push(value)
    }
  }
  return true
}
const imageSchema = v.strictObject({
  type: v.literal('image_url'),
  image_url: v.strictObject({
    url: v.string(),
    detail: v.optional(v.picklist(['high', 'low', 'auto']))
  })
})
const fileSchema = v.strictObject({
  type: v.literal('file'),
  file: v.strictObject({
    filename: v.pipe(v.string(), v.regex(/^[\p{L}\d][\p{L}\d _-]{0,99}\.(csv|txt)$/iu)),
    file_data: v.string()
  })
})
const messagesSchema = v.array(
  v.looseObject({
    role: v.string(),
    content: v.union([
      v.string(),
      v.null(),
      v.array(
        v.union([
          imageSchema,
          fileSchema,
          v.strictObject({ type: v.literal('text'), text: v.string() })
        ])
      )
    ])
  })
)

function decodedSize(
  part: v.InferOutput<typeof imageSchema | typeof fileSchema>,
  remaining: number
) {
  const src = part.type === 'file' ? part.file.file_data : part.image_url.url
  const header = src.slice(0, 48).match(/^data:(image\/(?:png|jpeg)|text\/(?:plain|csv));base64,/)
  if (!header) throw new Error('Unsupported inline type')
  const raw = src.slice(header[0].length)
  if (!raw || raw.length > 4 * Math.ceil(remaining / 3)) throw new Error('Attachment too large')
  if (!isValid(raw)) throw new Error('Invalid encoding')
  const bytes = toUint8Array(raw)
  if (bytes.length > remaining || fromUint8Array(bytes) !== raw)
    throw new Error('Invalid attachment')
  if (part.type === 'file') {
    const expected = part.file.filename.toLowerCase().endsWith('.csv') ? 'text/csv' : 'text/plain'
    if (header[1] !== expected || bytes.includes(0)) throw new Error('Invalid text')
    new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } else if (!validImageAttachment(bytes, header[1] ?? '')) throw new Error('Invalid image')
  return bytes.length
}
/** Only messages with explicit user attachments consume this allowance. Check before reserving credits. */
export function permitsAttachments(input: unknown, config: ServicesConfig) {
  if (config.blockAttachments) return permitsText(input)
  const limit = config.maxInlineAttachmentBytes
  if (limit === undefined) return true
  const parsed = v.safeParse(messagesSchema, input)
  if (!parsed.success) return false
  let remaining = limit
  try {
    const text = parsed.output.map((message) => {
      if (!Array.isArray(message.content)) return message
      const content = message.content.filter((part) => {
        if (part.type === 'text') return true
        if (message.role !== 'user') throw new Error('Not a user upload')
        remaining -= decodedSize(part, remaining)
        return false
      })
      return { ...message, content }
    })
    return permitsText(text)
  } catch {
    return false
  }
}
