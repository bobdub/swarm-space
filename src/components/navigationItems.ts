import { Compass, Brain, Settings, Wallet, User, Server, Bell, MessageSquare, Video, Dices, LayoutGrid, CalendarDays, NotebookPen, PanelsTopLeft, Gamepad2, Target, CalendarClock } from "lucide-react";
import type { LucideIcon } from "lucide-react";

export interface NavigationItem {
  icon: LucideIcon;
  label: string;
  path: string;
}

/** Expand-menu order: Explore → Brain → Node → Wallet → (Chat) → (Apps) → Settings */
export const primaryNavigationItems: NavigationItem[] = [
  { icon: Compass, label: "Explore", path: "/explore" },
  { icon: Brain, label: "Brain", path: "/brain" },
  { icon: Server, label: "Node", path: "/node-dashboard" },
  { icon: Wallet, label: "Wallet", path: "/wallet" },
  { icon: Settings, label: "Settings", path: "/settings" },
];

/** Bottom bar items for mobile — most-used subset */
export const mobileBottomBarItems: NavigationItem[] = [
  { icon: Compass, label: "Explore", path: "/explore" },
  { icon: Server, label: "Node", path: "/node-dashboard" },
  { icon: Wallet, label: "Wallet", path: "/wallet" },
  { icon: User, label: "Profile", path: "/profile" },
];

/** Kept for surfaces that still reference the alerts destination directly. */
export const alertsNavigationItem: NavigationItem = {
  icon: Bell,
  label: "Alerts",
  path: "/notifications",
};

/** Main-menu "Chat" entry — opens the network chat panel rather than a route.
 *  Rendered directly above Settings in the app menu. */
export const chatMenuItem = { icon: MessageSquare, label: "Chat" } as const;

/** Main-menu "Apps" entry, directly below Chat: opens a small grid of apps. */
export const appsMenuItem = { icon: LayoutGrid, label: "Apps" } as const;

/** The Apps grid: a tile either goes to a page or opens a window over the current one. */
export const appTiles = [
  { icon: Video, label: "Create a Meeting Room", path: "/meetings" },
  { icon: Dices, label: "RolePlay", path: "/roleplay" },
  { icon: CalendarDays, label: "Calendar", opens: "calendar" },
  { icon: NotebookPen, label: "NotePad", opens: "notepad" },
  { icon: PanelsTopLeft, label: "Sites", path: "/sites" },
  { icon: Gamepad2, label: "Arcade", path: "/arcade" },
  { icon: Target, label: "Bounties", path: "/bounties" },
  { icon: CalendarClock, label: "Publishing Desk", opens: "publishing" },
] as const;

export type AppWindow = Extract<(typeof appTiles)[number], { opens: string }>["opens"];
