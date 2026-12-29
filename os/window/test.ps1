# Opens SwarmOS.exe (os/window) on this Windows as a person would: sets it up, waits for the SwarmOS desktop in its window, puts it to
# sleep from SwarmOS's own menu and wakes it, closes the window, and opens it once more. Then it ends the program the hard way,
# which must take the virtual machine with it. For a machine to throw away, such as GitHub's.
#
#   ./os/window/test.ps1 -App os/dist/window/SwarmOS.exe [-Image SwarmOS.iso] [-Pictures <folder>] [-Show]
#
# Without -Image the app fetches the published SwarmOS, as it does for a person. -Show also writes the pictures into the
# output, for who can read that but can't get at the folder.
param([Parameter(Mandatory)][string]$App, [string]$Image = '', [string]$Pictures = 'os/dist/window/test', [switch]$Show)
$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class Win
{
    public class Window
    {
        public IntPtr Handle { get; set; }
        public int Process { get; set; }
        public int Left { get; set; }
        public int Top { get; set; }
        public int Right { get; set; }
        public int Bottom { get; set; }
        public string Class { get; set; }
        public string Title { get; set; }
        public bool Small { get; set; }
    }

    [StructLayout(LayoutKind.Sequential)]
    struct RECT { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)]
    struct POINT { public int X, Y; }

    delegate bool WindowSeen(IntPtr window, IntPtr extra);

    [DllImport("user32.dll")] static extern bool EnumWindows(WindowSeen seen, IntPtr extra);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, WindowSeen seen, IntPtr extra);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int size);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder text, int size);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out RECT area);
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr window, out RECT area);
    [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr window, ref POINT point);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out int process);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr window, int how);
    [DllImport("user32.dll")] static extern bool MoveWindow(IntPtr window, int x, int y, int width, int height, bool repaint);
    [DllImport("user32.dll")] static extern void keybd_event(byte key, byte scan, uint flags, IntPtr extra);
    [DllImport("user32.dll")] static extern void mouse_event(uint flags, int x, int y, int data, IntPtr extra);
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window, int message, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] static extern short VkKeyScan(char letter);
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int which);

    static Window Describe(IntPtr handle)
    {
        var title = new StringBuilder(512);
        var kind = new StringBuilder(256);
        GetWindowText(handle, title, title.Capacity);
        GetClassName(handle, kind, kind.Capacity);
        RECT area;
        GetWindowRect(handle, out area);
        int process;
        GetWindowThreadProcessId(handle, out process);
        return new Window
        {
            Handle = handle, Process = process, Class = kind.ToString(), Title = title.ToString(), Small = IsIconic(handle),
            Left = area.Left, Top = area.Top, Right = area.Right, Bottom = area.Bottom
        };
    }

    /// <summary>Every window that shows on the desktop, minimized ones too.</summary>
    public static List<Window> Windows()
    {
        var found = new List<Window>();
        EnumWindows((handle, extra) => { if (IsWindowVisible(handle)) found.Add(Describe(handle)); return true; }, IntPtr.Zero);
        return found;
    }

    /// <summary>The windows inside a window, at any depth.</summary>
    public static List<Window> Inside(IntPtr parent)
    {
        var found = new List<Window>();
        EnumChildWindows(parent, (handle, extra) => { found.Add(Describe(handle)); return true; }, IntPtr.Zero);
        return found;
    }

    /// <summary>What a window shows inside its frame, on the screen: left, top, right, bottom.</summary>
    public static int[] Room(IntPtr window)
    {
        RECT area;
        GetClientRect(window, out area);
        var corner = new POINT();
        ClientToScreen(window, ref corner);
        return new[] { corner.X, corner.Y, corner.X + area.Right, corner.Y + area.Bottom };
    }

    public static void Click(int x, int y)
    {
        SetCursorPos(x, y);
        System.Threading.Thread.Sleep(300);
        mouse_event(2, 0, 0, 0, IntPtr.Zero);
        System.Threading.Thread.Sleep(80);
        mouse_event(4, 0, 0, 0, IntPtr.Zero);
    }

    public static void Press(byte key)
    {
        keybd_event(key, 0, 0, IntPtr.Zero);
        System.Threading.Thread.Sleep(60);
        keybd_event(key, 0, 2, IntPtr.Zero);
        System.Threading.Thread.Sleep(120);
    }

    /// <summary>Types small letters, slowly enough for a virtual machine.</summary>
    public static void Type(string letters)
    {
        foreach (var letter in letters) Press((byte)(VkKeyScan(letter) & 0xff));
    }

    /// <summary>Presses a button of one of the app's questions, by what is written on it. Needs neither the front nor a key.</summary>
    public static bool Push(IntPtr box, string label)
    {
        foreach (var inside in Inside(box))
        {
            if (inside.Class != "Button" || inside.Title.Replace("&", "") != label) continue;
            PostMessage(inside.Handle, 0xF5 /* BM_CLICK */, IntPtr.Zero, IntPtr.Zero);
            return true;
        }
        return false;
    }

    /// <summary>
    /// Windows only lets a program take the front right after it pressed a key. The key is one that no keyboard has: Alt, the
    /// usual one, opens menus, and would be typed into SwarmOS.
    /// </summary>
    public static bool Forward(IntPtr window)
    {
        Press(0xE8);
        ShowWindow(window, IsIconic(window) ? 9 : 5);
        SetForegroundWindow(window);
        return GetForegroundWindow() == window;
    }

    /// <summary>As the X of the window does it. A bare WM_CLOSE is what Task Manager sends, and the app gives that one only seconds.</summary>
    public static void Close(IntPtr window) { PostMessage(window, 0x112 /* WM_SYSCOMMAND */, (IntPtr)0xF060 /* SC_CLOSE */, IntPtr.Zero); }
    public static void Place(IntPtr window, int x, int y, int width, int height) { ShowWindow(window, 9); MoveWindow(window, x, y, width, height, true); }
    public static int[] Size() { return new[] { GetSystemMetrics(0), GetSystemMetrics(1) }; }
}
'@
Add-Type -AssemblyName System.Windows.Forms, System.Drawing

New-Item -ItemType Directory -Force $Pictures | Out-Null
$Pictures = (Resolve-Path $Pictures).Path
$App = (Resolve-Path $App).Path
# The program as Windows lists it: the file's name without its ending.
$program = [IO.Path]::GetFileNameWithoutExtension($App)
# The folder keeps the name the file had first, so that an account made with that one stays.
$home_ = Join-Path $env:LOCALAPPDATA 'SwarmOS-Linux'
$notes = Join-Path $home_ 'SwarmOS-Linux.log'

function Wait-For([string]$what, [int]$seconds, [scriptblock]$is) {
  $clock = [Diagnostics.Stopwatch]::StartNew()
  while ($clock.Elapsed.TotalSeconds -lt $seconds) {
    if (& $is) { Write-Host "ok   $what, after $([int]$clock.Elapsed.TotalSeconds) s"; return }
    Start-Sleep -Milliseconds 500
  }
  throw "Waited $seconds seconds for $what"
}

function Grab([int[]]$room) {
  $image = [System.Drawing.Bitmap]::new([Math]::Max(1, $room[2] - $room[0]), [Math]::Max(1, $room[3] - $room[1]))
  $canvas = [System.Drawing.Graphics]::FromImage($image)
  $canvas.CopyFromScreen($room[0], $room[1], 0, 0, $image.Size)
  $canvas.Dispose()
  $image
}

function Picture([string]$name) {
  $size = [Win]::Size()
  $image = Grab @(0, 0, $size[0], $size[1])
  $image.Save((Join-Path $Pictures "$name.png"))
  if ($Show) {
    $small = [System.Drawing.Bitmap]::new($image, [int]($image.Width * 0.6), [int]($image.Height * 0.6))
    $memory = [IO.MemoryStream]::new()
    $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object MimeType -eq 'image/jpeg'
    $how = [System.Drawing.Imaging.EncoderParameters]::new(1)
    $how.Param[0] = [System.Drawing.Imaging.EncoderParameter]::new([System.Drawing.Imaging.Encoder]::Quality, [long]55)
    $small.Save($memory, $codec, $how)
    $text = [Convert]::ToBase64String($memory.ToArray())
    for ($at = 0; $at -lt $text.Length; $at += 4000) { Write-Host "picture $name $($text.Substring($at, [Math]::Min(4000, $text.Length - $at)))" }
    $small.Dispose()
  }
  $image.Dispose()
}

# What a window shows, thinned out, to tell whether it changed: the menu opening, or the menu finding what was typed.
function Look([IntPtr]$window) {
  $image = Grab ([Win]::Room($window))
  $seen = [System.Collections.Generic.List[int]]::new()
  for ($y = 2; $y -lt $image.Height; $y += 4) { for ($x = 2; $x -lt $image.Width; $x += 4) { $seen.Add($image.GetPixel($x, $y).ToArgb()) } }
  $image.Dispose()
  , $seen
}
# How many of the thinned-out points differ between two looks at a window.
function Differ($one, $other) {
  if ($one.Count -ne $other.Count) { return [Math]::Max($one.Count, $other.Count) }
  $differs = 0
  for ($at = 0; $at -lt $one.Count; $at++) { if ($one[$at] -ne $other[$at]) { $differs++ } }
  $differs
}
# Waits until more than a hundredth of the window differs from how it looked, and then until it stays as it is, but for
# a blinking mark or a clock.
function Wait-Change([string]$what, [int]$seconds, [IntPtr]$window, $before) {
  $kept = @{ last = $null }
  Wait-For $what $seconds {
    $now = Look $window
    if ((Differ $now $before) * 100 -le $now.Count) { return $false }
    $still = $null -ne $kept.last -and (Differ $now $kept.last) * 500 -le $now.Count
    $kept.last = $now
    $still
  }
}

# The colors in the middle of what a window shows. A desktop with a page has thousands, a console a handful.
function Colors([IntPtr]$window) {
  $image = Grab ([Win]::Room($window))
  $seen = [System.Collections.Generic.HashSet[int]]::new()
  for ($y = [int]($image.Height * 0.2); $y -lt $image.Height * 0.8; $y += 3) {
    for ($x = [int]($image.Width * 0.1); $x -lt $image.Width * 0.9; $x += 3) { [void]$seen.Add($image.GetPixel($x, $y).ToArgb()) }
  }
  $image.Dispose()
  $seen.Count
}

function Said([string]$words) { (Test-Path $notes) -and (Select-String -Path $notes -SimpleMatch $words -Quiet) }
function Machines { @(Get-Process -Name 'qemu-system-x86_64' -ErrorAction SilentlyContinue) }
function App-Window { [Win]::Windows() | Where-Object { $_.Process -eq $script:program.Id -and $_.Class -like 'WindowsForms*' -and $_.Title -like 'SwarmOS*' } | Select-Object -First 1 }
# A question of the app: the usual box of Windows, answered with its OK.
function Answer([string]$what, [int]$seconds) {
  Wait-For $what $seconds {
    $box = [Win]::Windows() | Where-Object { $_.Process -eq $script:program.Id -and $_.Class -eq '#32770' } | Select-Object -First 1
    if (-not $box) { return $false }
    Picture ($what -replace '[^a-z]', '-')
    if (-not [Win]::Push($box.Handle, 'OK')) { throw "The question has no OK to press: $what" }
    $true
  }
  Wait-For "$what is answered" 30 { -not ([Win]::Windows() | Where-Object { $_.Process -eq $script:program.Id -and $_.Class -eq '#32770' }) }
}

function Setup-Window { [Win]::Windows() | Where-Object { $_.Process -eq $script:program.Id -and $_.Class -like 'WindowsForms*' } | Select-Object -First 1 }

# Starts the app. Where the processor can't help a virtual machine, the app asks first whether to start slowly, and the test
# says yes. Returns whether that happened.
function Open-It([string]$name, [string[]]$with) {
  # Not "$app": to PowerShell that is $App, the place of the program, and what is put there becomes words.
  $script:program = if ($with) { Start-Process -FilePath $App -ArgumentList $with -PassThru } else { Start-Process -FilePath $App -PassThru }
  $clock = [Diagnostics.Stopwatch]::StartNew()
  while ($clock.Elapsed.TotalSeconds -lt 180 -and -not $script:program.HasExited -and -not (Setup-Window)) {
    $box = [Win]::Windows() | Where-Object { $_.Process -eq $script:program.Id -and $_.Class -eq '#32770' } | Select-Object -First 1
    if ($box -and (Said 'hypervisor platform is')) {
      Picture "$name-slow"
      # "No" of yes, no and cancel starts slowly where the part of Windows is off. Where it is on and does not work, OK does.
      if (-not [Win]::Push($box.Handle, $(if (Said 'hypervisor platform is off') { 'No' } else { 'OK' }))) { throw 'The question about starting slowly has no such button' }
      return $true
    }
    Start-Sleep -Milliseconds 500
  }
  $false
}

function Desktop-Up([string]$name, [int]$minutes) {
  Wait-For "$name`: the screen is in the window" 120 {
    if ($script:program.HasExited) { throw 'The app ended instead of opening its window' }
    (App-Window) -and (Machines) -and (Said 'the screen is in the window')
  }
  $window = App-Window
  [void][Win]::Forward($window.Handle)
  Wait-For "$name`: the SwarmOS desktop" ($minutes * 60) { (Colors (App-Window).Handle) -gt 500 }
  Start-Sleep -Seconds 20
  Picture $name
  $window
}

try {
  if (Test-Path $home_) { throw "There is a SwarmOS on this computer already ($home_). This test is for a machine to throw away." }

  # The first start.
  $slow = Open-It 'first' $(if ($Image) { @('--image', "`"$((Resolve-Path $Image).Path)`"") } else { @() })
  if (-not $Image) { Answer 'the question before fetching' 120 }
  Wait-For 'the disk is made' 900 { (Said 'disk made') -or $script:program.HasExited }
  if ($script:program.HasExited) { throw 'The app ended while setting up' }
  $minutes = if ($slow) { 30 } else { 6 }
  Write-Host "the processor helps the virtual machine: $(-not $slow)"
  $window = Desktop-Up 'first' $minutes

  # The size of the window is the person's to choose.
  $all = [Win]::Size()
  [Win]::Place($window.Handle, 20, 20, [int]($all[0] * 0.7), [int]($all[1] * 0.7))
  Start-Sleep -Seconds 5
  $room = [Win]::Room($window.Handle)
  # A SwarmOS that knows it is in a window takes the size of the window. One from before that keeps its own, and is drawn to fit.
  $asked = "screen: $([Math]::Max(640, $room[2] - $room[0]))x$([Math]::Max(480, $room[3] - $room[1]))"
  $follows = $false
  for ($clock = [Diagnostics.Stopwatch]::StartNew(); $clock.Elapsed.TotalSeconds -lt 30 -and -not $follows; Start-Sleep -Seconds 1) { $follows = Said $asked }
  Write-Host "the screen $(if ($follows) { 'took the size of the window' } else { 'kept its size and is drawn to fit' }) ($asked)"
  Picture 'smaller'

  # Sleep, from SwarmOS's own menu: its button is the first on the bar, and the menu finds what is typed.
  [void][Win]::Forward($window.Handle)
  $room = [Win]::Room($window.Handle)
  # Where that is in the window depends on the size SwarmOS's screen has now: it is drawn as large as fits, in the middle.
  $now = [regex]::Matches((Get-Content $notes -Raw), 'screen: (\d+)x(\d+)') | Select-Object -Last 1
  $wide = [double]$now.Groups[1].Value
  $high = [double]$now.Groups[2].Value
  $scale = [Math]::Min(($room[2] - $room[0]) / $wide, ($room[3] - $room[1]) / $high)
  $left = $room[0] + (($room[2] - $room[0]) - $wide * $scale) / 2
  $top = $room[1] + (($room[3] - $room[1]) - $high * $scale) / 2
  $before = Look $window.Handle
  [Win]::Click([int]($left + 23 * $scale), [int]($top + ($high - 18) * $scale))
  Wait-Change 'the menu opens' ($minutes * 20) $window.Handle $before
  Picture 'menu'
  $before = Look $window.Handle
  [Win]::Type('sleep')
  Wait-Change 'the menu finds Sleep' ($minutes * 20) $window.Handle $before
  Picture 'menu-sleep'
  [Win]::Press(0x0D)
  # A SwarmOS that knows it is in a window asks the app to rest it. One from before that goes to sleep by itself.
  Wait-For 'Sleep in the menu puts the window away' ($minutes * 20) { ((Said 'machine: REST') -or (Said 'machine: SUSPEND')) -and (App-Window).Small }
  Start-Sleep -Seconds 3
  Picture 'asleep'
  [void][Win]::Forward((App-Window).Handle)
  Wait-For 'bringing the window back wakes SwarmOS' ($minutes * 20) { ((Said 'machine: RESUME') -or (Said 'machine: WAKEUP')) -and -not (App-Window).Small }
  Write-Host "SwarmOS $(if (Said 'machine: REST') { 'rested and went on where it was' } else { 'slept by itself and started anew' })"
  # The SwarmOS that asks the app to rest it is also the one that takes the window's size.
  if ((Said 'machine: REST') -and -not $follows) { throw "SwarmOS did not take the size of the window ($asked)" }
  # The one that slept by itself starts anew, which takes as long as a start.
  Wait-For 'and its desktop is there again' ($minutes * 60) { (Colors (App-Window).Handle) -gt 500 }
  Start-Sleep -Seconds 5
  Picture 'awake'

  # Closing the window shuts SwarmOS down, as its own Shut down does.
  [Win]::Close((App-Window).Handle)
  Wait-For 'closing the window shuts SwarmOS down' ($minutes * 30) { $script:program.HasExited -and -not (Machines) }
  if (-not (Said 'machine: SHUTDOWN') -or (Said 'ended the hard way')) { throw 'SwarmOS did not shut down by itself' }

  # The second start fetches nothing and finds what the first one left.
  [void](Open-It 'second' @())
  $window = Desktop-Up 'second' $minutes
  if ((Select-String -Path $notes -SimpleMatch 'disk made').Count -ne 1) { throw 'The disk was made twice' }

  # Ended the hard way, the app must not leave a virtual machine running where nobody sees it.
  Stop-Process -Id $script:program.Id -Force
  Wait-For 'the virtual machine ends with the app' 30 { -not (Machines) }
  Write-Host 'SwarmOS started in its window, slept, woke, shut down and started again.'
} catch {
  Write-Host "FAIL $_"
  try { Picture 'failed' } catch { }
  # What was on the desktop and how busy the programs were, for whoever reads this later.
  try {
    foreach ($seen in [Win]::Windows()) {
      $owner = Get-Process -Id $seen.Process -ErrorAction SilentlyContinue
      Write-Host "window: $($owner.ProcessName) [$($seen.Class)] '$($seen.Title)' $($seen.Left),$($seen.Top) to $($seen.Right),$($seen.Bottom)$(if ($seen.Small) { ' small' })"
    }
    foreach ($round in 1, 2) {
      foreach ($running in Get-Process -Name $program, 'qemu-system-x86_64' -ErrorAction SilentlyContinue) {
        Write-Host "program: $($running.ProcessName) answers $($running.Responding), $([int]$running.TotalProcessorTime.TotalSeconds) s of processor, $($running.Threads.Count) threads"
      }
      Start-Sleep -Seconds 5
    }
  } catch { Write-Host "could not look: $_" }
  throw
} finally {
  if (Test-Path $notes) { Get-Content $notes | ForEach-Object { Write-Host "notes: $_" }; Copy-Item $notes $Pictures }
  Get-Process -Name $program, 'qemu-system-x86_64' -ErrorAction SilentlyContinue | Stop-Process -Force
}
