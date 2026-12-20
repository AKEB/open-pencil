// Only loaded in native-test, whose native credentials backend is in-memory.
import type { CloudDiscovery } from '@open-pencil/cloud/contract'

import { createCloudDeviceSignIn } from './device'
import { readCloudSessionToken, clearCloudSessionToken } from './token'

const authURL = 'http://127.0.0.1:29485/api/auth'
const id = 'pilot'
async function exercise() {
  const login = createCloudDeviceSignIn()
  if (await readCloudSessionToken(id)) return 'old session'
  if (!(await login.start(id, { authURL } as CloudDiscovery))) return login.state.value.status
  const token = await readCloudSessionToken(id)
  if (!token) return 'missing session'
  const logout = await fetch(authURL + '/sign-out', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: '{}'
  })
  if (!logout.ok) return 'server logout failed'
  await clearCloudSessionToken(id)
  return (await readCloudSessionToken(id)) ? 'session retained' : 'ok'
}
Object.assign(window, { exerciseNativePilot: exercise })
