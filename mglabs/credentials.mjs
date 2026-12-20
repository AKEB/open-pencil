import { readFileSync } from 'node:fs'

function readSecret(file) {
  try {
    return readFileSync(file, 'utf8').trim()
  } catch {
    throw new Error('Credential unavailable')
  }
}

// Never mount the production credential into the preview service.
export function formCredential(mode, env) {
  const {
    MGLABS_FORM_ENV: profile,
    MGLABS_FORM_TOKEN: legacy,
    MGLABS_FORM_TOKEN_FILE: file,
    MGLABS_PREVIEW_FORM_TOKEN_FILE: preview,
    MGLABS_PUBLISHED_FORM_TOKEN_FILE: published
  } = env
  if (profile === undefined && preview === undefined && published === undefined) {
    return file ? () => readSecret(file) : legacy
  }
  const selected = mode === 'preview' ? preview : published
  const other = mode === 'preview' ? published : preview
  if (
    !['preview', 'published'].includes(mode) ||
    profile !== mode ||
    !selected ||
    other !== undefined ||
    file !== undefined ||
    legacy !== undefined
  ) {
    throw new Error('Mount only the credential for this form environment')
  }
  return () => {
    const value = readSecret(selected)
    if (!value.startsWith(profile + ':')) throw new Error('Incorrect form environment')
    return value.slice(profile.length + 1)
  }
}

export function payloadCredential(env) {
  const { MGLABS_PAYLOAD_KEY_FILE: file, MGLABS_PAYLOAD_KEY: key } = env
  if (env.MGLABS_FORM_ENV !== undefined && env.MGLABS_FORM_ENV !== 'published')
    throw new Error('Delivery requires a published form')
  if (file === undefined) return key
  if (key !== undefined) throw new Error('Select one Payload credential source')
  const value = readSecret(file)
  if (!/^[!-~]{1,1024}$/.test(value)) throw new Error('Invalid Payload credential')
  return value
}
