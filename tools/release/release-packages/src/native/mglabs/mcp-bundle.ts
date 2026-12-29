// Build once on the frontend runner. Resolve Node exports from built workspaces
// (the Bun development exports point at source with Vite-only ?raw imports).
import { copyFile, mkdir, readFile } from 'node:fs/promises'

const outdir = 'desktop/binaries/mcp'
await mkdir(outdir, { recursive: true })
await Bun.build({
  entrypoints: [import.meta.dir + '/mcp-entry.mjs'],
  target: 'node',
  minify: true,
  outdir,
  naming: 'server.mjs',
  define: { 'process.env.OPENPENCIL_MGLABS_EMBEDDED': '"1"' },
  plugins: [
    {
      name: 'inline-css-tree-data',
      setup(build) {
        // css-tree reads its JSON dictionaries through a local createRequire.
        // Let the bundler resolve the static require calls before moving the file.
        build.onLoad(
          { filter: /css-tree[\\/]lib[\\/](data(-patch)?|version)\.js$/ },
          async ({ path }) => ({
            contents: (await readFile(path, 'utf8')).replace(
              'const require = createRequire(import.meta.url);',
              ''
            ),
            loader: 'js'
          })
        )
      }
    }
  ]
})
for (const [name, dir] of [
  ['taffy', 'packages/taffy/dist'],
  ['canvaskit', 'packages/canvaskit/dist'],
  ['harfbuzz', 'packages/core/node_modules/harfbuzzjs/dist']
] as const) {
  await copyFile(`${dir}/${name}.wasm`, `${outdir}/${name}.wasm`)
}
