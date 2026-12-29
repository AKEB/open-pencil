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
$setup = @(Get-ChildItem installers -File -Filter "*_windows-$($env:EXPECTED_ARCH).exe")
if ($setup.Count -ne 1) { throw 'Expected one Windows installer' }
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
function Get-AppHash([string]$file) {
  $item = Get-Item -LiteralPath $file
  $digest = (Get-FileHash -LiteralPath $item.FullName -Algorithm SHA256).Hash
  $pe = [IO.BinaryReader]::new($item.OpenRead())
  try {
    $pe.BaseStream.Position = 60
    $pe.BaseStream.Position = $pe.ReadUInt32()
    if ($pe.ReadUInt32() -ne 0x4550) { throw 'Invalid PE signature' }
    $arch = $pe.ReadUInt16()
    Write-Host "$file length=$($item.Length) arch=$arch sha256=$digest"
    $expectedMachine = switch ($env:EXPECTED_ARCH) {
      'arm64' { 0xaa64 }
      'x64' { 0x8664 }
      default { throw 'Unknown Windows architecture' }
    }
    if ($arch -ne $expectedMachine) { throw 'Unexpected Windows architecture' }
  } finally { $pe.Dispose() }
  return $digest
}
$build = Join-Path $PWD "target/$($env:TARGET)/release/OpenPencilMGLabs.exe"
$builtHash = Get-AppHash $build
$installedHash = Get-AppHash $executable
$sidecar = Join-Path (Split-Path -Parent $executable) 'openpencil-mglabs-mcp.exe'
node tools/release/release-packages/src/native/mglabs/mcp-smoke.mjs $sidecar
if ($LASTEXITCODE -ne 0) { throw "Installed MCP failed its smoke test" }
# Tauri marks the bundle kind during NSIS packaging. Only this three-byte
# substitution is allowed. Check the SHA-256 of every other byte as built.
if ($installedHash -ne $builtHash) {
  $bytes = [IO.File]::ReadAllBytes($build)
  $marker = '__TAURI_BUNDLE_TYPE_VAR_UNK'
  $ascii = [Text.Encoding]::ASCII.GetString($bytes)
  $index = $ascii.IndexOf($marker, [StringComparison]::Ordinal)
  if ($index -lt 0 -or $index -ne $ascii.LastIndexOf($marker, [StringComparison]::Ordinal)) {
    throw 'Expected one Tauri bundle marker'
  }
  [Text.Encoding]::ASCII.GetBytes('NSS').CopyTo($bytes, $index + $marker.Length - 3)
  $expected = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes))
  if ($expected -ne $installedHash) { throw 'Unexpected changes during NSIS packaging' }
  Write-Host 'Confirmed exact NSIS bundle marker substitution'
}
& "$PSScriptRoot/order-menu.ps1"
