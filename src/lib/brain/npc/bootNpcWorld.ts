/**
 * bootNpcWorld — single idempotent entry point that the world scene
 * calls on mount so NPCs always exist when the player is in-world.
 *
 * Mirrors the discipline of other scaffold bus bridges: safe to call
 * many times, never throws, all I/O routed through the existing NPC
 * modules (engine, registry, persistence, scheduler).
 */
let _booted = false;
let _bootInFlight: Promise<void> | null = null;
let _bootAnchor: string | null = null;

function scheduleLocalAnchorHeal(targetAnchor: string): void {
  if (typeof window === 'undefined') return;
  window.setTimeout(async () => {
    try {
      const [engine, reg] = await Promise.all([
        import('./npcEngine'),
        import('./npcRegistry'),
      ]);
      let healed = 0;
      for (const npc of reg.listNpcs()) {
        if (npc.anchorPeerId === targetAnchor) continue;
        if (engine.reanchorNpc(npc.id, targetAnchor)) healed += 1;
      }
      if (healed > 0) console.log(`[npcBoot] healed ${healed} NPC anchor(s) to ${targetAnchor}`);
    } catch (err) {
      console.warn('[npcBoot] local anchor heal failed', err);
    }
  }, 1200);
}

export function bootNpcWorld(anchorPeerId?: string): Promise<void> {
  if (anchorPeerId) _bootAnchor = anchorPeerId;
  if (_booted) return Promise.resolve();
  if (_bootInFlight) return _bootInFlight;
  const anchor = _bootAnchor ?? anchorPeerId ?? 'swarm-shared-village';
  _bootInFlight = (async () => {
    try {
      console.log(`[npcBoot] world boot starting (anchor=${anchor})`);
      const persistence = await import('./npcPersistence');
      const reg = await import('./npcRegistry');
      const chemistry = await import('./npcChemistry');
      const { syncVillageRoster } = await import('./villageRosterSync');
      const stores = await persistence.loadNpcStores();

      // Who lives here comes from the shared clock, the same on every
      // device; only what each has gathered on this one is restored. Always
      // anchor to the shared village frame: peer-id anchors stranded NPCs
      // on the player's far hemisphere and the camera never visited them.
      syncVillageRoster(anchor);
      for (const npc of reg.listNpcs()) chemistry.restoreInventory(npc.id, stores?.[npc.name]);

      const sched = await import('./npcTickScheduler');
      sched.startNpcTickScheduler();
      (await import('./villagerNaming')).startVillagerNaming();

      scheduleLocalAnchorHeal(anchor);

      console.log(`[npcBoot] world boot complete — registry has ${reg.listNpcs().length} NPC(s)`);
      _booted = true;
    } catch (err) {
      console.warn('[npcBoot] world boot failed', err);
      // Allow another attempt on next mount.
      _bootInFlight = null;
    }
  })();
  return _bootInFlight;
}