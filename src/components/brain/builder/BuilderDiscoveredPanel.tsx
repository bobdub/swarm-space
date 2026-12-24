/**
 * BuilderDiscoveredPanel — the Species Wiki: every evolved species this player
 * has met, in the Builder panel's Discovered tab.
 *
 * A species without a name is "Unknown species"; what it resembles is never
 * said. While connected, an unnamed entry first asks other players whether
 * they know a name, and only then offers to give it one (`speciesNameLookup`).
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Award, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { getWorldClock, worldDateLabel } from '@/lib/time/worldClock';
import { isOnlinePlay, subscribePlayMode } from '@/lib/world/playMode';
import { poseTimeFromCreatedAt } from '@/lib/world/placementController';
import {
  lookupState, nameSpecies, requestSpeciesName, speciesLookupsVersion, subscribeSpeciesLookups,
} from '@/lib/world/speciesNameLookup';
import {
  MAX_SPECIES_NAME, UNKNOWN_SPECIES, getSpeciesName, listDiscoveries, speciesNamesVersion, subscribeSpeciesNames, type Discovery,
} from '@/lib/world/speciesNamesStore';

const ELEMENTS = ['H', 'C', 'N', 'O', 'P', 'S'] as const;
/** Entries shown at once; only shown entries ask peers for a name. */
const PAGE = 30;

export function BuilderDiscoveredPanel({ selfId, className = '' }: { selfId?: string; className?: string }) {
  useSyncExternalStore(subscribeSpeciesNames, speciesNamesVersion);
  const [shown, setShown] = useState(PAGE);
  const all = listDiscoveries();

  if (all.length === 0) {
    return (
      <div className={`px-2 py-6 text-center text-[12px] text-muted-foreground ${className}`} data-testid="discovered-empty">
        No species discovered yet. Hold any tool and click an evolved creature or plant to add it here.
      </div>
    );
  }
  return (
    <div className={className} data-testid="discovered-panel">
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,240px),1fr))] gap-2" aria-label="Discovered species">
        {all.slice(0, shown).map((d) => <DiscoveredEntry key={d.speciesId} entry={d} selfId={selfId} />)}
      </ul>
      {all.length > shown && (
        <Button type="button" variant="ghost" size="sm" className="mt-2 w-full" onClick={() => setShown((n) => n + PAGE)}>
          Show {Math.min(PAGE, all.length - shown)} more of {all.length}
        </Button>
      )}
    </div>
  );
}

function DiscoveredEntry({ entry, selfId }: { entry: Discovery; selfId?: string }) {
  const { speciesId, swatch, rooted, elements, discoveredAt } = entry;
  const named = getSpeciesName(speciesId);
  const online = useSyncExternalStore(subscribePlayMode, isOnlinePlay);
  // Asked when the entry comes into view and after a reconnect, also with a name: a peer may hold an earlier one.
  useEffect(() => { if (online) requestSpeciesName(speciesId); }, [online, speciesId]);
  const mine = !!named && !!selfId && named.namedBy === selfId;
  const clock = getWorldClock(poseTimeFromCreatedAt(discoveredAt));
  return (
    <li
      data-testid={`discovered-${speciesId}`}
      className={`flex flex-col gap-2 rounded-xl border bg-muted/25 p-2.5 ${mine ? 'border-gold/60' : 'border-border/50'}`}
    >
      <div className="flex items-center gap-2.5">
        <span
          aria-hidden="true"
          className="h-9 w-9 shrink-0 rounded-md border border-foreground/15"
          style={{ backgroundColor: swatch }}
          data-testid="discovered-swatch"
        />
        <div className="min-w-0 flex-1">
          <div className={`break-words text-[13px] font-semibold ${named ? '' : 'text-muted-foreground'}`} data-testid="discovered-name">
            {named?.name ?? UNKNOWN_SPECIES}
          </div>
          <div className="text-[11px] text-muted-foreground">{rooted ? 'Rooted' : 'Mobile'}</div>
        </div>
        {mine && (
          <span
            data-testid="discovered-gold"
            className="inline-flex shrink-0 items-center gap-1 rounded-full bg-gold px-2 py-0.5 text-[10px] font-semibold text-gold-foreground"
          >
            <Award className="h-3 w-3" aria-hidden="true" /> Named by you
          </span>
        )}
      </div>
      <dl className="grid grid-cols-6 gap-1 text-center" aria-label="Elements">
        {ELEMENTS.map((el, k) => (
          <div key={el} className="rounded bg-background/50 py-0.5">
            <dt className="text-[10px] text-muted-foreground">{el}</dt>
            <dd className="text-[11px] tabular-nums">{Math.round((elements[k] ?? 0) * 100)}%</dd>
          </div>
        ))}
      </dl>
      <div className="text-[11px] text-muted-foreground" title={new Date(discoveredAt).toLocaleString()}>
        Discovered {worldDateLabel(clock)}, Year {clock.year}, {clock.time}
      </div>
      {!named && <Naming speciesId={speciesId} selfId={selfId} />}
    </li>
  );
}

function Naming({ speciesId, selfId }: { speciesId: number; selfId?: string }) {
  const online = useSyncExternalStore(subscribePlayMode, isOnlinePlay);
  const lookups = useSyncExternalStore(subscribeSpeciesLookups, speciesLookupsVersion);
  const state = lookupState(speciesId);
  const [draft, setDraft] = useState('');
  // Asked again when an earlier check was dropped, or once the mesh is attached.
  useEffect(() => { if (online && state === 'unasked') requestSpeciesName(speciesId); }, [online, state, speciesId, lookups]);

  if (!online || !selfId) {
    return <p className="text-[11px] text-muted-foreground" data-testid="discovered-offline">Connect with other players to name it.</p>;
  }
  if (state !== 'open') {
    return (
      <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground" data-testid="discovered-asking">
        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> {state === 'asking' ? 'Asking other players if it has a name' : 'Waiting for the link to other players'}
      </p>
    );
  }
  const save = () => {
    const problem = nameSpecies(speciesId, draft, selfId);
    if (problem) toast.error(problem, { id: 'species-name' });
  };
  return (
    <div role="form" aria-label="Name this species" className="flex gap-1.5">
      <Input
        value={draft}
        maxLength={MAX_SPECIES_NAME}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); save(); } }}
        placeholder="Name it"
        aria-label="Species name"
        className="h-8 min-w-0 flex-1 text-[13px]"
      />
      <Button type="button" size="sm" className="h-8" disabled={!draft.trim()} onClick={save}>Save</Button>
    </div>
  );
}

export default BuilderDiscoveredPanel;
