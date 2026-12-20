// Disposable, isolated GitLab CE only. No host credentials, tokens or published ports.
import assert from 'node:assert/strict'

import { gitlabLibrary } from '@/app/editor/handoff/mapping'
const fixture = process.env.MGLABS_GITLAB_FIXTURE
if (!/^studio-gitlab-[a-f0-9]{20}$/.test(fixture))
  throw new Error('Run the disposable GitLab CE harness')
async function inside(args, body) {
  const child = Bun.spawn(['podman', 'exec', '-i', fixture, ...args], {
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'ignore'
  })
  child.stdin.write(body)
  child.stdin.end()
  const data = await new Response(child.stdout).text()
  if (await child.exited) throw new Error('GitLab CE unavailable ' + args[0] + ' ' + child.exitCode)
  return data
}
const token = (
  await inside(
    ['gitlab-rails', 'runner', '-'],
    `user=User.find_by_username('root')
pat=user.personal_access_tokens.create!(name:'fixture',scopes:[:api],expires_at: Date.today+2)
puts pat.token
`
  )
)
  .trim()
  .split('\n')
  .at(-1)
if (!/^glpat-[\w.-]+$/.test(token)) throw new Error('Test access unavailable')
async function api(path, method = 'GET', data = undefined) {
  const config = [
    'header = "Host: gitlab.local"',
    'header = "PRIVATE-TOKEN: ' + token + '"',
    'header = "Content-Type: application/json"'
  ]
  if (data) config.push('data = ' + JSON.stringify(JSON.stringify(data)))
  console.warn(method, path)
  return inside(
    ['curl', '-fsS', '-X', method, 'http://127.0.0.1/api/v4/' + path, '--config', '-'],
    config.join('\n') + '\n'
  )
}
try {
  const name = 'kit-' + crypto.randomUUID()
  const project = JSON.parse(
    await api('projects', 'POST', { name, visibility: 'private', initialize_with_readme: true })
  )
  const url = 'https://gitlab.local/' + project.path_with_namespace
  const ref = project.default_branch
  const write = async (method, prop) => {
    const content = JSON.stringify({
      version: 1,
      components: [
        {
          layer: 'Pay',
          mapping: { version: 1, name: 'Pay', from: '@studio/ui', props: { [prop]: '$name' } }
        }
      ]
    })
    await api('projects/' + project.id + '/repository/files/ui.json', method, {
      branch: ref,
      content,
      commit_message: 'Publish ' + prop
    })
    return content
  }
  const pull = (branch, expected, damage = false) =>
    gitlabLibrary(url, branch, token, expected, 'ui.json', async (endpoint, init) => {
      assert.ok(endpoint.startsWith('https://gitlab.local/api/v4/'))
      assert.ok(init.headers['PRIVATE-TOKEN'] === token)
      const file = JSON.parse(await api(endpoint.split('/api/v4/')[1]))
      if (damage) file.content_sha256 = '0'.repeat(64)
      return Response.json(file)
    })
  const old = await write('POST', 'label')
  const first = await pull(ref)
  assert.equal(first.json, old)
  const changed = await write('PUT', 'title')
  await assert.rejects(pull(ref, first.revision), /Invalid component/)
  const latest = await pull(ref)
  assert.notEqual(first.revision, latest.revision)
  assert.equal(latest.json, changed)
  assert.equal((await pull(first.revision)).json, old)
  await assert.rejects(pull(ref, latest.revision, true), /Invalid component/)
  console.warn(
    'PASS private GitLab update, stale branch, pinned read, damaged hash',
    first.revision,
    latest.revision
  )
} finally {
  await api('personal_access_tokens/self', 'DELETE')
}
