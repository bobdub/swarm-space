import { isNetworkId, resolveNetwork, SWARM_NETWORK, type NetworkIdentity } from "./networkIdentity";

/** The chain this running app belongs to. */
export const NETWORK: NetworkIdentity = resolveNetwork(
  {
    VITE_CHAIN_ID: import.meta.env?.VITE_CHAIN_ID,
    VITE_CHAIN_NAME: import.meta.env?.VITE_CHAIN_NAME,
    VITE_CHAIN_TICKER: import.meta.env?.VITE_CHAIN_TICKER,
    VITE_CHAIN_GENESIS_TIMESTAMP: import.meta.env?.VITE_CHAIN_GENESIS_TIMESTAMP,
    VITE_CHAIN_SALT: import.meta.env?.VITE_CHAIN_SALT,
  },
  typeof location === "undefined" ? undefined : location.hostname,
);

export const CHAIN_ID = NETWORK.chainId;
export const IS_SWARM = CHAIN_ID === SWARM_NETWORK.chainId;
/** Asset id of the chain's own coin, as signed into transfers. */
export const NATIVE_ASSET_ID = `chain:${CHAIN_ID}`;

/**
 * A storage key, database name, mesh channel or message type that belongs to
 * this chain. SWARM keeps the plain names it has always used, so nothing
 * moves for existing members and older builds still understand each other.
 */
export function networkScoped(name: string): string {
  return IS_SWARM ? name : `${name}@${CHAIN_ID}`;
}

/** IndexedDB database holding this chain's data. */
export const APP_DB_NAME = networkScoped("imagination-db");

/** An entry tagged for a different chain. Untagged entries and coin tags are not foreign. */
export function isForeignChainTag(chainId: unknown): boolean {
  return isNetworkId(chainId) && chainId !== CHAIN_ID;
}
