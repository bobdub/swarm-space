/**
 * Swarm Browser for Android puts this on the page (`SwarmSites.java`). There a
 * site can't have a process of its own inside the page, so it opens on a screen
 * that has one, with no network (`mobile/android/.../SiteActivity.java`).
 */
interface PhoneSites {
  /** Resolves when the site closes, with the script errors it had and the link the member agreed to open, if any. */
  open(site: { title: string; html: string }): Promise<{ errors?: unknown; link?: unknown }>;
}

export function phoneSites(): PhoneSites | null {
  const { Capacitor } = window as { Capacitor?: { Plugins?: { SwarmSites?: PhoneSites } } };
  return Capacitor?.Plugins?.SwarmSites ?? null;
}
