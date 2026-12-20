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
function Get-ArmHash([string]$file) {
  $item = Get-Item -LiteralPath $file
  $digest = (Get-FileHash -LiteralPath $item.FullName -Algorithm SHA256).Hash
  $pe = [IO.BinaryReader]::new($item.OpenRead())
  try {
    $pe.BaseStream.Position = 60
    $pe.BaseStream.Position = $pe.ReadUInt32()
    if ($pe.ReadUInt32() -ne 0x4550) { throw 'Invalid PE signature' }
    $arch = $pe.ReadUInt16()
    Write-Host "$file length=$($item.Length) arch=$arch sha256=$digest"
    if ($arch -ne 0xaa64) { throw 'Expected native ARM64' }
  } finally { $pe.Dispose() }
  return $digest
}
$build = Join-Path $PWD "target/$($env:TARGET)/release/OpenPencilMGLabs.exe"
$builtHash = Get-ArmHash $build
$installedHash = Get-ArmHash $executable
if ($installedHash -ne $builtHash) {
  # Compare with the actual NSIS payload, independently of the Cargo output.
  $extract = Join-Path $env:RUNNER_TEMP 'Unpacked'
  7z e $setup[0].FullName "-o$extract" -r OpenPencilMGLabs.exe -y
  if ($LASTEXITCODE) { throw 'Cannot read the installer payload' }
  $payload = Get-ArmHash (Join-Path $extract 'OpenPencilMGLabs.exe')
  if ($installedHash -ne $payload) { throw 'Installed application differs from the NSIS payload' }
  Write-Warning 'NSIS and installed hashes match, Cargo output differs. Inspect before publication.'
}
$env:INSTALLED_APP = $executable
node ./tools/release/release-packages/src/native/mglabs/smoke-windows.mjs
exit $LASTEXITCODE
