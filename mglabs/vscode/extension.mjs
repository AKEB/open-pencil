import * as vscode from 'vscode'

import { register } from './inspect.mjs'
import { registerRevisions } from './revisions.mjs'

export function activate(context) {
  register(context, vscode)
  registerRevisions(context, vscode)
}
