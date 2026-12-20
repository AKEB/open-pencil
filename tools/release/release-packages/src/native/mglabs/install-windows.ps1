# Use the actual NSIS installer on a disposable runner. Running the standalone
# target binary skips WebView2 setup on a clean Windows image.
$ErrorActionPreference = 'Stop'
function Show-Runtime {
  foreach ($root in 'HKLM:\SOFTWARE\WOW6432Node','HKCU:\SOFTWARE','HKLM:\SOFTWARE') {
    $key = "$root\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
    if (Test-Path $key) { Write-Host "WebView2 $root" (Get-ItemPropertyValue $key pv) }
  }
}
Write-Host 'Before installation'
Show-Runtime
$setup = @(Get-ChildItem installers -File -Filter '*_windows-arm64.exe')
if ($setup.Count -ne 1) { throw 'Expected one ARM64 installer' }
$target = Join-Path $env:RUNNER_TEMP 'Installed'
$process = Start-Process -FilePath $setup[0].FullName -ArgumentList "/S /D=$target" -Wait -PassThru
Write-Host "NSIS exit code $($process.ExitCode)"
if ($process.ExitCode -ne 0) { throw 'Installation failed' }
Write-Host 'After installation'
Show-Runtime
$executable = Join-Path $target 'OpenPencilMGLabs.exe'
if (!(Test-Path $executable)) {
  $executable = Join-Path $env:LOCALAPPDATA 'OpenPencil MGLabs\OpenPencilMGLabs.exe'
}
if ((Get-FileHash $executable).Hash -ne (Get-FileHash "target/$env:TARGET/release/OpenPencilMGLabs.exe").Hash) {
  throw 'Installed application differs from the build'
}
$env:INSTALLED_APP = $executable
node ./tools/release/release-packages/src/native/mglabs/smoke-windows.mjs
exit $LASTEXITCODE
