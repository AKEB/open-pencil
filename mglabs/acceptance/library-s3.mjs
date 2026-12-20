import assert from 'node:assert/strict'
// Run only with the disposable store created by library-s3.sh.
import { generateKeyPairSync } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'

import { CreateBucketCommand, S3Client } from '@aws-sdk/client-s3'

import { parseFigFile, exportFigFile } from '@open-pencil/core/io/formats/fig'
import { materializeLibraryAsset } from '@open-pencil/core/library'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph } from '@open-pencil/scene-graph'
import { recordInstanceOverride } from '@open-pencil/scene-graph/instances'

import { createEditorStore } from '@/app/editor/session'
import {
  getObject,
  getObjectValue,
  listObjects,
  putObject
} from '@/app/integrations/storage/s3/client'
import { LocalLibraryCatalog } from '@/app/libraries/catalog/local'
import { RoutedLibraryCatalog } from '@/app/libraries/catalog/routed'
import { StorageLibraryCatalog } from '@/app/libraries/catalog/storage'
import { LibraryService } from '@/app/libraries/service'

import { candidate, approve, promote } from '../promote.mjs'

const [phase, file, endpoint] = process.argv.slice(2)
assert.match(endpoint, /^http:\/\/127\.0\.0\.1:\d+$/)
const bucket = 'catalogue'
const credentials = {
  accessKeyId: process.env.AWS_ACCESS_KEY_ID,
  secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY
}
const config = { endpoint, bucket, region: 'us-east-1', ...credentials }
const catalog = new StorageLibraryCatalog({
  getObject: (key) => getObject(config, key),
  getObjectValue: (key) => getObjectValue(config, key),
  putObject: (key, bytes, mime, options) => putObject(config, key, bytes, mime, undefined, options),
  listObjects: (prefix) => listObjects(config, prefix)
})
await initCodec()
const libraryId = 'shop'
function library(width) {
  const graph = new SceneGraph()
  for (const key of ['pay', 'cancel']) {
    const component = graph.createNode('COMPONENT', graph.getPages()[0].id, {
      name: key,
      componentKey: key,
      width
    })
    graph.createNode('TEXT', component.id, { name: 'Label', text: key })
  }
  return graph
}
if (phase === 'publish') {
  const s3 = new S3Client({ endpoint, credentials, region: config.region, forcePathStyle: true })
  await s3.send(new CreateBucketCommand({ Bucket: bucket }))
  await s3.send(new CreateBucketCommand({ Bucket: 'approved' }))
  s3.destroy()
  await catalog.publishRevision({ libraryId, name: 'Store', graph: library(80) })
} else if (phase === 'place') {
  const revision = await catalog.getRevision(libraryId)
  const graph = new SceneGraph()
  for (const asset of ['pay', 'cancel']) {
    const { componentId } = materializeLibraryAsset(graph, revision, asset)
    const instance = graph.createInstance(componentId, graph.getPages()[0].id)
    const label = graph.getChildren(instance.id)[0]
    graph.updateNode(label.id, { text: asset === 'pay' ? 'Купить за 600 ₽' : 'Назад' })
    recordInstanceOverride(graph, label.id, ['text'])
  }
  await writeFile(file, await exportFigFile(graph))
} else if (phase === 'revise') {
  const [{ latestRevisionId }] = await catalog.listLibraries()
  await catalog.publishRevision({
    libraryId,
    name: 'Store',
    graph: library(164),
    previousRevisionId: latestRevisionId
  })
} else if (phase === 'approve') {
  const { manifest } = await catalog.getRevision(libraryId)
  const { release } = await candidate(config, 'approved', libraryId, manifest.revisionId)
  const reviewer = generateKeyPairSync('ed25519')
  const signed = approve(release, reviewer.privateKey)
  const publish = (record) => promote(config, 'approved', record, reviewer.publicKey)
  await assert.rejects(publish({ release }))
  await assert.rejects(
    publish(approve(release, generateKeyPairSync('ed25519').privateKey)),
    /denied/
  )
  await assert.rejects(publish({ ...signed, release: { ...release, library: 'second' } }), /denied/)
  await publish(signed)
  await assert.rejects(publish(signed), /Stale/)
  await writeFile(file + '.approved', manifest.revisionId)
  const draft = await catalog.publishRevision({
    libraryId,
    name: 'Draft',
    graph: library(999),
    previousRevisionId: manifest.revisionId
  })
  await writeFile(file + '.draft', draft.manifest.revisionId)
} else if (phase === 'readers' || phase === 'retired') {
  for (const team of ['blue', 'red']) {
    const reader = {
      ...config,
      bucket: 'approved',
      accessKeyId: team,
      secretAccessKey: team + credentials.secretAccessKey
    }
    const remote = new StorageLibraryCatalog({
      getObject: (key) => getObject(reader, key),
      listObjects: (prefix) => listObjects(reader, prefix)
    })
    const routed = new RoutedLibraryCatalog(new LocalLibraryCatalog('pilot-' + team))
    const service = new LibraryService(routed)
    const editor = createEditorStore(new SceneGraph())
    const revision = await readFile(file + '.approved', 'utf8')
    const draft = await readFile(file + '.draft', 'utf8')
    service.useStorageCatalog(remote)
    const insert = () => service.materialize(editor, libraryId, revision, 'pay')
    if (phase === 'retired' && team === 'red') {
      await assert.rejects(insert, /403|denied|access key|forbidden/i)
      assert.equal([...editor.graph.getAllNodes()].filter((n) => n.type === 'COMPONENT').length, 0)
    } else {
      const { componentId } = await insert()
      assert.equal(editor.graph.getNode(componentId).width, 164)
      await assert.rejects(remote.getRevision(libraryId, draft))
      await assert.rejects(service.materialize(editor, libraryId, draft, 'pay'))
      await assert.rejects(
        getObject({ ...reader, bucket: 'catalogue' }, 'open-pencil/libraries/shop/manifest.json')
      )
      await assert.rejects(
        putObject(
          reader,
          'open-pencil/libraries/shop/revisions/' + draft + '.json',
          '{}',
          'application/json'
        )
      )
    }
  }
} else {
  const data = await readFile(file)
  const graph = await parseFigFile(Uint8Array.from(data).buffer)
  const editor = createEditorStore(graph)
  const service = new LibraryService(catalog)
  await service.refresh(editor)
  const groups = await service.getUpdateGroups(editor)
  const pending = groups.map((g) => g.assetKey).sort()
  if (phase === 'accept') {
    assert.deepEqual(pending, ['cancel', 'pay'])
    await service.applyUpdateGroups(
      editor,
      groups.filter((g) => g.assetKey === 'pay')
    )
    await writeFile(file, await exportFigFile(graph))
  } else {
    assert.equal(phase, 'verify')
    assert.deepEqual(pending, ['cancel'])
    const instances = [...graph.getAllNodes()].filter((n) => n.type === 'INSTANCE')
    assert.equal(instances.length, 2)
    const output = Object.fromEntries(
      instances.map((i) => [graph.getChildren(i.id)[0].text, i.width])
    )
    assert.deepEqual(output, { 'Купить за 600 ₽': 164, Назад: 80 })
  }
}
process.stdout.write(phase + ' OK\n')
