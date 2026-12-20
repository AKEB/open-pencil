import { timingSafeEqual } from 'node:crypto'

export async function checkOperatorKey(
  readSecret: () => Promise<string>,
  authorization: string | undefined
) {
  let token: string
  try {
    token = (await readSecret()).trim()
  } catch {
    return 503
  }
  if (!/^[a-zA-Z0-9_-]{32,128}$/.test(token)) return 503
  const expected = Buffer.from('Bearer ' + token)
  const supplied = Buffer.from(authorization ?? '')
  return supplied.length === expected.length && timingSafeEqual(expected, supplied) ? 200 : 401
}
