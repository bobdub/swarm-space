/**
 * p2pPlacementBridge — wires world placements + Lab creations to the
 * SwarmMesh broadcast/onMessage transport so connected peers see each
 * other's buildings and dropped tools in real time.
 *
 * Pattern matches existing scaffold buses: local-first stores remain the
 * source of truth, this bridge only relays records over the mesh and
 * funnels incoming records through the stores' `acceptPeer*` plug-points
 * (which already respect the `_origin: 'local'` overwrite guard).
 */
import {
  attachPlacementGossip,
  attachPlacementDeleteGossip,
  acceptPeerPlacement,
  acceptPeerPlacementDelete,
  buildGlobalPlacementSnapshot,
  buildGlobalTombstoneSnapshot,
  mergePlacementSnapshot,
  type PlacementRecord,
  type PlacementTombstone,
  getActiveUniverse,
} from '@/lib/world/worldPlacementsStore';
import { wireCreationSync } from '@/lib/remix/creationSync';
import {
  attachBarLightsGossip,
  acceptPeerBarLights,
  getBarLightsSnapshot,
} from '@/lib/brain/barLightsStore';

import {
  attachPubTableGossip,
  attachPubIntentGossip,
  acceptPeerTable,
  acceptPeerIntent,
  buildPubTableSnapshot,
  mergePubTableSnapshot,
  type PubTable,
  type PubIntent,
} from '@/lib/pub/gameTableStore';
import {
  attachPubScreenAsk,
  attachPubScreenGossip,
  receivePubScreen,
  pubScreenMessage,
  type PubScreenMessage,
} from '@/lib/pub/pubScreenStore';
import {
  attachDrinkGossip,
  acceptPeerDrink,
  type DrinkEvent,
} from '@/lib/pub/drinks';
import {
  attachNatureEventGossip,
  acceptPeerNatureEvent,
  listNatureEvents,
  mergeNatureEvents,
  type NatureEvent,
} from '@/lib/world/natureEventsStore';
import {
  attachFireGossip,
  acceptPeerFireEvent,
  listFireEvents,
  mergeFireEvents,
  type FireEvent,
} from '@/lib/world/fireStore';
import {
  attachLandClaimGossip,
  acceptPeerLandClaim,
  listLandClaims,
  mergeLandClaims,
  type LandClaim,
} from '@/lib/world/landClaimsStore';
import { acceptPeerPits, listSharedPits, startSharingPits } from '@/lib/world/sharedPits';
import { acceptPeerShapes, listShapes, startSharingShapes } from '@/lib/world/terraform';
import { attachListingGossip, acceptListingRecords, listListingRecords, type ListingRecord } from '@/lib/world/landListings';
import { acceptLandRoads, attachLandRoadGossip, listLandRoads, type LandRoadRecord } from '@/lib/world/landRoads';
import { attachTransferGossip, listTransfers, type LandTransfer } from '@/lib/world/landSales';
import { acceptPeerTransfers, startRealEstateMarket } from '@/lib/world/realEstateMarket';
import { networkNow } from '@/lib/time/networkClock';
import { installLandClaimRules } from '@/lib/world/boundaryMarker';
import {
  attachDroppedToolGossip,
  acceptPeerDroppedToolFact,
  listDroppedToolFacts,
  mergeDroppedToolFacts,
  type DroppedToolFact,
} from '@/lib/world/droppedToolsStore';
import { acceptDeaths, attachDeathsGossip, deathPages, deathsDigest, listDeaths } from '@/lib/world/evolvedDeaths';
import { acceptSpeciesNameMessage, attachSpeciesNameGossip } from '@/lib/world/speciesNameLookup';
import { acceptVillagerNames, attachVillagerNames } from '@/lib/brain/npc/villagerNaming';

const PLACEMENT_CHANNEL = 'world:placement';
/**
 * Pieces off the Earth go by a channel of their own: a version that does not
 * know them would draw them on the Earth's ground.
 */
const PLACEMENT_AWAY_CHANNEL = 'world:placement:away';
const PLACEMENT_DELETE_CHANNEL = 'world:placement:delete';
const SYNC_REQUEST_CHANNEL = 'world:placements:sync-request';
const SYNC_RESPONSE_CHANNEL = 'world:placements:sync-response';
const BARLIGHTS_CHANNEL = 'brain:barlights';
const BARLIGHTS_SYNC_REQUEST = 'brain:barlights:sync-request';
const BARLIGHTS_SYNC_RESPONSE = 'brain:barlights:sync-response';
const PUBTABLE_CHANNEL = 'pub:table';
const PUBTABLE_INTENT_CHANNEL = 'pub:table:intent';
const PUBTABLE_SYNC_REQUEST = 'pub:table:sync-request';
const PUBTABLE_SYNC_RESPONSE = 'pub:table:sync-response';
const PUBDRINK_CHANNEL = 'pub:drink';
const PUBSCREEN_CHANNEL = 'pub:screen';
const PUBSCREEN_SYNC_REQUEST = 'pub:screen:sync-request';
const PUBSCREEN_SYNC_RESPONSE = 'pub:screen:sync-response';
const NATURE_CHANNEL = 'nature:event';
const NATURE_SYNC_REQUEST = 'nature:events:sync-request';
const NATURE_SYNC_RESPONSE = 'nature:events:sync-response';
const FIRE_CHANNEL = 'fire:event';
const FIRE_SYNC_REQUEST = 'fire:events:sync-request';
const FIRE_SYNC_RESPONSE = 'fire:events:sync-response';
/** Evolved creatures players killed: dead for everyone. */
const DEATHS_CHANNEL = 'life:deaths';
const DEATHS_SYNC_REQUEST = 'life:deaths:sync-request';
const SPECIES_NAME_CHANNEL = 'species:name';
const VILLAGER_NAMES_CHANNEL = 'npc:names';
const TOOL_FATE_CHANNEL = 'world:tool:fate';
const TOOL_FATE_SYNC_REQUEST = 'world:tool:fates:sync-request';
const TOOL_FATE_SYNC_RESPONSE = 'world:tool:fates:sync-response';
/** Dropped-tool fates are backfilled in pages so one message never gets huge. */
const TOOL_FATE_SYNC_PAGE = 500;
const LAND_CLAIM_CHANNEL = 'land:claim';
const LAND_SYNC_REQUEST = 'land:claims:sync-request';
const LAND_SYNC_RESPONSE = 'land:claims:sync-response';
/** Land claims are backfilled in pages so one message never gets huge. */
const LAND_SYNC_PAGE = 500;
/** Land for sale and land sold; also sent to whoever asks for the claims. */
const LAND_LISTING_CHANNEL = 'land:listing';
const LAND_TRANSFER_CHANNEL = 'land:transfer';
const LAND_MARKET_PAGE = 50;
/** Land its owner paved, and roads broken or laid again: live gossip, and part of the newcomer backfill. */
const LAND_ROAD_CHANNEL = 'land:road';
const PIT_CHANNEL = 'land:pit';
const PIT_SYNC_REQUEST = 'land:pits:sync-request';
const PIT_SYNC_RESPONSE = 'land:pits:sync-response';
const PIT_SYNC_PAGE = 300;
const SHAPE_CHANNEL = 'land:shape';
const SHAPE_SYNC_REQUEST = 'land:shapes:sync-request';
const SHAPE_SYNC_RESPONSE = 'land:shapes:sync-response';
/** Records of about 400 bytes: a page stays under the 48 KB relay limit. */
const SHAPE_SYNC_PAGE = 80;
/** How often every connected peer is asked again for its nature events. */
const NATURE_RESYNC_MS = 2 * 60_000;
/** How often we look for peers we haven't backfilled from yet. */
const PEER_POLL_MS = 10_000;

let booted = false;

/**
 * Project-scoped placements are private to that project's members.
 * A `project-<id>` record from the mesh is only accepted when the local
 * user is a member. `global` (main lobby) and `liveroom-*` are untouched.
 */
async function isAcceptableScope(universeKey?: string): Promise<boolean> {
  const key = universeKey && universeKey.length > 0 ? universeKey : 'global';
  if (!key.startsWith('project-')) return true;
  const projectId = key.slice('project-'.length);
  if (!projectId) return false;
  try {
    const [{ getProject, isProjectMember }, { getCurrentUser }] = await Promise.all([
      import('@/lib/projects'),
      import('@/lib/auth'),
    ]);
    const [project, user] = await Promise.all([getProject(projectId), getCurrentUser()]);
    return Boolean(project && user && isProjectMember(project, user.id));
  } catch {
    return false;
  }
}

export function bootPlacementGossipBridge(): void {
  if (booted) return;
  booted = true;
  // Every peer applies the same land rules (no claims on water).
  installLandClaimRules();
  startRealEstateMarket();

  void (async () => {
    type PlacementMesh = {
      broadcast: (c: string, p: unknown) => void;
      send: (c: string, peerId: string, p: unknown) => Promise<boolean>;
      onMessage: (c: string, h: (peerId: string, payload: unknown) => void) => () => void;
      getConnectedPeerIds: () => string[];
      provenUserId: (peerId: string) => string | undefined;
    };
    let mesh: PlacementMesh | null = null;
    try {
      const mod = await import('@/lib/p2p/swarmMesh.standalone');
      mesh = mod.getSwarmMeshStandalone() as unknown as PlacementMesh;
    } catch (err) {
      console.warn('[placementBridge] mesh unavailable', err);
      return;
    }
    if (!mesh) return;

    // Outbound — every new local placement is relayed.
    attachPlacementGossip((rec: PlacementRecord) => {
      try { mesh!.broadcast(rec.world ? PLACEMENT_AWAY_CHANNEL : PLACEMENT_CHANNEL, rec); } catch { /* noop */ }
    });
    attachPlacementDeleteGossip((tomb: PlacementTombstone) => {
      try { mesh!.broadcast(PLACEMENT_DELETE_CHANNEL, tomb); } catch { /* noop */ }
    });
    // Lab creations (pieces, pictures, tools, rods): live and for latecomers.
    const askForCreations = wireCreationSync(mesh);
    // The member's own other devices: Credits, supplies and made tools.
    void import('@/lib/account/accountMirror')
      .then((m) => m.startAccountMirror(mesh!))
      .catch((err) => console.warn('[placementBridge] account mirror unavailable', err));
    // Bar lights are lobby-wide shared state — relay every local flip.
    attachBarLightsGossip((snap) => {
      try { mesh!.broadcast(BARLIGHTS_CHANNEL, snap); } catch { /* noop */ }
    });

    // Pub game tables — LWW table snapshots + host-routed move intents.
    attachPubTableGossip((rec: PubTable) => {
      try { mesh!.broadcast(PUBTABLE_CHANNEL, rec); } catch { /* noop */ }
    });
    attachPubIntentGossip((intent: PubIntent) => {
      try { mesh!.broadcast(PUBTABLE_INTENT_CHANNEL, intent); } catch { /* noop */ }
    });
    attachDrinkGossip((evt: DrinkEvent) => {
      try { mesh!.broadcast(PUBDRINK_CHANNEL, evt); } catch { /* noop */ }
    });
    // Pub screen: what is on and where it is up to. Someone in the pub asks
    // for it on the way in and now and then while they stay.
    attachPubScreenGossip((msg: PubScreenMessage) => {
      try { mesh!.broadcast(PUBSCREEN_CHANNEL, msg); } catch { /* noop */ }
    });
    attachPubScreenAsk((scope) => {
      try { mesh!.broadcast(PUBSCREEN_SYNC_REQUEST, { scope }); } catch { /* noop */ }
    });
    // Nature: felled trees and chopped hives, so every peer sees the same forest.
    attachNatureEventGossip((evt: NatureEvent) => {
      try { mesh!.broadcast(NATURE_CHANNEL, evt); } catch { /* noop */ }
    });
    // Fire pits: wood put on a fire, so every peer sees the same flames.
    attachFireGossip((evt: FireEvent) => {
      try { mesh!.broadcast(FIRE_CHANNEL, evt); } catch { /* noop */ }
    });
    // Dropped tools: which NPC picked one up, or that it vanished unwanted,
    // so every peer removes it and only one villager ever holds it.
    attachDroppedToolGossip((fact: DroppedToolFact) => {
      void isAcceptableScope(fact.universeKey).then((ok) => {
        if (!ok) return;
        try { mesh!.broadcast(TOOL_FATE_CHANNEL, fact); } catch { /* noop */ }
      });
    });
    // Land: signed single-block claims, so every peer agrees who owns what.
    attachLandClaimGossip((claim: LandClaim) => {
      try { mesh!.broadcast(LAND_CLAIM_CHANNEL, claim); } catch { /* noop */ }
    });
    // The land market: signed listings, and signed sales with their payment.
    attachListingGossip((rec: ListingRecord) => {
      try { mesh!.broadcast(LAND_LISTING_CHANNEL, rec); } catch { /* noop */ }
    });
    attachLandRoadGossip((road: LandRoadRecord) => {
      try { mesh!.broadcast(LAND_ROAD_CHANNEL, road); } catch { /* noop */ }
    });
    attachTransferGossip((sale: LandTransfer) => {
      try { mesh!.broadcast(LAND_TRANSFER_CHANNEL, sale); } catch { /* noop */ }
    });
    // Holes: dug by the land's owner and signed, so everyone sees them.
    startSharingPits((pit) => {
      try { mesh!.broadcast(PIT_CHANNEL, pit); } catch { /* noop */ }
    });
    // Ground reshaped off the Earth travels the same way.
    startSharingShapes((shape) => {
      try { mesh!.broadcast(SHAPE_CHANNEL, shape); } catch { /* noop */ }
    });


    // Species names: one species asked about at a time, never a backfill.
    attachSpeciesNameGossip((msg) => {
      try { mesh!.broadcast(SPECIES_NAME_CHANNEL, msg); } catch { /* noop */ }
    });
    mesh.onMessage(SPECIES_NAME_CHANNEL, (peerId, payload) => {
      try {
        acceptSpeciesNameMessage(payload, (msg) => { void mesh!.send(SPECIES_NAME_CHANNEL, peerId, msg); });
      } catch { /* noop */ }
    });

    // What the villagers born here are called.
    attachVillagerNames((msg) => {
      try { mesh!.broadcast(VILLAGER_NAMES_CHANNEL, msg); } catch { /* noop */ }
    });
    mesh.onMessage(VILLAGER_NAMES_CHANNEL, (peerId, payload) => {
      try {
        acceptVillagerNames(payload, (msg) => { void mesh!.send(VILLAGER_NAMES_CHANNEL, peerId, msg); });
      } catch { /* noop */ }
    });

    // Inbound — funnel peer records through the same accept-plug points
    // the BroadcastChannel cross-tab path uses, so the local-protect
    // guard and BuilderBlockEngine replay logic still apply.
    const takePlacement = (_peerId: string, payload: unknown) => {
      const rec = payload as PlacementRecord | undefined;
      if (!rec || !rec.placementId || !rec.prefabId) return;
      void isAcceptableScope(rec.universeKey).then((ok) => {
        if (!ok) return;
        try { acceptPeerPlacement(rec); } catch (err) {
          console.warn('[placementBridge] accept placement failed', err);
        }
      });
    };
    mesh.onMessage(PLACEMENT_CHANNEL, takePlacement);
    mesh.onMessage(PLACEMENT_AWAY_CHANNEL, takePlacement);

    mesh.onMessage(PLACEMENT_DELETE_CHANNEL, (_peerId, payload) => {
      const tomb = payload as PlacementTombstone | undefined;
      if (!tomb || !tomb.placementId) return;
      void isAcceptableScope(tomb.universeKey).then((ok) => {
        if (!ok) return;
        try { acceptPeerPlacementDelete(tomb); } catch (err) {
          console.warn('[placementBridge] accept delete failed', err);
        }
      });
    });

    // ── Bar lights: live gossip + newcomer backfill ─────────────────
    mesh.onMessage(BARLIGHTS_CHANNEL, (_peerId, payload) => {
      try { acceptPeerBarLights(payload); } catch { /* noop */ }
    });
    mesh.onMessage(BARLIGHTS_SYNC_REQUEST, (peerId) => {
      try {
        const snap = getBarLightsSnapshot();
        if (snap.updatedAt <= 0) return; // never flipped locally — nothing authoritative to share
        void mesh!.send(BARLIGHTS_SYNC_RESPONSE, peerId, snap);
      } catch { /* noop */ }
    });
    mesh.onMessage(BARLIGHTS_SYNC_RESPONSE, (_peerId, payload) => {
      try { acceptPeerBarLights(payload); } catch { /* noop */ }
    });

    // ── Pub tables: live gossip + newcomer backfill ────────────────
    mesh.onMessage(PUBTABLE_CHANNEL, (_peerId, payload) => {
      try { acceptPeerTable(payload); } catch { /* noop */ }
    });
    mesh.onMessage(PUBTABLE_INTENT_CHANNEL, (_peerId, payload) => {
      // Ignored unless we host the named table.
      try { acceptPeerIntent(payload); } catch { /* noop */ }
    });
    mesh.onMessage(PUBTABLE_SYNC_REQUEST, (peerId) => {
      try {
        const snap = buildPubTableSnapshot();
        if (snap.length === 0) return;
        void mesh!.send(PUBTABLE_SYNC_RESPONSE, peerId, snap);
      } catch { /* noop */ }
    });
    mesh.onMessage(PUBTABLE_SYNC_RESPONSE, (_peerId, payload) => {
      try { mergePubTableSnapshot(payload); } catch { /* noop */ }
    });

    // ── Drinks: fire-and-forget gesture events ────────────────────
    mesh.onMessage(PUBDRINK_CHANNEL, (_peerId, payload) => {
      try { acceptPeerDrink(payload); } catch { /* noop */ }
    });

    // ── Pub screen: live gossip + backfill for whoever walks in ─────
    const takePubScreen = (_peerId: string, payload: unknown) => {
      const receivedAt = networkNow();
      const msg = payload as PubScreenMessage | undefined;
      const scope = msg?.scope ?? msg?.state?.scope;
      if (typeof scope !== 'string') return;
      void isAcceptableScope(scope).then((ok) => {
        if (!ok) return;
        return receivePubScreen(payload, receivedAt);
      }).catch(() => undefined);
    };
    mesh.onMessage(PUBSCREEN_CHANNEL, takePubScreen);
    mesh.onMessage(PUBSCREEN_SYNC_RESPONSE, takePubScreen);
    mesh.onMessage(PUBSCREEN_SYNC_REQUEST, (peerId, payload) => {
      const scope = (payload as { scope?: unknown } | undefined)?.scope;
      if (typeof scope !== 'string') return;
      const msg = pubScreenMessage(scope);
      if (msg) void mesh!.send(PUBSCREEN_SYNC_RESPONSE, peerId, msg);
    });

    // ── Evolved life that was killed: live, and all of it for whoever knows less ──
    attachDeathsGossip((fresh) => {
      try {
        for (const page of deathPages(fresh)) mesh!.broadcast(DEATHS_CHANNEL, page);
      } catch { /* noop */ }
    });
    mesh.onMessage(DEATHS_CHANNEL, (_peerId, payload) => {
      try { acceptDeaths(payload); } catch { /* noop */ }
    });
    mesh.onMessage(DEATHS_SYNC_REQUEST, (peerId, payload) => {
      try {
        if ((payload as { digest?: unknown } | null)?.digest === deathsDigest()) return;
        for (const page of deathPages(listDeaths())) void mesh!.send(DEATHS_CHANNEL, peerId, page);
      } catch { /* noop */ }
    });

    // ── Nature events: live gossip + newcomer backfill ──────────────
    mesh.onMessage(NATURE_CHANNEL, (_peerId, payload) => {
      try { acceptPeerNatureEvent(payload); } catch { /* noop */ }
    });
    mesh.onMessage(NATURE_SYNC_REQUEST, (peerId) => {
      try {
        const list = listNatureEvents();
        if (list.length === 0) return;
        void mesh!.send(NATURE_SYNC_RESPONSE, peerId, list);
      } catch { /* noop */ }
    });
    mesh.onMessage(NATURE_SYNC_RESPONSE, (_peerId, payload) => {
      try { mergeNatureEvents(payload); } catch { /* noop */ }
    });

    // ── Fire pits: live gossip + newcomer backfill ──────────────────
    mesh.onMessage(FIRE_CHANNEL, (_peerId, payload) => {
      try { acceptPeerFireEvent(payload); } catch { /* noop */ }
    });
    mesh.onMessage(FIRE_SYNC_REQUEST, (peerId) => {
      try {
        const list = listFireEvents();
        if (list.length === 0) return;
        void mesh!.send(FIRE_SYNC_RESPONSE, peerId, list);
      } catch { /* noop */ }
    });
    mesh.onMessage(FIRE_SYNC_RESPONSE, (_peerId, payload) => {
      try { mergeFireEvents(payload); } catch { /* noop */ }
    });

    // ── Dropped-tool fates: live gossip + newcomer backfill ──────────
    mesh.onMessage(TOOL_FATE_CHANNEL, (_peerId, payload) => {
      const fact = payload as DroppedToolFact | undefined;
      if (!fact || typeof fact !== 'object') return;
      void isAcceptableScope(fact.universeKey).then((ok) => {
        if (!ok) return;
        try { acceptPeerDroppedToolFact(fact); } catch { /* noop */ }
      });
    });
    mesh.onMessage(TOOL_FATE_SYNC_REQUEST, (peerId) => {
      try {
        // Project-scoped fates stay with live gossip, like placements.
        const list = listDroppedToolFacts().filter((f) => !f.universeKey.startsWith('project-'));
        for (let i = 0; i < list.length; i += TOOL_FATE_SYNC_PAGE) {
          void mesh!.send(TOOL_FATE_SYNC_RESPONSE, peerId, list.slice(i, i + TOOL_FATE_SYNC_PAGE));
        }
      } catch { /* noop */ }
    });
    mesh.onMessage(TOOL_FATE_SYNC_RESPONSE, (_peerId, payload) => {
      if (!Array.isArray(payload)) return;
      try {
        mergeDroppedToolFacts(payload.filter((f) =>
          typeof f?.universeKey !== 'string' || !f.universeKey.startsWith('project-')));
      } catch { /* noop */ }
    });

    // ── Land claims: live gossip + newcomer backfill ────────────────
    mesh.onMessage(LAND_CLAIM_CHANNEL, (_peerId, payload) => {
      void acceptPeerLandClaim(payload).catch(() => false);
    });
    mesh.onMessage(LAND_SYNC_REQUEST, (peerId) => {
      try {
        const list = listLandClaims();
        for (let i = 0; i < list.length; i += LAND_SYNC_PAGE) {
          void mesh!.send(LAND_SYNC_RESPONSE, peerId, list.slice(i, i + LAND_SYNC_PAGE));
        }
        for (const [channel, all] of [[LAND_LISTING_CHANNEL, listListingRecords()], [LAND_TRANSFER_CHANNEL, listTransfers()], [LAND_ROAD_CHANNEL, listLandRoads()]] as const) {
          for (let i = 0; i < all.length; i += LAND_MARKET_PAGE) void mesh!.send(channel, peerId, all.slice(i, i + LAND_MARKET_PAGE));
        }
      } catch { /* noop */ }
    });
    mesh.onMessage(LAND_SYNC_RESPONSE, (_peerId, payload) => {
      void mergeLandClaims(payload).catch(() => 0);
    });

    // ── Land market: live gossip + newcomer backfill (with the claims) ──
    mesh.onMessage(LAND_LISTING_CHANNEL, (_peerId, payload) => { void acceptListingRecords(payload).catch(() => 0); });
    mesh.onMessage(LAND_TRANSFER_CHANNEL, (_peerId, payload) => { void acceptPeerTransfers(payload).catch(() => undefined); });

    mesh.onMessage(LAND_ROAD_CHANNEL, (_peerId, payload) => { void acceptLandRoads(payload).catch(() => 0); });

    // ── Dug holes: live gossip + newcomer backfill ──────────────────
    const takePits = (_peerId: string, payload: unknown) => { void acceptPeerPits(payload).catch(() => 0); };
    mesh.onMessage(PIT_CHANNEL, takePits);
    mesh.onMessage(PIT_SYNC_RESPONSE, takePits);
    mesh.onMessage(PIT_SYNC_REQUEST, (peerId) => {
      try {
        const list = listSharedPits();
        for (let i = 0; i < list.length; i += PIT_SYNC_PAGE) {
          void mesh!.send(PIT_SYNC_RESPONSE, peerId, list.slice(i, i + PIT_SYNC_PAGE));
        }
      } catch { /* noop */ }
    });

    // ── Reshaped ground off the Earth: the same ─────────────────────
    const takeShapes = (_peerId: string, payload: unknown) => { void acceptPeerShapes(payload).catch(() => 0); };
    mesh.onMessage(SHAPE_CHANNEL, takeShapes);
    mesh.onMessage(SHAPE_SYNC_RESPONSE, takeShapes);
    mesh.onMessage(SHAPE_SYNC_REQUEST, (peerId) => {
      try {
        const list = listShapes().filter((s) => s.signature);
        for (let i = 0; i < list.length; i += SHAPE_SYNC_PAGE) {
          void mesh!.send(SHAPE_SYNC_RESPONSE, peerId, list.slice(i, i + SHAPE_SYNC_PAGE));
        }
      } catch { /* noop */ }
    });

    // ── Backfill: main-Brain lobby placements only ──────────────────
    mesh.onMessage(SYNC_REQUEST_CHANNEL, (peerId) => {
      try {
        const snapshot = buildGlobalPlacementSnapshot();
        const tombs = buildGlobalTombstoneSnapshot();
        if (snapshot.length === 0 && tombs.length === 0) return;
        void mesh!.send(SYNC_RESPONSE_CHANNEL, peerId, {
          placements: snapshot.filter((r) => !r.world), away: snapshot.filter((r) => r.world), tombstones: tombs,
        });
      } catch (err) {
        console.warn('[placementBridge] sync-request failed', err);
      }
    });

    mesh.onMessage(SYNC_RESPONSE_CHANNEL, (_peerId, payload) => {
      const body = payload as { placements?: unknown; away?: unknown; tombstones?: unknown } | undefined;
      const list = [body?.placements, body?.away].filter(Array.isArray).flat() as PlacementRecord[];
      const tombs = Array.isArray(body?.tombstones) ? (body!.tombstones as PlacementTombstone[]) : null;
      if (list.length === 0 && !tombs) return;
      try {
        const n = mergePlacementSnapshot(
          list,
          tombs,
        );
        if (n > 0) console.log(`[placementBridge] merged ${n} lobby placement(s) from peer`);
      } catch (err) {
        console.warn('[placementBridge] merge snapshot failed', err);
      }
    });

    // Ask each newly-seen peer once for the lobby snapshot.
    const asked = new Set<string>();
    // Creations are asked for on connecting, then once more when the peer has
    // proved who they are, which is what opens a shared project's creations.
    const askedAs = new Map<string, string | undefined>();
    const pollPeers = () => {
      try {
        const ids = mesh!.getConnectedPeerIds();
        const live = new Set(ids);
        for (const id of [...asked]) if (!live.has(id)) asked.delete(id);
        for (const id of [...askedAs.keys()]) if (!live.has(id)) askedAs.delete(id);
        for (const id of ids) {
          const user = mesh!.provenUserId(id);
          if (!askedAs.has(id) || askedAs.get(id) !== user) {
            askedAs.set(id, user);
            void askForCreations(id).catch(() => undefined);
          }
          if (asked.has(id)) continue;
          asked.add(id);
          void mesh!.send(SYNC_REQUEST_CHANNEL, id, {});
          void mesh!.send(BARLIGHTS_SYNC_REQUEST, id, {});
          void mesh!.send(PUBTABLE_SYNC_REQUEST, id, {});
          void mesh!.send(PUBSCREEN_SYNC_REQUEST, id, { scope: getActiveUniverse() });
          void mesh!.send(NATURE_SYNC_REQUEST, id, {});
          void mesh!.send(DEATHS_SYNC_REQUEST, id, { digest: deathsDigest() });
          void mesh!.send(FIRE_SYNC_REQUEST, id, {});
          void mesh!.send(LAND_SYNC_REQUEST, id, {});
          void mesh!.send(PIT_SYNC_REQUEST, id, {});
          void mesh!.send(SHAPE_SYNC_REQUEST, id, {});
          void mesh!.send(TOOL_FATE_SYNC_REQUEST, id, {});
        }
      } catch { /* noop */ }
    };
    pollPeers();
    setInterval(pollPeers, PEER_POLL_MS);

    // Nature events: also re-ask every connected peer now and then, so a
    // missed relay (a dropped message, a peer that was mid-reconnect)
    // still converges. Only new events are kept, so this is cheap.
    setInterval(() => {
      try {
        for (const id of mesh!.getConnectedPeerIds()) {
          void askForCreations(id).catch(() => undefined);
          void mesh!.send(NATURE_SYNC_REQUEST, id, {});
          void mesh!.send(DEATHS_SYNC_REQUEST, id, { digest: deathsDigest() });
          void mesh!.send(FIRE_SYNC_REQUEST, id, {});
          void mesh!.send(LAND_SYNC_REQUEST, id, {});
          void mesh!.send(PIT_SYNC_REQUEST, id, {});
          void mesh!.send(SHAPE_SYNC_REQUEST, id, {});
          void mesh!.send(TOOL_FATE_SYNC_REQUEST, id, {});
        }
      } catch { /* noop */ }
    }, NATURE_RESYNC_MS);

    console.log('[placementBridge] mesh gossip wired (placements + backfill + Lab creations + pub tables + land claims + dug holes + dropped-tool fates)');
  })();
}