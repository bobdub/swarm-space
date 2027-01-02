import { Menu } from "lucide-react";
import { Fragment, Suspense, lazy, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { Button } from "./ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { Sheet, SheetContent, SheetTrigger } from "./ui/sheet";
import { appTiles, appsMenuItem, chatMenuItem, primaryNavigationItems, type AppWindow } from "./navigationItems";
import { requestOpenNetworkChat } from "@/lib/chat/networkChatStore";
import { cn } from "@/lib/utils";
import { P2PStatusIndicator } from "./P2PStatusIndicator";
import { Avatar } from "./Avatar";
import { useAuth } from "@/hooks/useAuth";
import { guestSignupHref, isGuestUser } from "@/lib/preview/guestAccess";

const CalendarDialog = lazy(() => import("./apps/CalendarDialog"));
const NotePadDialog = lazy(() => import("./apps/NotePadDialog"));
const PublishingDeskDialog = lazy(() => import("./apps/PublishingDeskDialog"));

const menuButtonClass =
  "flex w-full items-center gap-3 rounded-lg border border-transparent px-4 py-3 text-left text-sm font-medium text-foreground/70 transition-all duration-200 hover:border-primary/30 hover:bg-primary/10 hover:text-foreground";
const appTileClass =
  "flex min-h-[5.5rem] flex-col items-center justify-center gap-2 rounded-lg border border-border p-2 text-center text-xs font-medium text-foreground/80 transition-colors hover:border-primary/40 hover:bg-primary/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/**
 * AppMenu — the single expandable menu used on every screen size.
 * Profile card on top, then Explore → Brain → Node → Wallet → Chat → Apps → Settings.
 */
export function MobileNav() {
  const [open, setOpen] = useState(false);
  const [appWindow, setAppWindow] = useState<AppWindow | null>(null);
  const location = useLocation();
  const { user, isLoading } = useAuth();
  const guest = isGuestUser(user);

  const closeAppWindow = (next: boolean) => { if (!next) setAppWindow(null); };

  return (
    <>
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="Open menu" className="shrink-0">
          <Menu className="h-5 w-5" />
          <span className="sr-only">Toggle menu</span>
        </Button>
      </SheetTrigger>
      <SheetContent side="left" className="w-64 bg-background/95 backdrop-blur-xl border-primary/20">
        <div className="flex flex-col h-full">
          {/* Profile card */}
          <Link
            to={guest ? guestSignupHref(location.pathname) : "/profile"}
            onClick={() => setOpen(false)}
            className={cn(
              "mb-6 mt-2 flex min-w-0 items-center gap-3 rounded-xl border px-3 py-2.5 transition-all duration-200",
              location.pathname === "/profile"
                ? "border-primary/40 bg-gradient-to-r from-primary/20 to-secondary/20"
                : "border-primary/20 hover:border-primary/40 hover:bg-primary/10"
            )}
          >
            <Avatar
              size="sm"
              avatarRef={user?.profile?.avatarRef}
              username={user?.username}
              displayName={user?.displayName}
            />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-foreground">
                {(guest ? user.guestName : undefined) || user?.displayName || user?.username || (isLoading ? "Opening your account…" : "Guest")}
              </p>
              <p className="truncate text-xs text-foreground/60">
                {user ? `@${user.username}` : isLoading ? "One moment" : "Not signed in"}
              </p>
              {guest && (
                <p className="truncate text-xs font-medium text-primary">
                  Click to create an account
                </p>
              )}
            </div>
          </Link>

          {/* Navigation Items */}
          <nav className="flex-1 space-y-2">
            {primaryNavigationItems.map((item) => (
              <Fragment key={item.path}>
                {item.path === "/settings" && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        requestOpenNetworkChat();
                      }}
                      className={menuButtonClass}
                    >
                      <chatMenuItem.icon className="h-5 w-5 text-secondary" />
                      <span>{chatMenuItem.label}</span>
                    </button>
                    <Popover>
                      <PopoverTrigger className={cn(menuButtonClass, "data-[state=open]:border-primary/30 data-[state=open]:text-foreground")}>
                        <appsMenuItem.icon className="h-5 w-5 text-secondary" />
                        <span>{appsMenuItem.label}</span>
                      </PopoverTrigger>
                      <PopoverContent side="top" align="start" aria-label="Apps" className="grid w-[13rem] grid-cols-2 gap-2 p-2">
                        {appTiles.map((tile) => {
                          const face = (
                            <>
                              <tile.icon className="h-5 w-5 text-secondary" />
                              <span>{tile.label}</span>
                            </>
                          );
                          return "path" in tile ? (
                            <Link key={tile.label} to={tile.path} onClick={() => setOpen(false)} className={appTileClass}>
                              {face}
                            </Link>
                          ) : (
                            <button
                              key={tile.label}
                              type="button"
                              onClick={() => {
                                setOpen(false);
                                setAppWindow(tile.opens);
                              }}
                              className={appTileClass}
                            >
                              {face}
                            </button>
                          );
                        })}
                      </PopoverContent>
                    </Popover>
                  </>
                )}
                <Link
                  to={item.path}
                  onClick={() => setOpen(false)}
                  className={cn(
                    "flex items-center gap-3 rounded-lg border border-transparent px-4 py-3 text-sm font-medium transition-all duration-200",
                    location.pathname === item.path
                      ? "border-primary/40 bg-gradient-to-r from-primary/20 to-secondary/20 text-foreground"
                      : "text-foreground/70 hover:border-primary/30 hover:bg-primary/10 hover:text-foreground"
                  )}
                >
                  <item.icon className="h-5 w-5 text-secondary" />
                  <span>{item.label}</span>
                </Link>
              </Fragment>
            ))}
          </nav>

          {/* Footer - P2P Status */}
          <div className="mt-auto pt-4 border-t border-primary/20">
            <div className="flex items-center justify-between px-2">
              <span className="text-xs text-foreground/60 uppercase tracking-wider">
                P2P Network
              </span>
              <P2PStatusIndicator />
            </div>
          </div>
        </div>
      </SheetContent>
    </Sheet>
    <Suspense fallback={null}>
      {appWindow === "calendar" && <CalendarDialog open onOpenChange={closeAppWindow} />}
      {appWindow === "notepad" && <NotePadDialog open onOpenChange={closeAppWindow} />}
      {appWindow === "publishing" && <PublishingDeskDialog open onOpenChange={closeAppWindow} />}
    </Suspense>
    </>
  );
}

export const AppMenu = MobileNav;
