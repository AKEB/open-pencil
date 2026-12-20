import {
  isLibraryRevisionIntegrityError,
  type ComponentLibraryRevision,
  type LibraryCatalog,
  type LibrarySummary,
  type PublishLibraryInput
} from '@open-pencil/core/library'

import { S3HttpError } from '@/app/integrations/storage/s3/client'

import type { LocalLibraryCatalog } from './local'

export type LibraryCatalogSource = 'local' | 'storage'

export class RoutedLibraryCatalog implements LibraryCatalog {
  readonly #local: LocalLibraryCatalog
  #onlineOnly = false
  #remote: LibraryCatalog | null = null
  #source: LibraryCatalogSource = 'local'

  constructor(local: LocalLibraryCatalog) {
    this.#local = local
  }

  get source(): LibraryCatalogSource {
    return this.#source
  }

  useLocal(): void {
    this.#source = 'local'
  }

  useStorage(remote: LibraryCatalog, onlineOnly = false): void {
    this.#onlineOnly = onlineOnly
    this.#remote = remote
    this.#source = 'storage'
  }

  async listLibraries(workspaceId?: string): Promise<LibrarySummary[]> {
    if (this.#source === 'local' || !this.#remote) return this.#local.listLibraries()
    try {
      return await this.#remote.listLibraries(workspaceId)
    } catch (error) {
      if (this.#onlineOnly || error instanceof S3HttpError) throw error
      console.warn('[Libraries] Remote catalog unavailable, using cached libraries', error)
      return this.#local.listLibraries()
    }
  }

  async getRevision(libraryId: string, revisionId?: string): Promise<ComponentLibraryRevision> {
    if (this.#source === 'local' || !this.#remote) {
      return this.#local.getRevision(libraryId, revisionId)
    }
    try {
      const revision = await this.#remote.getRevision(libraryId, revisionId)
      if (!this.#onlineOnly) await this.#local.cacheRevision(revision, revisionId === undefined)
      return revision
    } catch (error) {
      if (
        this.#onlineOnly ||
        error instanceof S3HttpError ||
        isLibraryRevisionIntegrityError(error)
      )
        throw error
      console.warn('[Libraries] Remote revision unavailable, using cached revision', error)
      return this.#local.getRevision(libraryId, revisionId)
    }
  }

  async publishRevision(input: PublishLibraryInput): Promise<ComponentLibraryRevision> {
    if (this.#source === 'local' || !this.#remote) return this.#local.publishRevision(input)
    const revision = await this.#remote.publishRevision(input)
    if (!this.#onlineOnly) await this.#local.cacheRevision(revision)
    return revision
  }
}
