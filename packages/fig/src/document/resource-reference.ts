import type { NodeChange } from '@open-pencil/kiwi/fig/codec'
import { guidToString } from '@open-pencil/kiwi/fig/guid'

/** Exact versioned lookup; explicit unversioned records win, otherwise ambiguous keys reject. */
export function createResourceResolver(resources: readonly NodeChange[]) {
  const keys = new Map<string, Map<string, string | undefined>>()
  for (const resource of resources) {
    if (!resource.guid || typeof resource.key !== 'string') continue
    const versions = keys.get(resource.key) ?? new Map<string, string | undefined>()
    const version = typeof resource.version === 'string' ? resource.version : ''
    const id = guidToString(resource.guid)
    if (versions.has(version) && versions.get(version) !== id) {
      // Keep conflicts unresolved even when another copy appears later in the archive.
      versions.set(version, undefined)
      continue
    }
    versions.set(version, id)
    keys.set(resource.key, versions)
  }
  return (reference: NodeChange['variableSetID']): string | undefined => {
    if (reference?.guid) return guidToString(reference.guid)
    const asset = reference?.assetRef
    if (!asset) return undefined
    const versions = keys.get(asset.key)
    if (asset.version) return versions?.get(asset.version)
    if (versions?.has('')) return versions.get('')
    return versions?.size === 1 ? versions.values().next().value : undefined
  }
}
