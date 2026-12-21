// One author service per release file. A separate form listener has read-only access to the release.
import { createHash, timingSafeEqual } from 'node:crypto'
import { readFileSync, writeFileSync, renameSync } from 'node:fs'

import { encode } from 'js-base64'
import * as v from 'valibot'

import {
  catalogExample,
  appointmentExample,
  parseOrder
} from '../src/app/editor/handoff/order-form.ts'
import { planPrompt, planAnswer } from '../src/app/editor/handoff/plan-prompt.ts'
import { settings } from './forms.mjs'
import { hosting } from './hosting.mjs'

const REVIEW_MS = 10 * 60 * 1000
const MODEL_MS = 90000
const hash = (s) => createHash('sha256').update(s).digest()
const escape = (s) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
function page(text, status = 200, headers = {}) {
  const style =
    'body{font:17px/1.5 system-ui;background:#f6f8fa;color:#152d46;margin:1rem auto;max-width:35rem;padding:0 1rem 4rem;overflow-wrap:anywhere}textarea,input,button{background:white;box-sizing:border-box;display:block;width:100%;font:inherit;padding:.65rem;border:1px solid #8396a9;border-radius:.6rem;margin:.4rem 0 1rem;scroll-margin:3rem}button{background:#155b54;color:white}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit}'
  const nonce = crypto.randomUUID()
  return new Response(
    '<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,interactive-widget=resizes-content"><title>Конструктор форм</title><style nonce="' +
      nonce +
      '">' +
      style +
      '</style><main>' +
      text +
      '</main></html>',
    {
      status,
      headers: {
        'Content-Type': 'text/html;charset=UTF-8',
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'same-origin',
        'Content-Security-Policy':
          "default-src 'none'; style-src 'nonce-" +
          nonce +
          "'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
        ...headers
      }
    }
  )
}
function form(path, version, body, submit) {
  return (
    '<form method="post" action="/' +
    path +
    '"><input type="hidden" name="version" value="' +
    version +
    '">' +
    body +
    '<button>' +
    submit +
    '</button></form>'
  )
}
function edit(version, spec, notice = '', instruction = '') {
  return page(
    '<h1>Конструктор форм</h1><a href="/history">История публикаций</a>' +
      notice +
      form(
        'generate',
        version,
        '<label>Задача для локальной модели<textarea name="prompt" required rows="3" maxlength="500">' +
          escape(instruction) +
          '</textarea></label>',
        'Создать черновик'
      ) +
      form(
        'review',
        version,
        '<label>План формы<textarea name="plan" required rows="15" maxlength="4096" spellcheck="false">' +
          escape(JSON.stringify(spec, null, 2)) +
          '</textarea></label>',
        'Проверить перед публикацией'
      )
  )
}
export async function localPlan(instruction) {
  const example = /catalog|shop|cart|каталог|магазин|корзин/iu.test(instruction)
    ? catalogExample
    : appointmentExample
  const response = await fetch('http://127.0.0.1:11434/v1/chat/completions', {
    method: 'POST',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'qwen3:latest',
      temperature: 0,
      reasoning_effort: 'none',
      max_tokens: 2000,
      messages: [{ role: 'user', content: planPrompt('form', example, instruction) }]
    }),
    signal: AbortSignal.timeout(MODEL_MS)
  })
  if (!response.ok) throw new Error('Generation failed')
  return parseOrder(JSON.parse(planAnswer((await response.json()).choices[0].message.content)))
}

// The original single password stays valid. A private JSON file can instead name individual publishers.
function identify(header, source) {
  const credentials = source.startsWith('{') ? JSON.parse(source) : { author: source }
  const matches = Object.entries(credentials).find(
    ([name, password]) =>
      /^[a-zA-Z0-9_-]{1,64}$/.test(name) &&
      typeof password === 'string' &&
      /^[a-zA-Z0-9_-]{32,128}$/.test(password) &&
      timingSafeEqual(hash('Basic ' + encode(name + ':' + password)), hash(header ?? ''))
  )
  return matches?.[0]
}
function previousPublication(source) {
  if (!source) return undefined
  return source.previousPublishedAt ?? Date.parse(source.time)
}
function historyPage(version, config, entries) {
  return page(
    '<h1>История публикаций</h1><p>Текущая версия ' +
      escape(config.release) +
      '</p>' +
      entries
        .map(
          (e) =>
            '<article><p>' +
            escape(e.time) +
            ' · ' +
            escape(e.author) +
            ' · ' +
            escape(e.release) +
            (e.restored ? ' · восстановлена ' + escape(e.restored) : '') +
            '</p>' +
            form(
              'restore',
              version,
              '<input type="hidden" name="previous" value="' + escape(e.previous) + '">',
              'Проверить откат к ' + escape(e.previous)
            ) +
            '</article>'
        )
        .join('') +
      '<a href="/">К форме</a>'
  )
}
export function studio(file, origin, readToken, generate = localPlan) {
  const pending = new Map()
  let busy = false
  async function handle(req) {
    const author = identify(req.headers.get('authorization'), readToken().trim())
    if (!author) return page('', 401, { 'WWW-Authenticate': 'Basic realm="Form author"' })
    const url = new URL(req.url)
    if (url.origin !== origin) return page('', 403)
    const original = readFileSync(file, 'utf8')
    const version = hash(original).toString('hex')
    const current = JSON.parse(original)
    const config = v.parse(settings, current.config)
    const spec = parseOrder(current.plan)
    if (config.mode !== 'published') return page('', 403)
    const history = (current.history ?? []).filter((e) => e.project === config.project)
    if (req.method === 'GET' && url.pathname === '/history')
      return historyPage(version, config, history)
    if (req.method === 'GET' && url.pathname === '/') return edit(version, spec)
    if (
      req.method !== 'POST' ||
      req.headers.get('origin') !== origin ||
      !req.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded')
    )
      return page('', 403)
    const body = new URLSearchParams(await req.text())
    if (body.get('version') !== version || readFileSync(file, 'utf8') !== original)
      return page('Версия уже изменилась. <a href="/">Открыть заново</a>', 409)
    if (url.pathname === '/generate') return draftFromPrompt(body, version, spec)
    return review(url, body, version, { config, history, author, spec })
  }
  async function draftFromPrompt(body, version, spec) {
    const instruction = body.get('prompt')?.trim()
    if (!instruction || instruction.length > 500) return page('', 400)
    if (busy) return page('Генератор занят. Вернитесь к форме и повторите позже.', 429)
    busy = true
    try {
      return edit(
        version,
        parseOrder(await generate(instruction)),
        '<p>Черновик не опубликован</p>',
        instruction
      )
    } catch {
      return edit(
        version,
        spec,
        '<p>Не удалось создать черновик. Проверьте запрос и повторите.</p>',
        instruction
      )
    } finally {
      busy = false
    }
  }
  function review(url, body, version, { config, history, author, spec }) {
    for (const [id, value] of pending) if (value.expires < Date.now()) pending.delete(id)
    if (url.pathname === '/review' || url.pathname === '/restore') {
      const restore = url.pathname === '/restore'
      const source = restore ? history.find((e) => e.previous === body.get('previous')) : null
      if (restore && !source) return page('', 404)
      if (pending.size >= 100) return page('', 429)
      let plan
      try {
        plan = parseOrder(source ? source.plan : JSON.parse(body.get('plan')))
      } catch {
        return page('Проверьте JSON и поля. Вернитесь к редактированию.', 400)
      }
      const id = crypto.randomUUID()
      pending.set(id, {
        version,
        plan,
        author,
        restored: source?.previous,
        publishedAt: previousPublication(source),
        expires: Date.now() + REVIEW_MS
      })
      return page(
        '<h1>Проверьте публикацию</h1><pre>' +
          escape(JSON.stringify(plan, null, 2)) +
          '</pre>' +
          form(
            'publish',
            version,
            '<input type="hidden" name="revision" value="' + id + '">',
            'Подтвердить публикацию'
          ) +
          form(
            'edit',
            version,
            '<input type="hidden" name="revision" value="' + id + '">',
            'Исправить план'
          )
      )
    }
    if (!['/publish', '/edit'].includes(url.pathname)) return page('', 404)
    const id = body.get('revision')
    const draft = pending.get(id)
    if (!draft || draft.author !== author || draft.version !== version)
      return page('Откройте черновик заново.', 409)
    pending.delete(id)
    if (url.pathname === '/edit') return edit(version, draft.plan)
    const release = crypto.randomUUID()
    const stage = file + '.' + release
    const entry = {
      time: new Date().toISOString(),
      project: config.project,
      author,
      release,
      previous: config.release,
      previousPublishedAt: config.publishedAt,
      restored: draft.restored,
      plan: spec
    }
    writeFileSync(
      stage,
      JSON.stringify({
        config: { ...config, release, publishedAt: draft.publishedAt ?? Date.now() },
        plan: draft.plan,
        history: [entry, ...history].slice(0, 50)
      }),
      {
        flag: 'wx',
        mode: 0o600
      }
    )
    renameSync(stage, file)
    pending.clear()
    return page(
      '<h1>Опубликовано</h1><p>' +
        release +
        '</p><a href="/">Открыть форму</a><a href="/history">История публикаций</a>'
    )
  }
  return (req) => handle(req).catch(() => page('Сервис временно недоступен', 503))
}

if (import.meta.main) {
  const [file, token, port, host] = process.argv.slice(2)
  const { origin, server } = hosting(Number(port), host)
  Bun.serve({
    ...server,
    maxRequestBodySize: 32768,
    fetch: studio(file, origin, () => readFileSync(token, 'utf8'))
  })
}
