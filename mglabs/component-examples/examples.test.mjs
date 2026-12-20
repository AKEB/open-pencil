import { test, expect } from 'bun:test'
import { mkdtemp, rm, readFile, writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createSSRApp } from 'vue'
import { parse, compileScript } from 'vue/compiler-sfc'
import { renderToString } from 'vue/server-renderer'

import { SceneGraph } from '@open-pencil/scene-graph'

import { examples } from './examples.mjs'

test('a developer builds and renders React and Vue snippets against two versions of a local button package', async () => {
  const g = new SceneGraph(),
    page = g.getPages()[0].id
  const name = 'Buy <now> & pay'
  const component = g.createNode('COMPONENT', page, { name: 'Buy' })
  g.createInstance(component.id, page, { name })
  const root = await mkdtemp(join(import.meta.dir, '.local-kit-'))
  try {
    for (const prop of ['label', 'caption']) {
      const manifest = JSON.stringify({
        version: 1,
        components: [
          {
            layer: 'Buy',
            mapping: { version: 1, name: 'Buy', from: '@store/ui', props: { [prop]: '$name' } }
          }
        ]
      })
      const dir = join(root, prop)
      expect(await examples(g, page, manifest, dir)).toBe(4)
      await expect(examples(g, page, manifest, dir)).rejects.toThrow()
      const source = await readFile(join(dir, '2.vue'), 'utf8')
      const { descriptor, errors } = parse(source)
      expect(errors).toEqual([])
      const compiled = compileScript(descriptor, { id: 'checkout', inlineTemplate: true })
      await writeFile(join(dir, '2.mjs'), compiled.content)
      const kit = join(dir, 'node_modules/@store/ui')
      await mkdir(kit, { recursive: true })
      await writeFile(
        join(kit, 'package.json'),
        JSON.stringify({ name: '@store/ui', type: 'module', main: 'index.js' })
      )
      await writeFile(
        join(kit, 'index.js'),
        `import {h} from 'vue';import {createElement} from 'react';export function Buy(props,ctx){return (ctx?h:createElement)('button',null,props.${prop})}`
      )
      const react = await import(join(dir, '2.tsx'))
      const vue = await import(join(dir, '2.mjs'))
      const html = '<button>Buy &lt;now&gt; &amp; pay</button>'
      expect(renderToStaticMarkup(createElement(react.default))).toBe(html)
      expect(await renderToString(createSSRApp(vue.default))).toBe(html)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
