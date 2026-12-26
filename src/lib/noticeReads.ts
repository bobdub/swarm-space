/** Which notices an account has read, for its other devices (`account/recordKinds.ts`). */
import type { Notification } from "@/types";
import { AccountValue } from "./account/accountValue";
import { get, getAll, put } from "./store";

const READ_KEPT_MS = 60 * 24 * 60 * 60 * 1000;
/** Notices read on another of the account's devices, for those that only come in here later: the notice's own date. */
const readElsewhere = new AccountValue<Record<string, number>>({
  key: "swarm-notices-read",
  parse: (raw) => (raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, number> : {}),
});

/**
 * Whether every device of the account gives this notice the same id. The rest
 * have a random one, and an app update is about the device it is shown on.
 */
export const isSharedNotice = (id: string): boolean =>
  id.includes(":") && !id.startsWith("app-update:") && id.length <= 300;

/** Whether the member has read this notice on another device already. */
export const isReadElsewhere = (id: string): boolean => id in readElsewhere.get();

/** Whether a notice from then is still worth telling another device about. */
export const isRecentNotice = (at: unknown): at is number => Number.isFinite(at) && (at as number) > Date.now() - READ_KEPT_MS;

/** The shared notices of the last two months that this account has read, with their dates. */
export async function readNoticesOf(userId: string): Promise<Map<string, number>> {
  const here = ((await getAll("notifications")) as Notification[])
    .filter((n) => n.userId === userId && n.read && isSharedNotice(n.id))
    .map((n) => [n.id, Date.parse(n.createdAt)] as const);
  return new Map([...Object.entries(readElsewhere.of(userId) ?? {}), ...here].filter(([, at]) => isRecentNotice(at)));
}

/** The member read this notice, from about `at`, on another device. */
export async function takeReadNotice(userId: string, id: string, at: number): Promise<void> {
  const held = (await get("notifications", id)) as Notification | undefined;
  if (held?.userId === userId) {
    if (!held.read) await put("notifications", { ...held, read: true });
    return;
  }
  const heard = Object.entries(readElsewhere.of(userId) ?? {}).filter(([, when]) => isRecentNotice(when));
  readElsewhere.put(userId, Object.fromEntries([...heard, [id, at]]));
}
