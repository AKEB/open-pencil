import { expect, test } from 'bun:test'

import { createServicesDatabase, migrateServicesDatabase } from '#cloud/services'
import { reconcileUsage } from '#cloud/services/reconcile'
import { PGlite } from '@electric-sql/pglite'
import { PGliteDialect } from 'kysely-pglite-dialect'

test('the operator restores a pending reservation and replays the provider settlement exactly once', async () => {
  const source = await PGlite.create({ dataDir: 'memory://' })
  const db = createServicesDatabase(new PGliteDialect(source))
  const id = crypto.randomUUID()
  const receipt = crypto.randomUUID()
  async function snapshot() {
    try {
      await migrateServicesDatabase(db)
      await source.query(
        `insert into services_usage (id,workspace_id,user_id,model_id,input_tokens,output_tokens,
        credits,pending,quoted_input,quoted_output,input_limit,output_limit,account_id,created_at)
        values ($1,$2,'designer','local',0,0,50,true,1000000,2000000,10,20,'shop','2021-01-01')`,
        [id, crypto.randomUUID()]
      )
      return await source.dumpDataDir('none')
    } finally {
      await db.destroy()
    }
  }
  const restored = await PGlite.create({ dataDir: 'memory://', loadDataDir: await snapshot() })
  const copy = createServicesDatabase(new PGliteDialect(restored))
  try {
    await migrateServicesDatabase(copy)
    const read = () => copy.selectFrom('servicesUsage').selectAll().execute()
    expect(await read()).toMatchObject([
      { id, pending: true, credits: 50, inputLimit: 10, outputLimit: 20 }
    ])
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = await reconcileUsage(
        copy,
        {
          accountId: 'shop',
          modelId: 'local',
          id,
          receipt,
          inputTokens: 5,
          outputTokens: 5,
          billedCredits: 15
        },
        true
      )
      expect(result.status).toBe(attempt === 0 ? 'settled' : 'unchanged')
    }
    expect(await read()).toMatchObject([{ id, receipt, pending: false, credits: 15 }])
  } finally {
    await copy.destroy()
  }
})
