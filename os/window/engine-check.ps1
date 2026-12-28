# Starts the programs of a packed engine with nothing but Windows itself to find their libraries in (engine.sh).
# When one does not start, it names the libraries of the folder that Windows can't load, which says what is missing.
param([Parameter(Mandatory)][string]$Engine)
$ErrorActionPreference = 'Stop'
$env:PATH = "$env:SystemRoot\System32;$env:SystemRoot"
Set-Location $Engine
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class Loader
{
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] public static extern IntPtr LoadLibrary(string name);
    [DllImport("kernel32.dll")] public static extern uint SetErrorMode(uint mode);
}
'@
# Without this, Windows shows a box for a missing library and waits for somebody to press OK. What is started here keeps it.
[void][Loader]::SetErrorMode(0x8003)
$failed = $false
foreach ($program in 'qemu-system-x86_64.exe', 'qemu-img.exe') {
  & ".\$program" --version
  if ($LASTEXITCODE -ne 0) {
    Write-Host ("{0} does not start by itself: {1:x}" -f $program, $LASTEXITCODE)
    $failed = $true
  }
}
if ($failed) {
  foreach ($library in Get-ChildItem -Filter *.dll) {
    if ([Loader]::LoadLibrary($library.FullName) -eq [IntPtr]::Zero) {
      Write-Host "does not load: $($library.Name), error $([Runtime.InteropServices.Marshal]::GetLastWin32Error())"
    }
  }
  exit 1
}
