# The hosted ARM desktop does not guarantee system foreground. Invoke enabled
# commands on the installed editor's own native menu, never global keyboard input.
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class OrderMenu {
    [DllImport("user32.dll")] static extern IntPtr GetMenu(IntPtr window);
    [DllImport("user32.dll")] static extern IntPtr GetSubMenu(IntPtr menu, int index);
    [DllImport("user32.dll")] static extern int GetMenuItemCount(IntPtr menu);
    [DllImport("user32.dll")] static extern uint GetMenuItemID(IntPtr menu, int index);
    [DllImport("user32.dll")] static extern uint GetMenuState(IntPtr menu, uint index, uint flags);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    static extern int GetMenuString(IntPtr menu, uint index, StringBuilder value, int size, uint flags);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    static extern bool PostMessage(IntPtr window, uint message, IntPtr wparam, IntPtr lparam);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);

    const uint ByPosition = 0x400, Disabled = 3, Command = 0x111;
    static int Find(IntPtr menu, string name) {
        if (menu == IntPtr.Zero) return -1;
        for (int i = 0; i < GetMenuItemCount(menu); ++i) {
            var sub = GetSubMenu(menu, i);
            if (sub != IntPtr.Zero) {
                int child = Find(sub, name);
                if (child >= 0) return child;
                continue;
            }
            var label = new StringBuilder(256);
            GetMenuString(menu, (uint)i, label, label.Capacity, ByPosition);
            if (label.ToString().Split('\t')[0].Replace("&", "").Trim() != name) continue;
            if ((GetMenuState(menu, (uint)i, ByPosition) & Disabled) != 0) continue;
            return (int)GetMenuItemID(menu, i);
        }
        return -1;
    }
    public static bool Invoke(IntPtr window, uint pid, string title) {
        uint owner;
        GetWindowThreadProcessId(window, out owner);
        if (owner != pid) return false;
        int id = Find(GetMenu(window), title);
        return id >= 0 && PostMessage(window, Command, (IntPtr)id, IntPtr.Zero);
    }
}
'@
$doc = Join-Path $env:RUNNER_TEMP offers.fig
Copy-Item tests/fixtures/handoff/offers.fig $doc
foreach ($pass in 1,2) {
  $before = (Get-FileHash $doc).Hash
  $app = Start-Process -FilePath $executable -ArgumentList ('"' + $doc + '"') -PassThru
  try {
    Start-Sleep -Seconds 15
    node "$PSScriptRoot/mcp-connected.mjs" $sidecar
    if ($LASTEXITCODE -ne 0) { throw "MCP did not connect to the editor" }
    foreach ($command in 'Select All','Duplicate','Save') {
      $deadline = [DateTime]::UtcNow.AddSeconds(45)
      do {
        $app.Refresh()
        if ($app.HasExited) { throw "Editor exited during $command" }
        $invoked = [OrderMenu]::Invoke($app.MainWindowHandle, $app.Id, $command)
        if ($invoked) { break }
        Start-Sleep -Milliseconds 300
      } while ([DateTime]::UtcNow -lt $deadline)
      if (!$invoked) { throw "Missing or disabled $command in $($app.MainWindowTitle)" }
      Write-Host "Order $pass - $command"
      Start-Sleep -Milliseconds 1100
    }
    $deadline = [DateTime]::UtcNow.AddSeconds(20)
    do {
      Start-Sleep -Milliseconds 300
      $after = (Get-FileHash $doc).Hash
    } while ($before -eq $after -and [DateTime]::UtcNow -lt $deadline)
    if ($before -eq $after) { throw 'The edited order was not saved' }
    $zip = [IO.Compression.ZipFile]::OpenRead($doc)
    try { if (!$zip.GetEntry('canvas.fig')) { throw 'Missing canvas' } } finally { $zip.Dispose() }
    Copy-Item $doc (Join-Path $env:RUNNER_TEMP "pass-$pass.fig")
  } finally {
    if (!$app.HasExited) { $app.Kill(); $app.WaitForExit() }
  }
}
