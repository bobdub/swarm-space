import { useEffect, useState, type FormEvent } from "react";
import { ScanSearch, Search } from "lucide-react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { TopNavigationBar } from "@/components/TopNavigationBar";
import { blockPath, EntryList, Field, formatCount, formatTime, LocalLedgerNote, shortId, txPath } from "@/components/scan/ScanParts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useScanLedger } from "@/hooks/useScanLedger";
import { useSwarmPublicRpc } from "@/hooks/useSwarmPublicRpc";
import { creatorTokenOf, searchLedger, tokenPath, type ScanEntry, type ScanHit, type ScanLedger } from "@/lib/blockchain/swarmScan";
import type { SwarmBlock } from "@/lib/blockchain/types";
import { RpcChainMismatchError } from "@/lib/blockchain/wallets/publicRpcValidation";
import {
  SWARM_EVM_CHAIN_ID_DEC, SWARM_EVM_CHAIN_ID_HEX, SWARM_EVM_NETWORK, SWARM_SCAN_PATH, swarmPageLinks,
} from "@/lib/blockchain/wallets/swarmEvmNetwork";
import { PUBLIC_ORIGIN } from "@/lib/routing/publicOrigin";
import { describeLedgerEntry } from "@/lib/history/unifiedHistory";

const RECENT = 10;
/** A block can carry thousands of entries; more than this only slows the page. */
const MOST_IN_BLOCK = 200;

function RpcStatus() {
  const { isPending, error } = useSwarmPublicRpc();
  const [text, variant] = isPending
    ? (["Checking…", "secondary"] as const)
    : !error
      ? (["Reachable", "default"] as const)
      : error instanceof RpcChainMismatchError
        ? (["Chain ID mismatch", "destructive"] as const)
        : (["Unreachable", "destructive"] as const);
  return <Badge variant={variant}>{text}</Badge>;
}

function NetworkCard() {
  // The network described here is SWARM, whichever deployment shows it.
  const links = swarmPageLinks(SWARM_SCAN_PATH, PUBLIC_ORIGIN);
  const rpc = SWARM_EVM_NETWORK.rpcUrls[0];
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl">Network</CardTitle>
        <CardDescription>
          MetaMask can add Swarm-Space only while its RPC address is reachable and answers with this chain ID.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <dl>
          <Field label="Network name" copy={SWARM_EVM_NETWORK.chainName}>{SWARM_EVM_NETWORK.chainName}</Field>
          <Field label="Symbol" copy={SWARM_EVM_NETWORK.nativeCurrency.symbol}>
            {SWARM_EVM_NETWORK.nativeCurrency.symbol} ({SWARM_EVM_NETWORK.nativeCurrency.decimals} decimals)
          </Field>
          <Field label="Chain ID" copy={String(SWARM_EVM_CHAIN_ID_DEC)}>{SWARM_EVM_CHAIN_ID_DEC} ({SWARM_EVM_CHAIN_ID_HEX})</Field>
          <Field label="RPC address" copy={rpc}>{rpc}</Field>
          <Field label="RPC status"><RpcStatus /></Field>
          <Field label="Explorer on the web" copy={links.web}>{links.web}</Field>
          {links.app && <Field label="Explorer in the app" copy={links.app}>{links.app}</Field>}
        </dl>
      </CardContent>
    </Card>
  );
}

function BlockRow({ block }: { block: SwarmBlock }) {
  const count = block.transactions?.length ?? 0;
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 text-sm">
      <div className="min-w-0">
        <Link to={blockPath(block.index)} className="font-medium text-primary hover:underline">Block {block.index.toLocaleString()}</Link>
        <p className="break-all text-xs text-muted-foreground">{shortId(block.hash)}</p>
      </div>
      <div className="text-right">
        <p>{count.toLocaleString()} {count === 1 ? "transaction" : "transactions"}</p>
        <p className="text-xs text-muted-foreground">{formatTime(block.timestamp)}</p>
      </div>
    </li>
  );
}

function BlockDetails({ block, ledger }: { block: SwarmBlock; ledger: ScanLedger }) {
  const parent = ledger.blocks.find((b) => b.hash === block.previousHash);
  const transactions = block.transactions ?? [];
  return (
    <Card>
      <CardHeader><CardTitle className="text-xl">Block {block.index.toLocaleString()}</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <dl>
          <Field label="Hash" copy={block.hash}>{block.hash}</Field>
          <Field label="Previous block">
            {parent ? <Link to={blockPath(parent.index)} className="text-primary hover:underline">{block.previousHash}</Link> : block.previousHash}
          </Field>
          <Field label="Time">{formatTime(block.timestamp)}</Field>
          {block.miner && <Field label="Mined by" copy={block.miner}>{block.miner}</Field>}
          <Field label="Difficulty">{block.difficulty}</Field>
        </dl>
        <div>
          <h3 className="text-sm font-semibold">{transactions.length.toLocaleString()} {transactions.length === 1 ? "transaction" : "transactions"}</h3>
          <EntryList entries={transactions.slice(0, MOST_IN_BLOCK).map((tx) => ({ tx, block }))} empty="This block carries no transactions." />
          {transactions.length > MOST_IN_BLOCK && (
            <p className="text-xs text-muted-foreground">Showing the first {MOST_IN_BLOCK}. Search by ID to find another.</p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function EntryDetails({ entry: { tx, block } }: { entry: ScanEntry }) {
  const { label, amounts } = describeLedgerEntry(tx);
  const tokenId = creatorTokenOf(tx);
  return (
    <Card>
      <CardHeader><CardTitle className="text-xl">{label}</CardTitle></CardHeader>
      <CardContent>
        <dl>
          <Field label="Transaction ID" copy={tx.id}>{tx.id}</Field>
          <Field label="Status">
            {block
              ? <>In <Link to={blockPath(block.index)} className="text-primary hover:underline">block {block.index.toLocaleString()}</Link></>
              : "Waiting for a block"}
          </Field>
          <Field label="Time">{formatTime(tx.timestamp)}</Field>
          <Field label="From" copy={tx.from}>{tx.from}</Field>
          <Field label="To" copy={tx.to}>{tx.to}</Field>
          {amounts.length > 0 && <Field label="Amount">{amounts.map((a) => `${formatCount(a.amount, 8)} ${a.ticker}`).join(" for ")}</Field>}
          {tx.fee > 0 && <Field label="Fee">{formatCount(tx.fee, 8)}</Field>}
          <Field label="Type">{tx.type}</Field>
          {tokenId && (
            <Field label="Token" copy={`swarm://${tokenId}`}>
              <Link to={tokenPath(tokenId)} className="text-primary hover:underline">swarm://{tokenId}</Link>
            </Field>
          )}
        </dl>
      </CardContent>
    </Card>
  );
}

/** What was searched for. Undefined while looking, null when this device has nothing by that name. */
function useHit(query: string, ledger: ScanLedger | null): ScanHit | null | undefined {
  const [found, setFound] = useState<{ query: string; hit: ScanHit | null }>();
  useEffect(() => {
    if (!query || !ledger) return;
    let gone = false;
    searchLedger(query, ledger).then(
      (hit) => { if (!gone) setFound({ query, hit }); },
      () => { if (!gone) setFound({ query, hit: null }); },
    );
    return () => { gone = true; };
  }, [query, ledger]);
  return found?.query === query ? found.hit : undefined;
}

/** SwarmScan: the blocks, transactions and tokens this device holds. */
export default function SwarmScan() {
  const { kind, value } = useParams();
  // `/SwarmScan/tx/<id>` names what it is; `/SwarmScan/<anything>` is a search.
  const query = (value ?? kind ?? "").trim();
  const navigate = useNavigate();
  const { ledger, failed } = useScanLedger();
  const hit = useHit(query, ledger);
  const [text, setText] = useState(query);
  useEffect(() => { setText(query); }, [query]);

  const search = (event: FormEvent) => {
    event.preventDefault();
    const wanted = text.trim();
    navigate(wanted ? `${SWARM_SCAN_PATH}/search/${encodeURIComponent(wanted)}` : SWARM_SCAN_PATH);
  };

  if (hit?.kind === "token") return <Navigate to={tokenPath(hit.tokenId)} replace />;
  // One address for each block and transaction, however it was searched for.
  if (hit?.kind === "block" && kind !== "block") return <Navigate to={blockPath(hit.block.index)} replace />;
  if (hit?.kind === "tx" && kind !== "tx") return <Navigate to={txPath(hit.entry.tx.id)} replace />;

  return (
    <>
      <TopNavigationBar />
      <main className="container mx-auto max-w-4xl space-y-6 px-3 py-6 sm:px-4 sm:py-8">
        <header>
          <h1 className="flex items-center gap-3 text-2xl font-bold sm:text-4xl">
            <ScanSearch className="h-7 w-7 shrink-0 text-primary sm:h-9 sm:w-9" />
            <Link to={SWARM_SCAN_PATH}>SwarmScan</Link>
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">Blocks, transactions and tokens on the SWARM ledger.</p>
        </header>
        <LocalLedgerNote />
        <form role="search" onSubmit={search} className="flex gap-2">
          <Input
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder="Block, transaction ID or token contract"
            aria-label="Search by block height or hash, transaction ID or token contract"
            autoCapitalize="none" autoCorrect="off" spellCheck={false}
          />
          <Button type="submit"><Search className="h-4 w-4 sm:mr-2" /><span className="sr-only sm:not-sr-only">Search</span></Button>
        </form>

        {!ledger ? (
          <p className="text-sm text-muted-foreground" role="status">
            {failed ? "This device's ledger could not be read. Reload the page to try again." : "Reading this device's ledger…"}
          </p>
        ) : query ? (
          <>
            {hit === undefined && <p className="text-sm text-muted-foreground" role="status">Searching…</p>}
            {hit === null && (
              <Card>
                <CardHeader>
                  <CardTitle className="text-xl">Nothing found on this device</CardTitle>
                  <CardDescription className="break-all">
                    No block, transaction or token here matches “{query}”. It may not have reached this device yet.
                  </CardDescription>
                </CardHeader>
              </Card>
            )}
            {hit?.kind === "block" && <BlockDetails block={hit.block} ledger={ledger} />}
            {hit?.kind === "tx" && <EntryDetails entry={hit.entry} />}
          </>
        ) : (
          <>
            <Card>
              <CardHeader><CardTitle className="text-xl">Recent blocks</CardTitle></CardHeader>
              <CardContent>
                <ul className="divide-y divide-border/60">
                  {ledger.blocks.slice(0, RECENT).map((block) => <BlockRow key={block.hash} block={block} />)}
                </ul>
              </CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle className="text-xl">Recent transactions</CardTitle></CardHeader>
              <CardContent>
                <EntryList entries={ledger.entries.slice(0, RECENT)} empty="No transactions have reached this device yet." />
              </CardContent>
            </Card>
          </>
        )}
        <NetworkCard />
      </main>
    </>
  );
}
