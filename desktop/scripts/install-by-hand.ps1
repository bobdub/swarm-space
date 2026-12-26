# Installs Swarm Browser on Windows as a person does: with other windows open,
# by pressing the installer's button. Afterwards SWARM must be the window in front.
param([Parameter(Mandatory)][string]$Installer, [string]$Pictures = '', [switch]$Away, [switch]$Plain, [switch]$Running)
$ErrorActionPreference = 'Stop'

Add-Type -Namespace Win -Name Api -MemberDefinition @'
[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr window, int how);
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
[DllImport("user32.dll")] public static extern void keybd_event(byte key, byte scan, uint flags, IntPtr extra);
'@

function Press([byte]$key) {
  [Win.Api]::keybd_event($key, 0, 0, 0)
  [Win.Api]::keybd_event($key, 0, 2, 0)
}

function Front {
  $id = 0
  [Win.Api]::GetWindowThreadProcessId([Win.Api]::GetForegroundWindow(), [ref]$id) | Out-Null
  Get-Process -Id $id -ErrorAction SilentlyContinue
}

function Wait-Window($process) {
  for ($i = 0; $i -lt 60 -and $process.MainWindowHandle -eq 0; $i++) { Start-Sleep 1; $process.Refresh() }
  if ($process.MainWindowHandle -eq 0) { throw "$($process.ProcessName) showed no window" }
}

# Windows only lets a program take the front right after a key was pressed.
function Bring-Forward($process) {
  for ($i = 0; $i -lt 10 -and (Front).Id -ne $process.Id; $i++) {
    Press 0x12 # Alt
    [Win.Api]::SetForegroundWindow($process.MainWindowHandle) | Out-Null
    Start-Sleep -Milliseconds 500
  }
  if ((Front).Id -ne $process.Id) { throw "$($process.ProcessName) could not be brought to the front" }
}

function Picture($name) {
  if (-not $Pictures) { return }
  Add-Type -AssemblyName System.Windows.Forms, System.Drawing
  $size = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $image = [System.Drawing.Bitmap]::new($size.Width, $size.Height)
  [System.Drawing.Graphics]::FromImage($image).CopyFromScreen(0, 0, 0, 0, $image.Size)
  New-Item -ItemType Directory -Force $Pictures | Out-Null
  $image.Save((Join-Path (Resolve-Path $Pictures) "$name.png"))
}

# The web browser the installer was downloaded with, in effect.
$other = Start-Process notepad -PassThru
Wait-Window $other
[Win.Api]::ShowWindow($other.MainWindowHandle, 3) | Out-Null # maximized
Bring-Forward $other

if ($Running) { Start-Process "$env:LOCALAPPDATA\Programs\Swarm Browser\Swarm Browser.exe"; Start-Sleep 8; Bring-Forward $other }
if ($Plain) {
  runas /trustlevel:0x20000 "$(Resolve-Path $Installer)"
  for ($i = 0; $i -lt 30 -and -not $setup; $i++) { Start-Sleep 1; $setup = Get-Process Swarm-Browser-Setup -ErrorAction SilentlyContinue | Select-Object -First 1 }
} else {
  $setup = Start-Process -FilePath (Resolve-Path $Installer) -PassThru
}
Wait-Window $setup
Start-Sleep 2
Bring-Forward $setup
Picture 'installer'
Press 0x0D # Enter presses Install
if ($Running) { Start-Sleep 5; Picture 'running'; Press 0x0D }
if ($Away) { Start-Sleep 2; Bring-Forward $other; Press 0x41 }

$clock = [Diagnostics.Stopwatch]::StartNew()
$last = ''
$inFront = 0
while ($clock.Elapsed.TotalSeconds -lt 150 -and $inFront -lt 10) {
  Start-Sleep -Milliseconds 500
  $front = Front
  $windows = Get-Process 'Swarm Browser' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 }
  $now = "in front: $($front.ProcessName) '$($front.MainWindowTitle)'; installer running: $(-not $setup.HasExited); Swarm Browser windows: $(@($windows).Count)"
  if ($now -ne $last) { Write-Host ("{0,6:n1}s {1}" -f $clock.Elapsed.TotalSeconds, $now); $last = $now }
  # It must stay there, too.
  if ($setup.HasExited -and $front.ProcessName -eq 'Swarm Browser') { $inFront++ } else { $inFront = 0 }
}
Picture 'after'
Get-Process 'Swarm Browser' -ErrorAction SilentlyContinue | Stop-Process -Force
Stop-Process $other -Force
if ($inFront -lt 10) { throw 'Swarm Browser was not in front after installing' }
