# Installs Swarm Browser on Windows as a person does: with other windows open,
# by pressing the installer's button. Afterwards SWARM must be the window they see.
# With -Away the person goes back to another window while they wait.
param([Parameter(Mandatory)][string]$Installer, [string]$Pictures = '', [switch]$Away)
$ErrorActionPreference = 'Stop'

Add-Type -Namespace Win -Name Api -MemberDefinition @'
[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr window, int how);
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
[DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(long point);
[DllImport("user32.dll")] public static extern void keybd_event(byte key, byte scan, uint flags, IntPtr extra);
[DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
[DllImport("user32.dll")] public static extern void mouse_event(uint flags, int x, int y, uint data, IntPtr extra);
[DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr window, out Rect place);
[StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
'@

function Press([byte]$key) {
  [Win.Api]::keybd_event($key, 0, 0, 0)
  [Win.Api]::keybd_event($key, 0, 2, 0)
}

function Owner($window) {
  $id = 0
  [Win.Api]::GetWindowThreadProcessId($window, [ref]$id) | Out-Null
  Get-Process -Id $id -ErrorAction SilentlyContinue
}

# The program that gets the keys, and the one that is seen (at x 300, y 300).
function Front { Owner ([Win.Api]::GetForegroundWindow()) }
function Seen { Owner ([Win.Api]::WindowFromPoint((300L -shl 32) -bor 300L)) }

function Wait-Window($process) {
  for ($i = 0; $i -lt 60 -and $process.MainWindowHandle -eq 0; $i++) { Start-Sleep 1; $process.Refresh() }
  if ($process.MainWindowHandle -eq 0) { Stop-Test "$($process.ProcessName) showed no window" }
}

# A click on the bar with a window's name, where a click does nothing but choose the window.
function Click-Title($process) {
  $place = [Win.Api+Rect]::new()
  if (-not [Win.Api]::GetWindowRect($process.MainWindowHandle, [ref]$place)) { return }
  # A window that fills the screen begins a little outside of it.
  [Win.Api]::SetCursorPos([int](($place.Left + $place.Right) / 2), [Math]::Max($place.Top, 0) + 12) | Out-Null
  [Win.Api]::mouse_event(2, 0, 0, 0, 0) # the left button goes down
  [Win.Api]::mouse_event(4, 0, 0, 0, 0) # and up
}

# Windows only lets a program take the front right after a key was pressed. Windows 11 refuses even then while
# something of its own has the keys, as its search had on the ARM machine. There a click chooses the window, as a
# person's does. The clicks are further apart than the two of a double click, which would make the window small.
function Bring-Forward($process) {
  for ($i = 0; $i -lt 10 -and (Front).Id -ne $process.Id; $i++) {
    Press 0x12 # Alt
    [Win.Api]::SetForegroundWindow($process.MainWindowHandle) | Out-Null
    Start-Sleep -Milliseconds 500
    if ($i -ge 2 -and (Front).Id -ne $process.Id) {
      Click-Title $process
      Start-Sleep -Milliseconds 700
    }
  }
  if ((Front).Id -ne $process.Id) {
    Stop-Test "$($process.ProcessName) could not be brought to the front, where $((Front).ProcessName) '$((Front).MainWindowTitle)' is"
  }
}

function Screen {
  Add-Type -AssemblyName System.Windows.Forms, System.Drawing
  $size = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $image = [System.Drawing.Bitmap]::new($size.Width, $size.Height)
  [System.Drawing.Graphics]::FromImage($image).CopyFromScreen(0, 0, 0, 0, $image.Size)
  $image
}

function Picture($name) {
  if (-not $Pictures) { return }
  New-Item -ItemType Directory -Force $Pictures | Out-Null
  (Screen).Save((Join-Path (Resolve-Path $Pictures) "$name.png"))
}

# Says what is open and shows the screen, half as large, in the log itself: the lines that begin with "picture"
# are one JPEG in base64. So the log alone shows what stood in the way.
function Show-Screen {
  Get-Process | Where-Object MainWindowHandle -ne 0 | ForEach-Object { Write-Host "open: $($_.ProcessName) '$($_.MainWindowTitle)'" }
  try {
    $screen = Screen
    $small = [System.Drawing.Bitmap]::new($screen, [int]($screen.Width / 2), [int]($screen.Height / 2))
    $bytes = [IO.MemoryStream]::new()
    $small.Save($bytes, [System.Drawing.Imaging.ImageFormat]::Jpeg)
    [Convert]::ToBase64String($bytes.ToArray()) -split '(.{4000})' -ne '' | ForEach-Object { Write-Host "picture $_" }
  } catch { Write-Host "No picture: $_" }
}

function Stop-Test($why) {
  Show-Screen
  Picture 'failed'
  throw $why
}

# The web browser the installer was downloaded with, in effect. Any program with a plain window of its own does:
# Notepad does not, since on Windows 11 it is an app that goes on in another process.
$other = Start-Process regedit -PassThru
Wait-Window $other
[Win.Api]::ShowWindow($other.MainWindowHandle, 3) | Out-Null # maximized
Bring-Forward $other

$setup = Start-Process -FilePath (Resolve-Path $Installer) -PassThru
Wait-Window $setup
Start-Sleep 2
Bring-Forward $setup
Picture 'installer'
Press 0x0D # Enter presses Install
if ($Away) { Start-Sleep 2; Bring-Forward $other }

$clock = [Diagnostics.Stopwatch]::StartNew()
$last = ''
$seen = 0
while ($clock.Elapsed.TotalSeconds -lt 150 -and $seen -lt 10) {
  Start-Sleep -Milliseconds 500
  $top = Seen
  $windows = Get-Process 'Swarm Browser' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 }
  $now = "seen: $($top.ProcessName) '$($top.MainWindowTitle)'; installer running: $(-not $setup.HasExited); Swarm Browser windows: $(@($windows).Count)"
  if ($now -ne $last) { Write-Host ("{0,6:n1}s {1}" -f $clock.Elapsed.TotalSeconds, $now); $last = $now }
  # It must stay there, too.
  if ($setup.HasExited -and $top.ProcessName -eq 'Swarm Browser') { $seen++ } else { $seen = 0 }
}
Picture 'after'
if ($seen -lt 10) { Show-Screen }
Get-Process 'Swarm Browser' -ErrorAction SilentlyContinue | Stop-Process -Force
Stop-Process $other -Force
if ($seen -lt 10) { throw 'Swarm Browser could not be seen after installing' }
