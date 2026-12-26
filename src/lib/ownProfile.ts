/**
 * ownProfile — what a member says about themselves: name, bio, place, links,
 * picture and banner. Saved here from the editor or from another of the
 * member's own devices (`account/recordKinds.ts`), always with the time of the
 * edit, which decides between two devices and which an old post never changes.
 *
 * Only the fields listed in `OwnProfile` are ever read or written. The row in
 * `users` also names the account's key, and none of that goes anywhere.
 */
import type { Comment, User } from "@/types";
import { getCurrentUser, updateActiveSessionUser } from "./auth";
import { get, getAll, put } from "./store";
import { networkNow } from "./time/networkClock";

export interface OwnProfile {
  displayName: string;
  bio: string;
  location: string;
  website: string;
  github: string;
  twitter: string;
  avatarRef: string;
  bannerRef: string;
  /** When it was last edited (ms); 0 from before edits had a time. */
  editedAt: number;
}

const FIELDS = ["displayName", "bio", "location", "website", "github", "twitter", "avatarRef", "bannerRef"] as const;
export type ProfileEdit = Pick<OwnProfile, (typeof FIELDS)[number]>;

const fieldsOf = ({ displayName, username, profile = {} }: User): ProfileEdit => ({
  displayName: displayName || username,
  bio: profile.bio ?? "",
  location: profile.location ?? "",
  website: profile.website ?? "",
  github: profile.links?.github ?? "",
  twitter: profile.links?.twitter ?? "",
  avatarRef: profile.avatarRef ?? "",
  bannerRef: profile.bannerRef ?? "",
});

/** Whether the member put anything in it: a new device starts with a name alone. */
const saysAnything = (user: User): boolean => {
  const { displayName, ...rest } = fieldsOf(user);
  return displayName !== user.username || Object.values(rest).some((value) => value !== "");
};

/** This account's profile as edited here; null when nothing was, so that an empty one never replaces a full one. */
export async function ownProfileOf(userId: string): Promise<OwnProfile | null> {
  const user = await get<User>("users", userId);
  if (!user || user.profile?.fromPosts || (!user.profile?.editedAt && !saysAnything(user))) return null;
  return { ...fieldsOf(user), editedAt: user.profile?.editedAt ?? 0 };
}

export function isOwnProfile(raw: unknown): raw is OwnProfile {
  const p = raw as Partial<OwnProfile> | null;
  return !!p && typeof p === "object" && Number.isFinite(p.editedAt) && p.editedAt! >= 0
    && FIELDS.every((field) => typeof p[field] === "string" && p[field]!.length <= 2_000) && p.displayName !== "";
}

/** Two from before edits had a time: nothing says which is newer, so what only one of them has is kept. */
export function joinOwnProfiles(newer: OwnProfile, older: OwnProfile): OwnProfile {
  if (newer.editedAt || older.editedAt) return newer;
  return { ...newer, ...Object.fromEntries(FIELDS.filter((field) => !newer[field]).map((field) => [field, older[field]])) };
}

/** Save what the member changed in the editor. Fields they left as they were opened keep what another device put there meanwhile. */
export async function saveOwnProfile(opened: User, edit: ProfileEdit): Promise<User> {
  const user = (await get<User>("users", opened.id)) ?? opened;
  const before = fieldsOf(opened);
  const changed = Object.fromEntries(FIELDS.filter((field) => edit[field] !== before[field]).map((field) => [field, edit[field]]));
  // An edit is always later than the one it was made on, whatever the clock says.
  const editedAt = Math.max(networkNow(), (user.profile?.editedAt ?? 0) + 1);
  return store(user, { ...fieldsOf(user), ...changed, editedAt });
}

/** Take the profile over from another of the account's devices. */
export async function takeOwnProfile(userId: string, profile: OwnProfile): Promise<void> {
  const current = getCurrentUser();
  const user = (await get<User>("users", userId)) ?? (current?.id === userId ? current as unknown as User : undefined);
  if (user) await store(user, profile);
}

async function store(user: User, { displayName, bio, location, website, github, twitter, avatarRef, bannerRef, editedAt }: OwnProfile): Promise<User> {
  const { fromPosts: _guessed, ...held } = user.profile ?? {};
  const next: User = {
    ...user,
    displayName: displayName || user.username,
    profile: {
      ...held, bio, location, website,
      avatarRef: avatarRef || undefined,
      bannerRef: bannerRef || undefined,
      links: { ...held.links, github, twitter },
      ...(editedAt ? { editedAt } : {}),
    },
  };
  await put("users", next);
  // The session entry goes through the single auth writer, and only while this account is signed in.
  await updateActiveSessionUser({ id: next.id, displayName: next.displayName, profile: next.profile });

  try {
    for (const comment of await getAll<Comment>("comments")) {
      if (comment.author !== next.id) continue;
      if (comment.authorAvatarRef === next.profile?.avatarRef && comment.authorName === next.displayName) continue;
      await put("comments", { ...comment, authorAvatarRef: next.profile?.avatarRef, authorName: next.displayName });
    }
  } catch (error) {
    console.warn("[ownProfile] Failed to update the name on comments", error);
  }

  if (typeof window !== "undefined" && getCurrentUser()?.id === next.id) {
    // Screens show it, and connected peers are told.
    window.dispatchEvent(new Event("user-login"));
    window.dispatchEvent(new Event("profile-updated"));
  }
  return next;
}

/**
 * What the member's own posts say of their picture, for a device that has no
 * profile of theirs yet. A post can be years old, so it never replaces
 * anything, and what it fills in doesn't count as an edit.
 */
export function filledFromPosts(user: User, said: { avatarRef?: string; bannerRef?: string }): User | null {
  if (user.profile?.editedAt || (!user.profile?.fromPosts && saysAnything(user))) return null;
  const avatarRef = user.profile?.avatarRef || said.avatarRef;
  const bannerRef = user.profile?.bannerRef || said.bannerRef;
  if (avatarRef === user.profile?.avatarRef && bannerRef === user.profile?.bannerRef) return null;
  return { ...user, profile: { ...user.profile, avatarRef, bannerRef, fromPosts: true } };
}
