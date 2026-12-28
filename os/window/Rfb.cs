using System;
using System.IO;
using System.Text;

namespace SwarmOS.Window;

/// <summary>What the screen of the virtual machine is drawn on, and told to.</summary>
interface ISurface
{
    /// <summary>The screen has this size from now on. Whatever was drawn is void.</summary>
    void Sized(int width, int height);

    /// <summary>Rows of pixels, four bytes each (blue, green, red, nothing), for the place given.</summary>
    void Drawn(int x, int y, int width, int rows, byte[] pixels);

    /// <summary>All of one update has been drawn.</summary>
    void Shown();

    /// <summary>The pointer looks like this now: four bytes a pixel (blue, green, red, how solid). Nothing wide means no pointer.</summary>
    void Pointer(int width, int height, int hotX, int hotY, byte[] pixels);

    /// <summary>The lights of the keyboard: 1 scroll lock, 2 num lock, 4 caps lock.</summary>
    void Lights(int lights);
}

/// <summary>
/// Speaks to the screen QEMU offers (its VNC server, the RFB protocol): takes what is drawn, and sends the mouse, the keys and
/// the size the screen should have. Only what QEMU itself offers is used, and no part of it knows about Windows.
/// </summary>
sealed class Rfb
{
    const int Raw = 0, DesktopSize = -223, ExtendedDesktopSize = -308, RichCursor = -239, AlphaCursor = -314,
        ExtendedKeys = -258, PointerKind = -257, Leds = -261;

    readonly Stream stream;
    readonly ISurface surface;
    readonly object sending = new();
    readonly byte[] small = new byte[32];
    byte[] rows = new byte[1 << 16];
    bool canResize;

    public int Width { get; private set; }
    public int Height { get; private set; }

    public Rfb(Stream stream, ISurface surface)
    {
        this.stream = stream;
        this.surface = surface;
    }

    /// <summary>Greets, then takes what QEMU draws until the link ends, which throws.</summary>
    public void Run()
    {
        // Both say which protocol they speak. QEMU offers 3.8.
        Fill(small, 12);
        if (Encoding.ASCII.GetString(small, 0, 4) != "RFB ") throw new IOException("That is not the screen of a virtual machine.");
        Send(Encoding.ASCII.GetBytes("RFB 003.008\n"));
        // Ways to prove who we are. The door is a file only this person can reach, so QEMU asks for none (1).
        var ways = Byte();
        if (ways == 0) throw new IOException($"The virtual machine refused: {Words()}");
        var none = false;
        Fill(small, ways);
        for (var at = 0; at < ways; at++) none |= small[at] == 1;
        if (!none) throw new IOException("The screen of the virtual machine wants a password, and none was set.");
        Send([1]);
        if (Number() != 0) throw new IOException($"The virtual machine refused: {Words()}");
        Send([1]); // shared: nobody else is thrown out, and nobody else is there
        Width = Short();
        Height = Short();
        Fill(small, 16);
        Words();

        // Pixels as Windows keeps them: blue, green, red and a byte of nothing.
        Send([0, 0, 0, 0, 32, 24, 0, 1, 0, 255, 0, 255, 0, 255, 16, 8, 0, 0, 0, 0]);
        int[] can = [Raw, DesktopSize, ExtendedDesktopSize, AlphaCursor, RichCursor, ExtendedKeys, PointerKind, Leds];
        var list = new byte[4 + can.Length * 4];
        list[0] = 2;
        Put(list, 2, (ushort)can.Length);
        for (var at = 0; at < can.Length; at++) Put(list, 4 + at * 4, can[at]);
        Send(list);

        surface.Sized(Width, Height);
        Ask(whole: true);
        while (true)
        {
            switch (Byte())
            {
                case 0:
                    Update();
                    break;
                case 1: // colors by number: never with the pixels asked for above, but read it away
                    Fill(small, 5);
                    Skip(Get16(small, 3) * 6);
                    break;
                case 2: // a beep
                    break;
                case 3: // text that was copied in SwarmOS
                    Fill(small, 3);
                    Skip(Number());
                    break;
                case var other:
                    throw new IOException($"The virtual machine said something unknown ({other}).");
            }
        }
    }

    void Update()
    {
        Byte();
        var whole = false;
        for (var left = Short(); left > 0; left--)
        {
            int x = Short(), y = Short(), width = Short(), height = Short(), kind = Number();
            switch (kind)
            {
                case Raw:
                    Pixels(x, y, width, height);
                    break;
                case DesktopSize:
                    whole |= Resized(width, height);
                    break;
                case ExtendedDesktopSize:
                    // How many screens, and where each is. There is one, and its size is the whole.
                    canResize = true;
                    Fill(small, 4);
                    Skip(small[0] * 16);
                    // With x set this answers our own asking, and y says what became of it: 4 is "passed on", and the new
                    // size comes later by itself. Without, the screen has changed.
                    if (x == 0) whole |= Resized(width, height);
                    else if (y != 4) canResize = false;
                    break;
                case RichCursor:
                {
                    // Pixels as the screen's, and one bit a pixel for whether it shows.
                    var picture = new byte[width * height * 4];
                    Fill(picture, picture.Length);
                    var line = (width + 7) / 8;
                    var shows = new byte[line * height];
                    Fill(shows, shows.Length);
                    for (var row = 0; row < height; row++)
                    {
                        for (var column = 0; column < width; column++)
                        {
                            picture[(row * width + column) * 4 + 3] = (shows[row * line + column / 8] & (0x80 >> (column % 8))) != 0 ? (byte)255 : (byte)0;
                        }
                    }
                    surface.Pointer(width, height, x, y, picture);
                    break;
                }
                case AlphaCursor:
                {
                    if (Number() != Raw) throw new IOException("The pointer came in a form that was not asked for.");
                    // Blue, green, red and how solid, as QEMU keeps it: each color already dimmed by how solid it is,
                    // which Windows wants undone.
                    var picture = new byte[width * height * 4];
                    Fill(picture, picture.Length);
                    for (var at = 0; at < picture.Length; at += 4)
                    {
                        int solid = picture[at + 3];
                        for (var color = 0; color < 3; color++) picture[at + color] = Undim(picture[at + color], solid);
                    }
                    surface.Pointer(width, height, x, y, picture);
                    break;
                }
                case Leds:
                    surface.Lights(Byte());
                    break;
                case ExtendedKeys:
                case PointerKind:
                    break;
                default:
                    throw new IOException($"The virtual machine drew in a way that was not asked for ({kind}).");
            }
        }
        surface.Shown();
        Ask(whole);
    }

    static byte Undim(byte color, int solid) => solid == 0 ? (byte)0 : (byte)Math.Min(255, color * 255 / solid);

    bool Resized(int width, int height)
    {
        if (width == Width && height == Height) return false;
        Width = width;
        Height = height;
        surface.Sized(width, height);
        return true;
    }

    void Pixels(int x, int y, int width, int height)
    {
        if (x + width > Width || y + height > Height) throw new IOException("The virtual machine drew outside its screen.");
        if (width == 0) return;
        var line = width * 4;
        if (rows.Length < line) rows = new byte[line];
        var fit = rows.Length / line;
        for (var done = 0; done < height;)
        {
            var now = Math.Min(fit, height - done);
            Fill(rows, now * line);
            surface.Drawn(x, y + done, width, now, rows);
            done += now;
        }
    }

    /// <summary>Asks for what changed, or for everything.</summary>
    void Ask(bool whole)
    {
        var ask = new byte[10];
        ask[0] = 3;
        ask[1] = whole ? (byte)0 : (byte)1;
        Put(ask, 6, (ushort)Width);
        Put(ask, 8, (ushort)Height);
        Send(ask);
    }

    /// <summary>The mouse: where it is on the screen, and which buttons are down (1 left, 2 middle, 4 right, 8 and 16 the wheel).</summary>
    public void Mouse(int x, int y, int buttons)
    {
        var mouse = new byte[6];
        mouse[0] = 5;
        mouse[1] = (byte)buttons;
        Put(mouse, 2, (ushort)Math.Max(0, Math.Min(Width - 1, x)));
        Put(mouse, 4, (ushort)Math.Max(0, Math.Min(Height - 1, y)));
        Send(mouse);
    }

    /// <summary>A key by its place on the keyboard, not by its letter: the number PCs give it, with 0x80 added for the second set.</summary>
    public void Key(int place, bool down)
    {
        var key = new byte[12];
        key[0] = 255;
        Put(key, 2, (ushort)(down ? 1 : 0));
        Put(key, 8, place);
        Send(key);
    }

    /// <summary>Asks SwarmOS for a screen of this size. It follows when it can.</summary>
    public void Resize(int width, int height)
    {
        if (!canResize || (width == Width && height == Height)) return;
        var size = new byte[24];
        size[0] = 251;
        Put(size, 2, (ushort)width);
        Put(size, 4, (ushort)height);
        size[6] = 1;
        Put(size, 16, (ushort)width);
        Put(size, 18, (ushort)height);
        Send(size);
    }

    void Send(byte[] bytes)
    {
        lock (sending)
        {
            stream.Write(bytes, 0, bytes.Length);
            stream.Flush();
        }
    }

    void Fill(byte[] into, int count)
    {
        for (var have = 0; have < count;)
        {
            var got = stream.Read(into, have, count - have);
            if (got <= 0) throw new EndOfStreamException("The virtual machine closed its screen.");
            have += got;
        }
    }

    void Skip(int count)
    {
        for (var buffer = new byte[4096]; count > 0; count -= Math.Min(count, buffer.Length)) Fill(buffer, Math.Min(count, buffer.Length));
    }

    int Byte()
    {
        Fill(small, 1);
        return small[0];
    }

    int Short()
    {
        Fill(small, 2);
        return Get16(small, 0);
    }

    int Number()
    {
        Fill(small, 4);
        return small[0] << 24 | small[1] << 16 | small[2] << 8 | small[3];
    }

    string Words()
    {
        var length = Number();
        if (length is < 0 or > 4096) throw new IOException("The virtual machine said too much.");
        var words = new byte[length];
        Fill(words, length);
        return Encoding.UTF8.GetString(words);
    }

    static int Get16(byte[] from, int at) => from[at] << 8 | from[at + 1];

    static void Put(byte[] into, int at, ushort value)
    {
        into[at] = (byte)(value >> 8);
        into[at + 1] = (byte)value;
    }

    static void Put(byte[] into, int at, int value)
    {
        into[at] = (byte)(value >> 24);
        into[at + 1] = (byte)(value >> 16);
        into[at + 2] = (byte)(value >> 8);
        into[at + 3] = (byte)value;
    }
}
