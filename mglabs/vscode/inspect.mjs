export function summary(filename, text) {
  if (!filename.endsWith('.inspect.json') || text.length > 65536)
    throw new Error('Open a layer.inspect.json snapshot first.')
  const data = JSON.parse(text)
  if (
    data.version !== 1 ||
    typeof data.layer !== 'string' ||
    !Array.isArray(data.fields) ||
    data.fields.length > 13
  )
    throw new Error('Invalid snapshot')
  return [
    data.layer,
    ...data.fields.map(({ key, value }) => {
      if (!/^[a-z-]{1,32}$/.test(key) || (value !== null && typeof value !== 'string'))
        throw new Error('Invalid field')
      return key + ' = ' + (value ?? '—')
    })
  ].join('\n')
}
export function register(context, vscode) {
  context.subscriptions.push(
    vscode.commands.registerCommand('mglabs.inspectSnapshot', async () => {
      const doc = vscode.window.activeTextEditor?.document
      if (!doc) return
      try {
        const message = summary(doc.fileName, doc.getText())
        await vscode.window.showInformationMessage('MGLabs · Offline snapshot', {
          modal: true,
          detail: message
        })
      } catch {
        await vscode.window.showErrorMessage('Open a valid layer.inspect.json snapshot.')
      }
    }),
    vscode.commands.registerCommand('mglabs.insertSnapshotCSS', async () => {
      try {
        await insert(vscode)
      } catch {
        await vscode.window.showErrorMessage(
          'Cannot insert this snapshot. Check the values and current editor.'
        )
      }
    })
  )
}

const sizes = new Set([
  'width',
  'height',
  'padding',
  'gap',
  'border-radius',
  'line-height',
  'font-size'
])
function valid(key, value) {
  if (sizes.has(key))
    return /^(?:0|\d+(?:\.\d+)?(?:px|rem|%))(?: (?:0|\d+(?:\.\d+)?(?:px|rem|%))){0,3}$/.test(value)
  if (key === 'color' || key === 'background-color')
    return /^#(?:[a-f0-9]{3}|[a-f0-9]{6}|[a-f0-9]{8})$/i.test(value)
  if (key === 'opacity') return /^(?:0(?:\.\d+)?|1(?:\.0+)?)$/.test(value)
  if (key === 'display') return ['flex', 'block', 'grid', 'inline-flex'].includes(value)
  if (key === 'flex-direction')
    return ['column', 'row', 'row-reverse', 'column-reverse'].includes(value)
  if (key === 'font-family')
    return (
      /^["']?[\p{L}\p{N} -]{1,80}["']?$/u.test(value) &&
      !value.includes("'") &&
      !value.includes('"')
    )
  return false
}
export function declarations(name, text) {
  summary(name, text)
  const { fields } = JSON.parse(text)
  const lines = []
  for (const { key, value } of fields) {
    if (value === null) continue
    if (!valid(key, value)) throw new Error('Unsupported CSS value')
    lines.push(key + ': ' + value + ';')
  }
  if (!lines.length) throw new Error('No declarations')
  return lines.join('\n')
}
async function insert(vscode) {
  const target = vscode.window.activeTextEditor
  const folder = target && vscode.workspace.getWorkspaceFolder(target.document.uri)
  if (
    !folder ||
    !['css', 'scss', 'less'].includes(target.document.languageId) ||
    !vscode.workspace.isTrusted
  )
    return
  const version = target.document.version
  const selection = target.selection
  const files = await vscode.workspace.findFiles(
    new vscode.RelativePattern(folder, '**/*.inspect.json'),
    '**/{node_modules,.git}/**',
    100
  )
  const options = files
    .filter(
      (uri) => vscode.workspace.getWorkspaceFolder(uri)?.uri.toString() === folder.uri.toString()
    )
    .map((uri) => ({ label: vscode.workspace.asRelativePath(uri), uri }))
  if (!options.length) {
    await vscode.window.showInformationMessage(
      'No .inspect.json snapshots in this workspace folder.'
    )
    return
  }
  const choice = await vscode.window.showQuickPick(options, {
    placeHolder: 'Choose a layer snapshot'
  })
  if (!choice) return
  const doc = await vscode.workspace.openTextDocument(choice.uri)
  const code = declarations(doc.fileName, doc.getText())
  const confirm = await vscode.window.showInformationMessage(
    'Insert MGLabs CSS?',
    { modal: true, detail: code },
    'Insert'
  )
  if (confirm !== 'Insert') return
  if (
    target !== vscode.window.activeTextEditor ||
    target.document.version !== version ||
    !target.selection.isEqual(selection) ||
    doc.isClosed ||
    code !== declarations(doc.fileName, doc.getText()) ||
    !vscode.workspace.isTrusted
  )
    throw new Error('Selection changed')
  if (!(await target.edit((edit) => edit.replace(selection, code))))
    throw new Error('Edit rejected')
}
