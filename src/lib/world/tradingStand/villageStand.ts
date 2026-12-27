/**
 * villageStand — the NPC village's one Trading Stand and its community chest.
 *
 * It trades by the same rules and prices as a player's stand. Two things
 * differ. Nobody owns it, so the owner's share stays in its vault with the
 * rest: that vault is the chest all the villagers share. And its goods are
 * what the villagers gather and grow (`villageSurplus.ts`): what they could
 * spare since the last delivery on the ledger counts as stock, and is written to
 * the ledger by the buyer's device when somebody buys, not on every harvest.
 */
import { getEarthPoseTime } from '@/lib/brain/earth';
import { SURPLUS_GOODS, surplusDeliveries } from '@/lib/brain/npc/villageSurplus';
import type { StandScope } from './tradingStandStore';
import { VILLAGE_CHEST_ADDRESS } from './villageChest';

/** Stands in for a placement id wherever a stand is named: the village's is not a placement. */
export const VILLAGE_STAND_ID = 'npc-village-stand';
export const VILLAGE_STAND_NAME = 'The Village';
/** How much of each good the stand has room for. */
export const VILLAGE_SHELF = 100;

const SCOPE: StandScope = {
  key: 'village',
  address: VILLAGE_CHEST_ADDRESS,
  settlesMain: false,
  label: 'The village community chest',
  supply: {
    goods: SURPLUS_GOODS,
    since(good, suppliedTo, stocked) {
      const now = Math.floor(getEarthPoseTime());
      // A delivery dated in the future is somebody's mistake or trick: pass over it.
      let room = Math.max(0, VILLAGE_SHELF - stocked);
      return surplusDeliveries(good, suppliedTo <= now ? suppliedTo : 0, now).flatMap(({ at, qty }) => {
        const taken = Math.min(room, qty);
        room -= taken;
        return taken > 0 ? [{ at, qty: taken }] : [];
      });
    },
  },
};

export const villageStandScope = (): StandScope => SCOPE;
