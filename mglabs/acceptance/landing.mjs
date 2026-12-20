import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, X509Certificate } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { chromium } from '@playwright/test'
import { zipSync, strToU8 } from 'fflate'
import { toUint8Array } from 'js-base64'

import { sites } from '../site.mjs'

// An isolated virtual host. The single temporary key is pinned only in this
// new browser process. No trust-store or DNS changes on the host machine.
const dir = await mkdtemp(join(tmpdir(), 'studio-landing-'))
const host = 'launch.studio.test'
const cert = join(dir, 'local.crt'),
  key = join(dir, 'local.key')
let server, service, browser
try {
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '1',
      '-keyout',
      key,
      '-out',
      cert,
      '-subj',
      '/CN=' + host,
      '-addext',
      'subjectAltName=DNS:' + host
    ],
    { stdio: 'ignore' }
  )
  const pem = await readFile(cert)
  const certificate = new X509Certificate(pem)
  assert.equal(certificate.checkHost(host), host)
  assert.equal(certificate.checkHost('other.studio.test'), undefined)
  assert.ok(
    Date.parse(certificate.validFrom) <= Date.now() && Date.now() < Date.parse(certificate.validTo)
  )
  const pin = createHash('sha256')
    .update(certificate.publicKey.export({ type: 'spki', format: 'der' }))
    .digest('base64')
  server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    tls: { key: await readFile(key), cert: pem },
    fetch: (req) => service.fetch(req)
  })
  const domain = host + ':' + server.port
  service = sites(':memory:', domain)
  const png = toUint8Array(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  )
  const publish = (title) =>
    service.publish(
      zipSync(
        {
          'index.html': strToU8(
            '<title>' +
              title +
              '</title><p id="description">Заявки до пятницы</p><script>bad()</script>'
          ),
          'index-desktop.png': png,
          'index-mobile.png': png,
          'terms.html': strToU8('<title>Terms</title>'),
          'terms-desktop.png': png
        },
        { level: 0 }
      )
    )
  const first = await publish('Каталог')
  await publish('Распродажа')
  browser = await chromium.launch({
    channel: 'chrome',
    args: [
      '--host-resolver-rules=MAP ' + host + ' 127.0.0.1',
      '--ignore-certificate-errors-spki-list=' + pin,
      '--no-proxy-server'
    ]
  })
  const page = await browser.newPage({ viewport: { width: 390, height: 820 } })
  page.setDefaultTimeout(7000)
  const url = 'https://' + domain + '/'
  await page.goto(url)
  assert.equal(await page.title(), 'Распродажа')
  assert.equal(await page.locator('script').count(), 0)
  assert.equal(await page.locator('#description').innerText(), 'Заявки до пятницы')
  const image = page.locator('img')
  assert.ok(
    await image.evaluate(
      (n) => n.complete && n.naturalWidth > 0 && n.currentSrc.endsWith('-mobile.png')
    )
  )
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await page.waitForSelector('main:focus')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.waitForFunction(() => document.images[0].currentSrc.endsWith('-desktop.png'))
  service.activate(first)
  await page.goto(url)
  assert.equal(await page.title(), 'Каталог')
  await page.locator('nav a').last().focus()
  await page.keyboard.press('Enter')
  await page.waitForURL('**/terms.html')
  assert.equal(await page.title(), 'Terms')
  service.revoke()
  assert.equal((await page.goto(url)).status(), 404)
  console.warn(
    'PASS: HTTPS virtual host, RU text, mobile, desktop, keyboard, rollback and revocation'
  )
} finally {
  await browser?.close()
  await server?.stop(true)
  service?.close()
  await rm(dir, { recursive: true, force: true })
}
