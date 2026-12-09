import { Link } from "react-router-dom";

export default function CustomSecureQ() {
  return (
    <main className="mx-auto max-w-2xl space-y-5 px-4 py-10 text-sm leading-relaxed text-foreground/80">
      <Link to="/settings" className="text-primary underline">← Back to Settings</Link>
      <h1 className="text-3xl font-bold text-foreground">Custom Secure Q</h1>
      <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3">
        Alpha. This is an experiment, not a proven security layer. It has had no outside review and should not be relied on by itself.
      </p>
      <h2 className="text-xl font-semibold text-foreground">What it is</h2>
      <p>
        An optional outer shell. Your messages are first sealed the standard way (AES-256-GCM encryption and a P-256 identity
        signature). Custom Secure Q then wraps that sealed message in a second envelope whose key, K(t), changes every second of shared network time.
        If the outer shell is ever broken, the standard encryption is still sealed underneath.
      </p>
      <h2 className="text-xl font-semibold text-foreground">The theory (UQRC)</h2>
      <p>
        Two peers are treated as oscillators on a shared clock. Each derives the same K(t) from a seed they already share and the current epoch tick,
        so the key itself is never sent. The idea is that a relay or interceptor sitting in the middle adds delay that bends the expected light-cone
        bound C_light(Δt) = c · Δt; when that happens the envelope "decoheres" and is refused.
      </p>
      <h2 className="text-xl font-semibold text-foreground">No jitter smoothing, on purpose</h2>
      <p>
        Delay is measured raw. Nothing buffers or smooths it, because hiding delay would also hide an interceptor. A late or future-dated packet is
        refused at once, with a plain reason such as "Transit delta Δt exceeded geodesic bound by +X ms."
      </p>
      <h2 className="text-xl font-semibold text-foreground">Honest limits and untested ground</h2>
      <ul className="list-disc space-y-1 pl-5">
        <li>K(t) is derived from a seed with standard HKDF; its strength is that of the seed, not of physics.</li>
        <li>Device clocks drift, phones sleep, and mobile networks add delay, so genuine packets may be refused (false alarms).</li>
        <li>A fast interceptor that adds little delay may stay inside the bound; timing alone does not prove no one is listening.</li>
        <li>It has not been reviewed by independent cryptographers.</li>
        <li>The switch currently saves your choice on this device; wrapping live traffic is still being wired in and tested.</li>
      </ul>
    </main>
  );
}
