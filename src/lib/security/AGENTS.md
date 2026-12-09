# Security

- Custom Secure Q (`src/lib/security/manifoldPad.standalone.ts`) is an opt-in OUTER shell around already-sealed AES-GCM/P-256 payloads, never a replacement; it never buffers jitter (raw transit, immediate decoherence with a reason) so delay stays visible. Article at `/security/custom-q` must stay honest about untested limits.
