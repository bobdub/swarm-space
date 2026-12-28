using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

namespace SwarmOS.Window;

/// <summary>
/// The way to the screen of the virtual machine: a socket that is a file in SwarmOS's own folder (Machine.cs), which only this
/// person's programs can reach. Windows has had these since 2018, and the .NET that comes with Windows does not know them, so
/// this asks Windows itself.
/// </summary>
sealed class Link : Stream
{
    /// <summary>Its name in the folder. Both ends say it from there, so neither a long nor an unusual path can be in the way.</summary>
    public const string Name = "screen.sock";

    const int FileSocket = 1, Stream_ = 1;
    static readonly IntPtr None = new(-1);

    [DllImport("ws2_32.dll")] static extern int WSAStartup(ushort version, byte[] about);
    [DllImport("ws2_32.dll", SetLastError = true)] static extern IntPtr socket(int family, int kind, int protocol);
    [DllImport("ws2_32.dll", SetLastError = true)] static extern int connect(IntPtr socket, byte[] address, int length);
    [DllImport("ws2_32.dll", SetLastError = true)] static extern int recv(IntPtr socket, IntPtr into, int length, int flags);
    [DllImport("ws2_32.dll", SetLastError = true)] static extern int send(IntPtr socket, IntPtr from, int length, int flags);
    [DllImport("ws2_32.dll")] static extern int shutdown(IntPtr socket, int how);
    [DllImport("ws2_32.dll")] static extern int closesocket(IntPtr socket);

    readonly object closing = new();
    IntPtr handle;

    Link(IntPtr handle) => this.handle = handle;

    /// <summary>Opens the socket of this name in the folder the program stands in. Throws when nobody listens there yet.</summary>
    public static Link Open(string name)
    {
        WSAStartup(0x0202, new byte[512]);
        var handle = socket(FileSocket, Stream_, 0);
        if (handle == None) throw new IOException("This Windows has no sockets in files. SwarmOS needs Windows 10 from 2018 or later.", new Win32Exception());
        // The kind of address, then the name, ended by a zero: 110 bytes in all.
        var address = new byte[110];
        address[0] = FileSocket;
        var path = Encoding.UTF8.GetBytes(name);
        if (path.Length > 107) throw new IOException($"The name {name} is too long for a socket.");
        Array.Copy(path, 0, address, 2, path.Length);
        if (connect(handle, address, address.Length) != 0)
        {
            var why = new Win32Exception();
            closesocket(handle);
            throw new IOException($"The screen of the virtual machine is not there yet ({why.Message})", why);
        }
        return new Link(handle);
    }

    public override bool CanRead => true;
    public override bool CanWrite => true;
    public override bool CanSeek => false;
    public override long Length => throw new NotSupportedException();
    public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
    public override void Flush() { }
    public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
    public override void SetLength(long value) => throw new NotSupportedException();

    public override int Read(byte[] buffer, int offset, int count)
    {
        var pinned = GCHandle.Alloc(buffer, GCHandleType.Pinned);
        try
        {
            var got = recv(handle, pinned.AddrOfPinnedObject() + offset, count, 0);
            if (got < 0) throw new IOException("The link to the virtual machine's screen broke.", new Win32Exception());
            return got;
        }
        finally
        {
            pinned.Free();
        }
    }

    public override void Write(byte[] buffer, int offset, int count)
    {
        var pinned = GCHandle.Alloc(buffer, GCHandleType.Pinned);
        try
        {
            while (count > 0)
            {
                var sent = send(handle, pinned.AddrOfPinnedObject() + offset, count, 0);
                if (sent <= 0) throw new IOException("The link to the virtual machine's screen broke.", new Win32Exception());
                offset += sent;
                count -= sent;
            }
        }
        finally
        {
            pinned.Free();
        }
    }

    /// <summary>Closing it from another thread ends a read that is waiting.</summary>
    protected override void Dispose(bool disposing)
    {
        lock (closing)
        {
            if (handle != None)
            {
                shutdown(handle, 2);
                closesocket(handle);
                handle = None;
            }
        }
        base.Dispose(disposing);
    }
}
