import type { ConflictingDocument } from '@/app/document/io/save/conflict/save'

import { holdsUnkeptEdits, type ClosableDocument } from './controller'
import { requestDocumentClose } from './prompt'

type OpenDocument = ClosableDocument &
  ConflictingDocument & {
    persistRecoveryNow(): Promise<void>
    discardRecovery(): Promise<void>
  }

/** A room can switch autosave off on a follower. Only release its backup on a confirmed close. */
export async function finishCloseRecovery(document: OpenDocument, discarded: boolean) {
  if (discarded || document.state.roomKeepsEdits) await document.discardRecovery()
  else await document.persistRecoveryNow()
}

export async function confirmAllDocuments(
  getDocuments: () => OpenDocument[],
  confirm: typeof requestDocumentClose = requestDocumentClose
): Promise<boolean> {
  const documents = getDocuments()
  const discarded = new Set<OpenDocument>()
  function canClose() {
    const current = getDocuments()
    return (
      current.length === documents.length &&
      current.every(
        (document) =>
          documents.includes(document) && (discarded.has(document) || !holdsUnkeptEdits(document))
      )
    )
  }
  for (const document of documents) {
    const choice = await confirm(document, document.state.documentName)
    if (choice === 'cancel') return false
    if (choice === 'discard') discarded.add(document)
  }
  if (!canClose()) return false
  for (const document of documents) {
    await finishCloseRecovery(document, discarded.has(document))
  }
  return canClose()
}
