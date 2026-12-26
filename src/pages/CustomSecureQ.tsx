import { Link } from "react-router-dom";

export default function CustomSecureQ() {
  return (
    <main className="mx-auto max-w-2xl space-y-5 px-4 py-10 text-sm leading-relaxed text-foreground/80">
      <Link to="/settings" className="text-primary underline">← Back to Settings</Link>
      <h1 className="text-3xl font-bold text-foreground">Custom Secure Q (Q Encryption)</h1>
      <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3">
        Alpha. This is an experiment, not a proven security layer. It has had no outside review and should not be relied on by itself.
      </p>

      <h2 className="text-xl font-semibold text-foreground">The invariant: Base Encryption is always underneath</h2>
      <p>
        Every direct message is first sealed with <Link to="/whitepaper#encryption" className="text-primary underline">Base Encryption</Link>:
        a P-256 ECDH session key, AES-256-GCM, and the line&apos;s metadata bound as authenticated data, with identity signatures on the
        handshake. Q Encryption is an optional outer shell around that already-sealed line. It never replaces Base Encryption, and payload
        integrity, identity signatures and verification never depend on it. Remove the shell and the conversation simply carries on under
        Base Encryption.
      </p>

      <h2 className="text-xl font-semibold text-foreground">What the shell is</h2>
      <p>
        Once two people entangle, each sealed line is wrapped in a second envelope whose key, K(t) = HKDF(sharedSeed, tick), changes every
        second of epoch time. Both devices compute the same K(t), so the key itself is never sent. The shared seed comes from the same ECDH
        session secret as Base Encryption, mixed with fresh random numbers from both peers for each entanglement.
      </p>

      <h2 className="text-xl font-semibold text-foreground">The 3-loop calibration</h2>
      <p>Before locking in, the two devices measure their link:</p>
      <ol className="list-decimal space-y-1 pl-5">
        <li>
          <span className="font-semibold text-foreground">Loop 1, initiator forward wave (A → B → A).</span> A sends a short burst of probes
          and B echoes each with its receive and send times. A works out its round trip RTT_A and its one-way transit Δt_A→B.
        </li>
        <li>
          <span className="font-semibold text-foreground">Loop 2, receiver symmetric wave (B → A → B).</span> B does the same in reverse,
          giving RTT_B and Δt_B→A.
        </li>
        <li>
          <span className="font-semibold text-foreground">Loop 3, handshake and mutual lock.</span> They exchange their timing matrices and
          both derive the same window: ℓ_min = min(Δt_A→B, Δt_B→A) and ℓ_max = max(RTT_A, RTT_B) + σ, where σ is a variance ceiling taken
          from the spread the loops saw (never below 40 ms). Then both lock into Q Encryption.
        </li>
      </ol>
      <p>
        Probes are padded to the size of real traffic: a Hollow Coin container if you hold an empty coin, else a Credit ledger record if you
        have Credits, else a small ping. Only the size is borrowed. Probes carry random padding, never coin, ledger or wallet data, and every
        calibration message is sealed with the Base Encryption key. Every stamp, tick and transit is read on the
        network epoch clock that connected peers already share (the Cadence Clock), so a phone whose own clock is off still calibrates. Right after a connection opens that shared clock may still be easing in;
        if the two one-way times disagree by more than the link could explain, calibration stays on Base Encryption and asks you to try again
        in a moment. A link slower than 10 seconds cannot entangle and stays on
        Base Encryption, as does any calibration that does not finish within 15 seconds.
      </p>

      <h2 className="text-xl font-semibold text-foreground">Tri-state arrival gate</h2>
      <p>Every wrapped line is opened and then judged by its transit time against the sender&apos;s authenticated stamp:</p>
      <ul className="list-disc space-y-1 pl-5">
        <li><span className="font-semibold text-foreground">0 to ℓ_min: accept.</span> Delivered at once (laminar flow).</li>
        <li>
          <span className="font-semibold text-foreground">ℓ_min to ℓ_max: wait.</span> Held briefly in an elastic tension buffer, then
          delivered. The hold grows with recent jitter and shrinks to nothing as arrivals steady, and a line is never held past the horizon.
        </li>
        <li>
          <span className="font-semibold text-foreground">Beyond ℓ_max: discard.</span> Dropped cleanly, and the shell stays up. It is not
          acknowledged, so the receiver asks for a re-send shortly after, backing off and stopping after five discards in a row.
        </li>
      </ul>
      <p>
        The elastic term (the stress-energy ∇_μ∇_ν S(u) of the UQRC model) is a running measure of jitter over lines it has admitted. It lets
        the horizon stretch by at most a quarter of ℓ_max when the link gets noisy, and relaxes back as it calms. Discarded lines and envelopes
        whose pad does not resolve never touch it, so a burst of late or forged packets cannot poison the window. Transit is always measured
        before any holding and shown live in Messenger, so the buffer never hides delay.
      </p>

      <h2 className="text-xl font-semibold text-foreground">Entangle and Un-entangle</h2>
      <p>
        Ask from a conversation&apos;s Entangle button or from a creator&apos;s profile. With the Custom Secure Q switch on in Settings,
        requests from connected peers are accepted automatically; with it off, they wait for you in Messenger or Notifications.
        Un-entangle is the single exit: it tells the other device, drops the shell and its seed, and the channel continues on Base
        Encryption. If the other device missed it, the next wrapped line it sends is answered with a sealed notice to drop its shell too. A renewed session (for example, either side reloading) also ends the shell, because its seed came from the old session.
      </p>

      <h2 className="text-xl font-semibold text-foreground">Honest limits and untested ground</h2>
      <ul className="list-disc space-y-1 pl-5">
        <li>
          The shell covers a line on its way between two people, not where it is kept: once it has arrived it is stored, and handed to your own other devices, like any other message. It adds no independent secrecy. Its seed comes from the same ECDH secret as Base Encryption, so anyone able to break Base
          Encryption could also open the shell. Its value is the timing discipline, not a second wall.
        </li>
        <li>
          Timing does not prove that no one is listening. A relay that was already in the path during calibration is baked into ℓ_max, and a
          fast interceptor that adds little delay stays inside the window.
        </li>
        <li>
          An attacker on the link can still delay or drop packets, as on any network. While entangled, a plain Base Encryption line from the
          same session is still accepted, because Base Encryption is what guarantees its integrity.
        </li>
        <li>Timing is only as good as the shared epoch clock. Peers agree to within a few milliseconds, which is clamped at zero, but a device that has reached neither the site nor any peer falls back to its own clock.</li>
        <li>Phones sleep and mobile networks spike, so genuine lines may be discarded and then re-sent later. A line held in the wait band when the wallet locks is left for re-sending after unlock.</li>
        <li>It has not been reviewed by independent cryptographers.</li>
      </ul>
    </main>
  );
}
