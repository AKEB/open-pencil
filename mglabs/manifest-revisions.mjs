import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

// The CI runner already has the private checkout. Read immutable blobs without checking out
// candidate code or adding credentials to the document, job output or command line.
export async function manifests(repo, base, head, path) {
  if (!/^(?:[a-zA-Z0-9_-][\w.-]*\/)*[a-zA-Z0-9_-][\w.-]*\.json$/.test(path))
    throw new Error('Invalid manifest path')
  const run = async (args) =>
    (
      await promisify(execFile)('git', ['--no-replace-objects', '-C', repo, ...args], {
        maxBuffer: 512 * 1024,
        encoding: 'buffer'
      })
    ).stdout
  async function read(sha) {
    if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(sha) || /^0+$/.test(sha))
      throw new Error('Full revision required')
    if ((await run(['cat-file', '-t', sha])).toString().trim() !== 'commit')
      throw new Error('Not a commit')
    const blob = await run(['cat-file', 'blob', sha + ':' + path])
    return new TextDecoder('utf-8', { fatal: true }).decode(blob)
  }
  return Promise.all([read(base), read(head)])
}
