import { TopNavigationBar } from "@/components/TopNavigationBar";
import { useScrollToHash } from "@/hooks/useScrollToHash";
import { StorageHealthIndicator } from "@/components/StorageHealthIndicator";
import { LiveMirrorCard } from "@/components/settings/LiveMirrorCard";
import { SessionHealthCard } from "@/components/settings/SessionHealthCard";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Shield,
  Key,
  Upload,
  User,
  AlertTriangle,
  Sparkles,
  LogOut,
  FileText,
  BookOpen,
  Lock,
  ChevronRight,
  Github,
  HardDrive,
  Brain,
  Box,
  Trash2,
  Server,
  Heart,
  Wrench,
  Coins,
  Activity,
  Download,
} from "lucide-react";
import { useState, useEffect, useCallback, lazy, Suspense } from "react";
import {
  getCurrentUser,
  createLocalAccount,
  exportAccountBackup,
  importAccountBackup,
  getStoredAccounts,
  restoreLocalAccount,
  logoutUser,
  getCachedPrivateKey,
  loginUser,
  type UserMeta,
} from "@/lib/auth";
import { useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { get } from "@/lib/store";
import { getBlockedUserIds, unblockUser } from "@/lib/connections";
import { Avatar } from "@/components/Avatar";
import type { User as NetworkUser } from "@/types";
import { AccountExportModal } from "@/components/AccountExportModal";
import { SovereignSecurityPanel } from "@/components/settings/SovereignSecurityPanel";
import { SettingsTabErrorBoundary } from "@/components/settings/SettingsTabErrorBoundary";
import { ArchiveImportModal } from "@/components/settings/ArchiveImportModal";
import { StorageTargetsPanel } from "@/components/settings/StorageTargetsPanel";
import { BackgroundSharingCard } from "@/components/settings/BackgroundSharingCard";
import { PersonalServersPanel } from "@/components/settings/PersonalServersPanel";
import { GroupWarePanel } from "@/components/settings/GroupWarePanel";

import {
  getLoadingPriority,
  setLoadingPriority,
  LOADING_PRIORITY_OPTIONS,
  type LoadingPriority,
} from "@/lib/settings/loadingPriority";
import { LoadingChainEditor } from "@/components/settings/LoadingChainEditor";
import { wipeLocalDatabases, wipeLocalSettings, describeLocalWipe, markPendingAccountWipe, type LocalWipeSummary } from "@/lib/account/localWipe";

// Life & Biology reads Brain modules; load it only when the Account tab renders.
const LifeBiologyCard = lazy(() => import("@/components/brain/life/LifeBiologyCard"));

const Settings = () => {
  useScrollToHash();
  const [user, setUser] = useState(getCurrentUser());
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [isBlockedUsersLoading, setIsBlockedUsersLoading] = useState(false);
  const [unblockingUserId, setUnblockingUserId] = useState<string | null>(null);
  const [blockedUsers, setBlockedUsers] = useState<{
    id: string;
    username: string;
    displayName?: string;
    avatarRef?: string;
  }[]>([]);
  const [storedAccounts, setStoredAccounts] = useState<UserMeta[]>([]);
  const [isLoadingStoredAccounts, setIsLoadingStoredAccounts] = useState(false);
  const [restoringAccountId, setRestoringAccountId] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deletePassphrase, setDeletePassphrase] = useState("");
  const [needsDeletePassphrase, setNeedsDeletePassphrase] = useState(false);
  const [deleteLocalOnly, setDeleteLocalOnly] = useState(false);
  // Set when the local wipe could not be confirmed; the account is not reported deleted.
  const [deleteWipeIssue, setDeleteWipeIssue] = useState<LocalWipeSummary | null>(null);
  // Local part of Delete Account. Says "removed from this device" only when the
  // browser confirms every database is gone; otherwise it explains what is left
  // and keeps the panel open with a retry. Peer copies are never claimed deleted.
  const finishLocalDelete = async () => {
    setDeleting(true);
    try {
      if (typeof caches !== "undefined") {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
    } catch { /* caches hold no account data; ignore */ }
    const summary = describeLocalWipe(await wipeLocalDatabases());
    if (summary.ok) {
      setDeleteWipeIssue(null);
      toast.success("Account removed from this device. Redirecting…");
      // Hard-reload to a clean origin so React state and
      // every singleton are torn down with the data.
      setTimeout(() => { window.location.replace("/"); }, 400);
      return;
    }
    setDeleteWipeIssue(summary);
    toast.error("Account not fully removed from this device");
    setDeleting(false);
  };
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const tabParam = searchParams.get("tab");
  // `/settings#security` (custody notifications) and `?tab=security` both land on Security.
  const hashTab = typeof window !== "undefined" ? window.location.hash.replace(/^#/, "") : "";
  const requestedTab = tabParam ?? hashTab;
  const initialTab = ["account", "security", "storage", "keys"].includes(requestedTab)
    ? requestedTab
    : "account";

  // Redirect to auth if not logged in
  useEffect(() => {
    if (!user) {
      navigate("/auth?redirect=/settings");
    }
  }, [user, navigate]);
  const [loadingPriority, setLoadingPriorityState] = useState<LoadingPriority>(
    () => getLoadingPriority(),
  );
  const [savedLoadingPriority, setSavedLoadingPriority] = useState<LoadingPriority>(
    () => getLoadingPriority(),
  );
  const handleSelectLoadingPriority = useCallback((next: LoadingPriority) => {
    setLoadingPriorityState(next);
    setLoadingPriority(next);
  }, []);
  const handleSaveLoadingPriority = useCallback(() => {
    setLoadingPriority(loadingPriority);
    setSavedLoadingPriority(loadingPriority);
    toast.success("Saved — reloading with new priority…");
    setTimeout(() => {
      if (typeof window !== 'undefined') window.location.reload();
    }, 400);
  }, [loadingPriority]);

  const loadBlockedUsers = useCallback(async () => {
    if (!user) {
      setBlockedUsers([]);
      return;
    }

    setIsBlockedUsersLoading(true);
    try {
      const blockedIds = await getBlockedUserIds(user.id);
      if (blockedIds.length === 0) {
        setBlockedUsers([]);
        return;
      }

      const uniqueIds = Array.from(new Set(blockedIds));
      const entries = await Promise.all(
        uniqueIds.map(async (blockedId) => {
          const stored = (await get<NetworkUser>("users", blockedId)) ?? null;
          if (stored) {
            return {
              id: stored.id,
              username: stored.username,
              displayName: stored.displayName,
              avatarRef: stored.profile?.avatarRef,
            };
          }

          return {
            id: blockedId,
            username: blockedId,
          };
        })
      );

      setBlockedUsers(
        entries.sort((a, b) => {
          const aLabel = a.displayName || a.username;
          const bLabel = b.displayName || b.username;
          return aLabel.localeCompare(bLabel);
        })
      );
    } catch (error) {
      console.error("[Settings] Failed to load blocked users:", error);
      toast.error("Failed to load blocked users");
      setBlockedUsers([]);
    } finally {
      setIsBlockedUsersLoading(false);
    }
  }, [user]);

  const handleUnblockUser = useCallback(
    async (blockedId: string) => {
      if (!user) return;

      setUnblockingUserId(blockedId);
      try {
        await unblockUser(user.id, blockedId);
        setBlockedUsers((prev) => prev.filter((entry) => entry.id !== blockedId));
        window.dispatchEvent(new CustomEvent("p2p-posts-updated"));
      } catch (error) {
        console.error("[Settings] Failed to unblock user:", error);
        toast.error("Failed to unblock user");
      } finally {
        setUnblockingUserId(null);
      }
    },
    [user]
  );

  useEffect(() => {
    setUser(getCurrentUser());
  }, []);

  useEffect(() => {
    void loadBlockedUsers();
  }, [loadBlockedUsers]);

  useEffect(() => {
    let isActive = true;

    if (user) {
      setStoredAccounts([]);
      return () => {
        isActive = false;
      };
    }

    setIsLoadingStoredAccounts(true);

    getStoredAccounts()
      .then((accounts) => {
        if (!isActive) return;
        const sorted = [...accounts].sort((a, b) => {
          const aLabel = a.displayName || a.username;
          const bLabel = b.displayName || b.username;
          return aLabel.localeCompare(bLabel);
        });
        setStoredAccounts(sorted);
      })
      .catch((error) => {
        console.error("[Settings] Failed to load stored accounts:", error);
        if (!isActive) return;
        setStoredAccounts([]);
      })
      .finally(() => {
        if (!isActive) return;
        setIsLoadingStoredAccounts(false);
      });

    return () => {
      isActive = false;
    };
  }, [user]);
  
  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim()) {
      toast.error("Username is required");
      return;
    }
    
    const normalizedPassword = password.trim();

    if (!normalizedPassword) {
      toast.error("Password is required");
      return;
    }

    if (normalizedPassword.length < 8) {
      toast.error("Password must be at least 8 characters long");
      return;
    }

    setLoading(true);
    try {
      const newUser = await createLocalAccount(
        username.trim(),
        displayName.trim() || username.trim(),
        normalizedPassword
      );
      setUser(newUser);
      setPassword("");
      toast.success("Account created successfully!");
      navigate("/");
    } catch (error) {
      toast.error("Failed to create account");
      console.error(error);
    } finally {
      setLoading(false);
    }
  };
  
  const handleExportBackup = async () => {
    try {
      const backup = await exportAccountBackup();
      const blob = new Blob([backup], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `imagination-backup-${Date.now()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success("Backup downloaded successfully");
    } catch (error) {
      toast.error("Failed to export backup");
      console.error(error);
    }
  };
  
  const handleImportBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    
    try {
      const text = await file.text();
      const imported = await importAccountBackup(text);
      setUser(imported);
      toast.success("Account imported successfully!");
      navigate("/");
    } catch (error) {
      toast.error("Failed to import backup");
      console.error(error);
    }
  };

  const handleRestoreAccount = async (accountId: string) => {
    setRestoringAccountId(accountId);
    try {
      const restored = await restoreLocalAccount(accountId);
      if (!restored) {
        toast.error("Unable to restore that account");
        return;
      }

      setUser(restored);
      toast.success(
        restored.displayName ? `Welcome back, ${restored.displayName}!` : "Account restored successfully!"
      );
      navigate("/");
    } catch (error) {
      console.error("[Settings] Failed to restore account:", error);
      toast.error("Failed to restore account");
    } finally {
      setRestoringAccountId(null);
    }
  };

  if (!user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <div className="w-full max-w-2xl space-y-6">
          {storedAccounts.length > 0 && (
            <Card className="w-full p-8 shadow-glow">
              <div className="text-center mb-8">
                <div className="w-16 h-16 rounded-2xl gradient-primary flex items-center justify-center mx-auto mb-4 shadow-glow">
                  <Key className="w-8 h-8" />
                </div>
                <h2 className="text-2xl font-bold mb-2">Welcome Back</h2>
                <p className="text-muted-foreground">
                  Choose one of your existing local identities to continue.
                </p>
              </div>

              {isLoadingStoredAccounts ? (
                <p className="text-sm text-center text-muted-foreground">Checking saved accounts...</p>
              ) : (
                <div className="space-y-3">
                  {storedAccounts.map((account) => (
                    <div
                      key={account.id}
                      className="flex flex-col gap-3 rounded-lg border border-border/60 bg-muted/30 p-4 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="text-left">
                        <p className="font-semibold text-sm">
                          {account.displayName || account.username}
                        </p>
                        {account.displayName && (
                          <p className="text-xs text-muted-foreground">@{account.username}</p>
                        )}
                      </div>
                      <Button
                        className="w-full sm:w-auto"
                        onClick={() => void handleRestoreAccount(account.id)}
                        disabled={restoringAccountId === account.id}
                      >
                        {restoringAccountId === account.id ? "Restoring..." : "Use this account"}
                      </Button>
                    </div>
                  ))}
                </div>
              )}

              <p className="text-xs text-muted-foreground mt-4 text-center">
                Accounts are stored securely on this device. Restoring will unlock your existing workspace.
              </p>
            </Card>
          )}

          <Card className="w-full p-8 shadow-glow">
            <div className="text-center mb-8">
              <div className="w-16 h-16 rounded-2xl gradient-primary flex items-center justify-center mx-auto mb-4 shadow-glow">
                <Shield className="w-8 h-8" />
              </div>
              <h1 className="text-3xl font-bold mb-2">Create Your Identity</h1>
              <p className="text-muted-foreground">
                Your keys are generated locally and never leave your device
              </p>
            </div>

            <Alert className="mb-6 border-accent/50 bg-accent/10">
              <AlertTriangle className="h-4 w-4" />
              <AlertDescription>
                <strong>Important:</strong> Without a backup, losing your device means losing your
                account. We cannot recover it for you.
              </AlertDescription>
            </Alert>

            <form onSubmit={handleCreateAccount} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="username">Username *</Label>
                <Input
                  id="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="alice"
                  required
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="displayName">Display Name</Label>
                <Input
                  id="displayName"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Alice Q"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="password">Password *</Label>
                <Input
                  id="password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Use at least 8 characters"
                  required
                />
                <p className="text-xs text-muted-foreground">
                  This password encrypts your private key locally. Keep it safe—there is no recovery option.
                </p>
              </div>

              <Button
                type="submit"
                className="w-full gradient-primary shadow-glow"
                disabled={loading}
              >
                {loading ? "Creating..." : "Create Account"}
              </Button>
            </form>

            <div className="mt-6 pt-6 border-t border-border">
              <p className="text-sm text-center text-muted-foreground mb-4">
                Already have a backup?
              </p>
              <Label htmlFor="import" className="cursor-pointer">
                <div className="flex items-center justify-center gap-2 px-4 py-2 border border-border rounded-lg hover:bg-muted transition-colors">
                  <Upload className="w-4 h-4" />
                  <span>Import Backup</span>
                </div>
                <Input
                  id="import"
                  type="file"
                  accept=".json"
                  className="hidden"
                  onChange={handleImportBackup}
                />
              </Label>
            </div>
          </Card>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen">
      <TopNavigationBar />
      <main className="mx-auto flex max-w-5xl flex-col gap-10 px-3 pb-20 pt-10 md:px-6">
        <header className="space-y-4 text-center md:text-left">
          <h1 className="text-3xl font-bold font-display uppercase tracking-[0.24em]">Settings</h1>
          <p className="text-sm text-foreground/70">
            Configure your identity, manage security, and keep backups of your keys across the mesh.
          </p>
          <StorageHealthIndicator />
        </header>

        <section className="space-y-6">
          <Tabs defaultValue={initialTab} className="w-full space-y-6">
            <TabsList className="grid w-full grid-cols-4 gap-2 rounded-2xl border border-[hsla(174,59%,56%,0.25)] bg-[hsla(245,70%,8%,0.55)] p-1">
              <TabsTrigger
                value="account"
                className="gap-2 rounded-xl data-[state=active]:bg-[hsla(326,71%,62%,0.18)] data-[state=active]:text-foreground"
              >
                <User className="h-4 w-4" />
                Account
              </TabsTrigger>
              <TabsTrigger
                value="security"
                className="gap-2 rounded-xl data-[state=active]:bg-[hsla(326,71%,62%,0.18)] data-[state=active]:text-foreground"
              >
                <Shield className="h-4 w-4" />
                Security
              </TabsTrigger>
              <TabsTrigger
                value="storage"
                className="gap-2 rounded-xl data-[state=active]:bg-[hsla(326,71%,62%,0.18)] data-[state=active]:text-foreground"
              >
                <HardDrive className="h-4 w-4" />
                Storage
              </TabsTrigger>
              <TabsTrigger
                value="keys"
                className="gap-2 rounded-xl data-[state=active]:bg-[hsla(326,71%,62%,0.18)] data-[state=active]:text-foreground"
              >
                <Key className="h-4 w-4" />
                Keys
              </TabsTrigger>
            </TabsList>

            <TabsContent value="account" className="space-y-6">
              <SettingsTabErrorBoundary label="Account">
                <Card className="rounded-3xl border border-[hsla(174,59%,56%,0.18)] bg-[hsla(245,70%,8%,0.45)] p-6">
                  <h2 className="mb-4 text-xl font-bold">Account Information</h2>
                  <div className="space-y-4">
                    <div>
                      <Label>Username</Label>
                      <Input value={user.username} disabled />
                    </div>
                    <div>
                      <Label>Display Name</Label>
                      <Input value={user.displayName || ""} disabled />
                    </div>
                    <div>
                      <Label>User ID</Label>
                      <Input value={user.id} disabled className="font-mono text-xs" />
                    </div>
                  </div>
                </Card>

                <Card className="rounded-3xl border border-[hsla(174,59%,56%,0.18)] bg-[hsla(245,70%,8%,0.45)] p-6">
                  <Suspense fallback={null}>
                    <LifeBiologyCard userId={user.id} />
                  </Suspense>
                </Card>

                <LiveMirrorCard />

                <Card id="blocked-users" className="scroll-mt-24 space-y-4 rounded-3xl border border-[hsla(174,59%,56%,0.18)] bg-[hsla(245,70%,8%,0.45)] p-6">
                  <div className="flex items-center justify-between">
                    <div>
                      <h2 className="text-xl font-bold">Blocked users</h2>
                      <p className="text-sm text-foreground/60">
                        Manage who you have blocked from appearing in your feeds.
                      </p>
                    </div>
                    {blockedUsers.length > 0 && !isBlockedUsersLoading ? (
                      <span className="text-sm text-foreground/60">{blockedUsers.length} blocked</span>
                    ) : null}
                  </div>

                  {isBlockedUsersLoading ? (
                    <p className="text-sm text-foreground/60">Loading blocked users…</p>
                  ) : blockedUsers.length === 0 ? (
                    <p className="text-sm text-foreground/60">You haven&apos;t blocked anyone yet.</p>
                  ) : (
                    <ul className="space-y-4">
                      {blockedUsers.map((blocked) => (
                        <li key={blocked.id} className="flex items-center justify-between gap-4">
                          <div className="flex min-w-0 items-center gap-3">
                            <Avatar
                              avatarRef={blocked.avatarRef}
                              username={blocked.username}
                              displayName={blocked.displayName}
                              size="sm"
                            />
                            <div className="min-w-0">
                              <p className="truncate font-medium">{blocked.displayName || blocked.username}</p>
                              <p className="truncate text-sm text-foreground/50">@{blocked.username}</p>
                            </div>
                          </div>
                          <Button
                            variant="outline"
                            onClick={() => {
                              void handleUnblockUser(blocked.id);
                            }}
                            disabled={unblockingUserId === blocked.id}
                          >
                            {unblockingUserId === blocked.id ? "Unblocking…" : "Unblock"}
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>

                <Card className="space-y-4 rounded-3xl border border-[hsla(174,59%,56%,0.18)] bg-[hsla(245,70%,8%,0.45)] p-6">
                  <div className="flex items-start gap-3">
                    <Sparkles className="h-5 w-5 text-accent shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <h2 className="text-xl font-bold">Prioritize loading</h2>
                      <p className="text-sm text-foreground/60">
                        Choose what Swarm Space loads first when you open the app.
                      </p>
                    </div>
                  </div>
                  <div role="radiogroup" aria-label="Loading priority" className="space-y-2">
                    {LOADING_PRIORITY_OPTIONS.map((opt) => {
                      const selected = loadingPriority === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          onClick={() => handleSelectLoadingPriority(opt.value)}
                          className={`w-full text-left rounded-2xl border p-4 transition ${
                            selected
                              ? "border-accent bg-accent/10"
                              : "border-[hsla(174,59%,56%,0.18)] bg-[hsla(245,70%,10%,0.35)] hover:border-accent/50"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-3">
                            <span className="font-semibold">{opt.label}</span>
                            <span
                              aria-hidden
                              className={`h-4 w-4 rounded-full border-2 ${
                                selected ? "border-accent bg-accent" : "border-foreground/40"
                              }`}
                            />
                          </div>
                          <p className="mt-1 text-xs text-foreground/60">{opt.description}</p>
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex items-center justify-between gap-3 pt-1">
                    <p className="text-xs text-foreground/50">
                      Save to start the next load with your new priority.
                    </p>
                    <Button
                      type="button"
                      onClick={handleSaveLoadingPriority}
                      className="gap-2"
                    >
                      <Sparkles className="h-4 w-4" />
                      {loadingPriority === savedLoadingPriority ? "Reload" : "Save & reload"}
                    </Button>
                  </div>
                </Card>

                <LoadingChainEditor />
                <SessionHealthCard />
              </SettingsTabErrorBoundary>
            </TabsContent>

            <TabsContent value="security" className="space-y-6">
              <SettingsTabErrorBoundary label="Security">
                <Alert className="border-accent/50 bg-accent/10">
                  <Shield className="h-4 w-4" />
                  <AlertDescription>
                    Your identity keys are stored locally and encrypted. All data is encrypted
                    before storage and ready for P2P distribution.
                  </AlertDescription>
                </Alert>

                <Card className="rounded-3xl border border-[hsla(174,59%,56%,0.18)] bg-[hsla(245,70%,8%,0.45)] p-6">
                  <h2 className="mb-4 text-xl font-bold">Encryption Status</h2>
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span>Local Encryption</span>
                      <span className="font-medium text-green-500">Active</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span>Key Algorithm</span>
                      <span className="font-mono text-sm">ECDH P-256 + AES-GCM</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span>P2P Ready</span>
                      <span className="font-medium text-accent">Yes</span>
                    </div>
                  </div>
                </Card>

                <SovereignSecurityPanel />
              </SettingsTabErrorBoundary>
            </TabsContent>

            <TabsContent value="storage" className="space-y-6">
              <SettingsTabErrorBoundary label="Storage">
                <Card className="space-y-3 rounded-3xl border border-[hsla(174,59%,56%,0.18)] bg-[hsla(245,70%,8%,0.45)] p-6">
                  <div>
                    <h2 className="text-xl font-bold">Personal archive</h2>
                    <p className="text-sm text-foreground/60">
                      Take your posts, conversations and media with you as a .zip you can read offline, and restore it on any device.
                    </p>
                  </div>
                  <AccountExportModal defaultOpen={searchParams.get("export") === "1"} />
                  <ArchiveImportModal />
                </Card>
                <BackgroundSharingCard />
                <StorageTargetsPanel />
                <PersonalServersPanel />
                <GroupWarePanel />
              </SettingsTabErrorBoundary>
            </TabsContent>

            <TabsContent value="keys" className="space-y-6">
              <SettingsTabErrorBoundary label="Keys">
                <Alert className="border-[hsla(174,59%,56%,0.4)] bg-[hsla(174,59%,56%,0.08)]">
                  <Shield className="h-4 w-4" />
                  <AlertDescription>
                    Account recovery now lives in <strong>Security</strong>: your Recovery Link, identity file and
                    outer-shell Recovery Passphrase. Raw private keys are never exported.
                  </AlertDescription>
                </Alert>

                <Card className="rounded-3xl border border-[hsla(174,59%,56%,0.18)] bg-[hsla(245,70%,8%,0.45)] p-6">
                  <h2 className="mb-4 text-xl font-bold">Public Key</h2>
                  <div className="space-y-2">
                    <p className="text-sm text-foreground/60">
                      Your public key is shared with peers for content verification and encrypted messaging.
                    </p>
                    <Input value={user.publicKey} disabled className="font-mono text-xs" />
                    <p className="text-xs text-foreground/40">
                      This key is derived from your identity and cannot be changed.
                    </p>
                  </div>
                </Card>
              </SettingsTabErrorBoundary>
            </TabsContent>
          </Tabs>

          {/* Logout */}

          <Card className="rounded-3xl border border-destructive/30 bg-destructive/5 p-6 mt-8">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold text-destructive">Sign Out</h2>
                <p className="text-sm text-foreground/60">
                  Log out of your current account. Your data stays on this device.
                </p>
              </div>
              <Button
                variant="destructive"
                className="gap-2"
                onClick={() => {
                  logoutUser();
                  navigate("/auth");
                }}
              >
                <LogOut className="h-4 w-4" />
                Sign Out
              </Button>
            </div>
          </Card>

          {/* Danger Zone — irreversible local data wipe */}
          <Card className="rounded-3xl border-2 border-destructive/50 bg-destructive/10 p-6 mt-6">
            <div className="space-y-4">
              <div className="flex items-start gap-3">
                <AlertTriangle className="mt-1 h-5 w-5 shrink-0 text-destructive" />
                <div>
                  <h2 className="text-lg font-bold text-destructive">Danger Zone</h2>
                  <p className="text-sm text-foreground/70">
                    Deleting your account wipes every local key, message, draft, and cached chunk
                    on this device. Connected peers are sent a signed notice to remove your posts and
                    pass it on; copies anywhere else fade out within 15 days. <strong>This cannot be undone</strong> — export a backup first if you
                    want to come back later.
                  </p>
                </div>
              </div>
              {!deleteOpen ? (
                <div className="flex justify-end">
                  <Button
                    type="button"
                    variant="destructive"
                    className="gap-2"
                    onClick={() => { setDeleteOpen(true); setDeleteConfirm(""); }}
                  >
                    <Trash2 className="h-4 w-4" />
                    Delete Account
                  </Button>
                </div>
              ) : (
                <div className="space-y-3 rounded-xl border border-destructive/40 bg-background/40 p-4">
                  <Label htmlFor="delete-confirm" className="text-sm">
                    Type <span className="font-mono font-bold text-destructive">DELETE</span> to confirm:
                  </Label>
                  <Input
                    id="delete-confirm"
                    value={deleteConfirm}
                    onChange={(e) => setDeleteConfirm(e.target.value)}
                    placeholder="DELETE"
                    autoComplete="off"
                  />
                  {needsDeletePassphrase && (
                    <div className="space-y-2">
                      <Label htmlFor="delete-passphrase" className="text-sm">
                        Enter your passphrase so connected peers can be told to remove your posts:
                      </Label>
                      <Input
                        id="delete-passphrase"
                        type="password"
                        value={deletePassphrase}
                        onChange={(e) => setDeletePassphrase(e.target.value)}
                        autoComplete="current-password"
                        disabled={deleteLocalOnly}
                      />
                      <label className="flex items-center gap-2 text-xs text-foreground/70">
                        <input
                          type="checkbox"
                          checked={deleteLocalOnly}
                          onChange={(e) => setDeleteLocalOnly(e.target.checked)}
                        />
                        Delete on this device only. Copies on peers fade out within 15 days.
                      </label>
                    </div>
                  )}
                  {deleteWipeIssue && (
                    <div role="alert" className="space-y-2 rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm">
                      <p>{deleteWipeIssue.message}</p>
                      <p className="text-xs text-foreground/60">
                        Your sign-in and settings on this device were cleared; the items above are what remains.
                      </p>
                      <div className="flex justify-end gap-2">
                        {deleteWipeIssue.canRetry && (
                          <Button type="button" size="sm" variant="destructive" disabled={deleting} onClick={() => {
                            // This tab may itself hold a database open, so retry on a
                            // fresh page: main.tsx finishes the wipe before the app starts.
                            if (markPendingAccountWipe()) window.location.replace("/");
                            else void finishLocalDelete();
                          }}>
                            {deleting ? "Retrying…" : "Retry"}
                          </Button>
                        )}
                        <Button type="button" size="sm" variant="outline" disabled={deleting} onClick={() => { window.location.replace("/"); }}>
                          Leave anyway
                        </Button>
                      </div>
                    </div>
                  )}
                  <div className="flex justify-end gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        setDeleteOpen(false);
                        setDeleteConfirm("");
                        setDeletePassphrase("");
                        setNeedsDeletePassphrase(false);
                        setDeleteLocalOnly(false);
                      }}
                      disabled={deleting || deleteWipeIssue !== null}
                    >
                      Cancel
                    </Button>
                    <Button
                      type="button"
                      variant="destructive"
                      disabled={deleteConfirm !== "DELETE" || deleting || deleteWipeIssue !== null}
                      onClick={async () => {
                        setDeleting(true);
                        try {
                          // 0. Sign an account tombstone with the identity key and send it to
                          //    connected peers BEFORE the key is wiped, so they purge our posts
                          //    and refuse them afterwards. Needs the key unlocked.
                          if (!deleteLocalOnly) {
                            let privateKey = await getCachedPrivateKey();
                            if (!privateKey) {
                              try {
                                privateKey = await loginUser(deletePassphrase || undefined, { offerLink: false });
                              } catch {
                                privateKey = null;
                              }
                            }
                            if (!privateKey) {
                              setNeedsDeletePassphrase(true);
                              toast.error(
                                deletePassphrase
                                  ? "That passphrase didn't unlock your key."
                                  : "Enter your passphrase, or choose to delete on this device only.",
                              );
                              setDeleting(false);
                              return;
                            }
                            const { issueAccountTombstone } = await import("@/lib/p2p/contentLifecycle");
                            const sent = await issueAccountTombstone(privateKey);
                            if (sent && sent.peersReached > 0) {
                              toast.message(`Asked ${sent.peersReached} connected peer(s) to remove your posts. Copies elsewhere can't be confirmed from here.`);
                              // Give the data channels a moment to flush before the wipe.
                              await new Promise((resolve) => setTimeout(resolve, 1500));
                            } else {
                              toast.message("No peers are online, so your posts on other devices will fade out within 15 days.");
                            }
                          }
                          // 1. Wipe localStorage + sessionStorage entirely.
                          wipeLocalSettings();
                          // 2-3. Drop every IndexedDB and cache owned by this origin, and
                          //      only report success once the browser confirms it.
                          await finishLocalDelete();
                        } catch (err) {
                          console.error("[Settings] delete failed:", err);
                          toast.error("Delete failed — try again");
                          setDeleting(false);
                        }
                      }}
                    >
                      {deleting ? "Deleting…" : "Permanently delete"}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </Card>

          {/* Reference Links */}
          <Card className="rounded-3xl border border-[hsla(174,59%,56%,0.18)] bg-[hsla(245,70%,8%,0.45)] p-6 mt-6">
            <h2 className="text-lg font-bold mb-1">Legal & Documentation</h2>
            <p className="text-sm text-foreground/50 mb-4">Learn more about the network, your rights, and how we protect your data.</p>
            <div className="space-y-2">
              {[
                { icon: FileText, label: "Terms of Service", desc: "Terms, cookies & usage policies", path: "/terms" },
                { icon: BookOpen, label: "Whitepaper", desc: "Neural network, blockchain & technical architecture", path: "/whitepaper" },
                { icon: Lock, label: "Privacy", desc: "Encryption standards & how your data is protected", path: "/privacy" },
                { icon: Brain, label: "About the Network", desc: "A friendly story explaining how Imagination works", path: "/about-network" },
                { icon: Sparkles, label: "Neural Network Paper", desc: "Technical architecture of the mesh intelligence layer", path: "/neural-network" },
                { icon: Activity, label: "Neural Map", desc: "Live check of the synapse map and self-tuning peer weights", path: "/neural" },
                { icon: Box, label: "Virtual Hub & Builder", desc: "How to walk and build inside 3D project rooms", path: "/about-network#virtual-hub" },
                { icon: Download, label: "Get SWARM software", desc: "Swarm Browser for your device, and SwarmOS for your computer", path: "/download" },
                { icon: Server, label: "Personal Servers", desc: "Bring your own encrypted storage to the network", path: "/personal-server-guide" },
                { icon: BookOpen, label: "Native SWARM Wallet Guide", desc: "Custom MintMe deposits, pending sync, cold keys & withdrawals", path: "/cold-wallet-guide" },
                { icon: Wrench, label: "Storage Diagnostics & Backup", desc: "Inspect local storage, restore lost tokens, export/import backups", path: "/storage-diagnostics" },
                { icon: Heart, label: "Donate", desc: "Fund the open, decentralized, P2P mesh", path: "/donate" },
              ].map((item) => (
                <button
                  key={item.path}
                  onClick={() => navigate(item.path)}
                  className="flex w-full items-center gap-3 rounded-xl border border-border/30 bg-muted/20 p-3 text-left transition-colors hover:bg-muted/40"
                >
                  <item.icon className="h-5 w-5 shrink-0 text-primary" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-foreground">{item.label}</p>
                    <p className="text-xs text-foreground/50">{item.desc}</p>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-foreground/30" />
                </button>
              ))}

              {/* GitHub Project Link */}
              <a
                href="https://github.com/bobdub/swarm-space/"
                target="_blank"
                rel="noopener noreferrer"
                className="flex w-full items-center gap-3 rounded-xl border border-border/30 bg-muted/20 p-3 text-left transition-colors hover:bg-muted/40"
              >
                <Github className="h-5 w-5 shrink-0 text-primary" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-foreground">GitHub Project</p>
                  <p className="text-xs text-foreground/50">Source code, docs & contribution guide</p>
                </div>
                <ChevronRight className="h-4 w-4 shrink-0 text-foreground/30" />
              </a>
            </div>
          </Card>
        </section>
      </main>
    </div>
  );
};

export default Settings;
