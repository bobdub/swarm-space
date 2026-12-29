import { useEffect, useMemo, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import { TopNavigationBar } from "@/components/TopNavigationBar";
import { EntryList, Field, formatCount, formatTime, LocalLedgerNote } from "@/components/scan/ScanParts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useScanLedger } from "@/hooks/useScanLedger";
import { vaultPrice } from "@/lib/blockchain/creatorVault";
import { NETWORK } from "@/lib/blockchain/network";
import { creatorTokenOf, loadScanToken, memberName, tokenIdFromContract, tokenPath, type ScanToken } from "@/lib/blockchain/swarmScan";
import { SWARM_SCAN_PATH, swarmPageLinks } from "@/lib/blockchain/wallets/swarmEvmNetwork";

const RECENT = 25;

/** A creator token by its contract address, from what this device holds. */
export default function TokenPage() {
  const tokenId = tokenIdFromContract(useParams().contract);
  const { ledger, failed } = useScanLedger();
  const [found, setFound] = useState<{ tokenId: string; token: ScanToken | null; owner: string | null }>();

  useEffect(() => {
    if (!ledger) return;
    let gone = false;
    void (async () => {
      const token = await loadScanToken(tokenId, ledger).catch(() => null);
      const owner = token?.owner ? await memberName(token.owner) : null;
      if (!gone) setFound({ tokenId, token, owner });
    })();
    return () => { gone = true; };
  }, [tokenId, ledger]);

  const entries = useMemo(
    () => (ledger?.entries ?? []).filter(({ tx }) => creatorTokenOf(tx) === tokenId).slice(0, RECENT),
    [ledger, tokenId],
  );
  const current = found?.tokenId === tokenId ? found : undefined;
  const token = current?.token;
  const links = swarmPageLinks(tokenPath(tokenId));
  const vault = token?.vault;

  return (
    <>
      <TopNavigationBar />
      <main className="container mx-auto max-w-4xl space-y-6 px-3 py-6 sm:px-4 sm:py-8">
        <Button asChild variant="ghost" size="sm" className="-ml-2">
          <Link to={SWARM_SCAN_PATH}><ArrowLeft className="mr-2 h-4 w-4" />SwarmScan</Link>
        </Button>

        {!current ? (
          <p className="text-sm text-muted-foreground" role="status">
            {failed ? "This device's ledger could not be read. Reload the page to try again." : "Looking for this token…"}
          </p>
        ) : !token ? (
          <Card>
            <CardHeader>
              <h1 className="text-xl font-semibold leading-none tracking-tight">Token not found on this device</h1>
              <CardDescription className="space-y-2">
                <span className="block break-all">swarm://{tokenId}</span>
                <span className="block">
                  It shows up here once it reaches this device from another member. Connect to the network and look again,
                  or check the address.
                </span>
              </CardDescription>
            </CardHeader>
          </Card>
        ) : (
          <>
            <header className="min-w-0">
              <div className="flex flex-wrap items-center gap-3">
                <h1 className="break-words text-2xl font-bold sm:text-4xl">{token.name}</h1>
                <Badge variant="outline">{token.ticker}</Badge>
                {token.closed && <Badge variant="destructive">Market closed</Badge>}
              </div>
              {token.description && <p className="mt-2 break-words text-sm text-muted-foreground">{token.description}</p>}
            </header>
            <LocalLedgerNote />
            <Card>
              <CardHeader><CardTitle className="text-xl">Token</CardTitle></CardHeader>
              <CardContent>
                <dl>
                  <Field label="Contract" copy={token.contract}>{token.contract}</Field>
                  {token.owner
                    ? <Field label="Owner" copy={token.owner}>{current.owner ? `${current.owner} (${token.owner})` : token.owner}</Field>
                    : <Field label="Owner">Not confirmed. This token's deployment hasn't reached this device yet.</Field>}
                  <Field label={token.synced ? "Supply" : "Opening supply"}>{formatCount(token.supply)} {token.ticker}</Field>
                  <Field label="Maximum supply">{formatCount(token.maxSupply)} {token.ticker}</Field>
                  <Field label="Decimals">{token.decimals}</Field>
                  <Field label="Deployed">{formatTime(token.deployedAt)}</Field>
                  <Field label="Link for the web" copy={links.web}>{links.web}</Field>
                  {links.app && <Field label="Link for the app" copy={links.app}>{links.app}</Field>}
                </dl>
              </CardContent>
            </Card>
            {vault && (
              <Card>
                <CardHeader>
                  <CardTitle className="text-xl">Creator market</CardTitle>
                  <CardDescription>The creator's vault as last seen by this device.</CardDescription>
                </CardHeader>
                <CardContent>
                  <dl>
                    {!token.closed && <Field label="Price">{formatCount(vaultPrice(vault))} {NETWORK.ticker}</Field>}
                    <Field label="Circulating">{formatCount(vault.circulatingSupply)} {token.ticker}</Field>
                    <Field label="Buyback reserve">{formatCount(vault.buybackReserve)} {NETWORK.ticker}</Field>
                    <Field label="Stability floor">{formatCount(vault.stabilityFloor)} {NETWORK.ticker}</Field>
                    <Field label="Paid in so far">{formatCount(vault.totalDeposited)} {NETWORK.ticker}</Field>
                  </dl>
                </CardContent>
              </Card>
            )}
            <Card>
              <CardHeader><CardTitle className="text-xl">Recent transactions</CardTitle></CardHeader>
              <CardContent><EntryList entries={entries} onTokenPage empty="No transactions for this token on this device yet." /></CardContent>
            </Card>
          </>
        )}
      </main>
    </>
  );
}
