import type { Kysely } from 'kysely'
import { Migrator, type Migration, type MigrationProvider } from 'kysely/migration'

import * as accounts from './migrations/001_accounts'
import * as workspaces from './migrations/002_workspaces'
import * as storage from './migrations/003_storage'
import * as documents from './migrations/004_documents'
import * as sharing from './migrations/005_sharing'
import * as operations from './migrations/006_operations'
import * as trash from './migrations/007_trash'
import * as terms from './migrations/008_terms'
import * as accessTokens from './migrations/009_access_tokens'
import * as storageLimitNotices from './migrations/010_storage_limit_notices'
import * as accountIds from './migrations/011_account_ids'
import * as emailLocales from './migrations/012_email_locales'
import * as documentBlockEmails from './migrations/013_document_block_emails'
import * as reportReplies from './migrations/014_report_replies'
import * as comments from './migrations/015_comments'
import * as commentNotifications from './migrations/016_comment_notifications'
import * as invitationEmails from './migrations/017_invitation_emails'
import * as enrollmentSource from './migrations/018_enrollment_source'
import * as oauth from './migrations/019_oauth'
import * as documentDescription from './migrations/020_document_description'
import * as slides from './migrations/021_slides'
import * as handoff from './migrations/022_handoff'
import * as revisionCover from './migrations/022_revision_cover'
import * as dailyActivity from './migrations/023_daily_activity'
import * as presentation from './migrations/023_presentation'
import * as documentLibraries from './migrations/024_document_libraries'
import * as upload from './migrations/024_presentation_upload'
import * as documentLicensing from './migrations/025_document_licensing'
import * as guest from './migrations/025_presentation_guest'
import * as collaborationFormat from './migrations/026_collaboration_format'
import * as events from './migrations/026_handoff_event'
import * as poll from './migrations/027_session_poll'
import * as webhooks from './migrations/027_webhooks'
import * as guestToken from './migrations/028_guest_presentation_token'
import * as pollSummary from './migrations/029_poll_summary'
import * as workshopTimer from './migrations/030_workshop_timer'
import * as teamTemplate from './migrations/031_team_template'
import * as workshopMusic from './migrations/032_workshop_music'
import * as auditCursor from './migrations/033_audit_cursor'
import * as inspectorUsage from './migrations/034_inspector_usage'
import * as brief from './migrations/035_document_brief'
import * as linkPassword from './migrations/036_link_password'
import * as inspectorInstall from './migrations/037_inspector_install'
import * as pollPresenter from './migrations/038_poll_presenter'
import * as ownerLinks from './migrations/039_owner_links'
import * as publisher from './migrations/040_publisher'
import * as domainClaim from './migrations/041_domain_claim'
import * as studioTeams from './migrations/042_studio_teams'
import * as layerTouch from './migrations/043_layer_touch'
import * as briefEditor from './migrations/044_brief_editor'
import type { CloudDatabase } from './tables'

/**
 * A migration runs before the code it ships with, while the previous release still serves, so it
 * only adds (expand): no table or column dropped, renamed, retyped, or newly required. One that
 * must (contract) names each table or `table.column` it changes in `contracts`, and ships a
 * release after the last code that used them (`tests/integration/server/db/expand.test.ts`).
 */
export type CloudMigration = Migration & { contracts?: readonly string[] }

const migrations: Record<string, CloudMigration> = {
  '001_accounts': accounts,
  '002_workspaces': workspaces,
  '003_storage': storage,
  '004_documents': documents,
  '005_sharing': sharing,
  '006_operations': operations,
  '007_trash': trash,
  '008_terms': terms,
  '009_access_tokens': accessTokens,
  '010_storage_limit_notices': storageLimitNotices,
  '011_account_ids': accountIds,
  '012_email_locales': emailLocales,
  '013_document_block_emails': documentBlockEmails,
  '014_report_replies': reportReplies,
  '015_comments': comments,
  '016_comment_notifications': commentNotifications,
  '017_invitation_emails': invitationEmails,
  '018_enrollment_source': enrollmentSource,
  '019_oauth': oauth,
  '020_document_description': documentDescription,
  '021_slides': slides,
  '022_handoff': handoff,
  '023_presentation': presentation,
  '024_presentation_upload': upload,
  '025_presentation_guest': guest,
  '026_handoff_event': events,
  '027_session_poll': poll,
  '028_guest_presentation_token': guestToken,
  '029_poll_summary': pollSummary,
  '030_workshop_timer': workshopTimer,
  '031_team_template': teamTemplate,
  '032_workshop_music': workshopMusic,
  '033_audit_cursor': auditCursor,
  '034_inspector_usage': inspectorUsage,
  '035_document_brief': brief,
  '036_link_password': linkPassword,
  '037_inspector_install': inspectorInstall,
  '038_poll_presenter': pollPresenter,
  '039_owner_links': ownerLinks,
  '040_publisher': publisher,
  '041_domain_claim': domainClaim,
  '042_studio_teams': studioTeams,
  '043_layer_touch': layerTouch,
  '044_brief_editor': briefEditor,
  '045_revision_cover': revisionCover,
  '046_daily_activity': dailyActivity,
  '047_document_libraries': documentLibraries,
  '048_document_licensing': documentLicensing,
  '049_collaboration_format': collaborationFormat,
  '050_webhooks': webhooks
}

/** Cloud's migrations, in order. */
export class CloudMigrationProvider implements MigrationProvider {
  async getMigrations(): Promise<Record<string, CloudMigration>> {
    return migrations
  }
}

export type CloudAuthMigration = {
  run(): Promise<void>
  schemaVersion: string
}

/**
 * Better Auth's tables come from its own migration API, once, after Cloud's: the version they
 * were built for is recorded, and a different one stops startup until someone migrates it
 * deliberately, since Better Auth cannot say what an upgrade between its versions changes.
 */
async function migrateAuthSchema(
  database: Kysely<CloudDatabase>,
  migration: CloudAuthMigration
): Promise<void> {
  const recorded = await database
    .selectFrom('authSchemaVersion')
    .select('version')
    .where('id', '=', 'better-auth')
    .executeTakeFirst()
  if (recorded) {
    if (recorded.version !== migration.schemaVersion) {
      throw new Error(
        `Better Auth schema ${recorded.version} requires an explicit migration to ${migration.schemaVersion}`
      )
    }
    return
  }
  await migration.run()
  await database
    .insertInto('authSchemaVersion')
    .values({ id: 'better-auth', version: migration.schemaVersion, updatedAt: new Date() })
    .execute()
}

/** Runs a migrator to its latest migration, failing with every error it reports. */
export async function migrateToLatest(migrator: Migrator, failure: string): Promise<void> {
  const result = await migrator.migrateToLatest()
  const failed = result.results?.find((migration) => migration.status === 'Error')
  if (result.error || failed) {
    throw new AggregateError(
      [result.error, failed ? new Error(`Migration failed: ${failed.migrationName}`) : null].filter(
        (error): error is Error => error instanceof Error
      ),
      failure
    )
  }
}

/**
 * Cloud's migrations this database has not run, in order: none once a deployment of this
 * version has started. A tool that only reads or writes rows checks this instead of migrating,
 * so running it never changes the schema under a server of another version.
 */
export async function pendingCloudMigrations(database: Kysely<CloudDatabase>): Promise<string[]> {
  const migrator = new Migrator({ db: database, provider: new CloudMigrationProvider() })
  return (await migrator.getMigrations())
    .filter((migration) => migration.executedAt === undefined)
    .map((migration) => migration.name)
}

export async function migrateCloudDatabase(
  database: Kysely<CloudDatabase>,
  authMigration?: CloudAuthMigration
): Promise<void> {
  await migrateToLatest(
    new Migrator({ db: database, provider: new CloudMigrationProvider() }),
    'OpenPencil Cloud database migration failed'
  )
  if (authMigration) await migrateAuthSchema(database, authMigration)
}
