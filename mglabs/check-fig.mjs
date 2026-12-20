import { globSync } from 'node:fs'

// Use the project's own heavy-file inventory. Include all cases in each file exactly once.
import { isHeavyUnitTest } from '../tools/dev/unit-tests/src/shards.ts'
const files = ['packages/core/tests/io/formats/fig', 'packages/fig/tests/document'].flatMap(
  (dir) => {
    const names = globSync(dir + '/**/*.test.ts').sort()
    if (!names.length) throw new Error('No .fig tests in ' + dir)
    return names
  }
)
const batches = [
  files.filter((path) => !isHeavyUnitTest(path)),
  ...files.filter(isHeavyUnitTest).map((path) => [path])
]
let passed = 0
for (const batch of batches) {
  const child = Bun.spawn(
    [process.execPath, 'test', '--timeout=180000', ...batch.map((f) => './' + f)],
    {
      env: { ...process.env, BUN_HEAVY_TESTS: 'true', NO_COLOR: '1' },
      stderr: 'pipe',
      stdout: 'inherit'
    }
  )
  const output = await new Response(child.stderr).text()
  process.stderr.write(output)
  const count = Number(output.match(/^\s*(\d+) pass\s*$/m)?.[1])
  if ((await child.exited) !== 0 || !count || /^\s*[1-9]\d* skip/m.test(output))
    throw new Error('Incomplete .fig batch: ' + batch[0])
  passed += count
}
process.stdout.write(
  String(JSON.stringify({ files: files.length, passed, batches: batches.length })) + '\n'
)
