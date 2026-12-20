import { DEADLINE_MS, SECOND_MS } from '@open-pencil/std/timing'
/** How long a room waits after an edit before saving, so a burst of edits saves once. */
export const PERSIST_DELAY_MS = 2 * SECOND_MS
/** How long a room waits to save again after a save failed. */
export const PERSIST_RETRY_MS = 30 * SECOND_MS
/** How long a new socket has to present its ticket before the room closes it. */
export const AUTH_TIMEOUT_MS = DEADLINE_MS.request
/**
 * How much a room grows past its last compaction before the relay asks an editor for its copy:
 * a share of its size, and at least `COMPACTION_GROWTH_BYTES`, so a small room is not compacted
 * after every few edits.
 */
export const COMPACTION_GROWTH_SHARE = 0.25
export const COMPACTION_GROWTH_BYTES = 1024 * 1024
/**
 * How full a room is before any growth asks for a compaction, since only a compaction frees what
 * the room's deletions hold, and a full room takes nothing more until it is freed.
 */
export const COMPACTION_FULL_SHARE = 0.75
/** How long an editor has to answer a compaction request before another may be asked. */
export const COMPACTION_ANSWER_MS = 30 * SECOND_MS
