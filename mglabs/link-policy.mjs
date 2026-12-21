import { readFileSync } from 'node:fs'
// Mount the public entitlements portion of the deployment TOML. A missing or
// malformed policy after a rotation must never make an existing URL public.
export function publicationRules(path) {
  if (!path) return { mode: 'open' }
  try {
    const {
      entitlements: { sharing },
      deployment
    } = Bun.TOML.parse(readFileSync(path, 'utf8'))
    const days = deployment?.share_lifetime_days
    if (days !== undefined && (!Number.isInteger(days) || days < 1 || days > 3650))
      return { mode: 'disabled' }
    if (sharing.links !== true || sharing.guest_view !== true) return { mode: 'disabled' }
    if (sharing.require_password === true) return { mode: 'password', days }
    if (sharing.require_password === false) return { mode: 'open', days }
    return { mode: 'disabled' }
  } catch {
    return { mode: 'disabled' }
  }
}

export function lifetimeGate(db, path, clock = Date.now) {
  db.run(
    'CREATE TABLE IF NOT EXISTS publication_dates(scope TEXT PRIMARY KEY,started INTEGER NOT NULL)'
  )
  const remember = db.prepare('INSERT OR IGNORE INTO publication_dates VALUES(?,?)')
  const get = db.prepare('SELECT started FROM publication_dates WHERE scope=?')
  return (scope, create, publishedAt) => {
    const { mode, days } = publicationRules(path)
    if (mode === 'disabled') return false
    const now = clock()
    if (create) remember.run(scope, publishedAt ?? now)
    if (!days) return true
    const row = get.get(scope)
    return !!row && now >= row.started && now < row.started + days * 86400000
  }
}
