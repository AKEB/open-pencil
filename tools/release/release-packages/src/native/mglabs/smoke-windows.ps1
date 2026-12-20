$ErrorActionPreference = 'Stop'
$doc = Join-Path $env:RUNNER_TEMP offers.fig
Copy-Item tests/fixtures/handoff/offers.fig $doc
$keys = New-Object -ComObject WScript.Shell
foreach ($pass in 1,2) {
  $before = (Get-Item $doc).LastWriteTimeUtc
  $app = Start-Process "target/$env:TARGET/release/OpenPencilMGLabs.exe" -ArgumentList ('"' + $doc + '"') -PassThru
  try {
    Start-Sleep 15
    if (!$keys.AppActivate($app.Id)) { throw 'Missing application window' }
    $keys.SendKeys('^a^d')
    Start-Sleep 1
    $keys.SendKeys('^s')
    Start-Sleep 6
    if ((Get-Item $doc).LastWriteTimeUtc -eq $before) { throw 'No save' }
    $zip = [IO.Compression.ZipFile]::OpenRead($doc)
    try { if (!$zip.GetEntry('canvas.fig')) { throw 'Missing canvas' } } finally { $zip.Dispose() }
  } finally { if (!$app.HasExited) { $app.Kill(); $app.WaitForExit() } }
  Copy-Item $doc (Join-Path $env:RUNNER_TEMP "pass-$pass.fig")
}
