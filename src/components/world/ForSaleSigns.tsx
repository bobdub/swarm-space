/**
 * ForSaleSigns — a red sign on every piece of land for sale. Clicking or
 * tapping it opens the listing, where the land can be bought on the spot.
 *
 * Signs are drawn from the signed listings each device already holds, so
 * nothing extra is stored or sent, and a sold or cancelled listing takes its
 * sign with it.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { X } from 'lucide-react';
import * as THREE from 'three';
import { ListingCard, PayWith, swarmText, useCreditsRate, useLandActions } from '@/components/world/LandListingCard';
import { placeOnLandWorld } from '@/components/world/placeOnLandWorld';
import { getEarthPose, type Vec3 } from '@/lib/brain/earth';
import { getPrefab } from '@/lib/brain/prefabHouseCatalog';
import { subscribeLandClaims } from '@/lib/world/landClaimsStore';
import { edgeBlocked, edgeMid, fencePanelMatrix, placementFootprint, saleSignEdge } from '@/lib/world/landFences';
import { chordMetres, landUnder, landWorldOfBlock, tangentDirection, type LandWorldId } from '@/lib/world/landGrid';
import { PLOT_CELL } from '@/lib/world/landPlots';
import { subscribeListings, type LandListing } from '@/lib/world/landListings';
import { openListings, type LandCurrency } from '@/lib/world/realEstateMarket';
import { listPlacements, subscribePlacements } from '@/lib/world/worldPlacementsStore';

/** Draw distance (m), and most signs drawn at once, nearest first. */
const VIEW_M = 60;
const MAX_SIGNS = 12;
const PICK_EVERY_S = 0.5;
/** A press that moved further than this (px) was a look round, not a click. */
const MAX_DRAG_PX = 8;
/** Listings end by the clock alone, so they are read again this often. */
const REREAD_MS = 60_000;

/** The board, above the fence. It stands this far inside the line, or outside where a building leaves no room. */
const BOARD = { w: 1.1, h: 0.6, y: 1.25, in: 0.3 };
const RED = '#b3261e';

// ── Which sign is open ──────────────────────────────────────────────────

let openId: string | null = null;
const watchers = new Set<() => void>();
function setOpenSign(id: string | null): void {
  openId = id;
  watchers.forEach((fn) => fn());
}
const watchOpenSign = (fn: () => void) => { watchers.add(fn); return () => { watchers.delete(fn); }; };

/** What is for sale now, read again when land, listings or the hour change. */
function useOpenListings(): LandListing[] {
  const [list, setList] = useState<LandListing[]>(() => openListings());
  useEffect(() => {
    const read = () => setList(openListings());
    read();
    const offs = [subscribeLandClaims(read), subscribeListings(read)];
    const t = setInterval(read, REREAD_MS);
    return () => { offs.forEach((off) => off()); clearInterval(t); };
  }, []);
  return list;
}

// ── In the world ────────────────────────────────────────────────────────

/** The lettering, painted rather than loaded as a web font, so a sign can be read offline too. */
function paintBoard(price: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = Math.round((512 * BOARD.h) / BOARD.w);
  const g = c.getContext('2d');
  if (g) {
    g.fillStyle = RED;
    g.fillRect(0, 0, c.width, c.height);
    g.strokeStyle = '#ffffff';
    g.lineWidth = 8;
    g.strokeRect(14, 14, c.width - 28, c.height - 28);
    g.fillStyle = '#ffffff';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = '800 88px system-ui, sans-serif';
    g.fillText('FOR SALE', c.width / 2, c.height * 0.34, c.width - 70);
    g.font = '700 66px system-ui, sans-serif';
    g.fillText(price, c.width / 2, c.height * 0.7, c.width - 70);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

interface Sign { listing: LandListing; world: LandWorldId; dir: Vec3; matrix: THREE.Matrix4; z: number }

export function ForSaleSignsLayer() {
  const groundRef = useRef<THREE.Group>(null);
  const listings = useOpenListings();
  const [builds, setBuilds] = useState(0);
  useEffect(() => subscribePlacements(() => setBuilds((n) => n + 1)), []);

  const signs = useMemo<Sign[]>(() => {
    void builds;
    if (listings.length === 0) return [];
    const prints = listPlacements().flatMap((r) => {
      const prefab = getPrefab(r.prefabId);
      const print = prefab && placementFootprint(r, prefab);
      return print ? [print] : [];
    });
    return listings.map((listing) => {
      const edge = saleSignEdge(listing.blocks, prints);
      const mid = edgeMid(edge);
      return {
        listing,
        world: landWorldOfBlock(edge.cx),
        dir: tangentDirection(mid.tx, mid.tz),
        matrix: new THREE.Matrix4().fromArray(fencePanelMatrix(edge)),
        z: edgeBlocked(edge, prints) ? BOARD.in : -BOARD.in,
      };
    });
  }, [listings, builds]);

  const [near, setNear] = useState<string[]>([]);
  const pickedAt = useRef(-Infinity);
  const pickedOn = useRef<LandWorldId>('earth');
  useFrame(({ camera }) => {
    const pose = getEarthPose();
    const { world: on, n: eye } = landUnder([camera.position.x, camera.position.y, camera.position.z], pose);
    if (groundRef.current) placeOnLandWorld(groundRef.current, on, pose);
    const now = performance.now() / 1000;
    if (on === pickedOn.current && now - pickedAt.current < PICK_EVERY_S) return;
    pickedAt.current = now;
    pickedOn.current = on;
    const ids = signs
      .filter((s) => s.world === on)
      .map((s) => ({ id: s.listing.id, d: chordMetres(s.dir, eye, on) }))
      .filter((s) => s.d <= VIEW_M)
      .sort((a, b) => a.d - b.d)
      .slice(0, MAX_SIGNS)
      .map((s) => s.id)
      .sort();
    setNear((prev) => (prev.length === ids.length && prev.every((id, i) => id === ids[i]) ? prev : ids));
  });

  return (
    <group ref={groundRef}>
      {signs.filter((s) => near.includes(s.listing.id)).map((s) => <ForSaleSign key={s.listing.id} sign={s} />)}
    </group>
  );
}

function ForSaleSign({ sign: { listing, matrix, z } }: { sign: Sign }) {
  const point = (on: boolean) => { document.body.style.cursor = on ? 'pointer' : ''; };
  useEffect(() => () => point(false), []);
  const board = useMemo(() => paintBoard(swarmText(listing.priceSwarm)), [listing.priceSwarm]);
  useEffect(() => () => board.dispose(), [board]);
  return (
    <group matrixAutoUpdate={false} matrix={matrix}>
      <group position={[PLOT_CELL / 2, 0, z]}>
        {[-0.42, 0.42].map((x) => (
          <mesh key={x} position={[x, 0.7, -0.03]} castShadow>
            <boxGeometry args={[0.06, 1.7, 0.04]} />
            <meshStandardMaterial color="#e6ddc8" roughness={0.9} />
          </mesh>
        ))}
        <mesh position={[0, BOARD.y, 0]} castShadow>
          <boxGeometry args={[BOARD.w, BOARD.h, 0.04]} />
          <meshStandardMaterial color={RED} roughness={0.8} />
        </mesh>
        {[0, Math.PI].map((turn) => (
          <group key={turn} rotation={[0, turn, 0]}>
            <mesh position={[0, BOARD.y, 0.022]}>
              <planeGeometry args={[BOARD.w, BOARD.h]} />
              {/* Lights itself a little, so it can be read at night. */}
              <meshStandardMaterial map={board} emissiveMap={board} emissive="#ffffff" emissiveIntensity={0.45} roughness={0.8} />
            </mesh>
          </group>
        ))}
        {/* Draws nothing; a wider target than the board, so a thumb finds it. */}
        <mesh
          position={[0, 0.9, 0]}
          onPointerDown={(e: ThreeEvent<PointerEvent>) => e.stopPropagation()}
          onClick={(e: ThreeEvent<MouseEvent>) => {
            if (e.delta > MAX_DRAG_PX) return;
            e.stopPropagation();
            setOpenSign(listing.id);
          }}
          onPointerOver={() => point(true)}
          onPointerOut={() => point(false)}
        >
          <boxGeometry args={[1.5, 1.8, 0.3]} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} />
        </mesh>
      </group>
    </group>
  );
}

// ── The open sign ───────────────────────────────────────────────────────

/** The listing behind the sign that was clicked. */
export function LandSaleDialog({ selfId }: { selfId?: string }) {
  const id = useSyncExternalStore(watchOpenSign, () => openId);
  useEffect(() => () => setOpenSign(null), []);
  return id ? <OpenSign key={id} id={id} selfId={selfId} /> : null;
}

function OpenSign({ id, selfId }: { id: string; selfId?: string }) {
  const listing = useOpenListings().find((l) => l.id === id);
  const [currency, setCurrency] = useState<LandCurrency>('SWARM');
  const rate = useCreditsRate();
  const { busy, buy, cancel } = useLandActions(rate);
  const close = () => setOpenSign(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      setOpenSign(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  const mine = !!listing && listing.sellerId === selfId;
  return (
    <div className="pointer-events-none absolute inset-0 z-[36] flex items-center justify-center p-3">
      <div
        role="dialog"
        aria-label="Land for sale"
        data-testid="land-sale-dialog"
        className="pointer-events-auto w-[min(94vw,380px)] rounded-2xl border border-primary/30 bg-background/90 p-3 shadow-2xl"
      >
        <div className="mb-2 flex items-center justify-between gap-2">
          <h2 className="text-[14px] font-semibold">For sale</h2>
          <div className="flex items-center gap-1.5">
            {listing && !mine && <PayWith currency={currency} onChange={setCurrency} />}
            <button type="button" aria-label="Close" onClick={close} className="rounded-full p-2 text-muted-foreground hover:bg-muted/60 hover:text-foreground">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
        {listing ? (
          <ListingCard
            as="div"
            listing={listing}
            currency={currency}
            rate={rate}
            mine={mine}
            busy={busy}
            onBuy={() => void buy(listing, currency).then((ok) => { if (ok) close(); })}
            onCancel={() => void cancel(listing).then((ok) => { if (ok) close(); })}
          />
        ) : (
          <p className="p-2 text-[12px] text-muted-foreground">This land is no longer for sale.</p>
        )}
      </div>
    </div>
  );
}
