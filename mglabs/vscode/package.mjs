// Package only the bundled extension and its metadata. Never include handoff samples.
import { readFile, writeFile } from 'node:fs/promises'

import { zipSync, strToU8 } from 'fflate'
const read = (path) => readFile(new URL(path, import.meta.url))
const json = await read('./package.json')
const { version, name, publisher, displayName, engines } = JSON.parse(json.toString())
const manifest = `<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">
<Metadata>
<Identity Language="en-US" Id="${name}" Version="${version}" Publisher="${publisher}"/>
<DisplayName>${displayName}</DisplayName><Description>Review offline layout snapshots and insert CSS declarations.</Description>
<Categories>Other</Categories>
<Properties><Property Id="Microsoft.VisualStudio.Code.Engine" Value="${engines.vscode}"/>
<Property Id="Microsoft.VisualStudio.Code.ExtensionKind" Value="workspace"/></Properties>
</Metadata>
<Installation><InstallationTarget Id="Microsoft.VisualStudio.Code"/></Installation>
<Dependencies/>
<Assets><Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true" /></Assets>
</PackageManifest>`
const types = `<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="json" ContentType="application/json"/>
<Default Extension="cjs" ContentType="application/javascript"/>
<Default Extension="vsixmanifest" ContentType="text/xml"/></Types>`
const archive = zipSync({
  'extension/package.json': json,
  'extension/dist/extension.cjs': await read('./dist/extension.cjs'),
  'extension.vsixmanifest': strToU8(manifest),
  '[Content_Types].xml': strToU8(types)
})
await writeFile(new URL('./dist/' + name + '-' + version + '.vsix', import.meta.url), archive)
