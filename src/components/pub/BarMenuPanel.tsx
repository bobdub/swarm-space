/**
 * BarMenuPanel — the menu at the bar counter: drinks, and the popcorn,
 * sodas and candy that the stands upstairs sell too. A stand (`stand`) has
 * only the snacks.
 *
 * A patron walks up to the counter, holds the prompt, and orders for
 * themselves. Payment goes into the Market Vault like a donation, but onto
 * the bar tab: the patron's own drinking record, kept apart from the Donor
 * Leaderboard. The panel shows the menu, the patron's record and who has
 * been drinking lately.
 */

import { useCallback, useEffect, useState } from 'react';
import { Beer, Loader2, Minus, Plus, Popcorn, X } from 'lucide-react';
import { toast } from 'sonner';
import { get } from '@/lib/store';
import { getCurrentUser } from '@/lib/auth';
import type { User } from '@/types';
import { getSpendableSwarmBalance } from '@/lib/blockchain/token';
import {
  DRINKS_MENU,
  SNACKS_MENU,
  MAX_DRINKS_PER_ORDER,
  formatServed,
  formatSwarm,
  loadBarTab,
  orderCost,
  type BarTab,
} from '@/lib/blockchain/infinity/barTab';
import { barOrderProblem, orderAtBar, SNACK_STAND } from '@/lib/pub/barOrders';
import { servingBartender } from '@/lib/pub/bartenderTip';
import { getLocalMeshPeerId } from '@/lib/streaming/webrtcSignalingBridge.standalone';
import { useOnlinePlay } from '@/lib/world/useOnlinePlay';
import { NO_LOOK } from '@/lib/brain/lookGuard';
import { useIsGhost } from '@/hooks/useIsGhost';
import { GHOST_BAR_MEAL } from '@/lib/brain/life/lifeMetrics';
import { eatServed } from '@/lib/brain/life/lifeStore';

const REFRESH_EVENTS = ['blockchain-transaction', 'reward-pool-update', 'swarm-block-mined', 'peer-gift-outcome'];
const EMPTY: BarTab = { patrons: [], drinksPoured: 0, takings: 0, orderCount: 0 };
const NAME_TIMEOUT_MS = 3000;

async function patronName(userId: string): Promise<string> {
  const fallback = `@${userId.slice(0, 8)}`;
  const me = getCurrentUser();
  if (me?.id === userId) return me.displayName || me.username || fallback;
  const user = await Promise.race([
    get<User>('users', userId).catch(() => undefined),
    new Promise<undefined>((resolve) => window.setTimeout(resolve, NAME_TIMEOUT_MS)),
  ]);
  return user?.displayName || user?.username || fallback;
}

function useBarTab(): { tab: BarTab; names: Record<string, string>; ready: boolean } {
  const [state, setState] = useState({ tab: EMPTY, names: {} as Record<string, string>, ready: false });
  useEffect(() => {
    let alive = true;
    const refresh = async () => {
      try {
        const tab = await loadBarTab();
        if (!alive) return;
        setState((prev) => ({ ...prev, tab, ready: true }));
        const entries = await Promise.all(tab.patrons.slice(0, 12).map(async (p) => [p.userId, await patronName(p.userId)] as const));
        if (alive) setState((prev) => (prev.tab === tab ? { ...prev, names: { ...prev.names, ...Object.fromEntries(entries) } } : prev));
      } catch (err) {
        console.warn('[BarTab] Could not read the ledger:', err);
        if (alive) setState((prev) => ({ ...prev, ready: true }));
      }
    };
    void refresh();
    const onUpdate = () => void refresh();
    REFRESH_EVENTS.forEach((e) => window.addEventListener(e, onUpdate));
    const timer = window.setInterval(onUpdate, 60_000);
    return () => {
      alive = false;
      REFRESH_EVENTS.forEach((e) => window.removeEventListener(e, onUpdate));
      window.clearInterval(timer);
    };
  }, []);
  return state;
}

/** The villager behind the counter (Game), followed as they come and go. */
function useBartender(): string | null {
  const [name, setName] = useState(servingBartender);
  useEffect(() => {
    const timer = window.setInterval(() => setName(servingBartender()), 2000);
    return () => window.clearInterval(timer);
  }, []);
  return name;
}

function ago(iso: string): string {
  const ms = Date.now() - Date.parse(iso);
  if (!Number.isFinite(ms) || ms < 60_000) return 'just now';
  const m = Math.round(ms / 60_000);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

export function BarMenuPanel({
  selfId,
  username,
  onClose,
  stand = false,
}: {
  selfId: string;
  username: string;
  onClose: () => void;
  stand?: boolean;
}) {
  const user = getCurrentUser();
  // Re-render when the mesh comes or goes: ordering is online play only.
  useOnlinePlay();
  const problem = barOrderProblem(user, stand ? SNACK_STAND : undefined);
  const bartender = useBartender();
  const ghost = useIsGhost();
  const { tab, names, ready } = useBarTab();
  const [qty, setQty] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [balance, setBalance] = useState<number | null>(null);
  const [view, setView] = useState<'drinks' | 'snacks' | 'tab'>(stand ? 'snacks' : 'drinks');

  const refreshBalance = useCallback(async () => {
    if (!user || problem) return;
    try { setBalance(await getSpendableSwarmBalance(user.id)); } catch { /* offline is fine */ }
  }, [user, problem]);
  useEffect(() => { void refreshBalance(); }, [refreshBalance]);

  const mine = user ? tab.patrons.find((p) => p.userId === user.id) : undefined;

  const order = async (drinkId: string) => {
    const n = qty[drinkId] ?? 1;
    setBusy(drinkId);
    try {
      let mesh = '';
      try { mesh = getLocalMeshPeerId() ?? ''; } catch { /* not on the mesh yet */ }
      const { drink, cost, tip } = await orderAtBar({ drinkId, qty: n, bodyIds: [selfId, mesh], fromName: username, stand });
      toast.success(`${drink.emoji} ${n > 1 ? `${n} × ` : ''}${drink.name} served. ${tip ? `${formatSwarm(cost)} paid, ${formatSwarm(tip.amount)} of it a tip for ${tip.to}.` : `${formatSwarm(cost)} on your tab, paid into the vault.`}`);
      setQty((q) => ({ ...q, [drinkId]: 1 }));
      void refreshBalance();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'The bar is closed');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      data-testid="bar-menu-panel"
      role="dialog"
      aria-label={stand ? 'Snack stand menu' : 'The Bar drinks menu'}
      // Presses, drags and scrolls in the menu belong to the menu, never the camera.
      {...NO_LOOK}
      className="pointer-events-auto flex max-h-[min(85dvh,40rem)] w-[min(92vw,26rem)] overscroll-contain flex-col rounded-2xl border border-amber-400/50 bg-[hsla(25,55%,8%,0.95)] p-4 text-foreground shadow-[0_0_28px_hsla(35,80%,50%,0.3)]"
    >
      <div className="mb-3 flex items-start justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-1.5 text-sm font-bold uppercase tracking-wide text-amber-200">
            {stand ? <><Popcorn className="h-4 w-4" /> Snack stand</> : <><Beer className="h-4 w-4" /> The Bar</>}
          </h2>
          <p className="text-[11px] text-muted-foreground">
            {stand ? 'Every snack' : 'Every order'} is paid into the Market Vault and kept on the bar tab, not the Donor Leaderboard.
          </p>
          {bartender && !stand && <p className="text-[11px] text-amber-200/80">{bartender} is serving. 2% of what you pay is their tip.</p>}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={stand ? 'Step away from the snack stand' : 'Step away from the bar'}
          className="rounded-full border border-foreground/25 p-1.5 text-foreground/70 hover:bg-foreground/10"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {ghost && !stand && (
        // Never paid for and never on the tab, so it works offline, for guests and with an empty wallet.
        <div className="mb-3 rounded-xl border border-cyan-300/50 bg-cyan-400/10 p-3" data-testid="ghost-meal">
          <p className="text-[12px] text-cyan-100">You look a little pale. Have some grilled fish, on the house.</p>
          <button
            type="button"
            onClick={() => { eatServed(GHOST_BAR_MEAL); }}
            className="mt-2 w-full rounded-full bg-cyan-300 px-3 py-2 text-xs font-bold text-black hover:bg-cyan-200"
          >
            Eat and get your body back · free
          </button>
        </div>
      )}

      <div className="mb-3 flex gap-1 rounded-full bg-foreground/10 p-0.5 text-[11px] font-semibold uppercase tracking-wide">
        {(stand ? ['snacks', 'tab'] as const : ['drinks', 'snacks', 'tab'] as const).map((v) => (
          <button
            key={v}
            type="button"
            onClick={() => setView(v)}
            className={`flex-1 rounded-full px-3 py-1 ${view === v ? 'bg-amber-400 text-black' : 'text-foreground/70 hover:bg-foreground/10'}`}
          >
            {v === 'drinks' ? 'Drinks' : v === 'snacks' ? 'Snacks' : `Bar tab · ${tab.patrons.length}`}
          </button>
        ))}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto pr-1">
        {view !== 'tab' ? (
          <>
            {problem ? (
              <p className="mb-2 rounded-lg border border-dashed border-foreground/25 px-3 py-2 text-xs text-muted-foreground">{problem}</p>
            ) : (
              <div className="mb-2 flex justify-between text-[11px] text-muted-foreground">
                <span>Your wallet</span>
                <span className="font-mono tabular-nums">{balance === null ? '…' : formatSwarm(balance)}</span>
              </div>
            )}
            <ul className="space-y-1.5">
              {(view === 'snacks' ? SNACKS_MENU : DRINKS_MENU).map((d) => {
                const n = qty[d.id] ?? 1;
                const cost = orderCost(d, n);
                const short = balance !== null && cost > balance;
                return (
                  <li key={d.id} className="rounded-lg border border-foreground/10 bg-foreground/5 px-3 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-semibold">{d.emoji} {d.name}</span>
                      <span className="shrink-0 font-mono text-xs tabular-nums text-amber-200">{formatSwarm(d.price)}</span>
                    </div>
                    <p className="text-[11px] text-muted-foreground">{d.blurb}</p>
                    {!problem && (
                      <div className="mt-1.5 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            aria-label={`One fewer ${d.name}`}
                            disabled={n <= 1 || !!busy}
                            onClick={() => setQty((q) => ({ ...q, [d.id]: Math.max(1, n - 1) }))}
                            className="rounded-full border border-foreground/25 p-1 disabled:opacity-40"
                          >
                            <Minus className="h-3 w-3" />
                          </button>
                          <span className="w-5 text-center font-mono text-xs tabular-nums">{n}</span>
                          <button
                            type="button"
                            aria-label={`One more ${d.name}`}
                            disabled={n >= MAX_DRINKS_PER_ORDER || !!busy}
                            onClick={() => setQty((q) => ({ ...q, [d.id]: Math.min(MAX_DRINKS_PER_ORDER, n + 1) }))}
                            className="rounded-full border border-foreground/25 p-1 disabled:opacity-40"
                          >
                            <Plus className="h-3 w-3" />
                          </button>
                        </div>
                        <button
                          type="button"
                          disabled={!!busy || short}
                          onClick={() => void order(d.id)}
                          title={short ? 'Not enough spendable SWARM' : undefined}
                          className="inline-flex items-center gap-1 rounded-full bg-amber-400 px-3 py-1 text-[11px] font-bold uppercase tracking-wide text-black hover:bg-amber-300 disabled:opacity-40"
                        >
                          {busy === d.id && <Loader2 className="h-3 w-3 animate-spin" />}
                          {short ? 'Short' : `Order · ${formatSwarm(cost)}`}
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </>
        ) : (
          <>
            <section className="mb-3 rounded-lg border border-amber-400/30 bg-amber-400/5 px-3 py-2">
              <h3 className="mb-1 text-[11px] font-bold uppercase tracking-wide text-amber-200">Your record</h3>
              {!user ? (
                <p className="text-xs text-muted-foreground">Sign in to keep a record.</p>
              ) : !mine ? (
                <p className="text-xs text-muted-foreground">Nothing on your tab yet. The first one is on you.</p>
              ) : (
                <div className="space-y-1 text-xs">
                  <div className="flex justify-between"><span>Drinks and snacks</span><span className="font-mono tabular-nums">{mine.drinks}</span></div>
                  <div className="flex justify-between"><span>Paid into the vault</span><span className="font-mono tabular-nums">{formatSwarm(mine.spent)}</span></div>
                  {mine.usual && <div className="flex justify-between"><span>Your usual</span><span>{mine.usual.name}</span></div>}
                  <div className="flex justify-between"><span>First order</span><span>{ago(mine.firstAt)}</span></div>
                  <ul className="mt-1 space-y-0.5 border-t border-foreground/10 pt-1 text-[11px] text-muted-foreground">
                    {mine.history.slice(0, 6).map((o) => (
                      <li key={o.txId} className="flex justify-between gap-2">
                        <span className="truncate">{o.qty > 1 ? `${o.qty} × ` : ''}{o.name}</span>
                        <span className="shrink-0">{ago(o.at)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
            <h3 className="mb-1 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
              On the tab · {formatServed(tab.drinksPoured)}
            </h3>
            {!ready ? (
              <p className="text-xs text-muted-foreground">Reading the ledger…</p>
            ) : tab.patrons.length === 0 ? (
              <p className="text-xs text-muted-foreground">The tab is empty. Be the first to order.</p>
            ) : (
              <ul className="space-y-1">
                {tab.patrons.slice(0, 12).map((p) => (
                  <li
                    key={p.userId}
                    className={`flex items-center justify-between gap-2 rounded-lg px-3 py-1.5 text-xs ${p.userId === user?.id ? 'bg-amber-400/10' : 'bg-foreground/5'}`}
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-semibold">{names[p.userId] ?? `@${p.userId.slice(0, 8)}`}</span>
                      <span className="block truncate text-[11px] text-muted-foreground">
                        {p.usual ? `${p.usual.name} · ` : ''}{ago(p.lastAt)}
                      </span>
                    </span>
                    <span className="shrink-0 font-mono tabular-nums">{formatServed(p.drinks)}</span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </div>
  );
}
