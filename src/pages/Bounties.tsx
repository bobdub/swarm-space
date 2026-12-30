import { TopNavigationBar } from "@/components/TopNavigationBar";
import { BountyBoard } from "@/components/bounties/BountyBoard";

/** `/bounties`: every open bounty in one place. */
export default function Bounties() {
  return (
    <div className="min-h-screen">
      <TopNavigationBar />
      <main className="mx-auto w-full max-w-3xl space-y-6 px-3 pb-24 pt-4">
        <header>
          <h1 className="text-lg font-semibold tracking-tight">Bounty Board</h1>
          <p className="text-sm text-foreground/70">Every open bounty, newest first. Open one to read its post and submit. The same board hangs in the pub and in The Raven's ship log.</p>
        </header>
        <BountyBoard />
      </main>
    </div>
  );
}
