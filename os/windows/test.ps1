# Opens SwarmOS-Overlay.exe on this Windows as a person would, looks at its desktop, uses its menu (the tools, the installed programs,
# Sleep, Restart and Shut down), and leaves it again. Then it ends each of its two programs the hard way: Windows must be back
# on the screen every time, with nothing of SwarmOS still running.
# Swarm Browser has to be installed. For a machine to throw away, such as GitHub's.
#
#   ./os/windows/test.ps1 -App os/dist/windows/SwarmOS-Overlay.exe [-Pictures <folder>] [-Show]
#
# The file for ARM (SwarmOS-Overlay-arm64.exe) goes the same way, on a Windows on ARM, and has to run there as ARM.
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

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct DEVMODE
    {
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmDeviceName;
        public short dmSpecVersion, dmDriverVersion, dmSize, dmDriverExtra;
        public int dmFields, dmPositionX, dmPositionY, dmDisplayOrientation, dmDisplayFixedOutput;
        public short dmColor, dmDuplex, dmYResolution, dmTTOption, dmCollate;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmFormName;
        public short dmLogPixels;
        public int dmBitsPerPel, dmPelsWidth, dmPelsHeight, dmDisplayFlags, dmDisplayFrequency;
        public int dmICMMethod, dmICMIntent, dmMediaType, dmDitherType, dmReserved1, dmReserved2, dmPanningWidth, dmPanningHeight;
    }

    delegate bool WindowSeen(IntPtr window, IntPtr extra);

    [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(int rights, bool inherit, int process);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool GetProcessInformation(IntPtr process, int kind, out long answer, int size);

    /// <summary>The processor a running program was started for, as the mark in a file names it: 0xAA64 is ARM, 0x8664 is Intel.</summary>
    public static int Machine(int process)
    {
        IntPtr handle = OpenProcess(0x1000 /* to ask only */, false, process);
        if (handle == IntPtr.Zero) throw new Win32Exception();
        try
        {
            long answer;
            if (!GetProcessInformation(handle, 9 /* the machine */, out answer, 8)) throw new Win32Exception();
            return (int)(answer & 0xFFFF);
        }
        finally
        {
            CloseHandle(handle);
        }
    }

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
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int which);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool EnumDisplaySettings(string screen, int which, ref DEVMODE mode);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int ChangeDisplaySettings(ref DEVMODE mode, int flags);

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

    /// <summary>Width and height of the main screen. Asked anew each time.</summary>
    public static int[] Size()
    {
        return new[] { GetSystemMetrics(0), GetSystemMetrics(1) };
    }

    static IEnumerable<DEVMODE> Modes()
    {
        var now = new DEVMODE { dmSize = (short)Marshal.SizeOf(typeof(DEVMODE)) };
        if (!EnumDisplaySettings(null, -1, ref now)) yield break;
        var mode = new DEVMODE { dmSize = now.dmSize };
        for (var which = 0; EnumDisplaySettings(null, which, ref mode); which++)
            if (mode.dmBitsPerPel == now.dmBitsPerPel) yield return mode;
    }

    /// <summary>The sizes that the main screen can have, each as width and height.</summary>
    public static List<int[]> Sizes()
    {
        var found = new List<int[]>();
        foreach (var mode in Modes())
            if (!found.Exists(size => size[0] == mode.dmPelsWidth && size[1] == mode.dmPelsHeight)) found.Add(new[] { mode.dmPelsWidth, mode.dmPelsHeight });
        return found;
    }

    /// <summary>Gives the main screen another size, until the next time or the next sign-in.</summary>
    public static bool SetSize(int width, int height)
    {
        foreach (var mode in Modes())
        {
            if (mode.dmPelsWidth != width || mode.dmPelsHeight != height) continue;
            var to = mode;
            if (ChangeDisplaySettings(ref to, 0) == 0) return true;
        }
        return false;
    }

    public static void Close(IntPtr window)
    {
        PostMessage(window, 0x10, IntPtr.Zero, IntPtr.Zero);
    }

    /// <summary>Windows only lets a program take the front right after a key was pressed.</summary>
    /// <summary>The program whose window is in front, by its number.</summary>
    public static int Front()
    {
        int process;
        GetWindowThreadProcessId(GetForegroundWindow(), out process);
        return process;
    }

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
  $size = [Win]::Size()
  $image = [System.Drawing.Bitmap]::new($size[0], $size[1])
  $canvas = [System.Drawing.Graphics]::FromImage($image)
  $canvas.CopyFromScreen(0, 0, 0, 0, $image.Size)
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
  # Opens the menu of the bar and returns its window.
  function Open-Menu($bar) {
    $high = $bar.Bottom - $bar.Top
    [Win]::Click($bar.Left + [int]($high * 50 / 36), $bar.Top + [int]($high / 2))
    $script:menu = $null
    Wait-For 'the menu of the bar' 20 {
      $script:menu = [Win]::Windows() | Where-Object {
        $_.Process -eq $bar.Process -and $_.Title -eq '' -and $_.Class -notmatch 'tooltips' -and $_.Bottom -le $bar.Top + 2 -and $_.Right - $_.Left -lt $screen[0] / 2
      } | Select-Object -First 1
      $null -ne $script:menu
    }
    Start-Sleep -Milliseconds 400
    $script:menu
  }
  # Goes through an open menu with the keys, as a person without a mouse would. 0x26 up, 0x28 down, 0x27 right, 0x0D Enter.
  function Keys([byte[]]$keys) {
    foreach ($key in $keys) { [Win]::Press($key); Start-Sleep -Milliseconds 250 }
  }
  # By the words in its title, or by its kind of window where the title is not ours to choose.
  function Tool-Window([string]$title) { [Win]::Windows() | Where-Object { $_.Title -match $title -or $_.Class -eq $title } | Select-Object -First 1 }
  try {
    if ($Inside -eq 'away') {
      # The very first start on this computer shows the welcome, over the browser. It can be skipped.
      Wait-For 'the welcome' 120 { $null -ne (Tool-Window '^Welcome to SWARM') }
      Start-Sleep 1
      Picture 'welcome'
      [Win]::Close((Tool-Window '^Welcome to SWARM').Handle)
      Wait-For 'the welcome to close' 20 { $null -eq (Tool-Window '^Welcome to SWARM') }
      Say 'the welcome was shown and skipped'
    } elseif (Tool-Window '^Welcome to SWARM') {
      throw 'the welcome came a second time'
    }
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
    # The bar along the bottom, and the browser in all the room above it. After a change of the screen that takes a moment.
    $screen = [Win]::Size()
    $bar = $null
    $wrong = 'nothing was looked at'
    $settled = [Diagnostics.Stopwatch]::StartNew()
    while ($wrong -and $settled.Elapsed.TotalSeconds -lt 30) {
      $all = [Win]::Windows()
      $bar = $all | Where-Object Title -eq 'SwarmOS bar' | Select-Object -First 1
      $page = $all | Where-Object { $_.Title -match 'Imagination.* - Swarm Browser$' } | Select-Object -First 1
      $free = [Win]::FreeScreen()
      $wrong = if (-not $page -or $colors -le 500) { 'the page is not there' }
        elseif (-not $bar) { 'the bar is not there' }
        elseif ($bar.Bottom -ne $screen[1] -or $bar.Left -ne 0 -or $bar.Right -ne $screen[0]) { 'the bar is not along the bottom' }
        elseif ($free -ne "0,0,$($screen[0]),$($bar.Top)") { "windows may fill $free of the screen, but the bar begins at $($bar.Top)" }
        # A maximized window has a frame that reaches a little beyond its screen.
        elseif (-not $page.Zoomed -or $page.Top -gt 0 -or $page.Left -gt 0 -or $page.Right -lt $screen[0] -or $page.Bottom -lt $bar.Top -or $page.Bottom -gt $bar.Top + 24) {
          'the browser does not fill the screen above the bar'
        }
      if ($wrong) { Start-Sleep -Milliseconds 250 }
    }
    Picture $Inside
    Say "the page has $colors colors, on a screen of $($screen[0])x$($screen[1]), after $([int]$clock.Elapsed.TotalSeconds) seconds"
    [Win]::Windows() | ForEach-Object { Say "  window '$($_.Title)' $($_.Class) $($_.Left),$($_.Top) $($_.Right),$($_.Bottom) zoomed: $($_.Zoomed)" }
    if ($wrong) { throw $wrong }

    if ($Inside -eq 'away') {
      [Win]::Press(0x11, 0x12, 0x08) # Ctrl+Alt+Backspace
    }
    if ($Inside -eq 'tools') {
      # The menu is the first thing on the bar. Tools is its second line, and Applications its third.
      $menu = Open-Menu $bar
      Picture 'menu'
      Say "the menu is at $($menu.Left),$($menu.Top) $($menu.Right),$($menu.Bottom)"
      $tools = @(
        @('Files', ' - Files$', @(0x28, 0x28, 0x27, 0x0D)),
        @('Calculator', '^Calculator$', @(0x28, 0x28, 0x27, 0x28, 0x0D)),
        @('Terminal', 'ConsoleWindowClass', @(0x28, 0x28, 0x27, 0x28, 0x28, 0x0D)),
        @('Text editor', ' - Text editor$', @(0x28, 0x28, 0x27, 0x28, 0x28, 0x28, 0x0D))
      )
      foreach ($tool in $tools) {
        if (-not $menu) { $menu = Open-Menu $bar }
        Keys $tool[2]
        $menu = $null
        Wait-For "the window of $($tool[0])" 30 { $null -ne (Tool-Window $tool[1]) }
        Start-Sleep 1
        Picture ($tool[0].ToLower() -replace ' ', '-')
        $window = Tool-Window $tool[1]
        Say "$($tool[0]) opened: '$($window.Title)' $($window.Left),$($window.Top) $($window.Right),$($window.Bottom)"
        # The calculator stays, so that Restart has something to close.
        if ($tool[0] -ne 'Calculator') {
          [Win]::Close($window.Handle)
          Wait-For "$($tool[0]) to close" 20 { $null -eq (Tool-Window $tool[1]) }
        }
      }
      # The programs of this computer. The list is made when it is first opened.
      $menu = Open-Menu $bar
      Keys @(0x28, 0x28, 0x28, 0x27)
      $lists = @()
      Wait-For 'the list of programs' 60 {
        $script:lists = @([Win]::Windows() | Where-Object { $_.Process -eq $bar.Process -and $_.Title -eq '' -and $_.Class -notmatch 'tooltips' -and $_.Right - $_.Left -lt $screen[0] / 2 })
        $script:lists.Count -ge 2
      }
      Picture 'applications'
      Say "the menu and the list of programs: $($lists.Count) windows"
      Keys @(0x1B, 0x1B, 0x1B)
    }
    if ($Inside -eq 'sleep') {
      # The second line from the bottom of the menu.
      [void](Open-Menu $bar)
      Keys @(0x26, 0x26, 0x0D)
    }
    if ($Inside -eq 'restart') {
      [void](Open-Menu $bar)
      Keys @(0x26, 0x26, 0x26, 0x0D)
    }
    if ($Inside -eq 'leave') {
      # Shut down is the last line of the menu.
      $menu = Open-Menu $bar
      [Win]::Click($menu.Left + 40, $menu.Bottom - 14)
    }
    Say 'passed'
  } catch {
    Say "FAIL $_"
    [Win]::Windows() | ForEach-Object { Say "  then: window '$($_.Title)' $($_.Class) $($_.Left),$($_.Top) $($_.Right),$($_.Bottom)" }
    try { Picture 'failed-inside' } catch { }
    exit 1
  }
  exit 0
}

# From here on: the Windows desktop.
$failed = $true
$free = [Win]::FreeScreen()
$size = [Win]::Size()
$shell = (Get-Process -Id $PID).Path

function On-Screen { [Win]::InputDesktop() }
function Browsers { @(Get-Process 'Swarm Browser' -ErrorAction SilentlyContinue) }
# The two programs that SwarmOS is. Its tools are the same file, started with --tool.
# The file has another name for ARM (SwarmOS-Overlay-arm64.exe), and it is tried under the name that people get.
$file = Split-Path $App -Leaf
function Parts { @(Get-CimInstance Win32_Process -Filter "Name = '$file'" | Where-Object CommandLine -notmatch '--tool') }
function Tools { @(Get-CimInstance Win32_Process -Filter "Name = '$file'" | Where-Object CommandLine -match '--tool') }
# The processor that the file says it is for.
$bytes = [IO.File]::ReadAllBytes($App)
$made = [BitConverter]::ToUInt16($bytes, [BitConverter]::ToInt32($bytes, 0x3C) + 4)
# The file for ARM is there to run as ARM. Windows could also run it as Intel, by emulation, and nobody would see the difference.
function Runs-As-Made {
  if ($made -ne 0xAA64) { return }
  $parts = Parts
  if ($parts.Count -ne 2) { throw "SwarmOS is $($parts.Count) programs instead of 2" }
  foreach ($part in $parts) {
    $runs = [Win]::Machine($part.ProcessId)
    if ($runs -ne $made) { throw ('{0} runs for the processor 0x{1:X4}, not for ARM (0xAA64)' -f $file, $runs) }
  }
  Write-Host "$file runs for ARM itself, without emulation"
}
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

# A fresh Windows 11 opens its start menu by itself, whenever its desktop comes on the screen for the first times, and nothing
# gets in front of that. A person would close it: Escape.
function Close-Start {
  if ((Get-Process -Id ([Win]::Front()) -ErrorAction SilentlyContinue).ProcessName -notmatch '^(StartMenuExperienceHost|SearchHost)$') { return }
  Write-Host 'The start menu of Windows is open, and is closed'
  [Win]::Press(0x1B)
  Start-Sleep 1
}

# What Windows' bar says it has, for when a button is not found on it.
function Bar-Names {
  $automation = [System.Windows.Automation.AutomationElement]
  $bar = $automation::RootElement.FindFirst([System.Windows.Automation.TreeScope]::Children,
    [System.Windows.Automation.PropertyCondition]::new($automation::ClassNameProperty, 'Shell_TrayWnd'))
  if (-not $bar) { return 'no bar' }
  @($bar.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition) |
    ForEach-Object { "'$($_.Current.Name)'$(if ($_.Current.BoundingRectangle.IsEmpty) { ' (no place)' })" }) -join ', '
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
    if ((On-Screen) -ne 'SwarmOS' -and $box) {
      if ([Win]::Forward($box.Handle)) {
        Picture 'question'
        [Win]::Press(0x0D)
        Start-Sleep 1
      } else {
        Close-Start
      }
    }
    (On-Screen) -eq 'SwarmOS'
  }
  $guard
}

function Back-In-Windows([string]$after) {
  Wait-For "Windows to be back on the screen after $after" 30 { (On-Screen) -eq 'Default' }
  Wait-For "Swarm Browser to end after $after" 30 { (Browsers).Count -eq 0 }
  Wait-For "SwarmOS to end after $after" 100 { (Parts).Count -eq 0 }
  Wait-For "the tools of SwarmOS to end after $after" 30 { (Tools).Count -eq 0 }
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
  Runs-As-Made
  # To Windows for a moment, by the keys for that. Back by its button in Windows' bar, and by starting SwarmOS again.
  Away 'away'
  $button = $null
  Wait-For 'the button of SwarmOS in the bar of Windows' 30 { Close-Start; $script:button = Bar-Button 'SwarmOS'; $null -ne $script:button }
  Picture 'away'
  # The screen gets larger while SwarmOS is out of sight, as when a laptop is put on a desk with a screen. Both sides have to follow.
  $larger = [Win]::Sizes() | Where-Object { $_[0] -gt $size[0] -and $_[1] -gt $size[1] } | Sort-Object { $_[0] * $_[1] } | Select-Object -First 1
  if (-not $larger) { throw "This screen can't be larger than $($size -join 'x'), so a change of its size can't be tried" }
  $room = $free -split ','
  if (-not [Win]::SetSize($larger[0], $larger[1])) { throw "The screen did not take the size $($larger -join 'x')" }
  $free = "$($room[0]),$($room[1]),$([int]$room[2] + $larger[0] - $size[0]),$([int]$room[3] + $larger[1] - $size[1])"
  Wait-For "windows in Windows to get the room of the larger screen, $free" 30 { [Win]::FreeScreen() -eq $free }
  Write-Host "The screen is $($larger -join 'x') now. Windows may fill $free."
  Wait-For 'the button of SwarmOS in the bar of Windows on the larger screen' 30 { Close-Start; $script:button = Bar-Button 'SwarmOS'; $null -ne $script:button }
  Write-Host "The button of SwarmOS is at $button"
  [Win]::Click($button[0], $button[1])
  Wait-For 'SwarmOS to be back on the screen by its button' 20 { (On-Screen) -eq 'SwarmOS' }
  # Sleep in the menu does the same as the keys. Starting SwarmOS again wakes it.
  Away 'sleep'
  $again = Start-Process -FilePath $App -PassThru
  Wait-For 'SwarmOS to be back on the screen by starting it again' 20 { (On-Screen) -eq 'SwarmOS' }
  $again.WaitForExit()
  if (-not (Select-String -Path (Join-Path $Pictures 'away.log') -Pattern 'the welcome was shown' -Quiet)) { throw 'The first start showed no welcome' }

  Write-Host '== the tools and the programs of the menu'
  Look-Inside 'tools'
  if ((Tools).Count -ne 1) { throw "After the tools were closed but the calculator, $((Tools).Count) of them run" }

  Write-Host '== restarted from the menu'
  $before = (Parts | Where-Object CommandLine -match '--desktop').ProcessId
  Look-Inside 'restart'
  Wait-For 'SwarmOS to open anew' 120 {
    $now = (Parts | Where-Object CommandLine -match '--desktop').ProcessId
    $now -and $now -ne $before -and (On-Screen) -eq 'SwarmOS'
  }
  $guard.Refresh()
  if ($guard.HasExited) { throw 'Restart ended SwarmOS' }
  if ((Tools).Count -ne 0) { throw 'A tool is still open after Restart' }
  Look-Inside 'restarted'

  Write-Host '== shut down from the menu'
  Look-Inside 'leave'
  Back-In-Windows 'shutting down'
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
    try { Write-Host "In the bar of Windows: $(Bar-Names)" } catch { Write-Host "The bar of Windows can't be read: $_" }
    Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'SwarmOS|Swarm Browser|conhost|^cmd|OpenConsole|WindowsTerminal' -and $_.CommandLine -notmatch '--type=' } | ForEach-Object { Write-Host "  $($_.ProcessId) $($_.CommandLine)" }
    $notes = Join-Path $env:TEMP 'SwarmOS.log'
    if (Test-Path $notes) { Get-Content $notes | ForEach-Object { Write-Host "  note: $_" } }
    Get-ChildItem $Pictures -Filter *.log | ForEach-Object { Get-Content $_ | ForEach-Object { Write-Host "  $_" } }
    [void][Win]::ShowDesktop('Default')
    try { Picture 'failed' } catch { Write-Host "No picture: $_" }
  }
  if (([Win]::Size() -join 'x') -ne ($size -join 'x')) { [void][Win]::SetSize($size[0], $size[1]) }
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
