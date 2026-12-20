import { expect, test } from 'bun:test'
import { mkdtemp, rm, writeFile, symlink, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createSSRApp } from 'vue'
import { parse, compileScript } from 'vue/compiler-sfc'
import { renderToString } from 'vue/server-renderer'

import { linkedCode } from '@/app/editor/handoff/mapping'

for (const vue of [false, true]) {
  test(
    'a developer can render the exported ' +
      (vue ? 'Vue' : 'React') +
      ' file with a real component, typed values and literal cart text',
    async () => {
      const dir = await mkdtemp(join(tmpdir(), 'component-'))
      try {
        const modules = join(dir, 'node_modules')
        await mkdir(modules)
        for (const name of ['react', 'vue'])
          await symlink(
            dirname(import.meta.resolveSync(name + '/package.json')),
            join(modules, name),
            'dir'
          )
        const spec = {
          version: 1,
          name: 'Cart',
          from: './library.js',
          props: {
            caption: 'Title',
            quantity: { type: 'number', source: 'Quantity' },
            loading: { type: 'boolean', source: 'Busy' }
          }
        }
        const source = linkedCode(
          JSON.stringify(spec),
          new Map([
            ['Title', 'Buy & <ship>'],
            ['Quantity', '4'],
            ['Busy', 'false']
          ]),
          vue
        )
        expect(source).toBeDefined()
        const code = vue
          ? compileScript(parse(source).descriptor, { id: 'checkout', inlineTemplate: true })
              .content
          : source
        await writeFile(
          join(dir, 'library.js'),
          vue
            ? "import {h} from 'vue';export const Cart=({caption,quantity,loading})=>h('button',loading?'Wait':caption+' '+(quantity+1))"
            : "import {createElement} from 'react';export const Cart=({caption,quantity,loading})=>createElement('button',null,loading?'Wait':caption+' '+(quantity+1))"
        )
        const file = join(dir, vue ? 'App.js' : 'App.jsx')
        await writeFile(file, code)
        const app = await import(pathToFileURL(file).href)
        expect(app.default).toBeDefined()
        const html = vue
          ? await renderToString(createSSRApp(app.default))
          : renderToStaticMarkup(createElement(app.default))
        expect(html).toBe('<button>Buy &amp; &lt;ship&gt; 5</button>')
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )
}
