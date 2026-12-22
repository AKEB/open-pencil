// Discriminate an attachment from ordinary user text such as "image".
export function rejectAttachments(name: string, value: unknown) {
  const fileKey =
    /^(?:images|file_id|file_data|file_url|image_url|audio_url|video_url|input_audio|input_image|input_video|input_file|attachments)$/i.test(
      name
    )
  if (fileKey && value != null && !(Array.isArray(value) && value.length === 0))
    throw new Error('Model attachments disabled')
  if (typeof value === 'string') {
    const part = name === 'type' && /^(?:input_)?(?:image|audio|file|video)(?:_url)?$/i.test(value)
    if (
      part ||
      /data:(?:image|audio|video|application)\//i.test(value) ||
      /data:[^,\s]*;base64,/i.test(value)
    )
      throw new Error('Model attachments disabled')
  }
  return value
}
