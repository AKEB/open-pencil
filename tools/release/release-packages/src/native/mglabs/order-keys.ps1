param([int]$EditorId)
$ErrorActionPreference = 'Stop'
$editor = Get-Process -Id $EditorId
Write-Host "Native test window: $($editor.MainWindowTitle)"
if ($editor.ProcessName -ne 'OpenPencilMGLabs' -or !$editor.Responding) {
  throw 'The editor is not responding'
}
$keys = New-Object -ComObject WScript.Shell
if (!$keys.AppActivate($EditorId)) { throw 'Missing application window' }
Start-Sleep -Milliseconds 500
$keys.SendKeys('^a')
Start-Sleep -Milliseconds 300
$keys.SendKeys('^d')
Start-Sleep 1
$keys.SendKeys('^s')
