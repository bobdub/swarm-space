import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Loader2, Pause, Radio, Trophy } from 'lucide-react';
import { SiteFrame } from '@/components/sites/SiteFrame';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/useAuth';
import { hostOf } from '@/lib/hosted/hostedPage';
import { ownMesh } from '@/lib/hosted/hostedHost';
import { dialHost, hostedMesh } from '@/lib/hosted/hostedMesh';
import { HostedVisit, type VisitState } from '@/lib/hosted/hostedVisit';
import { resultForPage } from '@/lib/hosted/hostedWire';
import type { Award, Refusal, VaultNotice } from '@/lib/hosted/pageVault';
import { loadOrCreateNodeId } from '@/lib/p2p/nodeIdentity';
import { ensureGuestIdentity } from '@/lib/preview/guestMode';
import { amountOf, amountText } from '@/lib/roleplay/vaultPool';
import { composeSiteDocument } from '@/lib/sites/siteDocument';
import { phoneSites } from '@/lib/sites/phoneSites';
import type { SwarmSite } from '@/lib/sites/siteStore';

const REFUSED: Record<Refusal, string> = {
  own: 'You won. Your own page never pays you.',
  limit: 'You won, and you already have every reward this page allows you.',
  cooldown: 'You won, but too soon after your last reward, so this one pays nothing.',
  empty: 'You won, but the Page Vault is empty.',
  failed: 'You won, but the reward could not be paid.',
};

const wait = (ms: number) => {
  const minutes = Math.round(ms / 60_000);
  return minutes >= 60 && minutes % 60 === 0 ? `${minutes / 60} h` : minutes >= 1 ? `${minutes} min` : `${Math.round(ms / 1000)} s`;
};

const vaultLine = ({ ticker, leftMicros, maxMicros, perPlayer, cooldownMs }: VaultNotice) =>
  `Page Vault: ${amountText(amountOf(leftMicros), ticker)} left. Up to ${amountText(amountOf(maxMicros), ticker)} a win, ${perPlayer} ${perPlayer === 1 ? 'win' : 'wins'} each${cooldownMs && perPlayer > 1 ? `, ${wait(cooldownMs)} apart` : ''}.`;

const awardLine = (award: Award) =>
  ('micros' in award ? `You won ${amountText(amountOf(award.micros), award.ticker)}. It is on its way to your wallet.` : REFUSED[award.refused]);

type FollowLink = (href: string, agreed: boolean) => void;

/** A page that runs on its author's device. Nothing on this side decides anything. */
export function HostedPage({ site, onLink }: { site: SwarmSite; onLink: FollowLink }) {
  const { user } = useAuth();
  const own = !!user && user.id === site.authorId;
  const hostPeerId = hostOf(site.content) ?? '';
  const here = own && hostPeerId === `peer-${loadOrCreateNodeId()}`;
  const [agreed, setAgreed] = useState(false);
  const author = site.authorName || site.authorId;

  if (phoneSites()) {
    return <Notice title="This page can't open in the Android app yet" text="It has to talk to its author's device while you play. Open it in a web browser or in Swarm Browser on a computer." />;
  }
  if (!agreed && !here) {
    return (
      <Notice title={site.content.title} text={`This page runs on ${author}'s device and works while it is online. Connecting shows ${author} your account and your network address, as with any peer.`}>
        <Button type="button" onClick={() => { setAgreed(true); if (!user) void ensureGuestIdentity(); }}>Connect and play</Button>
      </Notice>
    );
  }
  return <Visit key={`${site.address}|${hostPeerId}|${user?.id ?? ''}`} site={site} hostPeerId={hostPeerId} own={here ? site.authorId : undefined} author={author} onLink={onLink} />;
}

function Visit({ site, hostPeerId, own, author, onLink }: { site: SwarmSite; hostPeerId: string; own?: string; author: string; onLink: FollowLink }) {
  const { address, authorId } = site;
  const visit = useMemo(
    () => new HostedVisit({ address, authorId, hostPeerId: own ? 'here' : hostPeerId }, own ? ownMesh(own) : hostedMesh()),
    [address, authorId, hostPeerId, own],
  );
  const state = useSyncExternalStore(visit.subscribe, visit.getState);
  useEffect(() => {
    visit.start();
    const stopDialling = own ? undefined : dialHost(hostPeerId);
    return () => { visit.stop(); stopDialling?.(); };
  }, [visit, own, hostPeerId]);

  const { view, views, result, vault, status } = state;
  const page = useMemo(() => view && composeSiteDocument(view), [view]);
  const text = useMemo(() => result && resultForPage(result), [result]);
  const live = status === 'live';
  /** The last reward, which outlives the next round's first answer. */
  const [award, setAward] = useState<Award | null>(null);
  useEffect(() => { if (result?.award) setAward(result.award); }, [result]);
  const frame = useRef<HTMLDivElement>(null);
  // Nothing typed while paused would count, so nothing can be typed.
  useEffect(() => { frame.current?.toggleAttribute('inert', !live); }, [live, page]);

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-b border-border px-3 py-1.5 text-xs text-foreground/70">
        <span role="status" className="inline-flex items-center gap-1">
          {live ? <Radio className="h-3.5 w-3.5 text-primary" aria-hidden /> : <Pause className="h-3.5 w-3.5" aria-hidden />}
          {live ? `Live on ${own ? 'this device' : `${author}'s device`}` : 'Paused'}
        </span>
        {vault && <span>{vaultLine(vault)}</span>}
        {award && (
          <span role="status" className="inline-flex items-center gap-1 text-foreground">
            <Trophy className="h-3.5 w-3.5 text-gold" aria-hidden /> {awardLine(award)}
          </span>
        )}
      </div>
      <div className="relative min-h-0 flex-1">
        {page && (
          <div ref={frame} className="h-full">
            <SiteFrame
              key={views}
              document={page}
              title={site.content.title}
              onLink={onLink}
              hosted={{ result: text, onInput: (data) => visit.input(data), onRestart: () => visit.restart() }}
            />
          </div>
        )}
        {!live && (
          <div className="absolute inset-0 bg-background"><Waiting state={state} author={author} own={!!own} /></div>
        )}
      </div>
    </div>
  );
}

function Waiting({ state: { status, failed }, author, own }: { state: VisitState; author: string; own: boolean }) {
  if (failed) return <Notice title="The rules of this page hit an error" text={own ? 'Try the page in the editor to see what went wrong.' : `Only ${author} can fix that. The page tries again by itself.`} />;
  if (status === 'closed') return <Notice title={`${author} isn't hosting this page right now`} text="It opens by itself when they are." />;
  return (
    <Notice
      title={status === 'paused' ? 'Paused' : own ? 'Starting…' : `Connecting to ${author}'s device…`}
      text={status === 'paused'
        ? `${author}'s device can't be reached. The game goes on by itself when it is back.`
        : own ? 'The rules are starting on this device.' : 'It has to be online. The page opens by itself once it answers.'}
    >
      <Loader2 className="h-5 w-5 animate-spin text-foreground/60" aria-hidden />
    </Notice>
  );
}

const Notice = ({ title, text, children }: { title: string; text: string; children?: React.ReactNode }) => (
  <div role="status" className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
    <h2 className="text-lg font-semibold">{title}</h2>
    <p className="max-w-md text-sm text-foreground/70">{text}</p>
    {children}
  </div>
);
