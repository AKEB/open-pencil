import { test, expect } from 'bun:test'

import { mergeSections, combineSections } from '@/app/editor/handoff/merge-sections'

test('design and support edit different parts, dispute the same deadline and keep both independent edits', () => {
  const base = '# Address\nCity\n# Date\nMonday\n# Price\n100'
  const mine = base.replace('City', 'City and state').replace('Monday', 'Tuesday')
  const remote = base.replace('100', '120').replace('Monday', 'Wednesday')
  const merge = mergeSections(base, mine, remote)
  expect(merge.filter((s) => s.conflict).map((s) => s.heading)).toEqual(['# Date'])
  expect(() => combineSections(merge)).toThrow()
  merge[1].choice = 'remote'
  expect(combineSections(merge)).toBe('# Address\nCity and state\n# Date\nWednesday\n# Price\n120')
  merge[1].choice = 'local'
  expect(combineSections(merge)).toContain('Tuesday')
})
test('renamed or repeated headings cannot silently replace another section, and a clean copy follows the remote', () => {
  const base = '# A\nOne\n# A\nTwo'
  const local = base + '!'
  const remote = base.replace('One', 'New')
  expect(() => combineSections(mergeSections(base, local, remote))).toThrow()
  expect(combineSections(mergeSections(base, base, remote))).toBe(remote)
  expect(() => combineSections(mergeSections('# A\n1', '# B\n1', '# A\n2'))).toThrow()
})
