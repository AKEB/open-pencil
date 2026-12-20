import assert from 'node:assert/strict'

import {
  mcpAccessRevision,
  onAccessChange,
  requireCurrentAccess,
  buildPiMCPServers,
  saveMCPConnectionDraft,
  createMCPConnectionDraft,
  buildACPMCPServers,
  parseMCPConnectionSettings
} from '@/app/integrations/mcp'
import {
  availableConnection,
  catalogue,
  draftFromEntry,
  receipt
} from '@/app/integrations/mcp/catalogue'

const [item] = catalogue
assert.ok(item)
const draft = draftFromEntry(item)
const enabled = { ...draft, enabled: true }
assert.throws(() => saveMCPConnectionDraft(enabled))
const server = saveMCPConnectionDraft({ ...enabled, approval: receipt(item) })
const targets = async () =>
  (await buildACPMCPServers({ authorizationToken: null })).map((t) => t.name)
assert.ok((await targets()).includes(item.name))
const loaded = parseMCPConnectionSettings({ version: 1, connections: [server] }).connections[0]
assert.ok(availableConnection(loaded))
assert.ok(!availableConnection(loaded, []))
assert.ok(!availableConnection(loaded, [{ ...item, revision: item.revision + '1' }]))
const revision = mcpAccessRevision.value
let stopped = false
const dispose = onAccessChange(revision, () => {
  stopped = true
})
assert.ok((await buildPiMCPServers({ authorizationToken: null }))[item.name])
saveMCPConnectionDraft({ ...createMCPConnectionDraft(server), enabled: false })
assert.ok(stopped)
assert.throws(() => requireCurrentAccess(revision))
assert.ok(!(await targets()).includes(item.name))
assert.ok(!(await buildPiMCPServers({ authorizationToken: null }))[item.name])
dispose()
process.stdout.write('PASS catalogue approval, reopen, withdrawal and version change\n')
