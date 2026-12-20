import assert from 'node:assert/strict'
import { test } from 'node:test'

import { register, summary } from './inspect.mjs'
test('the IDE uses only the active snapshot and never reuses a previous project', () => {
  const data = JSON.stringify({
    version: 1,
    layer: 'Button',
    fields: [{ key: 'width', value: '320px' }]
  })
  assert.equal(summary('layer.inspect.json', data), 'Button\nwidth = 320px')
  assert.throws(() => summary('project.json', data))
  assert.throws(() => summary('layer.inspect.json', '{}'))
})

test('switching away from a layer snapshot never discloses the previous selection', async () => {
  const details = []
  const errors = []
  const window = {
    activeTextEditor: {
      document: {
        fileName: 'button.inspect.json',
        getText: () => JSON.stringify({ version: 1, layer: 'Pay', fields: [] })
      }
    },
    showInformationMessage: (_, options) => details.push(options.detail),
    showErrorMessage: (msg) => errors.push(msg)
  }
  const context = { subscriptions: [] }
  register(context, { window, commands: { registerCommand: (id, run) => ({ id, run }) } })
  const [command] = context.subscriptions
  assert.equal(command.id, 'mglabs.inspectSnapshot')
  await command.run()
  window.activeTextEditor.document.fileName = 'package.json'
  await command.run()
  window.activeTextEditor = undefined
  await command.run()
  assert.deepEqual(details, ['Pay'])
  assert.equal(errors.length, 1)
})

test('CSS handoff is limited to reviewed dimensions and colors and stops on unrelated or active content', async () => {
  const { declarations } = await import('./inspect.mjs')
  const file = 'cart.inspect.json'
  const sample = (value) =>
    JSON.stringify({
      version: 1,
      layer: 'Offer',
      fields: [
        { key: 'width', value },
        { key: 'height', value: '42px' },
        { key: 'gap', value: null },
        { key: 'color', value: '#2244ff' }
      ]
    })
  assert.equal(declarations(file, sample('320px')), 'width: 320px;\nheight: 42px;\ncolor: #2244ff;')
  assert.throws(() => declarations(file, sample('320px; background:url(https://example.invalid)')))
  assert.throws(() => declarations('other.json', sample('2px')))
})
test('a developer inserts reviewed CSS, then loses the selection while confirming a second paste', async () => {
  const changes = []
  const notices = []
  const folder = { uri: 'file:///shop' }
  const snapshot = {
    fileName: 'buy.inspect.json',
    getText: () =>
      JSON.stringify({ version: 1, layer: 'Buy', fields: [{ key: 'width', value: '240px' }] })
  }
  const target = {
    document: { languageId: 'css', version: 1 },
    selection: { isEqual: () => true },
    edit(cb) {
      cb({ replace: (_, text) => changes.push(text) })
      return true
    }
  }
  const window = {
    activeTextEditor: target,
    showQuickPick: (options) => options[0],
    showInformationMessage: () => 'Insert',
    showErrorMessage: (msg) => notices.push(msg)
  }
  const workspace = {
    isTrusted: true,
    getWorkspaceFolder: () => folder,
    findFiles: () => ['buy.inspect.json'],
    asRelativePath: (f) => f,
    openTextDocument: () => snapshot
  }
  const context = { subscriptions: [] }
  register(context, {
    window,
    workspace,
    RelativePattern: function RelativePattern(root, pattern) {
      this.root = root
      this.pattern = pattern
    },
    commands: { registerCommand: (id, run) => ({ id, run }) }
  })
  const insert = context.subscriptions.find((c) => c.id === 'mglabs.insertSnapshotCSS')
  await insert.run()
  expectChange()
  window.showInformationMessage = () => {
    target.document.version++
    return 'Insert'
  }
  await insert.run()
  expectChange()
  assert.equal(notices.length, 1)
  function expectChange() {
    assert.deepEqual(changes, ['width: 240px;'])
  }
})
