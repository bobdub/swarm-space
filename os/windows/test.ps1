# Opens SwarmOS.exe on this Windows as a person would, looks at its desktop, and leaves it again. Then it ends each of its two
# programs the hard way: Windows must be back on the screen every time, with nothing of SwarmOS still running.
# Swarm Browser has to be installed. For a machine to throw away, such as GitHub's.
#
#   ./os/windows/test.ps1 -App os/dist/windows/SwarmOS.exe [-Pictures <folder>] [-Show]
#
# -Show also writes the pictures into the output, for who can read that but can't get at the folder.
# -Inside is for the copy of this script that it starts on the SwarmOS desktop, which is the only place to see that from.
param([Parameter(Mandatory)][string]$App, [string]$Pictures = 'os/dist/windows/test', [switch]$Show, [string]$Inside = '')
$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.ComponentModel;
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
        public bool Zoomed { get; set; }
    }

    [StructLayout(LayoutKind.Sequential)]
    struct RECT { public int Left, Top, Right, Bottom; }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct STARTUPINFO
    {
        public int cb;
        public string lpReserved, lpDesktop, lpTitle;
        public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
        public short wShowWindow, cbReserved2;
        public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct PROCESS_INFORMATION { public IntPtr hProcess, hThread; public int dwProcessId, dwThreadId; }

    delegate bool WindowSeen(IntPtr window, IntPtr extra);

    [DllImport("user32.dll")] static extern bool EnumWindows(WindowSeen seen, IntPtr extra);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr window);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int size);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder text, int size);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out RECT area);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out int process);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] static extern void keybd_event(byte key, byte scan, uint flags, IntPtr extra);
    [DllImport("user32.dll")] static extern void mouse_event(uint flags, int x, int y, int data, IntPtr extra);
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] static extern IntPtr OpenInputDesktop(int flags, bool inherit, uint access);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern bool GetUserObjectInformation(IntPtr handle, int which, StringBuilder text, int bytes, out int needed);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr OpenDesktop(string name, int flags, bool inherit, uint access);
    [DllImport("user32.dll")] static extern bool SwitchDesktop(IntPtr desktop);
    [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool CreateProcess(string file, StringBuilder command, IntPtr process, IntPtr thread, bool inherit, uint flags,
        IntPtr environment, string folder, ref STARTUPINFO start, out PROCESS_INFORMATION made);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    [DllImport("user32.dll")] static extern bool SystemParametersInfo(int action, int number, ref RECT area, int save);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window, int message, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr window, int attribute, out int value, int size);

    /// <summary>Every window that shows on the desktop this runs on, the front one first. Not those that are minimized or kept out of sight.</summary>
    public static List<Window> Windows()
    {
        var found = new List<Window>();
        EnumWindows((handle, extra) =>
        {
            int cloaked;
            if (!IsWindowVisible(handle) || IsIconic(handle) || DwmGetWindowAttribute(handle, 14, out cloaked, 4) == 0 && cloaked != 0) return true;
            var title = new StringBuilder(512);
            var kind = new StringBuilder(256);
            GetWindowText(handle, title, title.Capacity);
            GetClassName(handle, kind, kind.Capacity);
            RECT area;
            GetWindowRect(handle, out area);
            int process;
            GetWindowThreadProcessId(handle, out process);
            found.Add(new Window
            {
                Handle = handle, Process = process, Class = kind.ToString(), Title = title.ToString(), Zoomed = IsZoomed(handle),
                Left = area.Left, Top = area.Top, Right = area.Right, Bottom = area.Bottom
            });
            return true;
        }, IntPtr.Zero);
        return found;
    }

    /// <summary>The name of the desktop that is on the screen, or "" when Windows won't say.</summary>
    public static string InputDesktop()
    {
        var desktop = OpenInputDesktop(0, false, 1);
        if (desktop == IntPtr.Zero) return "";
        var name = new StringBuilder(256);
        int needed;
        var known = GetUserObjectInformation(desktop, 2, name, name.Capacity * 2, out needed);
        CloseDesktop(desktop);
        return known ? name.ToString() : "";
    }

    public static bool ShowDesktop(string name)
    {
        var desktop = OpenDesktop(name, 0, false, 0x100);
        if (desktop == IntPtr.Zero) return false;
        var shown = SwitchDesktop(desktop);
        CloseDesktop(desktop);
        return shown;
    }

    /// <summary>Starts a command on another desktop, without a window of its own. Returns its number.</summary>
    public static int StartOn(string desktop, string command)
    {
        var start = new STARTUPINFO { lpDesktop = desktop };
        start.cb = Marshal.SizeOf(start);
        PROCESS_INFORMATION made;
        if (!CreateProcess(null, new StringBuilder(command), IntPtr.Zero, IntPtr.Zero, false, 0x08000000, IntPtr.Zero, null, ref start, out made))
            throw new Win32Exception();
        CloseHandle(made.hThread);
        CloseHandle(made.hProcess);
        return made.dwProcessId;
    }

    public static void Click(int x, int y)
    {
        SetCursorPos(x, y);
        mouse_event(2, 0, 0, 0, IntPtr.Zero);
        mouse_event(4, 0, 0, 0, IntPtr.Zero);
    }

    /// <summary>Presses keys together.</summary>
    public static void Press(params byte[] keys)
    {
        foreach (var key in keys) keybd_event(key, 0, 0, IntPtr.Zero);
        Array.Reverse(keys);
        foreach (var key in keys) keybd_event(key, 0, 2, IntPtr.Zero);
    }

    /// <summary>The part of the main screen that a maximized window fills, as left,top,right,bottom. Asked anew each time.</summary>
    public static string FreeScreen()
    {
        var area = new RECT();
        SystemParametersInfo(0x30, 0, ref area, 0);
        return area.Left + "," + area.Top + "," + area.Right + "," + area.Bottom;
    }

    public static void Close(IntPtr window)
    {
        PostMessage(window, 0x10, IntPtr.Zero, IntPtr.Zero);
    }

    /// <summary>Windows only lets a program take the front right after a key was pressed.</summary>
    public static bool Forward(IntPtr window)
    {
        Press(0x12); // Alt
        SetForegroundWindow(window);
        return GetForegroundWindow() == window;
    }
}
'@
Add-Type -AssemblyName System.Windows.Forms, System.Drawing, UIAutomationClient, UIAutomationTypes

New-Item -ItemType Directory -Force $Pictures | Out-Null
$Pictures = (Resolve-Path $Pictures).Path
$App = (Resolve-Path $App).Path

function Wait-For([string]$what, [int]$seconds, [scriptblock]$is) {
  $clock = [Diagnostics.Stopwatch]::StartNew()
  while ($clock.Elapsed.TotalSeconds -lt $seconds) {
    if (& $is) { return }
    Start-Sleep -Milliseconds 250
  }
  throw "Waited $seconds seconds for $what"
}

function Screen-Picture {
  $size = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $image = [System.Drawing.Bitmap]::new($size.Width, $size.Height)
  $canvas = [System.Drawing.Graphics]::FromImage($image)
  $canvas.CopyFromScreen($size.Left, $size.Top, 0, 0, $image.Size)
  $canvas.Dispose()
  $image
}

function Picture([string]$name) {
  $image = Screen-Picture
  $image.Save((Join-Path $Pictures "$name.png"))
  $image.Dispose()
}

# The colors in the middle of the screen. Where nothing is drawn yet, there is a handful.
function Colors {
  $image = Screen-Picture
  $seen = [System.Collections.Generic.HashSet[int]]::new()
  for ($y = [int]($image.Height * 0.2); $y -lt $image.Height * 0.8; $y += 3) {
    for ($x = [int]($image.Width * 0.1); $x -lt $image.Width * 0.9; $x += 3) { [void]$seen.Add($image.GetPixel($x, $y).ToArgb()) }
  }
  $image.Dispose()
  $seen.Count
}

if ($Inside) {
  $log = Join-Path $Pictures "$Inside.log"
  function Say([string]$words) { Add-Content -Path $log -Value $words }
  try {
    # A title proves little: the page has to be on screen.
    $page = $null
    $colors = 0
    $clock = [Diagnostics.Stopwatch]::StartNew()
    while ($clock.Elapsed.TotalSeconds -lt 180) {
      $page = [Win]::Windows() | Where-Object { $_.Title -match 'Imagination.* - Swarm Browser$' } | Select-Object -First 1
      if ($page) {
        $colors = Colors
        if ($colors -gt 500) { break }
      }
      Start-Sleep -Milliseconds 500
    }
    Picture $Inside
    $screen = [System.Windows.Forms.Screen]::PrimaryScreen
    Say "the page has $colors colors, on a screen of $($screen.Bounds.Width)x$($screen.Bounds.Height), after $([int]$clock.Elapsed.TotalSeconds) seconds"
    [Win]::Windows() | ForEach-Object { Say "  window '$($_.Title)' $($_.Class) $($_.Left),$($_.Top) $($_.Right),$($_.Bottom) zoomed: $($_.Zoomed)" }
    if (-not $page -or $colors -le 500) { throw 'the page is not there' }

    $bar = [Win]::Windows() | Where-Object Title -eq 'SwarmOS bar' | Select-Object -First 1
    if (-not $bar) { throw 'the bar is not there' }
    if ($bar.Bottom -ne $screen.Bounds.Bottom -or $bar.Left -ne $screen.Bounds.Left -or $bar.Right -ne $screen.Bounds.Right) { throw 'the bar is not along the bottom' }
    $free = [Win]::FreeScreen()
    if ($free -ne "$($screen.Bounds.Left),$($screen.Bounds.Top),$($screen.Bounds.Right),$($bar.Top)") { throw "windows may fill $free of the screen, but the bar begins at $($bar.Top)" }
    # A maximized window has a frame that reaches a little beyond its screen.
    if (-not $page.Zoomed -or $page.Bottom -gt $bar.Top + 24 -or $page.Top -gt $screen.Bounds.Top) { throw 'the browser does not fill the screen above the bar' }

    if ($Inside -like 'away*') {
      [Win]::Press(0x11, 0x12, 0x08) # Ctrl+Alt+Backspace
    }
    if ($Inside -eq 'leave') {
      # Settings is the second picture on the bar, and Leave the last line of its menu.
      $high = $bar.Bottom - $bar.Top
      [Win]::Click($bar.Left + [int]($high * 55 / 36), $bar.Top + [int]($high / 2))
      $menu = $null
      Wait-For 'the menu of the bar' 20 {
        $script:menu = [Win]::Windows() | Where-Object {
          $_.Process -eq $bar.Process -and $_.Title -eq '' -and $_.Class -notmatch 'tooltips' -and $_.Bottom -le $bar.Top + 2 -and $_.Right - $_.Left -lt $screen.Bounds.Width / 2
        } | Select-Object -First 1
        $null -ne $script:menu
      }
      Picture 'menu'
      Say "the menu is at $($menu.Left),$($menu.Top) $($menu.Right),$($menu.Bottom)"
      [Win]::Click($menu.Left + 40, $menu.Bottom - 14)
    }
    Say 'passed'
  } catch {
    Say "FAIL $_"
    exit 1
  }
  exit 0
}

# From here on: the Windows desktop.
$failed = $true
$free = [Win]::FreeScreen()
$shell = (Get-Process -Id $PID).Path

function On-Screen { [Win]::InputDesktop() }
function Browsers { @(Get-Process 'Swarm Browser' -ErrorAction SilentlyContinue) }
function Parts { @(Get-CimInstance Win32_Process -Filter "Name = 'SwarmOS.exe'") }
# What SwarmOS asks or says in Windows.
function Box { [Win]::Windows() | Where-Object { $_.Class -eq '#32770' -and $_.Title -eq 'SwarmOS' } | Select-Object -First 1 }

# Whether no other window lies over a part of this one.
function In-Front($window) {
  foreach ($other in [Win]::Windows()) {
    if ($other.Handle -eq $window.Handle) { return $true }
    if ($other.Left -lt $window.Right -and $other.Right -gt $window.Left -and $other.Top -lt $window.Bottom -and $other.Bottom -gt $window.Top) { return $false }
  }
  $false
}

# Where a program's button is in Windows' bar, as x and y of its middle.
function Bar-Button([string]$name) {
  $automation = [System.Windows.Automation.AutomationElement]
  $all = [System.Windows.Automation.TreeScope]::Descendants
  $bar = $automation::RootElement.FindFirst([System.Windows.Automation.TreeScope]::Children,
    [System.Windows.Automation.PropertyCondition]::new($automation::ClassNameProperty, 'Shell_TrayWnd'))
  if (-not $bar) { return $null }
  foreach ($button in $bar.FindAll($all, [System.Windows.Automation.Condition]::TrueCondition)) {
    if ($button.Current.Name -match "^$name( - |$)" -and -not $button.Current.BoundingRectangle.IsEmpty) {
      $place = $button.Current.BoundingRectangle
      return @([int]($place.Left + $place.Width / 2), [int]($place.Top + $place.Height / 2))
    }
  }
  $null
}

function Away([string]$as) {
  Look-Inside $as
  Wait-For 'Windows for a moment' 20 { (On-Screen) -eq 'Default' }
  Wait-For 'windows in Windows to get their own room' 20 { [Win]::FreeScreen() -eq $free }
  if ((Parts).Count -ne 2 -or (Browsers).Count -eq 0) { throw 'SwarmOS did not stay open while Windows was looked at' }
}

# Looks at the SwarmOS desktop from a copy of this script that runs there.
function Look-Inside([string]$as) {
  $id = [Win]::StartOn('SwarmOS', "`"$shell`" -NoProfile -File `"$PSCommandPath`" -App `"$App`" -Pictures `"$Pictures`" -Inside $as")
  $log = Join-Path $Pictures "$as.log"
  Wait-For "the look at SwarmOS ($as)" 300 { -not (Get-Process -Id $id -ErrorAction SilentlyContinue) }
  if (Test-Path $log) { Get-Content $log | ForEach-Object { Write-Host "  ${as}: $_" } }
  if (-not (Test-Path $log) -or (Get-Content $log)[-1] -ne 'passed') { throw "SwarmOS did not look right ($as)" }
}

function Open-SwarmOS {
  $guard = Start-Process -FilePath $App -PassThru
  # With the browser open in Windows it asks first. Enter says yes.
  Wait-For 'the SwarmOS desktop' 120 {
    $guard.Refresh()
    if ($guard.HasExited) { throw "SwarmOS ended at once, with $($guard.ExitCode)" }
    $box = Box
    if ((On-Screen) -ne 'SwarmOS' -and $box -and [Win]::Forward($box.Handle)) {
      Picture 'question'
      [Win]::Press(0x0D)
      Start-Sleep 1
    }
    (On-Screen) -eq 'SwarmOS'
  }
  $guard
}

function Back-In-Windows([string]$after) {
  Wait-For "Windows to be back on the screen after $after" 30 { (On-Screen) -eq 'Default' }
  Wait-For "Swarm Browser to end after $after" 30 { (Browsers).Count -eq 0 }
  Wait-For "SwarmOS to end after $after" 100 { (Parts).Count -eq 0 }
  if ([Win]::FreeScreen() -ne $free) { throw "After $after, windows may fill $([Win]::FreeScreen()) of the screen. Before, it was $free." }
  Write-Host "$after`: Windows is back, and nothing of SwarmOS still runs"
}

try {
  $browser = Join-Path $env:LOCALAPPDATA 'Programs\Swarm Browser\Swarm Browser.exe'
  if (-not (Test-Path $browser)) { throw 'Swarm Browser is not installed' }
  Write-Host "On the screen: $(On-Screen). Windows may fill $free."

  Write-Host '== opened, used and left'
  # As most people have it: the browser is open in Windows.
  Start-Process -FilePath $browser
  Wait-For 'Swarm Browser to open in Windows' 180 { [Win]::Windows() | Where-Object { $_.Title -match 'Swarm Browser$' } }
  $guard = Open-SwarmOS
  # To Windows for a moment, by the keys for that. Back by its button in Windows' bar, and by starting SwarmOS again.
  Away 'away'
  $button = $null
  Wait-For 'the button of SwarmOS in the bar of Windows' 30 { $script:button = Bar-Button 'SwarmOS'; $null -ne $script:button }
  Picture 'away'
  Write-Host "The button of SwarmOS is at $button"
  [Win]::Click($button[0], $button[1])
  Wait-For 'SwarmOS to be back on the screen by its button' 20 { (On-Screen) -eq 'SwarmOS' }
  Away 'away-again'
  $again = Start-Process -FilePath $App -PassThru
  Wait-For 'SwarmOS to be back on the screen by starting it again' 20 { (On-Screen) -eq 'SwarmOS' }
  $again.WaitForExit()
  Look-Inside 'leave'
  Back-In-Windows 'leaving'
  $guard.WaitForExit()
  if ($guard.ExitCode -ne 0) { throw "SwarmOS ended with $($guard.ExitCode)" }

  Write-Host '== the desktop of SwarmOS is ended'
  $guard = Open-SwarmOS
  Look-Inside 'look'
  Parts | Where-Object CommandLine -match '--desktop' | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
  Wait-For 'Windows to be back on the screen' 30 { (On-Screen) -eq 'Default' }
  # It says what happened, and waits for an answer.
  Wait-For 'the words about it' 30 { $null -ne (Box) }
  Wait-For 'the words about it to be in front of the other windows' 30 { In-Front (Box) }
  Picture 'ended'
  [Win]::Close((Box).Handle)
  Back-In-Windows 'its desktop was ended'

  Write-Host '== the part in Windows is ended'
  $guard = Open-SwarmOS
  Look-Inside 'look-again'
  Stop-Process -Id $guard.Id -Force
  Back-In-Windows 'its part in Windows was ended'

  Picture 'windows'
  $failed = $false
  Write-Host 'SwarmOS opened over Windows, and gave Windows back every time.'
} finally {
  if ($failed) {
    Write-Host "On the screen: $(On-Screen)"
    Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'SwarmOS|Swarm Browser' } | ForEach-Object { Write-Host "  $($_.ProcessId) $($_.CommandLine)" }
    $notes = Join-Path $env:TEMP 'SwarmOS.log'
    if (Test-Path $notes) { Get-Content $notes | ForEach-Object { Write-Host "  note: $_" } }
    Get-ChildItem $Pictures -Filter *.log | ForEach-Object { Get-Content $_ | ForEach-Object { Write-Host "  $_" } }
    [void][Win]::ShowDesktop('Default')
    try { Picture 'failed' } catch { Write-Host "No picture: $_" }
  }
  if ($Show) {
    $jpeg = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object MimeType -eq 'image/jpeg'
    $how = [System.Drawing.Imaging.EncoderParameters]::new(1)
    $how.Param[0] = [System.Drawing.Imaging.EncoderParameter]::new([System.Drawing.Imaging.Encoder]::Quality, 60L)
    Get-ChildItem $Pictures -Filter *.png | ForEach-Object {
      $image = [System.Drawing.Image]::FromFile($_.FullName)
      $bytes = [System.IO.MemoryStream]::new()
      $image.Save($bytes, $jpeg, $how)
      $image.Dispose()
      $text = [Convert]::ToBase64String($bytes.ToArray())
      for ($at = 0; $at -lt $text.Length; $at += 4000) { Write-Host "picture $($_.BaseName) $($text.Substring($at, [Math]::Min(4000, $text.Length - $at)))" }
    }
  }
}
