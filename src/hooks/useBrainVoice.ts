import { hasPictures } from "@/lib/chat/pictures/pictureLine";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { sameParticipants } from "@/lib/webrtc/participantsEqual";
import { getWebRTCManager, MediaReleasedError } from "@/lib/webrtc/manager";
import type { VideoParticipant } from "@/lib/webrtc/types";
import { useAuth } from "./useAuth";
import { loadHubPrefs } from "@/lib/virtualHub/avatars";
import {
  sendRoomChatMessage,
  onRoomChatMessage,
  sendRoomPresence,
  onRoomPresence,
  getRoomPresences,
  helloRoom,
  onRoomPresenceRemoved,
  getLocalMeshPeerId,
  type RoomPresence,
  type RoomChatMessage,
} from "@/lib/streaming/webrtcSignalingBridge.standalone";
import { BRAIN_PHYSICS_VERSION } from "@/lib/brain/brainPersistence";
import { isBrainSynced } from "@/lib/brain/brainSyncStore";
import { getLiveRoomBinding } from "@/lib/streaming/spectatedLiveRoomStore";
import { ENTITY_DISPLAY_NAME, ENTITY_USER_ID } from '@/lib/p2p/entityVoice';
import { brainDisplayName } from '@/lib/preview/guestAccess';
import { selfLearnStamp } from "@/lib/brain/agent/learnConsent";
import { isGhost, subscribeLife } from "@/lib/brain/life/lifeStore";
import { isRiding, subscribeRiding } from "@/lib/brain/riding";

import { BRAIN_ROOM_ID } from "@/lib/chat/networkChatRoom";

/** Default shared room so every visitor to /brain hears every other visitor.
 *  Project universes pass their own room id, e.g. `brain-project-${id}`. */
export { BRAIN_ROOM_ID };

/** Voice participant enriched with the chosen avatar id from presence broadcasts. */
export interface BrainVoicePeer {
  peerId: string;
  username: string;
  avatarId?: string;
  color?: string;
  /** Last broadcast world-space position, if the peer published one. */
  position?: [number, number, number];
  /** Same position in Earth's spinning frame (see `lib/brain/peerPosition`). */
  local?: [number, number, number];
  /** Send time of the presence that carried the position; changes only when a new one arrives. */
  presenceTs?: number;
  /** Brain physics protocol version reported by the peer (undefined = pre-versioning / v0). */
  pv?: number;
  /** Boat state from presence (owned boat, deck spot, oar stroke); validate
   *  with `decodeBoatPresence`. */
  boat?: unknown;
  /** True while the peer is a ghost (see `lib/brain/life`). */
  ghost?: boolean;
  /** True while the peer rides a unicycle. */
  riding?: boolean;
  /** Looks on at a stream, or at a game through one, without joining in. */
  watching?: boolean;
  /** Camera state reported by the peer. */
  cameraOn?: boolean;
  /** Microphone muted state reported by the peer. */
  muted?: boolean;
}

/** The roster part of a presence: who a peer is, not where they stand. */
type PresenceMeta = Pick<RoomPresence, "peerId" | "username" | "avatarId" | "color" | "pv" | "ghost" | "riding" | "watching">;

const metaOf = (p: RoomPresence): PresenceMeta => ({
  peerId: p.peerId,
  username: p.username,
  avatarId: p.avatarId,
  color: p.color,
  pv: p.pv,
  ghost: p.ghost,
  riding: p.riding,
  watching: p.watching,
});

const sameMeta = (a: PresenceMeta, b: PresenceMeta): boolean =>
  a.username === b.username && a.avatarId === b.avatarId && a.color === b.color && a.pv === b.pv
  && a.ghost === b.ghost && a.riding === b.riding && a.watching === b.watching;

/**
 * P2P voice chat for the Brain. Reuses the existing WebRTCManager exactly
 * the same way streaming rooms do — `BRAIN_ROOM_ID` is just another room.
 * Audio rendering is handled by `<PersistentAudioLayer roomId={BRAIN_ROOM_ID} />`.
 */
let pendingLeave: ReturnType<typeof setTimeout> | null = null;

export function useBrainVoice(
  enabled: boolean,
  roomId: string = BRAIN_ROOM_ID,
  options: {
    audio?: boolean;
    /** Asked as the mic comes on: true when the member has just chosen to be heard. */
    takeUnmute?: () => boolean;
    /** Tells the room that this member only looks on. */
    watching?: boolean;
  } = {},
) {
  const { audio = true, takeUnmute, watching } = options;
  const { user } = useAuth();
  const [rawParticipants, setRawParticipants] = useState<VideoParticipant[]>([]);
  const refreshParticipants = useCallback((manager: { getParticipants(): VideoParticipant[] }) => {
    const next = manager.getParticipants();
    setRawParticipants((prev) => (sameParticipants(prev, next) ? prev : next));
  }, []);
  // Presence arrives every 1.5 s per walking peer (3 Hz on a boat). The
  // latest packet per peer lives in a ref; React state only holds the
  // roster (who is here, name, avatar), so walking never re-renders the
  // scene or re-runs effects keyed on `participants`. Positions reach
  // consumers through `getPeerPresence` / `onPeerPresence`.
  const presenceRef = useRef(new Map<string, RoomPresence>());
  const presenceListenersRef = useRef(new Set<(p: RoomPresence) => void>());
  const rosterRef = useRef<Record<string, PresenceMeta>>({});
  const [rosterById, setRosterById] = useState<Record<string, PresenceMeta>>({});
  // Mute lives on the call layer so it survives camera toggles, reconnects
  // and re-entering the Brain.
  const [isMuted, setIsMuted] = useState(() =>
    user ? getWebRTCManager(user.id, user.username).isSelfMuted() : false,
  );
  const isMutedRef = useRef(false);
  useEffect(() => { isMutedRef.current = isMuted; }, [isMuted]);
  // A call left for this one (a meeting, a game) puts the member's mute back
  // only as it goes, which is after the first render here read it.
  useEffect(() => {
    if (!enabled || !audio || !user) return;
    const muted = getWebRTCManager(user.id, user.username).isSelfMuted();
    isMutedRef.current = muted;
    setIsMuted(muted);
    // Not on `audio`: while it is off the call layer is muted for want of a mic.
  }, [enabled, user?.id, roomId]);
  const [joined, setJoined] = useState(false);
  const joinedRef = useRef(false);
  const lastSelfPosRef = useRef<[number, number, number] | undefined>(undefined);
  const lastSelfLocalRef = useRef<[number, number, number] | undefined>(undefined);
  // The boat state from the latest position broadcast. Every presence we
  // send carries it: a presence without `boat` tells peers our boat is
  // gone, which would drop the boat and its crew in their worlds.
  const lastSelfBoatRef = useRef<unknown>(undefined);
  // In every presence too, or the next step taken would tell the room this member plays along.
  const watchingRef = useRef(watching);
  const userRef = useRef(user);
  useEffect(() => { userRef.current = user; }, [user]);

  /** Tell the room who and where this member is. Reads preferences fresh, so a new avatar reaches peers mid-session. */
  const broadcastPresence = useCallback(() => {
    const u = userRef.current;
    if (!u || !joinedRef.current) return;
    try {
      const prefs = (() => { try { return loadHubPrefs(); } catch { return null; } })();
      sendRoomPresence(roomId, {
        userId: u.id,
        username: brainDisplayName(u),
        avatarId: prefs?.avatarId,
        position: lastSelfPosRef.current,
        local: lastSelfLocalRef.current,
        pv: BRAIN_PHYSICS_VERSION,
        boat: lastSelfBoatRef.current,
        ghost: isGhost() || undefined,
        riding: isRiding() || undefined,
        watching: watchingRef.current,
      });
    } catch (err) {
      console.warn("[BrainVoice] presence broadcast failed", err);
    }
  }, [roomId]);

  useEffect(() => {
    if (!enabled || !user) return;
    const manager = getWebRTCManager(user.id, user.username);
    let cancelled = false;

    const unsub = manager.onMessage((msg) => {
      // Refresh on every call event, like the audio layer does. Peers that
      // reach us through an offer (common for someone who entered listen-only)
      // are added without a peer-joined event, so filtering on event type
      // left them out of the avatar list while their voice still played.
      refreshParticipants(manager);
      // Re-broadcast our presence so late joiners (and reconnects) learn
      // our avatar selection right away.
      if (msg.type === "peer-joined" && joinedRef.current) {
        broadcastPresence();
      }
    });

    // Dying or being reborn reaches the room at once, not at the next step.
    let wasGhost = isGhost();
    const unsubLife = subscribeLife((s) => {
      if (s.ghost === wasGhost) return;
      wasGhost = s.ghost;
      if (joinedRef.current) broadcastPresence();
    });

    const presence = presenceRef.current;
    const ingestPresence = (list: RoomPresence[]) => {
      let roster = rosterRef.current;
      for (const p of list) {
        presence.set(p.peerId, p);
        const meta = metaOf(p);
        const known = roster[p.peerId];
        if (known && sameMeta(known, meta)) continue;
        if (roster === rosterRef.current) roster = { ...roster };
        roster[p.peerId] = meta;
      }
      if (roster !== rosterRef.current) {
        rosterRef.current = roster;
        setRosterById(roster);
      }
      for (const p of list) {
        for (const listener of presenceListenersRef.current) {
          try { listener(p); } catch (err) { console.warn("[BrainVoice] presence listener failed", err); }
        }
      }
    };

    // Subscribe to remote presence updates.
    const unsubPresence = onRoomPresence((p) => {
      if (p.roomId !== roomId) return;
      ingestPresence([p]);
    });
    // Hydrate from any presence already cached.
    try {
      const initial = getRoomPresences(roomId);
      if (initial.length > 0) ingestPresence(initial);
    } catch { /* ignore */ }

    if (pendingLeave) { clearTimeout(pendingLeave); pendingLeave = null; }
    void (async () => {
      try {
        const ok = await manager.joinRoom(roomId);
        if (!cancelled && ok) {
          joinedRef.current = true;
          setJoined(true);
          refreshParticipants(manager);
          // Announce avatar selection to the room.
          broadcastPresence();
          // Pull-on-join: ask any peer already in this room to reply
          // with their participant list + presence. Covers the cold-
          // start race where their join-room broadcast predated our
          // mesh edge.
          setTimeout(() => {
            if (cancelled || !joinedRef.current) return;
            try { helloRoom(roomId); } catch { /* ignore */ }
          }, 250);
          // Second hello a few seconds later for slow mesh edges that
          // formed after the first hello already fan-out.
          setTimeout(() => {
            if (cancelled || !joinedRef.current) return;
            try { helloRoom(roomId); } catch { /* ignore */ }
          }, 3000);
        }
      } catch (err) {
        console.warn("[BrainVoice] join failed", err);
      }
    })();

    const unsubRemoved = onRoomPresenceRemoved((rid, peerId) => {
      if (rid !== roomId) return;
      presence.delete(peerId);
      if (peerId in rosterRef.current) {
        const next = { ...rosterRef.current };
        delete next[peerId];
        rosterRef.current = next;
        setRosterById(next);
      }
      refreshParticipants(manager);
    });

    return () => {
      cancelled = true;
      unsub();
      unsubLife();
      unsubPresence();
      unsubRemoved();
      if (joinedRef.current) {
        joinedRef.current = false;
        // A Brain-synced room stays joined when the page changes; the
        // sync host (or the Brain page) picks it up. Only Disconnect ends it.
        // Defer the leave: an identity/guest re-render re-runs this effect
        // for the same room immediately, and leaving would close every
        // peer's call (invite joins used to drop everyone this way).
        if (!isBrainSynced(roomId)) {
          pendingLeave = setTimeout(() => {
            pendingLeave = null;
            // A live post still has this room open: only its Brain view closed.
            if (isBrainSynced(roomId) || getLiveRoomBinding().roomId === roomId) return;
            try { void manager.leaveRoom(); } catch { /* ignore */ }
          }, 1500);
        }
        // Do NOT stop the local stream here. The audio effect below owns
        // mic enable/disable so that toggling `audio` does not re-join the
        // room.
      }
      setJoined(false);
      setRawParticipants([]);
      presence.clear();
      rosterRef.current = {};
      setRosterById({});
    };
  }, [enabled, user?.id, roomId, refreshParticipants, broadcastPresence]);

  // Getting on a unicycle or off it is told at once too.
  useEffect(() => subscribeRiding(broadcastPresence), [broadcastPresence]);

  // Coming on stage, or leaving it, is told at once and without joining again.
  useEffect(() => {
    if (watchingRef.current === watching) return;
    watchingRef.current = watching;
    broadcastPresence();
  }, [watching, broadcastPresence]);

  // Mic acquisition is independent of join lifecycle. Toggling `audio`
  // (e.g. a spectator opening the dock as a participant) must NOT tear
  // down the mesh — that would kick every peer's tile.
  useEffect(() => {
    if (!enabled || !user) return;
    const manager = getWebRTCManager(user.id, user.username);
    const prefs = (() => { try { return loadHubPrefs(); } catch { return null; } })();
    let cancelled = false;
    if (audio) {
      if (takeUnmute?.()) { isMutedRef.current = false; setIsMuted(false); }
      void (async () => {
        // Never force-unmute here: acquiring the mic must respect the
        // user's own mute choice, even across re-runs of this effect.
        if (manager.hasLiveAudioTrack()) {
          manager.toggleAudio(!isMutedRef.current);
          return;
        }
        await manager
          .startLocalStream(true, false, { audioInputId: prefs?.audioInputId })
          .catch(() => null);
        if (!cancelled) manager.toggleAudio(!isMutedRef.current);
      })();
    } else {
      try { manager.toggleAudio(false); } catch { /* ignore */ }
    }
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- takeUnmute is asked once, when the mic comes on
  }, [audio, enabled, user]);

  // Merge raw WebRTC participants with presence data so callers get
  // { peerId, username, avatarId } in one shape. Memoized on the roster,
  // so the array only gets a new identity when someone joins, leaves or
  // changes name/avatar/call state, never on a position update. The
  // position fields are a snapshot from that moment; read live poses
  // with `getPeerPresence` / `onPeerPresence`.
  const participants: BrainVoicePeer[] = useMemo(() => {
    const presenceById = presenceRef.current;
    const fromCall = rawParticipants.map((p) => {
      const pres = presenceById.get(p.peerId);
      return {
        peerId: p.peerId,
        username: pres?.username || p.username || p.peerId.slice(0, 8),
        avatarId: pres?.avatarId,
        color: pres?.color,
        position: pres?.position,
        local: pres?.local,
        presenceTs: pres?.ts,
        pv: pres?.pv,
        boat: pres?.boat,
        ghost: pres?.ghost,
        riding: pres?.riding,
        watching: pres?.watching,
        cameraOn: p.isVideoEnabled,
        muted: p.isMuted,
      };
    });
    // Avatars come from room presence, not from the voice call. Someone whose
    // presence reached us before (or without) a call connection is still in
    // the room and must still be drawn. Presence entries are dropped by the
    // bridge when a peer leaves or goes quiet.
    const self = (() => { try { return getLocalMeshPeerId(); } catch { return null; } })();
    const inCall = new Set(rawParticipants.map((p) => p.peerId));
    const presenceOnly = Object.keys(rosterById)
      .filter((peerId) => peerId !== self && !inCall.has(peerId))
      .map((peerId) => presenceById.get(peerId))
      .filter((pres): pres is RoomPresence => !!pres)
      .map((pres) => ({
        peerId: pres.peerId,
        username: pres.username || pres.peerId.slice(0, 8),
        avatarId: pres.avatarId,
        color: pres.color,
        position: pres.position,
        local: pres.local,
        presenceTs: pres.ts,
        pv: pres.pv,
        boat: pres.boat,
        ghost: pres.ghost,
        riding: pres.riding,
        watching: pres.watching,
        cameraOn: false,
        muted: true,
      }));
    return presenceOnly.length > 0 ? [...fromCall, ...presenceOnly] : fromCall;
  }, [rawParticipants, rosterById]);

  /** Latest presence a peer sent (position, Earth-local point, boat). */
  const getPeerPresence = useCallback(
    (peerId: string): RoomPresence | undefined => presenceRef.current.get(peerId),
    [],
  );

  /**
   * Called for every presence packet in this room, outside React. Use it
   * to move bodies; do not set React state from it per packet.
   */
  const onPeerPresence = useCallback((listener: (p: RoomPresence) => void) => {
    presenceListenersRef.current.add(listener);
    return () => { presenceListenersRef.current.delete(listener); };
  }, []);

  // Record a "brain" activity point the first time a peer shares the room
  // in a session (0 → >0 participants). Resets when the room empties.
  const hadPeerRef = useRef(false);
  useEffect(() => {
    if (!user) return;
    if (participants.length > 0 && !hadPeerRef.current) {
      hadPeerRef.current = true;
      void import("@/lib/activityMetrics")
        .then((m) => m.recordActivity(user.id, "brain_peer", { roomId }))
        .catch(() => { /* non-critical */ });
    } else if (participants.length === 0) {
      hadPeerRef.current = false;
    }
  }, [participants.length, user, roomId]);

  const toggleMute = useCallback(() => {
    if (!user) return;
    const manager = getWebRTCManager(user.id, user.username);
    const next = !isMuted;
    manager.toggleAudio(!next); // toggleAudio(enabled): muted means disabled
    setIsMuted(next);
  }, [isMuted, user]);

  /**
   * Turn the mic on for a user who entered listen-only. Asks the browser
   * for the mic (call from a click so the prompt is allowed), slots the
   * track into every open call and unmutes. Resolves false when the mic
   * was blocked or is unavailable; listening keeps working either way.
   */
  const enableMic = useCallback(async (): Promise<boolean> => {
    if (!user) return false;
    const manager = getWebRTCManager(user.id, user.username);
    const prefs = (() => { try { return loadHubPrefs(); } catch { return null; } })();
    try {
      await manager.startLocalStream(true, false, { audioInputId: prefs?.audioInputId });
    } catch (err) {
      if (err instanceof MediaReleasedError) return false;
      // The saved mic may be gone; fall back to the default one.
      try { await manager.startLocalStream(true, false); } catch { return false; }
    }
    if (!manager.hasLiveAudioTrack()) return false;
    manager.toggleAudio(true);
    setIsMuted(false);
    return true;
  }, [user]);

  /**
   * Push the local avatar's world-space position into the next presence
   * broadcast. Call from a low-frequency throttled tick (e.g. every 1.5 s)
   * — every call performs a mesh broadcast, so do not call per-frame.
   */
  const broadcastSelfPosition = useCallback(
    (position: [number, number, number], local?: [number, number, number], boat?: unknown) => {
      lastSelfPosRef.current = position;
      lastSelfLocalRef.current = local;
      lastSelfBoatRef.current = boat;
      broadcastPresence();
    },
    [broadcastPresence],
  );

  /** Broadcast a chat line to every peer in the Brain room over the mesh. */
  const sendChatLine = useCallback(
    (text: string, lineId: string, infinityReplyTo?: string) => {
      if (!user) return;
      try {
        sendRoomChatMessage(
          roomId,
          // Tag the line id into the text via a sentinel so we can dedup
          // remote echoes against our local id.
          `${lineId}\u0001${text}`,
          user.id,
          brainDisplayName(user),
          undefined,
          undefined,
          infinityReplyTo,
          // Infinity's own lines are never learned; a person's line is
          // learnable only while their node is not shy. A line with a picture
          // is never learned: older releases would learn its address as words.
          infinityReplyTo || hasPictures(text) ? {} : selfLearnStamp(),
        );
      } catch (err) {
        console.warn("[BrainVoice] chat broadcast failed", err);
      }
    },
    [user, roomId],
  );

  /** Subscribe to remote chat lines on the Brain room. */
  const onChatLine = useCallback(
    (
      handler: (line: {
        id: string;
        author: string;
        text: string;
        ts: number;
        peerId: string;
        authorId?: string;
        infinityReplyTo?: string;
        infinityLearn?: boolean;
      }) => void,
    ) => {
      return onRoomChatMessage((msg: RoomChatMessage) => {
        if (msg.roomId !== roomId) return;
        // Drop our own echoes — bridge already appends locally.
        if (user && msg.senderUserId === user.id) return;
        const sep = msg.text.indexOf("\u0001");
        const id = sep > 0 ? msg.text.slice(0, sep) : msg.id;
        const text = sep > 0 ? msg.text.slice(sep + 1) : msg.text;
        handler({
          id,
          author: msg.infinityReplyTo ? ENTITY_DISPLAY_NAME : msg.senderUsername || msg.senderPeerId.slice(0, 8),
          authorId: msg.infinityReplyTo ? ENTITY_USER_ID : msg.senderUserId,
          infinityReplyTo: msg.infinityReplyTo,
          infinityLearn: msg.infinityLearn === true && !msg.infinityReplyTo,
          text,
          ts: msg.ts,
          peerId: msg.senderPeerId,
        });
      });
    },
    [user, roomId],
  );

  return {
    participants,
    isMuted,
    toggleMute,
    enableMic,
    joined,
    sendChatLine,
    onChatLine,
    broadcastSelfPosition,
    getPeerPresence,
    onPeerPresence,
  };
}