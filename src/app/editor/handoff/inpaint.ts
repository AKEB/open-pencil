import { fromUint8Array, toUint8Array } from 'js-base64'
import * as v from 'valibot'

import { readBoundedBody } from '@open-pencil/core/io/remote'

import type { FetchFunction } from '@/app/http/types'

const resultSchema = v.object({
  images: v.pipe(v.array(v.pipe(v.string(), v.regex(/^[a-zA-Z0-9+/]+=*$/))), v.length(1))
})
export async function requestInpaint(
  base: string,
  input: { image: Uint8Array; mask: Uint8Array; width: number; height: number; prompt: string },
  signal: AbortSignal,
  charge: () => Promise<void>,
  send: FetchFunction
) {
  const local = new URL(base)
  if (
    local.origin !== base ||
    local.hostname !== '127.0.0.1' ||
    !['http:', 'https:'].includes(local.protocol)
  )
    throw new Error('Use a loopback model')
  const { image, mask, width, height, prompt } = input
  if (
    !prompt.trim() ||
    prompt.length > 500 ||
    ![width, height].every((n) => Number.isSafeInteger(n) && n > 0) ||
    width * height > 4000000 ||
    !mask.length ||
    !image.length ||
    mask.length + image.length > 20000000
  )
    throw new Error('Invalid image or instruction')
  signal.throwIfAborted()
  await charge()
  signal.throwIfAborted()
  const response = await send(base + '/sdapi/v1/img2img', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      init_images: [fromUint8Array(image)],
      mask: fromUint8Array(mask),
      prompt,
      width,
      height,
      inpainting_fill: 1,
      inpaint_full_res: true,
      mask_blur: 0,
      steps: 20,
      denoising_strength: 0.8,
      do_not_save_samples: true,
      do_not_save_grid: true,
      send_images: true
    }),
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    signal
  })
  if (!response.ok) throw new Error('Model unavailable')
  const data = await readBoundedBody(response, 24000000)
  const result = v.parse(resultSchema, JSON.parse(new TextDecoder().decode(data)))
  return toUint8Array(result.images[0])
}
// Do not trust the model to preserve the alpha channel or unselected pixels.
export function compositeEdit(
  original: ImageData,
  mask: ImageData,
  generated: ImageData,
  preserve: boolean
) {
  if ([mask, generated].some((im) => im.width !== original.width || im.height !== original.height))
    throw new Error('Unexpected model dimensions')
  const out = original.data.slice()
  for (let i = 0; i < out.length; i += 4) {
    const opacity = mask.data[i + 3] / 255
    if (!opacity) continue
    for (let j = i; j < i + (preserve ? 3 : 4); j++)
      out[j] = original.data[j] * (1 - opacity) + generated.data[j] * opacity
  }
  return out
}
