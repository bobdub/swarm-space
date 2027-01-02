# Personal Server — Reference HTTPS Blob Server

The Imagination Network's Personal Server feature accepts any HTTPS endpoint
that implements the tiny contract below. Plaintext NEVER reaches the server —
the client encrypts and signs every chunk before upload, and verifies every
chunk on read.

## REST contract

```
PUT    /chunks/:hash    body: ciphertext (octet-stream)   -> 200 / 201
GET    /chunks/:hash                                       -> 200 ciphertext | 404
HEAD   /chunks/:hash                                       -> 200 | 404
DELETE /chunks/:hash                                       -> 204
GET    /health                                             -> { ok, used, cap, version }
```

`:hash` is the SHA-256 of the ciphertext chunk. The server SHOULD reject any
`PUT` whose body hash does not match the URL hash — this is what keeps a
misbehaving server from rewriting your data.

Auth: `Authorization: Bearer <token>`. The token is generated server-side
and pasted into the client wizard once. Lovable seals it in the in-memory
vault; it is lost on tab close (a relink prompt re-enters it).

## CORS

The browser sends a preflight `OPTIONS` for cross-origin PUT/DELETE. Allow:

```
Access-Control-Allow-Origin: https://your-app-origin
Access-Control-Allow-Methods: GET, PUT, HEAD, DELETE, OPTIONS
Access-Control-Allow-Headers: Authorization, Content-Type
Access-Control-Allow-Private-Network: true
Access-Control-Max-Age: 86400
```

`Access-Control-Allow-Private-Network: true` is required by Chrome/Edge
whenever an HTTPS page (the app) calls a local address (your desktop).
Without it the request dies as an opaque "browser could not reach ..."
error. Answer `OPTIONS` explicitly:

```ts
app.options("*", (c) => new Response(null, { status: 204, headers: {
  "Access-Control-Allow-Origin": Deno.env.get("APP_ORIGIN") ?? "*",
  "Access-Control-Allow-Methods": "GET, PUT, HEAD, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
  "Access-Control-Allow-Private-Network": "true",
  "Access-Control-Max-Age": "86400",
}}));
```

SwarmOS has such a server ready to use: *Applications, Personal Server* ([SwarmOS](../features/swarmos.md)). Its program,
`os/files/usr/lib/swarmos/personal-server-run`, needs only Python and also runs elsewhere.

## ~40 LOC Deno reference (Hono + filesystem)

```ts
import { Hono } from "https://deno.land/x/hono/mod.ts";
import { cors } from "https://deno.land/x/hono/middleware.ts";

const TOKEN = Deno.env.get("PSV_TOKEN")!;
const ROOT = "./data";
await Deno.mkdir(ROOT, { recursive: true });

const app = new Hono();
app.use("*", cors({ origin: Deno.env.get("APP_ORIGIN") ?? "*", allowMethods: ["GET","PUT","HEAD","DELETE","OPTIONS"], allowHeaders: ["Authorization","Content-Type"] }));
app.use("*", async (c, next) => {
  if (c.req.header("authorization") !== `Bearer ${TOKEN}`) return c.text("forbidden", 403);
  await next();
});

const path = (h: string) => `${ROOT}/${h.replace(/[^a-z0-9-]/gi, "")}`;

app.put("/chunks/:hash", async (c) => {
  const body = new Uint8Array(await c.req.arrayBuffer());
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", body));
  const hex = Array.from(digest).map((b) => b.toString(16).padStart(2, "0")).join("");
  if (hex !== c.req.param("hash")) return c.text("hash mismatch", 400);
  await Deno.writeFile(path(hex), body);
  return c.text("ok", 201);
});
app.get("/chunks/:hash", async (c) => {
  try { return new Response(await Deno.readFile(path(c.req.param("hash")))); }
  catch { return c.text("not found", 404); }
});
app.on(["HEAD"], "/chunks/:hash", async (c) => {
  try { await Deno.stat(path(c.req.param("hash"))); return c.text("", 200); }
  catch { return c.text("", 404); }
});
app.delete("/chunks/:hash", async (c) => {
  try { await Deno.remove(path(c.req.param("hash"))); } catch {}
  return c.text("", 204);
});
app.get("/health", () => Response.json({ ok: true, used: 0, cap: 1024*1024*1024, version: "1" }));

Deno.serve(app.fetch);
```

Run behind any TLS terminator (Caddy, nginx, Cloudflare Tunnel). Plain
`http://` is accepted by the client only for addresses that cannot leave
your machine or LAN: `localhost`, `127.0.0.1`, `*.local`, `10.x.x.x`,
`172.16–31.x.x`, `192.168.x.x`. Everything public must be HTTPS.

## Running it on your desktop

1. Pick a port (e.g. 7777) and start the server.
2. Allow that port through the OS firewall.
3. On the same machine, link `http://localhost:7777`. From another device on
   the same network, use the machine's LAN IP, e.g. `http://192.168.1.20:7777`.
   Chrome and Edge ask first. Swarm Browser blocks plain `http://` to another computer.
4. Send the private-network CORS headers above, or Chrome/Edge will block
   the call before it reaches your server.
5. For access away from home — and for other users to download your shared
   content — put the server behind a public HTTPS address (Cloudflare Tunnel,
   Tailscale Funnel, or a reverse proxy).

## CORS for S3-compatible buckets

If you use the S3-compatible adapter (R2 / B2 / MinIO / AWS S3), the bucket
must allow CORS from the app origin. Example:

```json
[
  {
    "AllowedOrigins": ["https://your-app-origin"],
    "AllowedMethods": ["GET", "PUT", "HEAD", "DELETE"],
    "AllowedHeaders": ["*"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 86400
  }
]
```

The bucket can stay private — the client never needs public read.

## Letting other users download your shared project content

Private replicas live under `imagination/<your userId>/chunks/<hash>` and
require your credentials. To let peers download project media directly from
your server, enable **Share project content from this server** in
Settings → Personal Servers. The app then also writes ciphertext under a
credential-free prefix:

```
imagination/public/chunks/<hash>
```

Peers fetch `GET <endpoint>/<bucket>/imagination/public/chunks/<hash>` with
no credentials. Bytes still pass the content-hash + Stage 4 signature gate
before being cached or rendered, so a hostile mirror can only fail the
check — it can never inject content. Only ciphertext is exposed; keys stay
on the owner's device.

### MinIO / S3 anonymous read policy (scoped to the public prefix)

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": { "AWS": ["*"] },
      "Action": ["s3:GetObject"],
      "Resource": ["arn:aws:s3:::swarmspace/imagination/public/*"]
    }
  ]
}
```

Apply with `mc anonymous set-json policy.json myminio/swarmspace`. Everything
outside `imagination/public/*` stays private. The bucket CORS rule above must
also list your app origin, otherwise browsers block the anonymous GET.

A LAN-only address cannot serve users off your network — the mirror must be
reachable over public HTTPS to be advertised to peers.

## MintMe miner bridge

The MintMe miner lives in Settings → Storage → Personal Servers once a personal
server is attached, and on Wallet → Mining whenever a bridge is available. It is
off until you turn it on.

Browsers cannot open TCP sockets, so the miner reaches the pool through a
WebSocket bridge on your server. The address is derived from the server you
pick:

```
https://files.example.org      →  wss://files.example.org/mintme-bridge
https://files.example.org:8443 →  wss://files.example.org:8443/mintme-bridge
```

The app connects to `wss://<host>/mintme-bridge?pool=pool.webchain.network:2222`
and sends newline-delimited Stratum JSON as text frames. Serve that path with
any WebSocket → TCP relay that forwards text to `pool.webchain.network:2222`,
and only to that pool. Local and plain-HTTP servers cannot be used for mining,
with one exception: a SwarmOS Personal Server on the same computer, inside Swarm Browser.

### Mining through a Personal Server on the same computer

On SwarmOS the Personal Server is linked as `http://localhost:<port>` (7777 to 7799).
It has no public address, and a page may not dial `ws://localhost`. Swarm Browser
stands between the two, so the miner can still use it:

```
SWARM's page  ──  Swarm Browser  ──  Personal Server  ──  pool.webchain.network:2222
   swarm://local/mintme-bridge        /mintme-bridge
```

- **In Settings** the bridge reads `swarm://local/mintme-bridge`, and the MintMe Miner
  switch can be turned on. The line under it says that it mines locally via Swarm
  Browser and is not shared with peers. In any other browser the same server keeps
  the message that public HTTPS is needed.
- **`swarm://local/mintme-bridge` is a name, not an address.** The app never dials it.
  It asks Swarm Browser where the bridge is (`/?mintme-bridge` on the app's own
  address), and gets a place on `127.0.0.1` at a port and under a 64-letter word that
  are made anew each time Swarm Browser starts. Swarm Browser lets only SWARM's own
  page connect there, two lines at most, and passes the text on to the mounted
  Personal Server with the server's password, which the page never sees
  (`desktop/src/mintmeBridge.cjs`).
- **The Personal Server** answers `/mintme-bridge` only to its own computer (blob
  storage also answers the home network), only with the password in the
  `Authorization` header, and only for `pool=pool.webchain.network:2222`. Any other
  pool is refused before anything is dialled. At most four mine at once, so the
  pieces always keep most of the server's places (`personal-server-run`).
- **It is never shared.** Only a public `wss://` address is offered to peers or taken
  from them. The local bridge is kept in a separate setting that sharing does not read
  (`getMintMeLocalBridge`), and every offer is checked again before it is sent.
- Public bridges are unchanged: the rule for them still refuses `localhost`, `.local`,
  `.localhost`, raw IPv4 addresses and anything that is not `wss://`.

It needs a Swarm Browser and a Personal Server that both know the bridge. An older
one of either leaves the miner saying that the newest Swarm Browser on SwarmOS is
needed, with the server mounted.

### Signal-only servers

`personal-server-run --signal-only <port> public` is a SWARM server that only introduces peers. It needs Python 3 and
nothing else, so it runs on any Linux. It speaks PeerJS's protocol at `/signaling/`, asks for no password, and has no
storage, file sync or account behind it. Put it behind `https`, then add `wss://<host>` in Swarm Browser under *More*,
*SWARM servers*. A build of the site takes one with `VITE_PEERJS_HOST=<host>` and `VITE_PEERJS_PATH=/signaling/`. Sharing
data stays a choice of its own: a server for storage is linked and shared as described above.

### Sharing the bridge with connected peers

A connected peer without a server can mine through yours. Your app offers the
bridge address to directly connected peers while all of these are true:

- **Share project content from this server** is on and the server is not paused;
- the MintMe miner is on and uses this server;
- your own miner is getting work from the pool, so the bridge is known to work.

The offer ends when any of these stops being true or the peers disconnect. It
does not travel on to peers of peers. Mining uses the peer's own computer, so it
starts only after they turn on the MintMe Miner switch on Wallet → Mining. The
relay needs one connection per miner, so its client limit caps how many can mine.

### Who gets the mined MINTME

| Device doing the work | Server owner | Peer mining | Community pool |
| --- | --- | --- | --- |
| A connected peer's | 85% | 10% | 5% |
| The server owner's own | 95% | – | 5% |

Each device divides its own work. It logs in to the pool as one receiving address
at a time, in ten-minute turns, so the hashes done for each match these shares.
The pool pays every address directly once it reaches the pool's own minimum, so
small shares take longer to arrive. The split is kept by the app, not enforced by
the pool or the server.

The community pool address has no key. Its balance is read from the MintMe network
and counted as liquidity in the Market Vault, where members can buy it with SWARM.
The coins themselves stay at that address. A buyer gets a balance in their SWARM
wallet, which they can hold, tip or trade back. Withdrawing to MintMe also needs
enough MINTME at the member's own receiving address.
