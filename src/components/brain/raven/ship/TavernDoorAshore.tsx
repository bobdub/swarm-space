/**
 * TavernDoorAshore — the tavern's side of The Raven's door, on the pub's east
 * wall, there only while she is in the world. Its prompt is the pub's own
 * (`PubGameLayer`). The paw prints are the player's own story: only they see them.
 */
import { useEffect } from 'react';
import { BuilderBlockView } from '@/components/brain/builder/BuilderBlockView';
import { BAR_FORWARD_M, BAR_RIGHT_M } from '@/lib/brain/barSite';
import { getBuilderBlockEngine } from '@/lib/brain/builderBlockEngine';
import { SHARED_VILLAGE_ISLAND_ANCHOR } from '@/lib/brain/earth';
import { PUB_DOOR, RAVEN_DOOR_TABLE } from '@/lib/raven/ship/tavernDoor';
import { registerPubAnchor } from '@/lib/world/pubAnchors';
import { Baked, Sign } from './RavenShip';
import { DOOR_SIGN_AT, PUB_TRAIL, doorLampParts, pawParts, tavernDoorParts } from './tavernDoorParts';

const KIND = 'raven-door';
const ID = 'bar-01:raven-door';
const BODY_ID = `${KIND}:${ID}`;

export function TavernDoorAshore({ trail }: { trail: boolean }) {
  useEffect(() => {
    const engine = getBuilderBlockEngine();
    engine.placeBlock({
      id: ID,
      kind: KIND,
      anchorPeerId: SHARED_VILLAGE_ISLAND_ANCHOR,
      rightOffset: BAR_RIGHT_M + PUB_DOOR.r,
      forwardOffset: BAR_FORWARD_M + PUB_DOOR.f,
      mass: 4,
      basin: 0,
      // The wall behind it is what stops you.
      meta: { solidRadius: 0 },
    });
    const off = registerPubAnchor({ key: BODY_ID, tag: 'raven-door', bodyId: BODY_ID, tableId: RAVEN_DOOR_TABLE });
    return () => {
      off();
      engine.removeBlock(ID, KIND);
    };
  }, []);
  return (
    <BuilderBlockView bodyId={BODY_ID}>
      {() => (
        // The block's +x is west, into the room.
        <group rotation-y={Math.PI / 2} position={[0.04, 0, 0]}>
          <Baked build={() => [...tavernDoorParts(), ...doorLampParts(trail)]} deps={[trail]} />
          {trail && <Baked build={() => pawParts(PUB_TRAIL, 0.05)} deps={[]} />}
          <Sign text="THE RAVEN" at={DOOR_SIGN_AT} width={1.3} />
        </group>
      )}
    </BuilderBlockView>
  );
}
