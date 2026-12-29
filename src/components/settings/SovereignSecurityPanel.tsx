/**
 * Settings → Security: the sovereign identity dashboard.
 *
 * Shows the namespace handle (#discriminator), the account-bound Recovery Link
 * (and its QR code) with a read-only peer-custody status, a downloadable credential `.md`, and the
 * "Wrap New Outer Shell" rotation. Also hosts the local password change,
 * which only re-wraps the on-device key and never touches the vault.
 */

import { useCallback, useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { AlertTriangle, CheckCircle2, Copy, Download, Info, KeyRound, Link2, Loader2, LogOut, QrCode, RefreshCw, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { getCachedPrivateKey, getCurrentUser, loginUser, type UserMeta, type WrappedKey } from "@/lib/auth";
import { unwrapPrivateKey, wrapPrivateKey } from "@/lib/crypto";
import { get, put } from "@/lib/store";
import { openRecoveryVault, recoveryUrl } from "@/lib/backup/recoveryVault";
import {
  CUSTODY_EVENT,
  getCustodyAcks,
  getOwnVault,
  followPasswordChange,
  rotateRecoveryShell,
  type OwnVaultRecord,
} from "@/lib/backup/vaultCustody";
import { tellSwarmos } from "@/lib/app/swarmosLink";
import { buildIdentityCredentialMarkdown, credentialFileName } from "@/lib/backup/identityCredentialFile";
import { AccountMergeWizard } from "./AccountMergeWizard";
import { Link } from "react-router-dom";
import { Switch } from "@/components/ui/switch";
import { isCustomSecureQEnabled, setCustomSecureQEnabled } from "@/lib/security/manifoldPad.standalone";
import type { LinkedAlias, RetiredRecord } from "@/lib/blockchain/accountMerge";
import { publicOrigin } from "@/lib/routing/publicOrigin";

const MIN_RECOVERY_PASSPHRASE = 12;
const card = "rounded-3xl border border-[hsla(174,59%,56%,0.18)] bg-[hsla(245,70%,8%,0.45)] p-6";

async function opensLocalWrap(user: UserMeta, candidate: string): Promise<boolean> {
  const entry = await get<{ k: string; v: WrappedKey }>("meta", user.wrappedKeyRef).catch(() => undefined);
  if (!entry?.v || entry.v.rawStored || !entry.v.salt || !entry.v.iv) return false;
  try {
    await unwrapPrivateKey({ wrapped: entry.v.wrapped, salt: entry.v.salt, iv: entry.v.iv }, candidate.trim());
    return true;
  } catch {
    return false;
  }
}

/** Rotation must retire the old phrase, so re-using it is refused. */
async function opensCurrentShell(record: OwnVaultRecord, candidate: string): Promise<boolean> {
  try {
    await openRecoveryVault(record.envelope, candidate);
    return true;
  } catch {
    return false;
  }
}

/** Live set of directly connected peer ids (empty until the mesh runs). */
function useConnectedPeerIds(): Set<string> {
  const [ids, setIds] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    let stop: (() => void) | undefined;
    let cancelled = false;
    void import("@/lib/p2p/swarmMesh.standalone").then(({ getSwarmMeshStandalone }) => {
      if (cancelled) return;
      const mesh = getSwarmMeshStandalone();
      const read = () => setIds(new Set(mesh.getConnectedPeerIds()));
      read();
      stop = mesh.onPeersChange(() => read());
    }).catch(() => { /* mesh not available */ });
    return () => { cancelled = true; stop?.(); };
  }, []);
  return ids;
}

async function unlockKey(accountPassword: string, offerLink = true): Promise<string | null> {
  const cached = await getCachedPrivateKey();
  if (cached) return cached;
  if (!accountPassword) return null;
  try {
    return await loginUser(accountPassword.trim(), { offerLink });
  } catch {
    return null;
  }
}

export function SovereignSecurityPanel() {
  const user = getCurrentUser();

  const [vault, setVault] = useState<OwnVaultRecord | null>(null);
  const [custodyPeers, setCustodyPeers] = useState<Array<{ peerId: string; name?: string }>>([]);
  const [discriminator, setDiscriminator] = useState<string | null>(null);
  const [coldAddress, setColdAddress] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  const [rotateOpen, setRotateOpen] = useState(false);
  const [newPhrase, setNewPhrase] = useState("");
  const [confirmPhrase, setConfirmPhrase] = useState("");
  const [rotatePassword, setRotatePassword] = useState("");
  const [needsUnlock, setNeedsUnlock] = useState(false);
  const [rotating, setRotating] = useState(false);

  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [savingPassword, setSavingPassword] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  // What a finished merge left on this device: this account retired into a
  // master, or other accounts folded into this one. Read again whenever the
  // merge wizard closes.
  const [retired, setRetired] = useState<RetiredRecord | null>(null);
  const [linkedAliases, setLinkedAliases] = useState<LinkedAlias[]>([]);
  const [signingOut, setSigningOut] = useState(false);
  const [secureQ, setSecureQ] = useState(isCustomSecureQEnabled);
  const [showQr, setShowQr] = useState(false);
  const connectedPeers = useConnectedPeerIds();

  const userId = user?.id ?? "";

  const refresh = useCallback(async () => {
    if (!userId) return;
    const own = await getOwnVault(userId);
    setVault(own);
    const acks = await getCustodyAcks(userId);
    setCustodyPeers(
      own && acks.version === own.envelope.version
        ? Object.entries(acks.peers).map(([id, info]) => ({ peerId: id, name: info.name }))
        : [],
    );
    setLoaded(true);
  }, [userId]);

  useEffect(() => {
    if (!userId || mergeOpen) return;
    let cancelled = false;
    void import("@/lib/blockchain/accountMerge").then(async ({ getRetiredRecord, getLinkedAliases }) => {
      const [record, aliases] = await Promise.all([getRetiredRecord(userId), getLinkedAliases(userId)]);
      if (cancelled) return;
      setRetired(record);
      setLinkedAliases([...aliases].sort((a, b) => a.mergedAt.localeCompare(b.mergedAt)));
    }).catch(() => { /* merge state unavailable */ });
    return () => { cancelled = true; };
  }, [userId, mergeOpen]);

  const signOutRetired = useCallback(async () => {
    if (!userId) return;
    setSigningOut(true);
    try {
      const [{ removeRetiredAccountFromDevice }, { logoutUser }] = await Promise.all([
        import("@/lib/blockchain/accountMerge"),
        import("@/lib/auth"),
      ]);
      await removeRetiredAccountFromDevice(userId);
      logoutUser();
      window.location.assign("/");
    } catch {
      setSigningOut(false);
      toast.error("Could not sign out. Try again.");
    }
  }, [userId]);

  // Retire legacy recovery leftovers (chunk dumps, SWRM keys and a phrase
  // that older builds kept in plain localStorage).
  useEffect(() => {
    if (!userId) return;
    for (const prefix of ["recovery-chunks", "recovery-manifest", "recovery-key", "backup-passphrase", "passphrase-backup-done", "recovery-key-backup"]) {
      try { localStorage.removeItem(`${prefix}:${userId}`); } catch { /* ignore */ }
    }
  }, [userId]);

  useEffect(() => {
    void refresh();
    const onUpdate = (e: Event) => {
      const detail = (e as CustomEvent<{ userId?: string }>).detail;
      if (!detail?.userId || detail.userId === userId) void refresh();
    };
    window.addEventListener(CUSTODY_EVENT, onUpdate);
    return () => window.removeEventListener(CUSTODY_EVENT, onUpdate);
  }, [refresh, userId]);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    void (async () => {
      try {
        const { getColdKeyReceivingAddress } = await import("@/lib/blockchain/wallets/coldKey");
        const address = await getColdKeyReceivingAddress(userId);
        const { namespaceIdentity } = await import("@/lib/uqrc/namespaceIdentity");
        const ns = await namespaceIdentity(userId, address);
        if (!cancelled) {
          setColdAddress(address);
          setDiscriminator(ns.discriminator);
        }
      } catch {
        /* locked with no remembered address: show the bare handle */
      }
    })();
    return () => { cancelled = true; };
  }, [userId]);

  useEffect(() => {
    if (!rotateOpen) return;
    void getCachedPrivateKey().then((k) => setNeedsUnlock(!k)).catch(() => setNeedsUnlock(true));
  }, [rotateOpen]);

  if (!user) return null;

  const version = vault?.envelope.version ?? 0;
  const handle = discriminator ? `${user.username}#${discriminator}` : user.username;
  // One canonical, account-bound link: it never names a peer, so it does not
  // change with who is online or which custodian holds the vault. /recover
  // asks whichever peers it can reach.
  const link = version > 0 ? recoveryUrl(publicOrigin(), { id: user.id, v: version }) : "";
  const custodyLabel = !vault
    ? "No recovery vault sealed yet"
    : custodyPeers.length > 0
      ? `Vault v${version} synced to ${custodyPeers.length} custodian${custodyPeers.length === 1 ? "" : "s"}`
      : "Waiting for a peer connection";

  const copy = (text: string, label: string) => {
    void navigator.clipboard.writeText(text).then(
      () => toast.success(`${label} copied`),
      () => toast.error(`Could not copy ${label.toLowerCase()}`),
    );
  };

  const downloadCredentials = () => {
    if (!vault) return;
    const md = buildIdentityCredentialMarkdown({
      username: user.username,
      displayName: user.displayName,
      userId: user.id,
      discriminator,
      shellVersion: version,
      genesisDefault: vault.genesisDefault,
      publicKey: user.publicKey,
      coldAddress,
      recoveryUrl: link,
    });
    const blob = new Blob([md], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = credentialFileName(user.username);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast.success("Identity file downloaded");
  };

  const closeRotate = () => {
    setRotateOpen(false);
    setNewPhrase("");
    setConfirmPhrase("");
    setRotatePassword("");
  };

  const handleRotate = async () => {
    const phrase = newPhrase.trim();
    if (phrase.length < MIN_RECOVERY_PASSPHRASE) {
      toast.error(`Use at least ${MIN_RECOVERY_PASSPHRASE} characters`);
      return;
    }
    if (phrase !== confirmPhrase.trim()) {
      toast.error("Recovery passphrases don't match");
      return;
    }
    setRotating(true);
    try {
      const privateKey = await unlockKey(rotatePassword);
      if (!privateKey) {
        toast.error("Enter your account password to unlock your identity key");
        setNeedsUnlock(true);
        return;
      }
      if (await opensLocalWrap(user, phrase)) {
        toast.error("Choose a recovery passphrase different from your account password");
        return;
      }
      if (vault && (await opensCurrentShell(vault, phrase))) {
        toast.error(`That passphrase already opens shell v${vault.envelope.version}; choose a new one`);
        return;
      }
      const record = await rotateRecoveryShell(privateKey, user, phrase);
      toast.success(`Outer shell v${record.envelope.version} sealed and sent to connected peers`);
      closeRotate();
      await refresh();
    } catch (err) {
      console.error("[SovereignSecurityPanel] Rotation failed:", err);
      toast.error("Could not wrap a new outer shell. Try again.");
    } finally {
      setRotating(false);
    }
  };

  const handlePasswordChange = async () => {
    if (newPassword.trim().length < 8) {
      toast.error("Password must be at least 8 characters");
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error("Passwords don't match");
      return;
    }
    setSavingPassword(true);
    try {
      const privateKey = await unlockKey(currentPassword, false);
      if (!privateKey) {
        toast.error("Enter your current password to unlock your key first");
        return;
      }
      await put("meta", { k: user.wrappedKeyRef, v: await wrapPrivateKey(privateKey, newPassword.trim()) });
      void tellSwarmos(user.username, newPassword.trim(), currentPassword.trim());
      // A genesis-default vault follows the account password; a separately
      // wrapped shell is left alone.
      const followed = await followPasswordChange(privateKey, user, newPassword.trim()).catch(() => null);
      setNewPassword("");
      setConfirmPassword("");
      setCurrentPassword("");
      toast.success("Local password updated on this device", followed
        ? { description: `Your recovery vault was re-sealed as v${followed.envelope.version} with it.` }
        : undefined);
    } catch (err) {
      console.error("[SovereignSecurityPanel] Password change failed:", err);
      toast.error("Could not update the password");
    } finally {
      setSavingPassword(false);
    }
  };

  return (
    <div className="space-y-6" id="security">
      <Card className={card}>
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-xl font-bold">Sovereign Identity</h2>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="How peer custody works"
            title="Peers hold only an AES-256-GCM encrypted container. They cannot view or decrypt your private keys. Only your active Recovery Passphrase opens it."
          >
            <Info className="h-4 w-4" />
          </Button>
        </div>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>Namespace handle</Label>
            <div className="flex gap-2">
              <Input value={handle} readOnly className="min-w-0 font-mono text-sm" />
              <Button variant="outline" size="icon" aria-label="Copy handle" onClick={() => copy(handle, "Handle")}>
                <Copy className="h-4 w-4" />
              </Button>
            </div>
            {!discriminator && (
              <p className="text-xs text-foreground/50">Your #tag appears once your cold receiving address is known (unlock your wallet once).</p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label>Recovery Link</Label>
            {vault ? (
              <div className="space-y-2">
                <div className="flex gap-2">
                  <Input value={link} readOnly className="min-w-0 font-mono text-xs" aria-label="Recovery link" />
                  <Button variant="outline" size="icon" aria-label="Copy recovery link" onClick={() => copy(link, "Recovery link")}>
                    <Copy className="h-4 w-4" />
                  </Button>
                  <Button variant={showQr ? "default" : "outline"} size="icon" aria-label={showQr ? "Hide recovery QR code" : "Show recovery QR code"} aria-pressed={showQr} onClick={() => setShowQr((v) => !v)}>
                    <QrCode className="h-4 w-4" />
                  </Button>
                </div>
                {showQr && (
                  <div className="space-y-2">
                    <div className="flex justify-center rounded-xl bg-white p-3">
                      <QRCodeSVG value={link} size={176} bgColor="#ffffff" fgColor="#000000" aria-label="Recovery QR code" />
                    </div>
                    <p className="text-xs leading-relaxed text-foreground/60">
                      Scan it from the device you want to recover on (its camera app, or Scan Recovery QR on the recovery
                      page). This link and QR stay the same until you wrap a new outer shell: save them somewhere safe.
                      On recovery, any connected peer that holds your vault can hand it over. We recommend merging
                      your devices (Merge Account below), so a device of your own always keeps a copy of the vault.
                    </p>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-sm text-foreground/60">{loaded ? "Seal a recovery vault to get your link." : "Loading…"}</p>
            )}
            <div className="space-y-1.5" role="status" aria-label="Vault custody">
              <p className="flex items-center gap-1.5 text-xs text-foreground/70">
                <ShieldCheck className={`h-3.5 w-3.5 shrink-0 ${custodyPeers.length > 0 ? "text-green-500" : "text-foreground/40"}`} />
                {custodyLabel}
              </p>
              {custodyPeers.length > 0 && (
                <ul className="flex flex-wrap gap-1.5" aria-label="Custodians holding your vault">
                  {custodyPeers.map((p) => {
                    const online = connectedPeers.has(p.peerId);
                    return (
                      <li
                        key={p.peerId}
                        className="flex max-w-full items-center gap-1.5 break-all rounded-full border border-foreground/15 px-2.5 py-0.5 text-xs text-foreground/70"
                      >
                        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${online ? "bg-green-500" : "bg-foreground/30"}`} aria-hidden />
                        {p.name || p.peerId.slice(0, 12)}
                        <span className="sr-only">{online ? "(connected)" : "(offline)"}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>

          {loaded && !vault && (
            <Alert className="border-amber-500/50 bg-amber-500/10">
              <AlertTriangle className="h-4 w-4 text-amber-500" />
              <AlertDescription className="text-xs leading-relaxed">
                This account has no recovery vault yet, so it cannot be recovered on another device. Seal one now,
                or sign in with your password once and it is sealed for you automatically.
              </AlertDescription>
            </Alert>
          )}

          {vault?.genesisDefault && (
            <Alert className="border-amber-500/50 bg-amber-500/10">
              <AlertTriangle className="h-4 w-4 text-amber-500" />
              <AlertDescription className="text-xs leading-relaxed">
                Your recovery vault (v{version}) is still sealed with your <strong>account password</strong>. Wrap a separate
                Recovery Passphrase so the vault peers hold no longer depends on your account password.
              </AlertDescription>
            </Alert>
          )}

          <div className="flex flex-wrap gap-2 pt-1">
            <Button variant="outline" className="w-full gap-2 sm:w-auto" onClick={downloadCredentials} disabled={!vault}>
              <Download className="h-4 w-4" />
              Download identity .md
            </Button>
            <Button className="h-auto min-h-10 w-full gap-2 whitespace-normal py-2 text-center sm:w-auto" onClick={() => setRotateOpen(true)}>
              <RefreshCw className="h-4 w-4" />
              {vault ? "Update Recovery Phrase (Wrap New Outer Shell)" : "Seal Recovery Vault"}
            </Button>
          </div>
          {vault && (
            <p className="text-xs text-foreground/50">
              Active shell: <strong>v{version}</strong>. Your local account password will not open the vault
              {vault.genesisDefault ? " once you wrap a new shell" : ""}.
            </p>
          )}
        </div>
      </Card>

      <Card className={card}>
        <h2 className="mb-1 text-xl font-bold">Local account password</h2>
        <p className="mb-4 text-sm text-foreground/60">
          Encrypts your identity key on this device only. It never leaves the browser and does not change your
          recovery vault.
        </p>
        <div className="grid gap-3 sm:grid-cols-3">
          <Input type="password" placeholder="Current password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} autoComplete="current-password" />
          <Input type="password" placeholder="New password (min 8)" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} autoComplete="new-password" />
          <Input type="password" placeholder="Confirm new password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} autoComplete="new-password" />
        </div>
        <Button className="mt-3 gap-2" variant="outline" onClick={() => void handlePasswordChange()} disabled={savingPassword}>
          {savingPassword ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
          Update password
        </Button>
      </Card>

      <Card className={card}>
        <h2 className="mb-1 text-xl font-bold">Merge Account</h2>
        {retired ? (
          <div className="space-y-3">
            <Alert className="border-amber-500/40 bg-amber-500/10">
              <AlertTriangle className="h-4 w-4 text-amber-500" />
              <AlertDescription className="text-sm">
                This account is retired. It was merged into <strong>@{retired.masterUsername}</strong> on{" "}
                {new Date(retired.retiredAt).toLocaleString()}, and its balances, posts and contacts now live there.
                {!retired.tombstoned && " Its tombstone could not be signed on this device, so peers may keep its old posts for now."}
              </AlertDescription>
            </Alert>
            <p className="text-sm text-foreground/60">
              Finish on this device: install the master account here (it opens with the master's Recovery Passphrase), or
              sign out and remove the retired account from this browser.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button asChild className="gap-2">
                <Link to={`/recover?id=${encodeURIComponent(retired.masterId)}`}>
                  <RefreshCw className="h-4 w-4" /> Install @{retired.masterUsername} on this device
                </Link>
              </Button>
              <Button variant="outline" className="gap-2" disabled={signingOut} onClick={() => void signOutRetired()}>
                {signingOut ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogOut className="h-4 w-4" />}
                Sign out and remove this account
              </Button>
            </div>
          </div>
        ) : (
          <>
            <p className="mb-4 text-sm text-foreground/60">
              Fold a second account into this one (or this one into it). Both devices must be connected; balances move
              with signed ledger transfers and the retiring identity signs its own tombstone.
            </p>
            {linkedAliases.length > 0 && (
              <div className="mb-4 space-y-1">
                <p className="text-sm font-semibold">Merged into this account</p>
                <ul className="space-y-1 text-sm text-foreground/70">
                  {linkedAliases.map((alias) => (
                    <li key={alias.retiringId} className="flex items-center gap-2">
                      <CheckCircle2 className="h-4 w-4 text-green-500" />
                      @{alias.username} retired on {new Date(alias.mergedAt).toLocaleString()}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <Button variant="outline" className="gap-2" onClick={() => setMergeOpen(true)}>
              <Link2 className="h-4 w-4" />
              Merge Account
            </Button>
          </>
        )}
      </Card>

      <Card className={card}>
        <div className="mb-1 flex items-center justify-between gap-3">
          <h2 className="text-xl font-bold">Experimental Security</h2>
          <Switch aria-label="Custom Secure Q: auto-accept entanglements" checked={secureQ} onCheckedChange={(on) => { setSecureQ(on); setCustomSecureQEnabled(on); }} />
        </div>
        <Link
          to="/security/custom-q"
          title="Custom Secure Q — tap to read how it works and its limits."
          className="inline-flex items-center gap-1 rounded-full border border-primary/40 px-2 py-0.5 text-xs text-primary"
        >
          <Info className="h-3 w-3" /> Custom Secure Q
        </Link>
        <p className="mt-2 text-sm text-foreground/60">
          Alpha, off by default. When on, entanglement requests from connected peers calibrate and switch your direct
          messages to Q Encryption without asking. When off, each request waits for you to accept it in Messenger or
          Notifications. Base Encryption (P-256 ECDH and AES-256-GCM) always stays on underneath, and you can
          Un-entangle from any conversation at any time.
        </p>
      </Card>

      <AccountMergeWizard open={mergeOpen} onOpenChange={setMergeOpen} />

      <Dialog open={rotateOpen} onOpenChange={(open) => (open ? setRotateOpen(true) : closeRotate())}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{vault ? `Wrap outer shell v${version + 1}` : "Seal your recovery vault"}</DialogTitle>
            <DialogDescription>
              Your identity keys are sealed under a new Recovery Passphrase and sent to connected peers, replacing
              older versions. {vault ? `Earlier phrases (v${version} and below) stop working.` : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="new-recovery-phrase">New Recovery Passphrase</Label>
              <Input id="new-recovery-phrase" type="password" value={newPhrase} onChange={(e) => setNewPhrase(e.target.value)} placeholder={`At least ${MIN_RECOVERY_PASSPHRASE} characters`} autoComplete="new-password" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="confirm-recovery-phrase">Confirm passphrase</Label>
              <Input id="confirm-recovery-phrase" type="password" value={confirmPhrase} onChange={(e) => setConfirmPhrase(e.target.value)} autoComplete="new-password" />
            </div>
            {needsUnlock && (
              <div className="space-y-1.5">
                <Label htmlFor="rotate-account-password">Account password (to unlock your key)</Label>
                <Input id="rotate-account-password" type="password" value={rotatePassword} onChange={(e) => setRotatePassword(e.target.value)} autoComplete="current-password" />
              </div>
            )}
            <p className="text-xs text-foreground/50">
              Write this passphrase down. There is no reset: without it, the vault on the mesh cannot be opened.
            </p>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={closeRotate} disabled={rotating}>Cancel</Button>
            <Button onClick={() => void handleRotate()} disabled={rotating} className="gap-2">
              {rotating && <Loader2 className="h-4 w-4 animate-spin" />}
              {vault ? "Wrap new shell" : "Seal vault"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
