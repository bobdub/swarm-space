import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import {
  BODY_SHELL_RADIUS,
  EARTH_RADIUS,
  FOOT_CUSHION,
  beginEarthFrame,
  earthLocalToWorld,
  endEarthFrame,
  getEarthPose,
  setEarthPoseTime,
  type Vec3,
} from '../../earth';
import { UqrcPhysics, PHYSICS_HZ } from '../../uqrcPhysics';
import { _resetDecksForTest } from '../deckSupport';
import { fromBoatFrame, toBoatFrame } from '../boatDeck';
import { HALF_L } from '../boatHull';
import { getVillageDockSite, starboardOf, travel } from '../dockSite';
import { ANCHOR_SCOPE_M, Vessel, _resetVillageBoatForTest } from '../vessel';
import { OAR_SPOTS } from '../boatLayout';
import { ROD_SPOTS } from '../fishing';
import {
  Fleet,
  HELM_SPOT,
  decodeBoatPresence,
  deckPointOn,
  encodeVessel,
  frameOf,
  getFleet,
  type FleetBoat,
} from '../fleet';
import { _resetCrewForTest, getCrewInput, getCrewRole, leaveRole, setAnchor, setCrewInput, takeRole } from '../crew';
import { boatActionFor, mountVillageBoat } from '../villageBoat';

const T0 = (Date.UTC(2026, 10, 20) - Date.UTC(2026, 0, 1)) / 1000;
const DT = 1 / PHYSICS_HZ;
const CALM = (): Vec3 => [0, 0, 0];
type P = UqrcPhysics & { tick(): void };

function metres(a: Vec3, b: Vec3): number {
  const cx = a[1] * b[2] - a[2] * b[1];
  const cy = a[2] * b[0] - a[0] * b[2];
  const cz = a[0] * b[1] - a[1] * b[0];
  return Math.atan2(Math.hypot(cx, cy, cz), a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) * EARTH_RADIUS;
}

let t = T0;
function advance() {
  t += DT;
  setEarthPoseTime(t);
  endEarthFrame(); beginEarthFrame();
}
const json = <T,>(x: T): T => JSON.parse(JSON.stringify(x));

beforeEach(() => {
  t = T0;
  setEarthPoseTime(t); endEarthFrame(); beginEarthFrame();
  _resetVillageBoatForTest();
  _resetCrewForTest();
});
afterEach(() => {
  _resetDecksForTest();
  _resetCrewForTest();
  setEarthPoseTime(null);
});

/** A strong beam wind for whichever way `boat` points. */
const beamWind = (boat: FleetBoat) => (n: Vec3): Vec3 => {
  const s = starboardOf(n, boat.vessel.motion.heading);
  return [s[0] * 0.9, s[1] * 0.9, s[2] * 0.9];
};

function walker(physics: P, id: string, pos: [number, number, number]) {
  physics.addBody({ id, kind: id === 'self' ? 'self' : 'avatar', pos, vel: [0, 0, 0], mass: 1, trust: 0.5, meta: { attachedTo: 'earth-surface' } });
}

/** World position in the water at boat-frame (x, z), feet `feet` below sea level. */
function inWater(boat: FleetBoat, x: number, z: number, feet = -1.2): [number, number, number] {
  const n = fromBoatFrame(frameOf(boat), x, z, EARTH_RADIUS);
  const r = BODY_SHELL_RADIUS + feet + FOOT_CUSHION;
  return earthLocalToWorld([n[0] * r, n[1] * r, n[2] * r], getEarthPose());
}

function teleport(physics: P, id: string, pos: [number, number, number]) {
  const b = physics.getBody(id)!;
  b.pos[0] = pos[0]; b.pos[1] = pos[1]; b.pos[2] = pos[2];
  b.vel[0] = 0; b.vel[1] = 0; b.vel[2] = 0;
  if (b.local) b.local = undefined;
}

describe('a boat at anchor', () => {
  it('comes up short and holds within the rode whatever the wind and sail', () => {
    const site = getVillageDockSite()!;
    const n = travel(site.boatCenter, site.boatHeading, 60);
    const v = new Vessel('x', 0, { n, heading: site.boatHeading });
    const wind = (): Vec3 => { const s = starboardOf(v.motion.n, v.motion.heading); return [s[0] * 0.9, s[1] * 0.9, s[2] * 0.9]; };
    v.cmd.sail = 1;
    for (let i = 0; i < 60 * 20; i++) v.stepMotion(DT, wind());
    expect(v.speed()).toBeGreaterThan(5);
    v.dropAnchor();
    expect(v.cmd.sail).toBe(0);
    const at = v.anchor!;
    // Even with the sail hauled back up, she rides to the anchor.
    v.cmd.sail = 1;
    let worst = 0;
    for (let i = 0; i < 60 * 60; i++) {
      v.stepMotion(DT, wind());
      worst = Math.max(worst, metres(v.motion.n, at));
    }
    expect(worst).toBeLessThanOrEqual(ANCHOR_SCOPE_M + 1e-6);
    expect(Math.hypot(...v.motion.vel)).toBe(0);
    // Anchor up: she sails again.
    v.raiseAnchor();
    for (let i = 0; i < 60 * 20; i++) v.stepMotion(DT, wind());
    expect(metres(v.motion.n, at)).toBeGreaterThan(40);
  });

  it('sends where the anchor lies, and a helmsman\'s anchor, on the wire', () => {
    const site = getVillageDockSite()!;
    const v = new Vessel('x', 0, { n: site.boatCenter, heading: site.boatHeading });
    expect(encodeVessel('x', v, 1).a).toBeUndefined();
    v.dropAnchor();
    const back = decodeBoatPresence(json({ v: encodeVessel('x', v, 1), hm: { o: 'peerA', id: 'x', w: 0, s: 0, a: 1 } }))!;
    expect(metres(back.v!.a!, site.boatCenter)).toBeLessThan(1e-3);
    expect(back.hm!.a).toBe(1);
    expect(decodeBoatPresence({ hm: { o: 'peerA', id: 'x', w: 0, s: 0, a: 'down' } })!.hm!.a).toBeUndefined();
  });
});

describe('anchor, go ashore, come back', () => {
  it('your boat waits at anchor while you swim off, and sails on once you climb back and raise it', () => {
    const fleet = getFleet();
    fleet.setSelfPeer(() => 'peerA');
    const physics = new UqrcPhysics() as P;
    const boat = fleet.dock()!;
    const unmount = mountVillageBoat(physics, { wind: beamWind(boat) });
    walker(physics, 'self', deckPointOn(boat, HELM_SPOT[0], HELM_SPOT[1]));
    for (let i = 0; i < 30; i++) { advance(); physics.tick(); }
    takeRole('helm', 'self', boat.key);
    setCrewInput({ sail: 1 });
    for (let i = 0; i < 60 * 25; i++) { advance(); physics.tick(); }
    const mine = fleet.mine()!;
    expect(mine).toBe(boat);
    expect(boat.vessel.speed()).toBeGreaterThan(4);

    // Drop anchor: she stops, the sail comes down.
    setCrewInput({ sail: 0 });
    setAnchor(true);
    for (let i = 0; i < 60 * 8; i++) { advance(); physics.tick(); }
    expect(boat.vessel.anchored).toBe(true);
    expect(Math.abs(boat.vessel.speed())).toBeLessThan(0.01);
    expect(fleet.presenceFor(null)!.v!.a).toBeTruthy();
    const anchoredAt = boat.vessel.motion.n;

    // Over the side and away: off the deck the wheel is let go, and the
    // boat stays put with nobody aboard.
    teleport(physics, 'self', inWater(boat, 30, 0));
    for (let i = 0; i < 60 * 60; i++) { advance(); physics.tick(); }
    expect(getCrewRole()).toBeNull();
    expect(boat.vessel.people).toBe(0);
    expect(metres(boat.vessel.motion.n, anchoredAt)).toBeLessThan(ANCHOR_SCOPE_M);
    expect(boat.vessel.anchored).toBe(true);

    // Back by the stern ladder: climb aboard.
    teleport(physics, 'self', inWater(boat, 0, HALF_L + 0.8));
    for (let i = 0; i < 10; i++) { advance(); physics.tick(); }
    expect(boatActionFor(physics.getBody('self')!.pos)).toMatchObject({ kind: 'climb', boatKey: boat.key });
    teleport(physics, 'self', deckPointOn(boat, HELM_SPOT[0], HELM_SPOT[1]));
    for (let i = 0; i < 30; i++) { advance(); physics.tick(); }
    expect(boatActionFor(physics.getBody('self')!.pos)).toMatchObject({ kind: 'take', role: 'helm', boatKey: boat.key });
    takeRole('helm', 'self', boat.key);
    // Taking the wheel leaves the anchor as it was.
    for (let i = 0; i < 60; i++) { advance(); physics.tick(); }
    expect(getCrewInput().anchor).toBeUndefined();
    expect(boat.vessel.anchored).toBe(true);
    setAnchor(false);
    setCrewInput({ sail: 1 });
    for (let i = 0; i < 60 * 25; i++) { advance(); physics.tick(); }
    expect(boat.vessel.anchored).toBe(false);
    expect(metres(boat.vessel.motion.n, anchoredAt)).toBeGreaterThan(30);
    expect(getCrewRole()).toBe('helm');
    unmount();
  });

  it('a helmsman on someone else\'s boat drops and raises its anchor; the next helmsman leaves it be', () => {
    const A = new Fleet({ selfPeer: () => 'peerA', registerDecks: false, localCrew: false });
    const aBoat = A.claimDock()!;
    aBoat.vessel.cmd.sail = 1;
    const wind = beamWind(aBoat);
    for (let i = 0; i < 60 * 20; i++) { advance(); A.tick(null, DT, wind); }
    expect(aBoat.vessel.speed()).toBeGreaterThan(4);
    const B = getFleet();
    B.setSelfPeer(() => 'peerB');
    const physics = new UqrcPhysics() as P;
    const unmount = mountVillageBoat(physics, { wind: CALM });
    B.applyRemote('peerA', json(A.presenceFor(null)!).v, t);
    const bBoat = B.list().find((b) => b.kind === 'remote')!;
    walker(physics, 'self', deckPointOn(bBoat, HELM_SPOT[0], HELM_SPOT[1]));
    for (let i = 0; i < 30; i++) { advance(); physics.tick(); }
    takeRole('helm', 'self', bBoat.key);
    setAnchor(true);
    let stamp = 0;
    const exchange = (secs: number) => {
      for (let i = 0; i < 60 * secs; i++) {
        advance();
        if (i % 20 === 0) {
          const bp = decodeBoatPresence(json(B.presenceFor(physics.getBody('self')!.pos)!))!;
          if (bp.hm) A.remoteHelm('peerB', bp.hm, t, ++stamp);
          B.applyRemote('peerA', decodeBoatPresence(json(A.presenceFor(null)))!.v, t);
        }
        A.tick(null, DT, wind);
        physics.tick();
      }
    };
    exchange(8);
    expect(aBoat.vessel.anchored).toBe(true);
    expect(bBoat.vessel.anchored).toBe(true);
    const at = aBoat.vessel.motion.n;

    // B lets go. C takes the wheel in its own world without touching the
    // anchor: it stays down.
    leaveRole();
    exchange(3);
    A.remoteHelm('peerC', { o: 'peerA', id: aBoat.wireId, w: 0.5, s: 1 }, t, ++stamp);
    for (let i = 0; i < 60; i++) { advance(); A.tick(null, DT, wind); }
    expect(A.helmHolder(aBoat)).toBe('peerC');
    expect(aBoat.vessel.anchored).toBe(true);
    expect(metres(aBoat.vessel.motion.n, at)).toBeLessThan(ANCHOR_SCOPE_M);
    // C raises it, and she sails on.
    for (let i = 0; i < 60 * 15; i++) {
      advance();
      if (i % 20 === 0) A.remoteHelm('peerC', { o: 'peerA', id: aBoat.wireId, w: 0, s: 1, a: 0 }, t, ++stamp);
      A.tick(null, DT, wind);
    }
    expect(aBoat.vessel.anchored).toBe(false);
    expect(metres(aBoat.vessel.motion.n, at)).toBeGreaterThan(20);
    unmount();
  });
});

describe('crew do not land on each other', () => {
  it('a second rower is offered a free oar place, and a held rod is not offered', () => {
    const fleet = getFleet();
    fleet.setSelfPeer(() => 'peerA');
    const physics = new UqrcPhysics() as P;
    const boat = fleet.dock()!;
    const unmount = mountVillageBoat(physics, { wind: CALM });
    const [ox, oz] = OAR_SPOTS[0];
    walker(physics, 'rower', deckPointOn(boat, ox, oz));
    walker(physics, 'angler', deckPointOn(boat, ROD_SPOTS[0][0], ROD_SPOTS[0][1]));
    for (let i = 0; i < 10; i++) { advance(); physics.tick(); }
    // Standing just by the taken oar place: not offered it.
    const offer = boatActionFor(deckPointOn(boat, ox, oz + 0.3));
    expect(offer?.kind === 'take' && offer.role === 'oars' ? offer.spot : null).not.toEqual([ox, oz]);
    // Between both port places with the forward one taken: the aft one.
    const between = boatActionFor(deckPointOn(boat, OAR_SPOTS[0][0], (OAR_SPOTS[0][1] + OAR_SPOTS[2][1]) / 2 + 0.1));
    expect(between).toMatchObject({ kind: 'take', role: 'oars', spot: [OAR_SPOTS[2][0], OAR_SPOTS[2][1]] });
    expect(boatActionFor(deckPointOn(boat, ROD_SPOTS[0][0], ROD_SPOTS[0][1] + 0.2))).toMatchObject({ kind: 'busy', reason: 'rod' });
    // A free rod is still offered.
    expect(boatActionFor(deckPointOn(boat, ROD_SPOTS[1][0], ROD_SPOTS[1][1]))).toMatchObject({ kind: 'take', role: 'rod' });
    unmount();
  });
});

describe('pushing off after a crash', () => {
  const tangentTo = (v: Vec3, n: Vec3): Vec3 => {
    const d = v[0] * n[0] + v[1] * n[1] + v[2] * n[2];
    const x: Vec3 = [v[0] - n[0] * d, v[1] - n[1] * d, v[2] - n[2] * d];
    const l = Math.hypot(...x);
    return [x[0] / l, x[1] / l, x[2] / l];
  };

  it('a boat rowed into the jetty is pinned, and a push off shoves her clear', () => {
    const A = new Fleet({ selfPeer: () => 'peerA', registerDecks: false, localCrew: false });
    const boat = A.claimDock()!;
    // The jetty runs along her side at the berth: turn square on to it.
    const site = getVillageDockSite()!;
    const berth = { center: site.boatCenter, heading: site.boatHeading };
    const side = toBoatFrame(berth, site.jettyStart, EARTH_RADIUS).x < 0 ? -1 : 1;
    const s = starboardOf(site.boatCenter, site.boatHeading);
    const toJetty = tangentTo([s[0] * side, s[1] * side, s[2] * side], boat.vessel.motion.n);
    // Off the jetty's side, well along it, bow toward it.
    const start = fromBoatFrame(berth, -side * 6, 20, EARTH_RADIUS);
    boat.vessel.motion = { ...boat.vessel.motion, n: start, heading: tangentTo(toJetty, start) };
    let stamp = 0;
    for (let i = 0; i < 60 * 6; i++) {
      advance();
      A.remoteRow('rower', { o: 'peerA', id: boat.wireId, s: 1, tn: 0 }, t, ++stamp);
      A.tick(null, DT, CALM);
    }
    expect(A.stuck(boat)).toBe('pinned');
    expect(A.presenceFor(null)!.v!.g).toBe(1);
    const at = boat.vessel.motion.n;
    expect(A.pushOff(boat)).toBe('pushed');
    for (let i = 0; i < 60 * 2; i++) { advance(); A.tick(null, DT, CALM); }
    expect(A.stuck(boat)).toBeNull();
    // Away from the jetty, not along it.
    const moved: Vec3 = [boat.vessel.motion.n[0] - at[0], boat.vessel.motion.n[1] - at[1], boat.vessel.motion.n[2] - at[2]];
    expect((moved[0] * toJetty[0] + moved[1] * toJetty[1] + moved[2] * toJetty[2]) * EARTH_RADIUS).toBeLessThan(-0.5);
  });

  it('a helmsman on someone else\'s grounded boat pushes her off through the owner', () => {
    const site = getVillageDockSite()!;
    const A = new Fleet({ selfPeer: () => 'peerA', registerDecks: false, localCrew: false });
    const aBoat = A.claimDock()!;
    // Point her up the jetty at the beach and sail her ashore.
    const back: Vec3 = [-site.boatHeading[0], -site.boatHeading[1], -site.boatHeading[2]];
    aBoat.vessel.motion = { ...aBoat.vessel.motion, heading: back };
    aBoat.vessel.cmd.sail = 1;
    const astern = (): Vec3 => { const h = aBoat.vessel.motion.heading; return [h[0] * 1.2, h[1] * 1.2, h[2] * 1.2]; };
    for (let i = 0; i < 60 * 120 && !aBoat.vessel.motion.aground; i++) { advance(); A.tick(null, DT, astern); }
    for (let i = 0; i < 30; i++) { advance(); A.tick(null, DT, astern); }
    expect(A.stuck(aBoat)).toBe('aground');

    const B = getFleet();
    B.setSelfPeer(() => 'peerB');
    const physics = new UqrcPhysics() as P;
    const unmount = mountVillageBoat(physics, { wind: CALM });
    B.applyRemote('peerA', decodeBoatPresence(json(A.presenceFor(null)))!.v, t);
    const bBoat = B.list().find((b) => b.kind === 'remote')!;
    expect(B.stuck(bBoat)).toBe('aground');
    walker(physics, 'self', deckPointOn(bBoat, HELM_SPOT[0], HELM_SPOT[1]));
    for (let i = 0; i < 30; i++) { advance(); physics.tick(); }
    takeRole('helm', 'self', bBoat.key);
    expect(B.pushOff(bBoat)).toBe('asked');
    const stuckAt = aBoat.vessel.motion.n;
    for (let i = 0; i < 60 * 4; i++) {
      advance();
      if (i % 20 === 0) {
        const bp = decodeBoatPresence(json(B.presenceFor(physics.getBody('self')!.pos)!))!;
        // Every repeat of the same press is taken once.
        if (bp.po) A.remotePushOff('peerB', bp.po, t);
        B.applyRemote('peerA', decodeBoatPresence(json(A.presenceFor(null)))!.v, t);
      }
      A.tick(null, DT, CALM);
      physics.tick();
    }
    expect(aBoat.vessel.motion.aground).toBe(false);
    expect(metres(aBoat.vessel.motion.n, stuckAt)).toBeGreaterThan(1.5);
    expect(B.stuck(bBoat)).toBeNull();
    // Long after the press, nothing more goes out.
    expect(B.presenceFor(physics.getBody('self')!.pos)!.po).toBeUndefined();
    unmount();
  });
});
