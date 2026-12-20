import { readFile } from 'node:fs/promises'

import type { Dialog } from '@playwright/test'

import { expect, test } from '#tests/e2e/fixtures'
import { setupHandoff } from '#tests/helpers/handoff'
const { editor, id, drop } = setupHandoff()
test('T111 · connecting a second gamepad during checkout, simultaneous buttons and focus changes never repeat payment', async () => {
  const { page } = editor
  await page.evaluate(() => {
    const s = window.openPencil?.getStore?.()
    if (!s) throw new Error('No editor')
    const steps = ['Summary', 'Pay now', 'Paid'].map((name, i) =>
      s.graph.createNode('FRAME', s.state.currentPageId, {
        name,
        x: 2600 + i * 500,
        width: 360,
        height: 420
      })
    )
    for (const [i, step] of steps.entries())
      s.graph.updateNode(step.id, {
        ...(i === 0 ? { prototypeStart: 'Controller demo' } : {}),
        prototypeRules: [
          {
            trigger: 'GAMEPAD_BUTTON',
            key: i === 0 ? 15 : 7,
            actions: [{ kind: 'NAVIGATE', target: steps[(i + 1) % 3].id }]
          }
        ]
      })
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      value: () => {
        const [state, x, trigger] = JSON.parse(document.body.dataset.gamepad ?? '["off",0,0]')
        const pad = (index: number) => ({
          index,
          connected: true,
          id: 'Pad' + index,
          mapping: 'standard',
          buttons: Array.from({ length: 17 }, (_, key) => ({
            pressed: index === 0 ? key === 1 && trigger > 0 : key === 7 && trigger > 0,
            value: key === 7 && index === 1 ? trigger : 0
          })),
          axes: [index === 1 ? x : 0, 0]
        })
        return state === 'off' ? [pad(0)] : [pad(0), pad(1)]
      }
    })
    s.select([steps[0].id])
  })
  await page.getByTestId('mode-prototype').click()
  await page.getByTestId('prototype-flow').filter({ hasText: 'Controller demo' }).click()
  await page.getByTestId('prototype-play').click()
  const player = page.getByTestId('prototype-player')
  const shown = (name: string) =>
    expect(player.getByRole('img', { name, exact: true })).toBeVisible()
  const pad = (state: string, x = 0, trigger = 0, event = '') =>
    page.evaluate(
      async (packet) => {
        document.body.dataset.gamepad = JSON.stringify([packet.state, packet.x, packet.trigger])
        if (packet.event) window.dispatchEvent(new Event(packet.event))
        await new Promise<void>((done) => {
          requestAnimationFrame(() => requestAnimationFrame(() => done()))
        })
      },
      { state, x, trigger, event }
    )
  await shown('Summary')
  await pad('on', 1)
  await shown('Summary')
  await pad('on')
  await pad('on', 0.85)
  await shown('Pay now')
  await pad('on', 0, 0, 'blur')
  await pad('on', 0, 1)
  await pad('on', 0, 1, 'focus')
  await pad('off')
  await pad('on', 0, 1)
  await shown('Pay now')
  await pad('on')
  await pad('on', 0, 0.8)
  await shown('Paid')
  await pad('on', 0, 0.4)
  await pad('on', 0, 1)
  await shown('Paid')
})
test('F066 · a pen artist cancels an interrupted stroke, saves a pressure brush and reuses it after reopening the actual download', async () => {
  const { page } = editor
  await id('mode-design').click()
  const canvas = id('canvas-element').first()
  await canvas.click({ position: { x: 100, y: 120 } })
  await page.keyboard.press('Shift+KeyP')
  await page.getByLabel('Pressure nib').check()
  await page.getByLabel('Pressure exponent').press('End')
  await page.getByLabel('Custom profile').check()
  await id('pen-tip').getByRole('slider').last().press('Home')
  const draw = async (cancel: boolean) =>
    canvas.evaluate((element, interrupt) => {
      const b = element.getBoundingClientRect()
      const point = (type: string, x: number, pressure: number) =>
        new PointerEvent(type, {
          pointerType: 'pen',
          pointerId: 13,
          clientX: b.left + x,
          clientY: b.top + 160,
          pressure,
          bubbles: true,
          cancelable: true,
          button: 0,
          buttons: type === 'pointerup' ? 0 : 1
        })
      element.dispatchEvent(point('pointerdown', 120, 0.12))
      const move = point('pointermove', 210, 1)
      Object.defineProperty(move, 'getCoalescedEvents', {
        value: () => [
          point('pointermove', 150, 0.45),
          point('pointermove', 180, 0.7),
          point('pointermove', 210, 1)
        ]
      })
      element.dispatchEvent(move)
      if (interrupt) element.dispatchEvent(point('lostpointercapture', 210, 0))
      else {
        element.dispatchEvent(
          new PointerEvent('pointerup', { pointerType: 'mouse', pointerId: 2, bubbles: true })
        )
        element.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
        element.dispatchEvent(point('pointermove', 240, 0.8))
      }
      element.dispatchEvent(point('pointerup', 240, 0))
    }, cancel)
  const strokes = () =>
    page.evaluate(() => {
      const s = window.openPencil?.getStore?.()
      if (!s) throw new Error('Missing editor')
      return Array.from(s.graph.getAllNodes())
        .filter((n) => n.type === 'VECTOR' && s.readPencilNib(n))
        .map((n) => ({
          name: n.name,
          tip: s.readPencilNib(n),
          points: n.vectorNetwork?.vertices.map((p) => [p.x, p.y]) ?? []
        }))
    })
  await draw(true)
  expect(await strokes()).toHaveLength(0)
  await draw(false)
  const [first] = await strokes()
  expect(first.points).toHaveLength(10)
  expect(first.tip?.response).toBe(3)
  expect(first.tip?.profile?.[7]).toBe(0.1)
  await page.keyboard.press('Escape')
  const approve = (d: Dialog) => d.accept(d.type() === 'prompt' ? 'Nib.fig' : undefined)
  page.on('dialog', approve)
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.keyboard.press('ControlOrMeta+Shift+s')
  ])
  page.off('dialog', approve)
  const original = await page.evaluateHandle(() => window.openPencil?.getStore?.()?.graph)
  await drop(await readFile(await file.path()), 'Nib-reopened.fig')
  await page.waitForFunction(
    (old) => !!window.openPencil?.getStore?.()?.graph && window.openPencil.getStore().graph !== old,
    original
  )
  await original.dispose()
  await id('layers-item').filter({ hasText: first.name }).first().click()
  await page.getByText('Use nib from stroke', { exact: true }).click()
  await expect(page.getByLabel('Pressure exponent')).toHaveValue('3')
  await draw(false)
  const repeated = await strokes()
  expect(repeated).toHaveLength(2)
  for (const item of repeated) {
    expect(item.tip).toEqual(first.tip)
    expect(item.points).toHaveLength(10)
    const relative = (points: number[][]) => points.map(([, y]) => y - points[0][1])
    const widths = relative(item.points)
    for (const [i, value] of relative(first.points).entries())
      expect(widths[i]).toBeCloseTo(value, 2)
  }
  await page.keyboard.press('ControlOrMeta+z')
  expect(await strokes()).toHaveLength(1)
})
