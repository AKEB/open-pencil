import { describe, expect, test } from 'bun:test'

import { followsConvention, ownedNames } from '#cloud-tests/helpers/schema'
import { createServicesDatabase, migrateServicesDatabase } from '#cloud/services'
import { PGlite } from '@electric-sql/pglite'
import { PGliteDialect } from 'kysely-pglite-dialect'

describe('services migrations', () => {
  test('name the services server’s keys and indexes as Cloud’s are', async () => {
    const database = createServicesDatabase(
      new PGliteDialect(await PGlite.create({ dataDir: 'memory://' }))
    )
    try {
      await migrateServicesDatabase(database)
      const entries = await ownedNames(database)
      expect(entries.filter((entry) => !followsConvention(entry))).toEqual([])
      expect(entries.map((entry) => entry.name).toSorted()).toEqual([
        'services_budget_lease_pkey',
        'services_budget_lease_pkey',
        'services_usage_account_id_created_at_idx',
        'services_usage_pkey',
        'services_usage_pkey',
        'services_usage_receipt_idx',
        'services_usage_workspace_id_created_at_id_idx'
      ])
    } finally {
      await database.destroy()
    }
  })
})

test('after a crashed worker, a late cleanup cannot release its replacement’s reservation', async () => {
  const { reserveBudget } = await import('#cloud/services/budget')
  const database = createServicesDatabase(
    new PGliteDialect(await PGlite.create({ dataDir: 'memory://' }))
  )
  try {
    await migrateServicesDatabase(database)
    await migrateServicesDatabase(database)
    const at = (seconds: number) =>
      reserveBudget(database, 'shared', new Date(seconds * 1000), 2000)
    const release = await at(0)
    expect(release).not.toBeNull()
    expect(await at(61)).toBeNull()
    const second = await at(62)
    expect(second).not.toBeNull()
    await release?.()
    expect(await at(63)).toBeNull()
    await second?.()
    expect(await at(63)).not.toBeNull()
  } finally {
    await database.destroy()
  }
})
