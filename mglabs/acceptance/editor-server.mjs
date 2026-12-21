import { createServer } from 'vite'

// A soak must keep the same running editor even when test reports are written.
const port = Number(process.env.SOAK_PORT)
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid editor port')
const server = await createServer({
  server: { host: '127.0.0.1', port, watch: null, hmr: false, strictPort: true }
})
await server.listen()
