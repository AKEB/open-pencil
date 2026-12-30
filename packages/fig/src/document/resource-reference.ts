import type { NodeChange } from '@open-pencil/kiwi/fig/codec'
import { guidToString } from '@open-pencil/kiwi/fig/guid'

/** Record identities by key, then by version (`''` for a record without one), first record first. */
function resourceKeys(resources: readonly NodeChange[]) {
  const keys = new Map<string, Map<string, string[]>>()
  for (const resource of resources) {
    if (!resource.guid || typeof resource.key !== 'string') continue
    const versions = keys.get(resource.key) ?? new Map<string, string[]>()
    const version = typeof resource.version === 'string' ? resource.version : ''
    const ids = versions.get(version) ?? []
    const id = guidToString(resource.guid)
    if (!ids.includes(id)) ids.push(id)
    versions.set(version, ids)
    keys.set(resource.key, versions)
  }
  return keys
}

/**
 * Exact versioned lookup; explicit unversioned records win, otherwise ambiguous keys reject.
 * Conflicting records have no implicit winner;
 * `candidates` lists them all.
 */
export function createResourceResolver(resources: readonly NodeChange[]) {
  const keys = resourceKeys(resources)
  // Legacy paste duplicated published styles and variables. The first copy stays
  // published, but a collision between unrelated kinds remains ambiguous.
  const kinds = new Map<string, string>()
  for (const record of resources) {
    if (!record.guid) continue
    if (record.styleType) kinds.set(guidToString(record.guid), record.styleType)
    else if (record.type === 'VARIABLE') kinds.set(guidToString(record.guid), 'VARIABLE')
  }
  const candidates = (reference: NodeChange['variableSetID']): readonly string[] => {
    if (reference?.guid) return [guidToString(reference.guid)]
    const asset = reference?.assetRef
    if (!asset) return []
    const versions = keys.get(asset.key)
    if (asset.version) return versions?.get(asset.version) ?? []
    if (versions?.has('')) return versions.get('') ?? []
    return versions?.size === 1 ? (versions.values().next().value ?? []) : []
  }
  return Object.assign(
    (reference: NodeChange['variableSetID']): string | undefined => {
      const ids = candidates(reference)
      if (ids.length < 2) return ids[0]
      const kind = kinds.get(ids[0])
      return kind && ids.every((id) => kinds.get(id) === kind) ? ids[0] : undefined
    },
    { candidates }
  )
}

/** Finds the record a style, variable set, or component reference names. */
export type ResourceResolver = ReturnType<typeof createResourceResolver>

/**
 * Records past the first of a key and version, which Figma never writes: OpenPencil 0.17 saved
 * one each time a paste brought in a library style or variable the document already had, and
 * opening such a document makes them its own (`makeDuplicateResourcesLocal` in Core).
 * Remove in 0.19.
 */
export function duplicateResourceIds(resources: readonly NodeChange[]): string[] {
  return [...resourceKeys(resources).values()].flatMap((versions) =>
    [...versions.values()].flatMap((ids) => ids.slice(1))
  )
}
