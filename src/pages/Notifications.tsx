import { TopNavigationBar } from "@/components/TopNavigationBar";
import { coalesced } from "@/lib/utils/coalesced";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Bell, Heart, MessageCircle, User as UserIcon, Check, AtSign, Users, ShieldCheck, Coins, Award, Wallet, Info, EyeOff, Gift, Volume2, VolumeX } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { getNotifications, markAsRead, markAllAsRead } from "@/lib/notifications";
import { Notification } from "@/types";
import { formatDistanceToNow } from "date-fns";
import { Avatar } from "@/components/Avatar";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/useAuth";
import { getAppVersionWatch } from '@/lib/p2p/appVersion';
import { updateNoticeStandings } from '@/lib/p2p/appUpdateNotices';
import { isNotificationRoarEnabled, setNotificationRoarEnabled } from '@/lib/notificationRoar';
import { QRequestActions } from '@/components/chat/QRequestActions';

/** Background notices raised by the app itself rather than another user. */
const SYSTEM_STYLE: Partial<Record<Notification["type"], { icon: typeof Bell; tone: string; bg: string; label: string; fallbackLink?: string }>> = {
  recovery_ready: { icon: ShieldCheck, tone: "text-green-500", bg: "bg-green-500/15", label: "View Recovery Link", fallbackLink: "/settings#security" },
  credits_received: { icon: Coins, tone: "text-amber-400", bg: "bg-amber-400/15", label: "Open wallet", fallbackLink: "/wallet" },
  badge_unlocked: { icon: Award, tone: "text-[hsl(326,71%,62%)]", bg: "bg-[hsla(326,71%,62%,0.15)]", label: "View badges" },
  wallet_deposit: { icon: Wallet, tone: "text-amber-400", bg: "bg-amber-400/15", label: "Open wallet", fallbackLink: "/wallet" },
  bounty: { icon: Gift, tone: "text-primary", bg: "bg-primary/15", label: "View bounty" },
  moderation: { icon: EyeOff, tone: "text-foreground/80", bg: "bg-foreground/10", label: "Manage blocked users", fallbackLink: "/settings#blocked-users" },
  system: { icon: Info, tone: "text-[hsl(174,59%,56%)]", bg: "bg-[hsla(174,59%,56%,0.15)]", label: "Open" },
  app_update: { icon: Info, tone: 'text-primary', bg: 'bg-primary/10', label: 'Update App' },
};

const UPDATE_STANDING_TEXT: Record<string, string> = {
  installed: 'Updated',
  replaced: 'Replaced by a newer version',
  waiting: 'Waiting for update confirmation',
};

const Notifications = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [roarOn, setRoarOn] = useState(isNotificationRoarEnabled);
  const toggleRoar = useCallback(() => {
    const next = !roarOn;
    setNotificationRoarEnabled(next);
    setRoarOn(next);
  }, [roarOn]);
  const watch = getAppVersionWatch();
  const [updateState, setUpdateState] = useState(() => watch.getState());
  useEffect(() => {
    const off = watch.subscribe(setUpdateState);
    setUpdateState(watch.getState());
    return off;
  }, [watch]);

  // Redirect to auth if not logged in
  useEffect(() => {
    if (!user) {
      navigate("/auth?redirect=/notifications");
    }
  }, [user, navigate]);

  const loadNotifications = useCallback(async () => {
    setIsLoading(true);
    try {
      const notifs = await getNotifications();
      setNotifications(notifs);
    } catch (error) {
      console.error("Failed to load notifications:", error);
      toast({
        title: "Error",
        description: "Failed to load notifications",
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    const load = coalesced("notifications page", loadNotifications);
    void load();

    const handleUpdate = () => {
      void load();
    };

    window.addEventListener("notifications-updated", handleUpdate);
    return () => window.removeEventListener("notifications-updated", handleUpdate);
  }, [loadNotifications]);

  const handleMarkAsRead = async (notificationId: string) => {
    await markAsRead(notificationId);
    setNotifications((prev) =>
      prev.map((n) => (n.id === notificationId ? { ...n, read: true } : n))
    );
  };

  const handleMarkAllAsRead = async () => {
    await markAllAsRead();
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
  };

  const getNotificationIcon = (type: Notification["type"], emoji?: string) => {
    switch (type) {
      case "reaction":
        return <span className="text-xl">{emoji || "❤️"}</span>;
      case "comment":
        return <MessageCircle className="h-4 w-4 text-[hsl(174,59%,56%)]" />;
      case "mention":
        return <AtSign className="h-4 w-4 text-[hsl(326,71%,62%)]" />;
      case "follow":
        return <UserIcon className="h-4 w-4 text-[hsl(326,71%,62%)]" />;
      case "entanglement":
        return <Users className="h-4 w-4 text-primary" />;
      case "recovery_ready":
        return <ShieldCheck className="h-4 w-4 text-green-500" />;
      case "credits_received":
      case "badge_unlocked":
      case "wallet_deposit":
      case "bounty":
      case "moderation":
      case "app_update":
      case "system": {
        const style = SYSTEM_STYLE[type]!;
        const Icon = style.icon;
        return <Icon className={`h-4 w-4 ${style.tone}`} />;
      }
      default:
        return <Bell className="h-4 w-4 text-foreground/60" />;
    }
  };

  const getNotificationMessage = (notif: Notification) => {
    switch (notif.type) {
      case "reaction":
        return (
          <>
            <span className="font-semibold text-[hsl(326,71%,62%)]">{notif.triggeredByName}</span> reacted {notif.emoji} to your post
          </>
        );
      case "comment":
        return (
          <>
            <span className="font-semibold text-[hsl(326,71%,62%)]">{notif.triggeredByName}</span> commented on your post
            {notif.content && (
              <span className="block mt-1 text-sm text-foreground/60 italic">"{notif.content}"</span>
            )}
          </>
        );
      case "mention":
        return (
          <>
            <span className="font-semibold text-[hsl(326,71%,62%)]">{notif.triggeredByName}</span> {notif.content || "mentioned you"}
          </>
        );
      case "follow":
        return (
          <>
            <span className="font-semibold text-[hsl(326,71%,62%)]">{notif.triggeredByName}</span> started following you
          </>
        );
      case "entanglement":
        return (
          <>
            <span className="font-semibold text-primary">{notif.triggeredByName}</span> {notif.content || "published new content"}
          </>
        );
      case "recovery_ready":
        return (
          <>
            <span className="font-semibold text-green-500">Recovery vault secured.</span>{" "}
            {notif.content || "A peer is holding your encrypted recovery vault."}
          </>
        );
      case "credits_received":
      case "badge_unlocked":
      case "wallet_deposit":
      case "bounty":
      case "moderation":
      case "app_update":
      case "system":
        return (
          <>
            {notif.title && (
              <span className={`font-semibold ${SYSTEM_STYLE[notif.type]!.tone}`}>{notif.title}</span>
            )}
            {notif.title && notif.content ? " " : null}
            {notif.content}
          </>
        );
      default:
        return notif.content || "New notification";
    }
  };

  const unreadCount = notifications.filter((n) => !n.read).length;
  const updateStandings = updateNoticeStandings(
    notifications.filter((n) => n.type === 'app_update'),
    watch.getLocalRelease().release,
    updateState.status === 'available' ? updateState.deployed.release : null,
  );

  return (
    <div className="min-h-screen">
      <TopNavigationBar />
      <main className="mx-auto flex max-w-5xl flex-col gap-10 px-3 pb-20 pt-10 md:px-6">
        <header className="flex flex-col gap-4 text-center sm:flex-row sm:items-center sm:justify-between sm:text-left">
          <h1 className="text-3xl font-bold font-display uppercase tracking-wider">
            Notifications
            {unreadCount > 0 && (
              <span className="ml-3 text-sm font-normal text-[hsl(326,71%,62%)]">
                ({unreadCount} unread)
              </span>
            )}
          </h1>
          <div className="flex items-center justify-center gap-2">
            <Button
              type="button"
              onClick={toggleRoar}
              variant="outline"
              size="sm"
              className="gap-2"
              aria-pressed={roarOn}
              title={roarOn ? 'New notifications play a dragon roar' : 'New notifications are silent'}
            >
              {roarOn ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
              {roarOn ? 'Sound on' : 'Sound off'}
            </Button>
            {unreadCount > 0 && (
              <Button onClick={handleMarkAllAsRead} variant="outline" size="sm" className="gap-2">
                <Check className="h-4 w-4" />
                Mark all as read
              </Button>
            )}
          </div>
        </header>

        <section className="space-y-6">
          {isLoading ? (
            <Card className="rounded-3xl border border-[hsla(174,59%,56%,0.2)] bg-[hsla(245,70%,8%,0.45)] p-8 text-center">
              <div className="animate-pulse">
                <Bell className="mx-auto mb-3 h-10 w-10 text-[hsl(174,59%,56%)]/70" />
                <p className="text-sm text-foreground/70">Loading notifications...</p>
              </div>
            </Card>
          ) : notifications.length === 0 ? (
            <Card className="rounded-3xl border border-[hsla(174,59%,56%,0.2)] bg-[hsla(245,70%,8%,0.45)] p-12 text-center">
              <Bell className="mx-auto mb-4 h-12 w-12 text-[hsl(174,59%,56%)] opacity-50" />
              <p className="text-foreground/60">No notifications yet</p>
              <p className="mt-2 text-sm text-foreground/40">
                You'll see reactions, comments, credits, badges and other updates here
              </p>
            </Card>
          ) : (
            <div className="space-y-4">
              {notifications.map((notif) => (
                <Card
                  key={notif.id}
                  className={`rounded-3xl border transition-all duration-200 hover:border-[hsla(326,71%,62%,0.3)] ${
                    notif.type === "recovery_ready"
                      ? notif.read
                        ? "border-green-500/20 bg-[hsla(150,60%,10%,0.35)]"
                        : "border-green-500/45 bg-[hsla(150,60%,12%,0.45)] shadow-[0_0_24px_hsla(150,60%,45%,0.15)]"
                      : notif.read
                      ? "border-[hsla(174,59%,56%,0.14)] bg-[hsla(245,70%,8%,0.45)]"
                      : "border-[hsla(326,71%,62%,0.35)] bg-[hsla(245,70%,12%,0.6)] shadow-[0_0_28px_hsla(326,71%,62%,0.2)]"
                  }`}
                >
                  <div className="flex gap-4 p-4">
                    {SYSTEM_STYLE[notif.type] ? (() => {
                      const style = SYSTEM_STYLE[notif.type]!;
                      const Icon = style.icon;
                      return (
                        <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${style.bg}`}>
                          <Icon className={`h-5 w-5 ${style.tone}`} />
                        </div>
                      );
                    })() : (
                      <Avatar username={notif.triggeredByName} size="md" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-sm leading-relaxed text-foreground/90">
                          {getNotificationMessage(notif)}
                        </p>
                        <div className="flex shrink-0 items-center gap-2">
                          <div className="flex h-10 w-10 items-center justify-center rounded-full border border-[hsla(174,59%,56%,0.25)] bg-[hsla(245,70%,8%,0.6)]">
                            {getNotificationIcon(notif.type, notif.emoji)}
                          </div>
                        </div>
                      </div>
                      <div className="mt-3 flex flex-wrap items-center gap-3">
                        <span className="font-display text-xs uppercase tracking-wider text-foreground/50">
                          {formatDistanceToNow(new Date(notif.createdAt), { addSuffix: true })}
                        </span>
                        {!notif.read && (
                          <Button
                            onClick={() => handleMarkAsRead(notif.id)}
                            variant="ghost"
                            size="sm"
                            className="h-7 px-3 text-xs text-[hsl(174,59%,56%)] hover:text-[hsl(326,71%,62%)]"
                          >
                            Mark as read
                          </Button>
                        )}
                        {notif.type === "entanglement" && !notif.postId && <QRequestActions fromUserId={notif.triggeredBy} />}
                        {SYSTEM_STYLE[notif.type] && (notif.link || SYSTEM_STYLE[notif.type]!.fallbackLink) && (
                          <Link
                            to={(notif.link || SYSTEM_STYLE[notif.type]!.fallbackLink)!}
                            onClick={() => { if (!notif.read) void handleMarkAsRead(notif.id); }}
                            className={`text-xs ${SYSTEM_STYLE[notif.type]!.tone} transition-colors hover:text-[hsl(326,71%,62%)]`}
                          >
                            {notif.linkLabel || SYSTEM_STYLE[notif.type]!.label}
                          </Link>
                        )}
                        {notif.postId && (
                          <Link
                            to={`/posts/${notif.postId}`}
                            className="text-xs text-[hsl(174,59%,56%)] transition-colors hover:text-[hsl(326,71%,62%)]"
                          >
                            View post
                          </Link>
                        )}
                        {notif.type === 'app_update' && (
                          updateStandings.get(notif.id) === 'offer' ? (
                            <Button type="button" size="sm" className="h-7 gap-1 text-xs" onClick={() => watch.refreshNow()}>Update Now</Button>
                          ) : <span className="text-xs text-muted-foreground">{UPDATE_STANDING_TEXT[updateStandings.get(notif.id) ?? '']}</span>
                        )}
                      </div>
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
};

export default Notifications;