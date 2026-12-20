import type { Generated } from 'kysely'

import type { TimestampColumn } from './tables'
export interface HandoffTables {
  layerTouch: {
    documentId: string
    epoch: number
    layerId: string
    actor: string
    createdAt: TimestampColumn
  }
  studioTeam: {
    workspaceId: string
    parentId: string | null
    mode: 'disabled' | 'password' | 'inherit'
    revision: string
  }
  studioFolder: { id: string; workspaceId: string; parentId: string | null; name: string }
  studioItem: { documentId: string; folderId: string }
  linkLock: {
    id: string
    documentId: string
    verifier: string
    attempts: number
    windowStart: TimestampColumn
  }
  linkPass: { lockId: string; digest: string; expires: TimestampColumn }

  documentBrief: {
    sequence: Generated<number>
    documentId: string
    layer: string
    design: string
    id: string
    text: string
    author: string
    createdAt: TimestampColumn
  }
  inspectorInstall: { workspaceId: string; userId: string; revision: string }
  inspectorUsage: {
    workspaceId: string
    revision: string
    action: 'install' | 'run' | 'remove' | 'error'
    total: number
  }
  teamTemplate: {
    workspaceId: string
    kind: string
    name: string
    revision: string
    content: string
  }
  workshopMusic: {
    documentId: string
    revision: string
    track: string | null
    positionMs: number
    startedAt: Date | null
    expires: Date
  }
  workshopTimer: { documentId: string; revision: string; deadline: Date | null; pausedMs: number }
  presentationUpload: {
    documentId: string
    author: string
    uploadId: string
    checksum: string
    nextPart: number
    payload: string
    expires: Date
  }
  ownerLinks: { userId: string; revision: string; mode: 'disabled' | 'password' | 'inherit' }
  domainClaim: {
    id: string
    domain: string
    workspaceId: string
    expires: Date
    reviewed: string | null
  }
  sessionPoll: {
    presenter: string | null
    control: string | null
    id: string
    documentId: string
    question: string
    choices: string
    expires: Date
    quota: number
  }
  pollSummary: {
    id: string
    documentId: string
    question: string
    choices: string
    totals: string
    endedAt: Date
  }
  sessionVote: { pollId: string; account: string; choice: number }
  handoffEvent: {
    sequence: Generated<number>
    id: string
    documentId: string
    workspaceId: string
    revisionId: string | null
    actor: string
    layerId: string
    createdAt: TimestampColumn
  }
  documentPresentation: {
    guestId: string | null
    guestToken: string | null
    documentId: string
    token: string
    author: string
    payload: string
    expires: Date
  }
  documentBaseline: {
    documentId: string
    layerId: string
    token: string
    versionId: string | null
    createdBy: string
    createdAt: TimestampColumn
  }
}
