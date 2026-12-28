using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

namespace SwarmOS.Window;

/// <summary>One part of a published image.</summary>
sealed record Part(string Name, long Size, string Sha256);

/// <summary>What the list of a published SwarmOS says. os/release.sh makes it, and verify-system in the image reads it the same way.</summary>
sealed record Listed(string Version, long Size, string Sha256, IReadOnlyList<Part> Parts);

/// <summary>Believes a list only when the key of Swarm Space signed it, whoever serves it.</summary>
static class Signed
{
    /// <summary>The public half of the key, as desktop/src/updates.cjs has it. That file is built into this program as it is.</summary>
    static RSA Key()
    {
        using var source = Assembly.GetExecutingAssembly().GetManifestResourceStream("key") ?? throw new InvalidOperationException("The key is missing");
        using var reader = new StreamReader(source);
        var pem = Regex.Match(reader.ReadToEnd(), "-----BEGIN PUBLIC KEY-----(.*?)-----END PUBLIC KEY-----", RegexOptions.Singleline);
        if (!pem.Success) throw new InvalidOperationException("The key is missing");
        // SubjectPublicKeyInfo: sequence { algorithm, bit string { sequence { modulus, exponent } } }. This .NET has no reader for it.
        var der = new Der(Convert.FromBase64String(Regex.Replace(pem.Groups[1].Value, @"\s", "")));
        var outer = der.Enter(0x30);
        outer.Skip(0x30);
        var bits = outer.Enter(0x03);
        bits.Byte();
        var numbers = bits.Enter(0x30);
        var key = RSA.Create();
        key.ImportParameters(new RSAParameters { Modulus = numbers.Number(), Exponent = numbers.Number() });
        return key;
    }

    /// <summary>The list in a signed file, if we signed it and it is the list of a SwarmOS. Throws otherwise.</summary>
    public static Listed Open(string raw)
    {
        var json = new JavaScriptSerializer { MaxJsonLength = 1_000_000 };
        var file = json.Deserialize<Dictionary<string, object>>(raw);
        if (file is null || !file.TryGetValue("list", out var inner) || inner is not string list
            || !file.TryGetValue("signature", out var sign) || sign is not string signature) throw new InvalidDataException("This is no signed list");
        using (var key = Key())
        {
            if (!key.VerifyData(Encoding.UTF8.GetBytes(list), Convert.FromBase64String(signature), HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1))
                throw new InvalidDataException("The list is not signed by Swarm Space");
        }
        var said = json.Deserialize<Dictionary<string, object>>(list);
        var parts = (said["parts"] as System.Collections.IEnumerable ?? throw new InvalidDataException("The list names no parts"))
            .Cast<Dictionary<string, object>>()
            .Select(part => new Part((string)part["name"], Convert.ToInt64(part["size"]), (string)part["sha256"])).ToList();
        var listed = new Listed((string)said["version"], Convert.ToInt64(said["size"]), (string)said["sha256"], parts);
        var sum = new Regex("^[0-9a-f]{64}$");
        if ((string)said["app"] != "swarmos" || !Regex.IsMatch(listed.Version, @"^[0-9]{4}\.[0-9]{2}\.[0-9]{2}\.[0-9]{4}$")
            || listed.Size <= 0 || !sum.IsMatch(listed.Sha256) || parts.Count is 0 or > 99 || parts.Sum(part => part.Size) != listed.Size
            || parts.Any(part => !Regex.IsMatch(part.Name, @"^SwarmOS-[0-9.]+\.iso(\.[0-9]{2})?$") || part.Size <= 0 || !sum.IsMatch(part.Sha256)))
            throw new InvalidDataException("The list is not one of a SwarmOS");
        return listed;
    }

    /// <summary>Just enough of DER to take a key apart.</summary>
    sealed class Der(byte[] bytes, int from = 0, int to = -1)
    {
        int at = from;
        readonly int end = to < 0 ? bytes.Length : to;

        public byte Byte() => at < end ? bytes[at++] : throw new InvalidDataException("The key is cut short");

        (int from, int to) Next(byte kind)
        {
            if (Byte() != kind) throw new InvalidDataException("The key is not an RSA key");
            int length = Byte();
            if (length > 0x80)
            {
                var count = length - 0x80;
                length = 0;
                for (var i = 0; i < count; i++) length = length << 8 | Byte();
            }
            if (length < 0 || at + length > end) throw new InvalidDataException("The key is cut short");
            at += length;
            return (at - length, at);
        }

        public void Skip(byte kind) => Next(kind);

        public Der Enter(byte kind)
        {
            var (start, stop) = Next(kind);
            return new Der(bytes, start, stop);
        }

        /// <summary>A whole number, without the zero that only says it is not negative.</summary>
        public byte[] Number()
        {
            var (start, stop) = Next(0x02);
            while (stop - start > 1 && bytes[start] == 0) start++;
            return bytes.Skip(start).Take(stop - start).ToArray();
        }
    }
}
