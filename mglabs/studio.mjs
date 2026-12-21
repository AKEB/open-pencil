import { readFile } from 'node:fs/promises'
import { isDeepStrictEqual } from 'node:util'

import { loadEnv } from 'vite'

import { verifiedCatalog } from '@/app/editor/handoff/widget-catalog'

import { capabilities } from '../vite/mglabs-profile'

export async function studio(env, media) {
  const required = [
    'prototype',
    'inspect',
    'compare',
    'play',
    'assets',
    'fonts',
    'generation',
    'kits'
  ]
  const settings = {
    ...env,
    VITE_MGLABS_PROTOTYPE_EDIT: 'on',
    VITE_MGLABS_AI_LOCAL_ONLY: 'on',
    VITE_MGLABS_TEAM_FONTS: 'on',
    VITE_MGLABS_FORM_KITS: 'on',
    VITE_OPENPENCIL_FEEDBACK: 'off',
    VITE_MGLABS_AI_ALLOW_MEDIA: media ? 'on' : 'off'
  }
  if (settings.VITE_OPENPENCIL_CLOUD === 'off') throw new Error('Studio requires Cloud')
  if (media) required.push('media')
  if (settings.VITE_MGLABS_INPAINT_ORIGIN !== undefined) required.push('retouch')
  if (settings.VITE_MGLABS_SITE_ORIGIN !== undefined) required.push('publish')
  const key = settings.VITE_MGLABS_WIDGET_SIGNER
  const source = settings.VITE_MGLABS_WIDGET_CATALOG
  if (key !== undefined || source !== undefined) {
    if (!source || !key) throw new Error('Studio requires a signed catalogue')
    await verifiedCatalog(source, key, settings.VITE_MGLABS_WIDGET_REVOKED ?? '[]')
    required.push('catalog')
  }
  if (env.VITE_MGLABS_REQUIRED) required.push(env.VITE_MGLABS_REQUIRED)
  settings.VITE_MGLABS_REQUIRED = required.join(',')
  const flags = capabilities(settings, 'cloud')
  return { settings, flags }
}
if (import.meta.main) {
  const args = process.argv.slice(2)
  if (args.some((arg) => arg !== '--media'))
    throw new Error('Usage: bun mglabs/studio.mjs [--media]')
  const { settings, flags } = await studio(
    loadEnv('cloud', process.cwd(), 'VITE_'),
    args.includes('--media')
  )
  const build = Bun.spawn(['bun', 'run', 'build:cloud'], {
    env: { ...process.env, ...settings, MGLABS_STUDIO_BUILD: 'on' },
    stdout: 'inherit',
    stderr: 'inherit'
  })
  if ((await build.exited) !== 0) throw new Error('Studio build failed')
  const info = JSON.parse(
    await readFile(new URL('../dist-studio/mglabs-profile.json', import.meta.url), 'utf8')
  )
  if (info.target !== 'cloud' || !isDeepStrictEqual(info.features, flags))
    throw new Error('Published feature profile does not match operator requirements')
  process.stdout.write(JSON.stringify(info) + '\n')
}
