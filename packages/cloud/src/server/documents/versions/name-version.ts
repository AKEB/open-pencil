import type { SaveDocumentVersionInput } from '#cloud/contract'
import type { CloudDatabase } from '#cloud/server/db'
import { DocumentNotFoundError, DocumentConflictError } from '#cloud/server/documents/errors'
import type { Transaction } from 'kysely'
export async function saveCheckpoint(
  tx: Transaction<CloudDatabase>,
  userId: string,
  documentId: string,
  revisionId: string,
  input: SaveDocumentVersionInput
) {
  const description = input.description || null

  const locked = await tx
    .selectFrom('document')
    .select(['currentRevisionId', 'deletedAt'])
    .where('id', '=', documentId)
    .forUpdate()
    .executeTakeFirst()
  if (!locked || locked.deletedAt) throw new DocumentNotFoundError()
  if (
    locked.currentRevisionId !== revisionId ||
    (input.expectedRevisionId && revisionId !== input.expectedRevisionId)
  )
    throw new DocumentConflictError()
  const saved = await tx
    .insertInto('documentVersion')
    .values({
      id: crypto.randomUUID(),
      documentId,
      revisionId,
      kind: 'named',
      name: input.name,
      publishedBy: userId,
      description,
      createdBy: userId,
      restoredFromVersionId: null
    })
    .onConflict((conflict) => {
      const existing = conflict.column('revisionId')
      if (input.expectedRevisionId)
        return existing
          .doUpdateSet({ kind: 'named', name: input.name, description, publishedBy: userId })
          .where('documentVersion.kind', '=', 'checkpoint')
      return existing.doUpdateSet({
        kind: 'named',
        name: input.name,
        description,
        publishedBy: userId
      })
    })
    .returning('id')
    .executeTakeFirst()
  if (saved) return saved
  return tx
    .selectFrom('documentVersion')
    .select('id')
    .where('revisionId', '=', revisionId)
    .executeTakeFirstOrThrow()
}
