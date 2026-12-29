// Tauri launches the HTTP companion with no arguments. External clients can
// launch this same executable with --stdio, following the app across restarts.
import { homedir } from 'node:os'
import { join } from 'node:path'

const home = homedir()
const data =
  process.platform === 'darwin'
    ? join(home, 'Library', 'Application Support')
    : process.platform === 'win32'
      ? process.env.LOCALAPPDATA || join(home, 'AppData', 'Local')
      : process.env.XDG_DATA_HOME || join(home, '.local', 'share')
const directory = join(data, 'pro.mglabs.openpencil', 'mcp')

if (process.argv.includes('--stdio')) {
  // Never fall back to a different OpenPencil installation or inherited credentials.
  process.env.OPENPENCIL_MCP_DISCOVERY_PATH = join(directory, 'mcp.json')
  process.env.OPENPENCIL_MCP_SOCKET = join(directory, 'mcp.sock')
  delete process.env.OPENPENCIL_MCP_AUTH_TOKEN
  await import('../../../../../../packages/mcp/dist/stdio.mjs')
} else {
  process.env.OPENPENCIL_MCP_DISCOVERY_PATH ??= join(directory, 'mcp.json')
  process.env.OPENPENCIL_MCP_SOCKET ??= join(directory, 'mcp.sock')
  process.env.PORT ??= '7601'
  await import('../../../../../../packages/mcp/dist/index.mjs')
}
