/** Who an entrant is, for people to read: a villager's everyday name, or the member's profile name. */
import { getCurrentUser } from '@/lib/auth';
import { villagerLabel } from '@/lib/brain/npc/villagerNames';
import { get } from '@/lib/store';
import type { User } from '@/types';

export async function entrantName({ key, villager }: { key: string; villager?: string }): Promise<string> {
  if (villager) return villagerLabel(villager);
  const me = getCurrentUser();
  const user = me?.id === key ? me : await get<User>('users', key).catch(() => undefined);
  return user?.displayName || user?.username || `@${key.slice(0, 8)}`;
}
