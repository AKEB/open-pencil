// Run against two trusted local Git revisions only. The wrapper models a public API rename.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import vue from '@vitejs/plugin-vue'
import { createServer } from 'vite'
import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'

import { SceneGraph } from '@open-pencil/scene-graph'

import { examples } from './examples.mjs'

const root = await mkdtemp(join(import.meta.dir, '.button-'))
try {
  for (const [rev, prop] of [
    ['8c8a4754d', 'label'],
    ['e0932093b', 'title']
  ]) {
    const dir = join(root, rev)
    await mkdir(dir)
    execFileSync('tar', ['-xf', '-', '-C', dir], {
      input: execFileSync('git', ['archive', rev, 'src/components/ui/button', 'src/theme'], {
        maxBuffer: 16777216
      })
    })
    const kit = join(dir, 'kit.vue')
    await writeFile(
      kit,
      `<script setup>
 import AppButton from '@/components/ui/button/AppButton.vue'
 defineProps({${prop}:{type:String,required:true}})
 </script><template><AppButton disabled>{{ ${prop} }}</AppButton></template>`
    )
    const index = join(dir, 'kit.js')
    await writeFile(index, "export {default as Checkout} from './kit.vue'")
    const g = new SceneGraph(),
      page = g.getPages()[0].id
    const component = g.createNode('COMPONENT', page, { name: 'Pay' })
    g.createInstance(component.id, page, { name: 'Pay <42> & go' })
    const manifest = JSON.stringify({
      version: 1,
      components: [
        {
          layer: 'Pay',
          mapping: { version: 1, from: '@studio/ui', name: 'Checkout', props: { [prop]: '$name' } }
        }
      ]
    })
    assert.equal(await examples(g, page, manifest, join(dir, 'examples')), 4)
    const server = await createServer({
      root: dir,
      configFile: false,
      plugins: [
        vue({
          template: {
            compilerOptions: { isCustomElement: (tag) => tag === 'icon-lucide-loader-2' }
          }
        })
      ],
      resolve: { alias: { '@': resolve(dir, 'src'), '@studio/ui': index } },
      appType: 'custom',
      server: { middlewareMode: true, hmr: false, ws: false, watch: null },
      optimizeDeps: { noDiscovery: true }
    })
    try {
      const sample = await server.ssrLoadModule('/examples/2.vue')
      const html = await renderToString(createSSRApp(sample.default))
      assert.match(html, /<button .*aria-disabled="true"/)
      assert.match(html, /Pay &lt;42&gt; &amp; go/)
      console.warn('PASS AppButton', rev, prop)
    } finally {
      await server.close()
    }
  }
} finally {
  await rm(root, { recursive: true, force: true })
}
