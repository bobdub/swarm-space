/**
 * Tell a screen when the shared chain's tip changes: a block mined here, one
 * from a peer, or a switch to a peer's chain. Only blocks mined here fire a
 * window event, so anything that shows a balance would otherwise go stale.
 */
import { getSwarmChain } from "./chain";

const CHECK_MS = 5_000;

/** Calls `onChange` after each tip change. Returns a stop function. */
export function onChainTipChange(onChange: () => void): () => void {
  const tip = () => getSwarmChain().getLatestBlock()?.hash;
  let seen = tip();
  const check = () => {
    const now = tip();
    if (now === seen) return;
    seen = now;
    onChange();
  };
  const timer = setInterval(check, CHECK_MS);
  window.addEventListener("swarm-block-mined", check);
  return () => {
    clearInterval(timer);
    window.removeEventListener("swarm-block-mined", check);
  };
}
