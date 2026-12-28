using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Threading;
using System.Threading.Tasks;

namespace SwarmOS.Window;

/// <summary>
/// The disk of the virtual machine: one file, laid out like a stick that SwarmOS was written to. The image is at its start and
/// SwarmOS makes the room for the account behind it at its first start, as on a stick (os/files/usr/lib/swarmos/data.sh). So the
/// account, the start password and SwarmOS updating itself work here as they do there.
/// </summary>
static class Disk
{
    /// <summary>Where every SwarmOS is published (.github/workflows/swarmos.yml). The place is not what is trusted: the signature is.</summary>
    const string From = "https://github.com/bobdub/swarm-space/releases/download/swarmos";

    /// <summary>As large as the disk can get. The file holds only what was written, so it starts at the size of the image.</summary>
    const string Largest = "64G";

    public static string Path => System.IO.Path.Combine(Program.Home, "SwarmOS.qcow2");
    static string Fetched => System.IO.Path.Combine(Program.Home, "fetched");

    static HttpClient Web()
    {
        ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
        var web = new HttpClient { Timeout = Timeout.InfiniteTimeSpan };
        web.DefaultRequestHeaders.UserAgent.ParseAdd("SwarmOS-Linux");
        return web;
    }

    /// <summary>What is published now, if we signed it.</summary>
    public static async Task<Listed> Newest(CancellationToken stop)
    {
        using var web = Web();
        using var asked = new CancellationTokenSource(TimeSpan.FromSeconds(60));
        using var both = CancellationTokenSource.CreateLinkedTokenSource(stop, asked.Token);
        using var answer = await web.GetAsync($"{From}/swarmos.json", both.Token);
        answer.EnsureSuccessStatusCode();
        return Signed.Open(await answer.Content.ReadAsStringAsync());
    }

    /// <summary>Room that fetching and making the disk take for a while: the image twice, and some to spare.</summary>
    public static long Needs(Listed listed) => listed.Size * 2 + (1L << 30);

    public static long Free => new DriveInfo(System.IO.Path.GetPathRoot(Program.Home)!).AvailableFreeSpace;

    /// <summary>
    /// Fetches the image and makes the disk from it. What was fetched before stays and the rest is added, so that a fetch which was
    /// cut off goes on where it stopped. `progress` gets the share that is done, from 0 to 1, and what is going on.
    /// </summary>
    public static async Task Make(Engine engine, Listed listed, Action<double, string> progress, CancellationToken stop)
    {
        Directory.CreateDirectory(Fetched);
        // Parts of an older image are of no use.
        foreach (var old in Directory.GetFiles(Fetched).Where(file => listed.Parts.All(part => part.Name != System.IO.Path.GetFileName(file)))) File.Delete(old);

        using var web = Web();
        long before = 0;
        var files = new List<string>();
        foreach (var part in listed.Parts)
        {
            var file = System.IO.Path.Combine(Fetched, part.Name);
            files.Add(file);
            for (var attempt = 1; ; attempt++)
            {
                var have = File.Exists(file) ? new FileInfo(file).Length : 0;
                if (have > part.Size)
                {
                    File.Delete(file);
                    have = 0;
                }
                if (have == part.Size) break;
                try
                {
                    using var request = new HttpRequestMessage(HttpMethod.Get, $"{From}/{part.Name}");
                    if (have > 0) request.Headers.Range = new RangeHeaderValue(have, null);
                    using var answer = await web.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, stop);
                    answer.EnsureSuccessStatusCode();
                    // A server that sends the whole file again, though only the rest was asked for.
                    if (have > 0 && answer.StatusCode != HttpStatusCode.PartialContent) have = 0;
                    using var from = await answer.Content.ReadAsStreamAsync();
                    using var to = new FileStream(file, have > 0 ? FileMode.Append : FileMode.Create, FileAccess.Write, FileShare.Read, 1 << 20);
                    var buffer = new byte[1 << 20];
                    // A line that went quiet is taken for cut off.
                    using var quiet = CancellationTokenSource.CreateLinkedTokenSource(stop);
                    var told = Stopwatch.StartNew();
                    while (have < part.Size)
                    {
                        quiet.CancelAfter(TimeSpan.FromSeconds(60));
                        var read = await from.ReadAsync(buffer, 0, buffer.Length, quiet.Token).ConfigureAwait(false);
                        if (read == 0) break;
                        await to.WriteAsync(buffer, 0, read, stop).ConfigureAwait(false);
                        have += read;
                        // The file comes in many thousands of small pieces. The window is told a few times a second.
                        if (told.ElapsedMilliseconds < 200 && have < part.Size) continue;
                        told.Restart();
                        progress((before + have) * 0.9 / listed.Size, $"Fetching SwarmOS {listed.Version}: {(before + have) / 1048576:N0} of {listed.Size / 1048576:N0} MB");
                    }
                    if (have < part.Size) throw new IOException("The server ended the file early");
                }
                catch (Exception cut) when (cut is HttpRequestException or IOException or OperationCanceledException && !stop.IsCancellationRequested)
                {
                    if (attempt >= 8) throw new IOException("The connection keeps breaking off. What was fetched is kept: start SwarmOS again to go on.", cut);
                    Program.Note($"fetch cut off, attempt {attempt}: {cut.Message}");
                    await Task.Delay(3000, stop);
                }
            }
            progress((before + part.Size) * 0.9 / listed.Size, "Checking what was fetched");
            if (await Task.Run(() => Sum(file, stop), stop) != part.Sha256)
            {
                // All there and wrong: it is of no use, and must not be added to.
                File.Delete(file);
                throw new InvalidDataException("What was fetched is not what Swarm Space published. Nothing of it is used. Start SwarmOS again to fetch it anew.");
            }
            before += part.Size;
        }

        await FromFiles(engine, files, progress, stop);
        Directory.Delete(Fetched, true);
        Program.Note($"disk made from SwarmOS {listed.Version}");
    }

    /// <summary>
    /// Makes the disk from an image that is on this computer already, such as one the person fetched to write to a stick. Nothing
    /// checks whose it is: it is the person's own file, as on a stick.
    /// </summary>
    public static async Task FromFiles(Engine engine, IReadOnlyList<string> files, Action<double, string> progress, CancellationToken stop)
    {
        progress(0.93, "Making the disk for SwarmOS");
        var making = Path + ".making";
        File.Delete(making);
        // Several parts are written one behind the other, which is the image again.
        var wrong = await Task.Run(() =>
            engine.Run(engine.Images, $"convert -f raw -O qcow2 {string.Join(" ", files.Select(Quoted))} {Quoted(making)}")
            ?? engine.Run(engine.Images, $"resize -f qcow2 {Quoted(making)} {Largest}"), stop);
        if (wrong is not null) throw new IOException(wrong);
        stop.ThrowIfCancellationRequested();
        File.Move(making, Path);
        progress(1, "Done");
    }

    static string Sum(string file, CancellationToken stop)
    {
        using var hash = SHA256.Create();
        using var from = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.Read, 1 << 20);
        var buffer = new byte[1 << 20];
        for (int read; (read = from.Read(buffer, 0, buffer.Length)) > 0;)
        {
            stop.ThrowIfCancellationRequested();
            hash.TransformBlock(buffer, 0, read, null, 0);
        }
        hash.TransformFinalBlock(buffer, 0, 0);
        return string.Concat(hash.Hash.Select(one => one.ToString("x2")));
    }

    public static string Quoted(string path) => $"\"{path}\"";
}
