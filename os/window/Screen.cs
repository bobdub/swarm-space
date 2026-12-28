using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

namespace SwarmOS.Window;

/// <summary>
/// The screen of SwarmOS, drawn by this program itself: QEMU runs without a window of its own and offers its screen on a socket
/// (Rfb.cs). What it draws is kept in one picture and copied to the window. The mouse and the keys that land here go back the
/// same way, the keys by their place on the keyboard, so SwarmOS's own choice of layout decides what they write.
/// </summary>
sealed class Screen : Control, ISurface
{
    const int WM_KEYDOWN = 0x100, WM_KEYUP = 0x101, WM_CHAR = 0x102, WM_SYSKEYDOWN = 0x104, WM_SYSKEYUP = 0x105, WM_UNICHAR = 0x109, WM_SYSCOMMAND = 0x112;
    const int VK_CONTROL = 0x11, VK_MENU = 0x12, VK_PAUSE = 0x13, VK_SNAPSHOT = 0x2C, VK_LWIN = 0x5B, VK_RWIN = 0x5C, VK_NUMLOCK = 0x90;

    readonly object drawing = new();
    readonly System.Windows.Forms.Timer settle = new() { Interval = 250 };
    readonly HashSet<int> down = [];
    readonly Func<bool> ended;
    Thread? reader;
    Link? link;
    Rfb? rfb;
    IntPtr memory, picture, old, bits;
    int wide, high;
    Rectangle changed;
    bool waiting, shown, closed;
    int buttons, wheel;
    Cursor? pointer;
    IntPtr pointerOf;

    /// <summary>The first picture has arrived.</summary>
    public event Action? Showing;

    /// <param name="ended">Whether the virtual machine has ended, after which nothing is tried again.</param>
    public Screen(Func<bool> ended)
    {
        this.ended = ended;
        SetStyle(ControlStyles.Selectable | ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.Opaque, true);
        TabStop = true;
        settle.Tick += (_, _) =>
        {
            settle.Stop();
            // Put away, the window has no size at all, and SwarmOS keeps the one it had.
            if (ClientSize.Width < 1 || ClientSize.Height < 1 || FindForm()?.WindowState == FormWindowState.Minimized) return;
            var wanted = Wanted;
            rfb?.Resize(wanted.Width, wanted.Height);
        };
    }

    /// <summary>
    /// How many points of the monitor one point of SwarmOS takes. SwarmOS draws everything at one size, which on a very fine
    /// monitor would be too small to read, so there each of its points becomes four.
    /// </summary>
    int Zoom => DeviceDpi >= 168 ? 2 : 1;

    /// <summary>The size SwarmOS's screen should have to fill this place.</summary>
    public Size Wanted => new(Math.Max(640, ClientSize.Width / Zoom), Math.Max(480, ClientSize.Height / Zoom));

    /// <summary>Begins to look for the screen of the virtual machine, and shows it once it is there.</summary>
    public void Open()
    {
        reader = new Thread(Read) { IsBackground = true, Name = "screen" };
        reader.Start();
    }

    void Read()
    {
        string? said = null;
        while (!closed && !ended())
        {
            try
            {
                using var open = Link.Open(Link.Name);
                lock (drawing) link = open;
                rfb = new Rfb(open, this);
                Program.Note("screen: found");
                rfb.Run();
            }
            catch (Exception lost) when (lost is IOException or ObjectDisposedException)
            {
                // Until QEMU has made the socket there is nothing to find. Said once, not four times a second.
                if (said != lost.Message) Program.Note($"screen: {said = lost.Message}");
            }
            rfb = null;
            Thread.Sleep(250);
        }
    }

    // What QEMU draws, on the reader's thread.

    void ISurface.Sized(int width, int height)
    {
        lock (drawing)
        {
            Free();
            var about = new Native.BITMAPINFOHEADER { biSize = 40, biWidth = width, biHeight = -height, biPlanes = 1, biBitCount = 32 };
            memory = Native.CreateCompatibleDC(IntPtr.Zero);
            picture = Native.CreateDIBSection(memory, ref about, 0, out bits, IntPtr.Zero, 0);
            if (picture == IntPtr.Zero) throw new IOException($"There is no memory for a screen of {width} by {height}.");
            old = Native.SelectObject(memory, picture);
            wide = width;
            high = height;
            changed = new Rectangle(0, 0, width, height);
        }
        Program.Note($"screen: {width}x{height}");
        Later(() =>
        {
            Invalidate();
            // SwarmOS may have started with another size than the window has by now.
            settle.Stop();
            settle.Start();
        });
    }

    void ISurface.Drawn(int x, int y, int width, int rows, byte[] pixels)
    {
        lock (drawing)
        {
            if (bits == IntPtr.Zero || x + width > wide || y + rows > high) return;
            for (var row = 0; row < rows; row++) Marshal.Copy(pixels, row * width * 4, bits + ((y + row) * wide + x) * 4, width * 4);
            var here = new Rectangle(x, y, width, rows);
            changed = changed.IsEmpty ? here : Rectangle.Union(changed, here);
        }
    }

    void ISurface.Shown()
    {
        lock (drawing)
        {
            if (waiting || changed.IsEmpty) return;
            waiting = true;
        }
        Later(() =>
        {
            Rectangle now;
            lock (drawing)
            {
                waiting = false;
                now = changed;
                changed = Rectangle.Empty;
            }
            var (place, scale) = Place();
            var there = new Rectangle(
                place.Left + (int)Math.Floor(now.Left * scale) - 1, place.Top + (int)Math.Floor(now.Top * scale) - 1,
                (int)Math.Ceiling(now.Width * scale) + 2, (int)Math.Ceiling(now.Height * scale) + 2);
            Invalidate(there);
            if (!shown)
            {
                shown = true;
                Program.Note("the screen is in the window");
                Showing?.Invoke();
            }
        });
    }

    void ISurface.Pointer(int width, int height, int hotX, int hotY, byte[] pixels) => Later(() =>
    {
        var (before, beforeOf) = (pointer, pointerOf);
        try
        {
            // A pointer of nothing is SwarmOS hiding it, while a film plays for one.
            using var drawn = new Bitmap(Math.Max(1, width), Math.Max(1, height), PixelFormat.Format32bppArgb);
            if (width > 0 && height > 0)
            {
                var into = drawn.LockBits(new Rectangle(0, 0, width, height), ImageLockMode.WriteOnly, PixelFormat.Format32bppArgb);
                for (var row = 0; row < height; row++) Marshal.Copy(pixels, row * width * 4, into.Scan0 + row * into.Stride, width * 4);
                drawn.UnlockBits(into);
            }
            using var sized = Zoom == 1 ? null : new Bitmap(drawn.Width * Zoom, drawn.Height * Zoom, PixelFormat.Format32bppArgb);
            if (sized is not null)
            {
                using var canvas = Graphics.FromImage(sized);
                canvas.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.NearestNeighbor;
                canvas.PixelOffsetMode = System.Drawing.Drawing2D.PixelOffsetMode.Half;
                canvas.DrawImage(drawn, 0, 0, sized.Width, sized.Height);
            }
            pointerOf = Native.Pointer(sized ?? drawn, hotX * Zoom, hotY * Zoom);
            pointer = new Cursor(pointerOf);
            Cursor = pointer;
            before?.Dispose();
            // Windows keeps a pointer until it is given back, and SwarmOS changes its pointer all day.
            if (beforeOf != IntPtr.Zero) Native.DestroyIcon(beforeOf);
        }
        catch (Exception odd) when (odd is ArgumentException or System.ComponentModel.Win32Exception or ExternalException)
        {
            // Then the pointer stays as it was.
        }
    });

    void ISurface.Lights(int lights) { }

    void Later(Action what)
    {
        try
        {
            if (IsHandleCreated && !IsDisposed) BeginInvoke(what);
        }
        catch (Exception gone) when (gone is InvalidOperationException or ObjectDisposedException) { /* the window is gone already */ }
    }

    /// <summary>Where the picture is in this place, and how much larger than SwarmOS drew it: as large as fits, in the middle.</summary>
    (Rectangle place, double scale) Place()
    {
        if (wide == 0 || high == 0) return (ClientRectangle, 1);
        var scale = Math.Min(ClientSize.Width / (double)wide, ClientSize.Height / (double)high);
        // A hair off a whole number is a whole number: then every point stays sharp.
        if (Math.Abs(scale - Math.Round(scale)) < 0.01 && Math.Round(scale) >= 1) scale = Math.Round(scale);
        int width = (int)Math.Round(wide * scale), height = (int)Math.Round(high * scale);
        return (new Rectangle((ClientSize.Width - width) / 2, (ClientSize.Height - height) / 2, width, height), scale);
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        lock (drawing)
        {
            var (place, scale) = Place();
            if (memory == IntPtr.Zero)
            {
                e.Graphics.Clear(BackColor);
                return;
            }
            // What the picture does not cover, when SwarmOS has another shape than the window.
            using (var around = new Region(ClientRectangle))
            {
                around.Exclude(place);
                using var brush = new SolidBrush(Color.Black);
                e.Graphics.FillRegion(brush, around);
            }
            var to = e.Graphics.GetHdc();
            try
            {
                if (scale == 1) Native.BitBlt(to, place.Left, place.Top, wide, high, memory, 0, 0, Native.SRCCOPY);
                else
                {
                    // Whole numbers keep every point as it is. Anything between has to blend them.
                    Native.SetStretchBltMode(to, scale == Math.Round(scale) ? Native.COLORONCOLOR : Native.HALFTONE);
                    Native.StretchBlt(to, place.Left, place.Top, place.Width, place.Height, memory, 0, 0, wide, high, Native.SRCCOPY);
                }
            }
            finally
            {
                e.Graphics.ReleaseHdc(to);
            }
        }
    }

    protected override void OnResize(EventArgs e)
    {
        base.OnResize(e);
        Invalidate();
        // While the window is dragged its size changes all the time. SwarmOS is asked once it has settled.
        settle.Stop();
        settle.Start();
    }

    // The mouse.

    Point Inside(Point at)
    {
        var (place, scale) = Place();
        return new Point((int)((at.X - place.Left) / scale), (int)((at.Y - place.Top) / scale));
    }

    static int Button(MouseButtons button) => button switch
    {
        MouseButtons.Left => 1, MouseButtons.Middle => 2, MouseButtons.Right => 4, _ => 0
    };

    void Mouse(Point at, int with)
    {
        var inside = Inside(at);
        rfb?.Mouse(inside.X, inside.Y, with);
    }

    protected override void OnMouseMove(MouseEventArgs e)
    {
        base.OnMouseMove(e);
        Mouse(e.Location, buttons);
    }

    protected override void OnMouseDown(MouseEventArgs e)
    {
        base.OnMouseDown(e);
        Focus();
        buttons |= Button(e.Button);
        Mouse(e.Location, buttons);
    }

    protected override void OnMouseUp(MouseEventArgs e)
    {
        base.OnMouseUp(e);
        buttons &= ~Button(e.Button);
        Mouse(e.Location, buttons);
    }

    protected override void OnMouseWheel(MouseEventArgs e)
    {
        base.OnMouseWheel(e);
        // One notch is 120. To SwarmOS a notch is a button, pressed and let go: 8 turns up, 16 down.
        wheel += e.Delta;
        for (; Math.Abs(wheel) >= 120; wheel -= Math.Sign(wheel) * 120)
        {
            Mouse(e.Location, buttons | (wheel > 0 ? 8 : 16));
            Mouse(e.Location, buttons);
        }
    }

    // The keys.

    /// <summary>Windows Forms would keep Tab, the arrows, Enter and Alt for itself. Here they all belong to SwarmOS.</summary>
    public override bool PreProcessMessage(ref Message message) => false;

    protected override void WndProc(ref Message message)
    {
        switch (message.Msg)
        {
            case WM_KEYDOWN or WM_SYSKEYDOWN:
                Key(message, true);
                return;
            case WM_KEYUP or WM_SYSKEYUP:
                Key(message, false);
                return;
            case >= WM_CHAR and <= WM_UNICHAR:
                // The letters Windows makes of the keys. SwarmOS makes its own.
                return;
            case WM_SYSCOMMAND when (message.WParam.ToInt64() & 0xfff0) == 0xf100:
                // Alt alone would open the window's menu.
                return;
        }
        base.WndProc(ref message);
    }

    void Key(Message message, bool pressed)
    {
        int key = message.WParam.ToInt32(), about = (int)(message.LParam.ToInt64() & 0xffffffff);
        int place = about >> 16 & 0xff;
        var second = (about >> 24 & 1) != 0;
        if (place == 0) place = Native.MapVirtualKey(key, 0) & 0xff;
        switch (key)
        {
            case VK_LWIN or VK_RWIN:
                // Windows opens its own menu with these whatever is done here, so SwarmOS does not get them too.
                return;
            case VK_PAUSE:
                place = 0xC6;
                break;
            case VK_NUMLOCK:
                place = 0x45;
                break;
            case VK_SNAPSHOT:
                // Windows only says when this one is let go.
                rfb?.Key(0xB7, true);
                rfb?.Key(0xB7, false);
                return;
            case VK_CONTROL when !second && pressed && Native.AltGrFollows(Handle):
                // The key right of the space bar writes third letters on many keyboards, and Windows announces it as
                // Ctrl and Alt together. That Ctrl was never pressed.
                return;
            default:
                if (second) place |= 0x80;
                break;
        }
        if (place == 0) return;
        if (pressed) down.Add(place);
        else if (!down.Remove(place)) return;
        rfb?.Key(place, pressed);
    }

    /// <summary>Keys held while the window is left would stay held in SwarmOS for good.</summary>
    protected override void OnLostFocus(EventArgs e)
    {
        base.OnLostFocus(e);
        foreach (var place in down) rfb?.Key(place, false);
        down.Clear();
    }

    void Free()
    {
        if (memory == IntPtr.Zero) return;
        Native.SelectObject(memory, old);
        Native.DeleteObject(picture);
        Native.DeleteDC(memory);
        memory = picture = bits = IntPtr.Zero;
        wide = high = 0;
    }

    protected override void Dispose(bool disposing)
    {
        closed = true;
        lock (drawing)
        {
            link?.Dispose();
            Free();
        }
        if (disposing)
        {
            settle.Dispose();
            pointer?.Dispose();
            if (pointerOf != IntPtr.Zero) Native.DestroyIcon(pointerOf);
        }
        base.Dispose(disposing);
    }
}
