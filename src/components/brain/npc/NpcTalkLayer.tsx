/**
 * NpcTalkLayer — press and hold on a villager's body to talk to it.
 *
 * It listens beside the ordinary click targets, meets a body by arithmetic on
 * the pointer's ray, and never touches the villager: it goes on with its day
 * by the shared clock while they talk.
 */
import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Raycaster, Vector2, Vector3 } from 'three';
import { blockWorldBasis } from '@/lib/brain/blockFrame';
import { blockWorldPos, getBuilderBlockEngine } from '@/lib/brain/builderBlockEngine';
import { getBrainPhysics } from '@/lib/brain/uqrcPhysics';
import { listNpcs, getNpc } from '@/lib/brain/npc/npcRegistry';
import type { Npc } from '@/lib/brain/npc/npcTypes';
import { HUT_R } from '@/lib/brain/npc/villageHomeShape';
import { hutPlacement } from '@/lib/brain/npc/villageHomes';
import { recordLinger } from '@/lib/brain/npc/talk/acquaintance';
import { closeTalk, openTalk } from '@/lib/brain/npc/talk/conversation';
import { getTalk, setTalk, TALK_HOLD_MS } from '@/lib/brain/npc/talk/talkStore';
import { getPendingCast } from '@/lib/world/assetCaster';
import { isBoundaryMarker } from '@/lib/world/boundaryMarker';
import { getHeldTool } from '@/lib/world/heldToolStore';

/** Metres from the player: to start a talk, to go on hearing it, and to be keeping company. */
const REACH_M = 5;
const HEARING_M = 9;
const COMPANY_M = 3;
/** A press that slides further than this (px) is looking around. */
const MOVED_PX = 10;
/** How near the ray must pass (m): a little more than the body, for a finger. */
const BODY_R = 0.34;
/** Heights over the body's middle block that the ray is tried against (m). */
const BODY_UP = [-0.35, -0.1, 0.15, 0.4];
const LINGER_CHECK_S = 5;
/** Further up or down than this is another floor of the bar (m). */
const FLOOR_M = 2.5;

/** The middle of a villager's body and which way is up, in the world. */
function bodyOf(npc: Npc): { at: Vector3; up: Vector3 } | null {
  const block = getBuilderBlockEngine().getBlock(`npc:core:${npc.id}:core`);
  if (!block) return null;
  const { worldPos, m } = blockWorldBasis(block);
  return { at: new Vector3(...worldPos), up: new Vector3().setFromMatrixColumn(m, 1) };
}

/** How far the player is from a villager; Infinity through a floor or the wall of its home. */
function metresTo(npc: Npc, selfId: string): number {
  const self = getBrainPhysics().getBody(selfId);
  const body = self && bodyOf(npc);
  if (!self || !body) return Infinity;
  const me = new Vector3(self.pos[0], self.pos[1], self.pos[2]);
  const away = me.clone().sub(body.at);
  if (Math.abs(away.dot(body.up)) > FLOOR_M) return Infinity;
  if (npc.indoors) {
    const hut = hutPlacement(npc.name);
    const middle = new Vector3(...blockWorldPos({ anchorPeerId: npc.anchorPeerId, rightOffset: hut.tx, forwardOffset: hut.tz, upOffset: 0 }));
    if (me.clone().sub(middle).projectOnPlane(body.up).length() > HUT_R) return Infinity;
  }
  return away.length();
}

export function NpcTalkLayer({ selfId }: { selfId?: string }) {
  const camera = useThree((s) => s.camera);
  const canvas = useThree((s) => s.gl.domElement);

  useEffect(() => {
    if (!selfId) return;
    const ray = new Raycaster();
    let pointer: number | null = null;

    const villagerUnder = (e: PointerEvent): Npc | null => {
      const box = canvas.getBoundingClientRect();
      ray.setFromCamera(new Vector2(((e.clientX - box.left) / box.width) * 2 - 1, 1 - ((e.clientY - box.top) / box.height) * 2), camera);
      let best: { npc: Npc; far: number } | null = null;
      for (const npc of listNpcs()) {
        if (metresTo(npc, selfId) > REACH_M) continue;
        const body = bodyOf(npc);
        if (!body) continue;
        for (const h of BODY_UP) {
          const p = body.at.clone().addScaledVector(body.up, h);
          const far = p.clone().sub(ray.ray.origin).dot(ray.ray.direction);
          if (far > 0 && ray.ray.distanceToPoint(p) < BODY_R && (!best || far < best.far)) best = { npc, far };
        }
      }
      return best?.npc ?? null;
    };

    const letGo = () => { pointer = null; setTalk({ hold: null }); };
    const onDown = (e: PointerEvent) => {
      if (e.button > 0 || pointer !== null) return;
      // The marker's own press claims land, and a piece in hand is about to be placed.
      if (getPendingCast() || isBoundaryMarker(getHeldTool()?.prefabId)) return;
      const npc = villagerUnder(e);
      if (!npc || npc.id === getTalk().npcId) return;
      pointer = e.pointerId;
      setTalk({ hold: { npcId: npc.id, x: e.clientX, y: e.clientY, since: performance.now() } });
    };
    const onMove = (e: PointerEvent) => {
      const hold = getTalk().hold;
      if (e.pointerId === pointer && hold && Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > MOVED_PX) letGo();
    };
    const onEnd = (e: PointerEvent) => {
      if (e.pointerId !== pointer) return;
      // The hold was for the villager: the click it ends in is not for what stands behind.
      if (!getTalk().hold) {
        window.addEventListener('click', swallow, { capture: true, once: true });
        setTimeout(() => window.removeEventListener('click', swallow, true), 400);
      }
      letGo();
    };
    const swallow = (e: MouseEvent) => { if (e.target === canvas) e.stopPropagation(); };
    // A long press opens a menu on some phones, which would end the hold.
    const onMenu = (e: Event) => { if (pointer !== null) e.preventDefault(); };

    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('contextmenu', onMenu);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
    window.addEventListener('blur', letGo);
    return () => {
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('contextmenu', onMenu);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
      window.removeEventListener('blur', letGo);
      closeTalk();
    };
  }, [camera, canvas, selfId]);

  const lastHeard = useRef(0);
  const lastLinger = useRef(0);
  useFrame(({ clock }) => {
    if (!selfId) return;
    const { hold, npcId } = getTalk();
    if (hold && performance.now() - hold.since >= TALK_HOLD_MS) {
      const npc = getNpc(hold.npcId);
      if (npc) openTalk(npc); else setTalk({ hold: null });
    }
    const t = clock.elapsedTime;
    if (npcId && t - lastHeard.current > 0.5) {
      lastHeard.current = t;
      const npc = getNpc(npcId);
      if (npc) setTalk({ near: metresTo(npc, selfId) <= HEARING_M }); else closeTalk();
    }
    if (t - lastLinger.current > LINGER_CHECK_S) {
      lastLinger.current = t;
      for (const npc of listNpcs()) if (metresTo(npc, selfId) <= COMPANY_M) recordLinger(npc, LINGER_CHECK_S);
    }
  });
  return null;
}

export default NpcTalkLayer;
