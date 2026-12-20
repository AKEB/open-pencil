import assert from 'node:assert/strict'

import { createEditor } from '@open-pencil/core'
import { parseFigFile, exportFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'

import { timeline } from '@/app/editor/handoff/timeline'
import { timingPayload, readTiming, applyTiming } from '@/app/editor/handoff/timing'
import {
  writeWorkshopTemplate,
  readWorkshopTemplate,
  workshopFile
} from '@/app/editor/handoff/workshop'

const input = await new Response(Bun.stdin.stream()).json()
const keys = [
  { ms: 0, x: -5, y: 0, opacity: 0 },
  { ms: 300, x: 0, y: 0, opacity: 1 }
]
if (!input.board) {
  const draft = {
    title: 'Release',
    columns: [
      { title: 'Today', cards: ['Approve', 'Fix'] },
      { title: 'Next', cards: ['Deploy'] }
    ],
    links: [
      [1, 3],
      [2, 3]
    ]
  }
  const board = writeWorkshopTemplate(JSON.stringify(draft), ['#feeebb', '#cceeff'])
  const first = timingPayload('Entry', keys)
  const second = timingPayload('Entry', [keys[0], { ...keys[1], ms: 800 }])
  process.stdout.write(JSON.stringify({ board, first, second }))
} else {
  await initCodec()
  const template = readWorkshopTemplate(input.board)
  const bytes = await workshopFile(JSON.stringify(template.board), template.colors)
  const [left, right] = await Promise.all([1, 2].map(() => parseFigFile(bytes.slice().buffer)))
  const cards = (g) => g.getChildren(g.getPages()[0].id).filter((n) => n.type === 'STICKY')
  const x = cards(left)[0].x
  left.updateNode(cards(left)[0].id, { x: x + 100 })
  assert.equal(cards(right)[0].x, x)
  const saved = await parseFigFile((await exportFigFile(left)).slice().buffer)
  assert.equal(cards(saved)[0].x, x + 100)
  const projects = [input.one, input.two].map((raw) => {
    const editor = createEditor()
    const n = editor.graph.createNode('FRAME', editor.state.currentPageId, { name: 'Item' })
    const track = () => timeline(editor.graph.getNode(n.id))
    applyTiming(editor, n.id, keys, readTiming(raw), false)
    return { editor, n, track }
  })
  const durations = () => projects.map((p) => p.track()[1].ms)
  assert.deepEqual(durations(), [300, 300])
  const mobile = projects[0]
  applyTiming(mobile.editor, mobile.n.id, mobile.track(), readTiming(input.newer), true)
  assert.deepEqual(durations(), [800, 300])
  mobile.editor.undoAction()
  process.stdout.write(JSON.stringify({ durations: durations(), cards: cards(saved).length }))
}
