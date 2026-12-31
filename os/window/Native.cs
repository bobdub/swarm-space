using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

namespace System.Runtime.CompilerServices
{
    /// <summary>Records need this, and the .NET of Windows has none.</summary>
    static class IsExternalInit;
}

namespace SwarmOS.Window
{
    /// <summary>What Windows offers beyond .NET.</summary>
    static class Native
    {
        public const int WM_SYSCOMMAND = 0x112, WM_HOTKEY = 0x312, WM_CLOSE = 0x10;
        public const int SW_RESTORE = 9;
        public static readonly IntPtr HWND_BROADCAST = new(0xffff);

        /// <summary>Sent to every window by a second start, so that the one that is open comes forward.</summary>
        public static readonly int Forward = RegisterWindowMessage("SwarmOS-Linux-forward");

        [StructLayout(LayoutKind.Sequential)]
        struct MEMORYSTATUSEX
        {
            public int dwLength, dwMemoryLoad;
            public ulong ullTotalPhys, ullAvailPhys, ullTotalPageFile, ullAvailPageFile, ullTotalVirtual, ullAvailVirtual, ullAvailExtendedVirtual;
        }

        [StructLayout(LayoutKind.Sequential)]
        struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
        {
            public long PerProcessUserTimeLimit, PerJobUserTimeLimit;
            public uint LimitFlags;
            public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize;
            public uint ActiveProcessLimit;
            public UIntPtr Affinity;
            public uint PriorityClass, SchedulingClass;
            public ulong ReadOperationCount, WriteOperationCount, OtherOperationCount, ReadTransferCount, WriteTransferCount, OtherTransferCount;
            public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct BITMAPINFOHEADER
        {
            public int biSize, biWidth, biHeight;
            public short biPlanes, biBitCount;
            public int biCompression, biSizeImage, biXPelsPerMeter, biYPelsPerMeter, biClrUsed, biClrImportant;
        }

        [StructLayout(LayoutKind.Sequential)]
        struct ICONINFO
        {
            public bool fIcon;
            public int xHotspot, yHotspot;
            public IntPtr hbmMask, hbmColor;
        }

        [StructLayout(LayoutKind.Sequential)]
        struct MSG
        {
            public IntPtr hwnd;
            public int message;
            public IntPtr wParam, lParam;
            public int time, x, y;
        }

        public const int SRCCOPY = 0xCC0020, COLORONCOLOR = 3, HALFTONE = 4;

        [DllImport("gdi32.dll")] public static extern IntPtr CreateCompatibleDC(IntPtr like);
        [DllImport("gdi32.dll")] public static extern IntPtr CreateDIBSection(IntPtr dc, ref BITMAPINFOHEADER about, int colors, out IntPtr bits, IntPtr section, int offset);
        [DllImport("gdi32.dll")] public static extern IntPtr SelectObject(IntPtr dc, IntPtr thing);
        [DllImport("gdi32.dll")] public static extern bool DeleteObject(IntPtr thing);
        [DllImport("gdi32.dll")] public static extern bool DeleteDC(IntPtr dc);
        [DllImport("gdi32.dll")] public static extern bool BitBlt(IntPtr to, int x, int y, int width, int height, IntPtr from, int fromX, int fromY, int how);
        [DllImport("gdi32.dll")] public static extern bool StretchBlt(IntPtr to, int x, int y, int width, int height, IntPtr from, int fromX, int fromY, int fromWidth, int fromHeight, int how);
        [DllImport("gdi32.dll")] public static extern int SetStretchBltMode(IntPtr dc, int mode);
        [DllImport("user32.dll")] public static extern int MapVirtualKey(int key, int how);
        [DllImport("user32.dll")] static extern bool PeekMessage(out MSG message, IntPtr window, int first, int last, int remove);
        [DllImport("user32.dll")] static extern int GetMessageTime();
        [DllImport("user32.dll", SetLastError = true)] static extern bool GetIconInfo(IntPtr icon, out ICONINFO about);
        [DllImport("user32.dll", SetLastError = true)] static extern IntPtr CreateIconIndirect(ref ICONINFO about);
        [DllImport("user32.dll")] public static extern bool DestroyIcon(IntPtr icon);
        [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
        [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr window, int message, IntPtr w, IntPtr l);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int RegisterWindowMessage(string name);
        [DllImport("user32.dll")] public static extern bool RegisterHotKey(IntPtr window, int id, uint modifiers, uint key);
        [DllImport("user32.dll")] public static extern bool UnregisterHotKey(IntPtr window, int id);
        [DllImport("winmm.dll")] static extern uint waveOutGetNumDevs();
        [DllImport("kernel32.dll")] static extern bool GlobalMemoryStatusEx(ref MEMORYSTATUSEX status);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateJobObject(IntPtr security, string? name);
        [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr job, int kind, ref JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits, int size);
        [DllImport("kernel32.dll", SetLastError = true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
        [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr LoadLibrary(string name);
        [DllImport("kernel32.dll")] static extern bool IsProcessorFeaturePresent(int feature);
        [DllImport("WinHvPlatform.dll")] static extern int WHvGetCapability(int code, out int value, uint size, out uint written);

        /// <summary>The memory of this computer, in megabytes.</summary>
        public static long Memory
        {
            get
            {
                var status = new MEMORYSTATUSEX { dwLength = Marshal.SizeOf(typeof(MEMORYSTATUSEX)) };
                return GlobalMemoryStatusEx(ref status) ? (long)(status.ullTotalPhys >> 20) : 8192;
            }
        }

        /// <summary>Whether this computer has anything to play sound on.</summary>
        public static bool HasSound => waveOutGetNumDevs() > 0;

        /// <summary>Whether the file of Windows' part for virtual machines is here. Windows 10 can have the file while the part is off
        /// (Hypervisor.TurnedOn), so its absence says more than its presence.</summary>
        public static bool HasHypervisorPlatform => LoadLibrary("WinHvPlatform.dll") != IntPtr.Zero;

        /// <summary>Whether it also works: the processor's help has to be on, and Windows started with it.</summary>
        public static bool HypervisorWorks
        {
            get
            {
                if (!HasHypervisorPlatform) return false;
                try
                {
                    return WHvGetCapability(0 /* hypervisor present */, out var present, 4, out _) == 0 && present != 0;
                }
                catch (Exception missing) when (missing is DllNotFoundException or EntryPointNotFoundException)
                {
                    return false;
                }
            }
        }

        /// <summary>Whether virtualization is switched on in the computer's own settings (BIOS or UEFI). Only tells while no hypervisor runs.</summary>
        public static bool VirtualizationOn => IsProcessorFeaturePresent(21 /* PF_VIRT_FIRMWARE_ENABLED */);

        /// <summary>Whether the Ctrl that was just announced is the one Windows makes up for the AltGr key: that key follows at once.</summary>
        public static bool AltGrFollows(IntPtr window) =>
            PeekMessage(out var next, window, 0x100, 0x109, 0) && next.message is 0x100 or 0x104 && next.wParam == new IntPtr(0x12)
            && (next.lParam.ToInt64() >> 24 & 1) == 1 && next.time == GetMessageTime();

        /// <summary>A pointer for the mouse from a picture. It is given back with DestroyIcon.</summary>
        public static IntPtr Pointer(System.Drawing.Bitmap picture, int hotX, int hotY)
        {
            var icon = picture.GetHicon();
            try
            {
                if (!GetIconInfo(icon, out var about)) throw new Win32Exception();
                about.fIcon = false;
                about.xHotspot = hotX;
                about.yHotspot = hotY;
                var pointer = CreateIconIndirect(ref about);
                DeleteObject(about.hbmMask);
                DeleteObject(about.hbmColor);
                return pointer != IntPtr.Zero ? pointer : throw new Win32Exception();
            }
            finally
            {
                DestroyIcon(icon);
            }
        }

        /// <summary>What runs in it ends when this program ends in any way: no virtual machine may go on where nobody sees it.</summary>
        public sealed class Job : IDisposable
        {
            readonly IntPtr handle;

            public Job()
            {
                handle = CreateJobObject(IntPtr.Zero, null);
                var limits = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION { LimitFlags = 0x2000 /* end all when the job is closed */ };
                if (handle == IntPtr.Zero || !SetInformationJobObject(handle, 9, ref limits, Marshal.SizeOf(limits))) throw new Win32Exception();
            }

            public void Add(Process process)
            {
                if (!AssignProcessToJobObject(handle, process.Handle)) throw new Win32Exception();
            }

            public void Dispose() => CloseHandle(handle);
        }
    }
}
