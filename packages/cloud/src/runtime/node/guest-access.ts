import { createPostgresCloudDatabase } from '#cloud/runtime/postgres/database'
import { guestAccess } from '#cloud/server/sharing/guest-access'

import { loadNodeCloudServerConfig } from './config'

async function run() {
  const args = process.argv.slice(2)
  if (args.length > 1 || (args.length === 1 && args[0] !== '--apply'))
    throw new Error('Expected [--apply]')
  const config = await loadNodeCloudServerConfig(process.env)
  if (config.deployment !== 'self-hosted') throw new Error('Only available on a self-hosted server')
  const db = createPostgresCloudDatabase({ connectionString: config.databaseURL })
  try {
    const email = process.env.MGLABS_GUEST_EMAIL
    if (!email) throw new Error('Missing email')
    console.log(JSON.stringify(await guestAccess(db, email, args[0] === '--apply')))
  } finally {
    await db.destroy()
  }
}
void run().catch(() => {
  console.error(
    'Guest review failed. Check the server config and MGLABS_GUEST_EMAIL, then preview again.'
  )
  process.exitCode = 1
})
