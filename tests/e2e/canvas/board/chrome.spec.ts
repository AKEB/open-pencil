import { expect, test, useEditorSetupWithClear } from '#tests/e2e/fixtures'
import { boardDriver } from '#tests/helpers/canvas/board-driver'
import { layerDriver } from '#tests/helpers/canvas/layers'
import { stickyDriver } from '#tests/helpers/canvas/sticky-driver'
import { openAppMenu } from '#tests/helpers/menu'

const editor = useEditorSetupWithClear()
const board = boardDriver(() => editor.page)
const layers = layerDriver(() => editor.page)
const sticky = stickyDriver(() => editor.page)

test.beforeEach(async () => {
  await editor.page.keyboard.press('Escape')
  await board.open()
  // Hiding the layers panel recentres the canvas by its width. Set the test origin after that resize.
  await expect(editor.page.getByTestId('editor-show-ui')).toBeVisible()
  await editor.canvas.waitForRender()
  await sticky.showOrigin()
})

test.afterEach(() => board.close())

const toolbar = () => editor.page.getByTestId('selection-toolbar')
/** The toolbar menu that is open, not one still closing. */
const openMenu = () => editor.page.locator('[data-menu][data-state=open]')

async function lastNote() {
  const note = (await sticky.notes()).at(-1)
  if (!note) throw new Error('Missing sticky note')
  return note
}

async function boardPoint(x: number, y: number) {
  await editor.canvas.waitForRender()
  return editor.page.evaluate(
    ({ x, y }) => {
      const state = window.openPencil?.getStore?.()?.state
      if (!state) throw new Error('Board was closed')
      return { x: x * state.zoom + state.panX, y: y * state.zoom + state.panY }
    },
    { x, y }
  )
}
async function selectNoteAt(x: number, y: number) {
  const point = await boardPoint(x, y)
  await editor.canvas.click(point.x, point.y)
  await editor.canvas.waitForRender()
}

// FigJam has no rulers, so a board offers none to turn on, in the View menu or the zoom menu.
test('a board offers no rulers', async () => {
  await editor.page.getByTestId('editor-show-ui').click()
  const view = await openAppMenu(editor.page, 'View')
  await expect(view.getByRole('menuitemcheckbox', { name: 'Comments' })).toBeVisible()
  await expect(view.getByRole('menuitemcheckbox', { name: 'Rulers' })).toHaveCount(0)
  await editor.page.keyboard.press('Escape')
  await editor.page.getByTestId('zoom-dropdown-trigger').click()
  await expect(editor.page.getByRole('menuitem', { name: /Zoom to fit/ })).toBeVisible()
  await expect(editor.page.getByRole('menuitem', { name: /^Rulers\b/ })).toHaveCount(0)
  await editor.page.keyboard.press('Escape')
})

test('a board opens on the canvas and its tools, with the panels one click away', async () => {
  await expect(editor.page.getByTestId('editor-show-ui')).toBeVisible()
  await expect(editor.page.getByTestId('toolbar')).toBeVisible()
  await expect(editor.page.getByRole('region', { name: 'Sticky note' })).toHaveCount(0)
})

// Live-checked in FigJam: its toolbar has no context menu, and a board's tools are fixed.
test("a board's toolbar offers no customizing", async () => {
  await editor.page.getByTestId('toolbar').click({ button: 'right' })
  await expect(editor.page.getByRole('menu')).toHaveCount(0)
})

test("a selected note offers FigJam's choices over the canvas", async () => {
  await sticky.add([{ x: 300, y: 200, text: 'Toolbar', author: 'Ada' }])
  await selectNoteAt(320, 220)

  await toolbar().locator('[data-property=toolbar-color]').click()
  await openMenu().getByRole('radio', { name: 'Yellow', exact: true }).click()
  await expect.poll(async () => (await lastNote()).fill).toBe('#ffe299')
})

// Measured in FigJam: text takes a palette colour as is, a section a pale tint of it.
test('text and sections take their colour from the toolbar', async () => {
  await board.addSelected('TEXT', 300, 200, 200, 40)
  await toolbar().locator('[data-property=toolbar-color]').click()
  await openMenu().getByRole('radio', { name: 'Red', exact: true }).click()
  await expect.poll(board.selectedFill).toEqual([242, 72, 34])

  await board.addSelected('SECTION', 300, 300, 400, 300)
  await expect(toolbar()).toHaveAttribute('data-kind', 'section')
  await toolbar().locator('[data-property=toolbar-color]').click()
  await openMenu().getByRole('radio', { name: 'Red', exact: true }).click()
  await expect.poll(board.selectedFill).toEqual([255, 226, 224])
})

// Measured in FigJam: a pick closes its menu, but a line colour leaves the line menu open.
test('a toolbar menu closes on a pick, and the line menu stays for its colours', async () => {
  await board.addSelected('SECTION', 300, 200, 400, 300)
  await toolbar().locator('[data-property=toolbar-color]').click()
  await openMenu().getByRole('radio', { name: 'Blue', exact: true }).click()
  await expect(openMenu()).toHaveCount(0)

  await toolbar().locator('[data-property=toolbar-line-style]').click()
  await openMenu().getByRole('radio', { name: 'Red', exact: true }).click()
  await expect(openMenu()).toHaveCount(1)
  await openMenu().getByRole('menuitemradio', { name: 'Dashed' }).click()
  await expect(openMenu()).toHaveCount(0)
})

test('several layers wrap into a new section from the toolbar', async () => {
  await sticky.add([
    { x: 300, y: 200, text: 'One', author: 'Ada' },
    { x: 600, y: 200, text: 'Two', author: 'Ada' }
  ])
  await board.selectAll()
  await toolbar().locator('[data-property=toolbar-wrap-section]').click()
  await expect.poll(layers.types).toEqual(['SECTION'])
})

test('the controls step aside while a note is dragged', async () => {
  await sticky.add([{ x: 300, y: 200, text: 'Drag', author: 'Ada' }])
  await selectNoteAt(320, 220)
  await expect(toolbar()).toBeVisible()

  const box = await editor.canvas.canvas.boundingBox()
  if (!box) throw new Error('Missing canvas')
  const note = await lastNote()
  const start = await boardPoint(320, 220)
  const end = await boardPoint(400, 260)
  await editor.page.mouse.move(box.x + start.x, box.y + start.y)
  await editor.page.mouse.down()
  await editor.page.mouse.move(box.x + end.x, box.y + end.y, { steps: 4 })
  await expect(toolbar()).toHaveCount(0)
  await editor.page.mouse.up()
  await expect(toolbar()).toBeVisible()
  const moved = await lastNote()
  expect(moved.id).toBe(note.id)
  // A board snaps the resulting top-left corner to its 16-unit grid.
  expect(moved.x).toBe(Math.round((note.x + 80) / 16) * 16)
  expect(moved.y).toBe(Math.round((note.y + 40) / 16) * 16)
})

test('with the panels open, the note is edited from them instead', async () => {
  await sticky.add([{ x: 300, y: 200, text: 'Panels', author: 'Ada' }])
  await board.showPanels()
  // The canvas made room for the panels, which moved the view.
  await sticky.showOrigin()
  await selectNoteAt(320, 220)

  await expect(editor.page.getByRole('region', { name: 'Sticky note' })).toBeVisible()
  await expect(toolbar()).toHaveCount(0)
})

test('the AI chat floats over the canvas alone', async () => {
  await editor.page.getByTestId('editor-toggle-chat').click()
  await expect(editor.page.getByTestId('floating-chat')).toBeVisible()
  await editor.page.getByTestId('floating-chat-close').click()
  await expect(editor.page.getByTestId('floating-chat')).toHaveCount(0)
})

test('a team saves a custom colour, applies it to a different sticky and adds a code sample', async ({
  browserName
}) => {
  const { page } = editor
  if (browserName === 'chromium')
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], {
      origin: new URL(page.url()).origin
    })
  await sticky.add([
    { x: 300, y: 200, text: 'Owner' },
    { x: 650, y: 200, text: 'Reviewer' }
  ])
  await selectNoteAt(320, 220)
  const tools = toolbar().getByRole('button', { name: 'Board tools' })
  await expect(toolbar()).toHaveAttribute('data-kind', 'sticky')
  await expect(tools).toBeVisible()
  await tools.click()
  await openMenu().getByLabel('New colour').fill('#aabbee')
  await openMenu().getByRole('button', { name: 'Save colour' }).click()
  const imported = openMenu().getByLabel('Colours from another board')
  const add = openMenu().getByRole('button', { name: 'Add colours' })
  await imported.fill('#112233, broken')
  await add.click()
  await expect(openMenu().getByRole('alert')).toBeVisible()
  await expect(openMenu().getByRole('button', { name: 'Apply #112233' })).toHaveCount(0)
  await imported.fill('#AABBEE, #112233 #112233')
  await add.click()
  await expect(openMenu().getByRole('button', { name: 'Apply #112233' })).toHaveCount(1)
  await expect(imported).toHaveValue('')
  await page.bringToFront()
  await openMenu().getByRole('button', { name: 'Copy colours' }).click()
  await expect(openMenu().getByRole('button', { name: 'Colours copied' })).toBeVisible()
  await imported.press('ControlOrMeta+v')
  await expect(imported).toHaveValue('#aabbee, #112233')
  await page.keyboard.press('Escape')
  await selectNoteAt(680, 220)
  await tools.click()
  await openMenu().getByRole('button', { name: 'Apply #aabbee' }).click()
  await expect.poll(async () => (await lastNote()).fill).toBe('#aabbee')
  await tools.click()
  const sample = 'def price():\n\treturn "</script>"  '
  await openMenu().getByLabel('Source code').fill(sample)
  await openMenu().getByRole('button', { name: 'Insert code' }).click()
  await expect
    .poll(() =>
      page.evaluate(() => {
        const s = window.openPencil?.getStore?.()
        return s?.graph.getChildren(s.state.currentPageId).find((n) => n.type === 'TEXT')?.text
      })
    )
    .toBe(sample)
  await tools.click()
  await expect(openMenu().getByLabel('Source code')).toHaveValue(sample)
  await openMenu().getByLabel('Language').selectOption('Python')
  await openMenu().getByRole('button', { name: 'Update code' }).click()
  await tools.click()
  await expect(openMenu().getByLabel('Language')).toHaveValue('Python')
  await page.bringToFront()
  await openMenu().getByRole('button', { name: 'Copy code' }).click()
  await expect(openMenu().getByRole('button', { name: 'Copied' })).toBeVisible()
  await openMenu().getByLabel('Source code').fill('')
  await openMenu().getByLabel('Source code').press('ControlOrMeta+v')
  await expect(openMenu().getByLabel('Source code')).toHaveValue(sample)
})

test('the workshop owner previews quoted orders, corrects a malformed import and sorts whole rows before placing', async () => {
  const page = editor.page
  await sticky.add([{ x: 300, y: 200, text: 'Order', author: 'Owner' }])
  await selectNoteAt(320, 220)
  await toolbar().getByRole('button', { name: 'Board tools' }).click()
  await openMenu().getByText('Import table', { exact: true }).click()
  const input = openMenu().getByLabel('CSV or TSV')
  const place = openMenu().getByRole('button', { name: 'Insert table' })
  await input.fill('Name,Units\n"unclosed,3')
  await expect(place).toBeDisabled()
  await input.fill('Name,Units\n"Tea, cold",10\nCoffee,2')
  await openMenu().getByRole('button', { name: 'Units' }).click()
  const rows = openMenu().getByRole('row')
  await expect(rows).toHaveCount(3)
  await expect(rows.nth(1)).toContainText('Coffee')
  await expect(rows.nth(2)).toContainText('Tea, cold')
  await place.click()
  await expect
    .poll(() =>
      page.evaluate(() => {
        const store = window.openPencil?.getStore?.()
        if (!store) return []
        const graph = store.graph
        const table = Array.from(graph.getAllNodes()).find((n) => n.name === 'Table')
        return table
          ? graph.getChildren(table.id).map((row) => graph.getChildren(row.id).map((n) => n.text))
          : []
      })
    )
    .toEqual([
      ['Name', 'Units'],
      ['Coffee', '2'],
      ['Tea, cold', '10']
    ])
})
