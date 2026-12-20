$ErrorActionPreference = 'Stop'
$doc = Join-Path $env:RUNNER_TEMP offers.fig
Copy-Item tests/fixtures/handoff/offers.fig $doc
foreach ($pass in 1,2) {
  $before = (Get-Item $doc).LastWriteTimeUtc
  $app = Start-Process "target/$env:TARGET/release/OpenPencilMGLabs.exe" -ArgumentList ('"' + $doc + '"') -PassThru
  try {
    Start-Sleep 15
    & "$PSScriptRoot/order-keys.ps1" $app.Id
    Start-Sleep 6
    if ((Get-Item $doc).LastWriteTimeUtc -eq $before) { throw 'No save' }
    $zip = [IO.Compression.ZipFile]::OpenRead($doc)
    try { if (!$zip.GetEntry('canvas.fig')) { throw 'Missing canvas' } } finally { $zip.Dispose() }
  } finally { if (!$app.HasExited) { $app.Kill(); $app.WaitForExit() } }
  Copy-Item $doc (Join-Path $env:RUNNER_TEMP "pass-$pass.fig")
}
