/**
 * Which chain this build belongs to. Pure, so the build config can check the
 * same rules before a bundle is made. See `network.ts` for the resolved value.
 *
 * SWARM is the official chain and nothing about it can be configured. Any
 * other deployment names its own chain and gets its own genesis, storage and
 * mesh channels. With no settings at all, a build is the DEV test chain,
 * unless it is served from one of the official addresses.
 */
export interface NetworkIdentity {
  chainId: string;
  name: string;
  ticker: string;
  genesisTimestamp: string;
  /** Optional extra text that makes two chains with the same id distinct. */
  salt?: string;
}

export const SWARM_NETWORK: NetworkIdentity = {
  chainId: "SWARM",
  name: "Swarm-Space",
  ticker: "SWARM",
  genesisTimestamp: "2025-01-01T00:00:00.000Z",
};

const DEV_NETWORK: NetworkIdentity = { ...SWARM_NETWORK, chainId: "DEV", name: "Dev-Space", ticker: "DEV" };

/** Addresses that always serve the official chain, whatever the build was told. */
export const OFFICIAL_HOSTS: readonly string[] = [
  "swarm-space.lovable.app",
  // Swarm Browser's own address, answered inside the app. ".localhost" means this device, and nobody can own it.
  "swarm.localhost",
];

/** Chain ids are upper case. Coin ids (`nft-…`) are not, so the two never mix up. */
const NETWORK_ID = /^[A-Z][A-Z0-9-]{1,15}$/;
const TICKER = /^[A-Z][A-Z0-9]{1,7}$/;
/** Tickers of assets the wallet already carries from elsewhere. */
const TAKEN_TICKERS = new Set(["SWARM", "CREDIT", "CREDITS", "MINTME", "ETH", "BTC"]);

export interface NetworkSettings {
  VITE_CHAIN_ID?: string;
  VITE_CHAIN_NAME?: string;
  VITE_CHAIN_TICKER?: string;
  VITE_CHAIN_GENESIS_TIMESTAMP?: string;
  VITE_CHAIN_SALT?: string;
}

export function resolveNetwork(settings: NetworkSettings, hostname?: string): NetworkIdentity {
  const read = (key: keyof NetworkSettings) => settings[key]?.trim() || undefined;
  if (hostname && OFFICIAL_HOSTS.includes(hostname)) return SWARM_NETWORK;
  const chainId = read("VITE_CHAIN_ID");
  if (chainId === SWARM_NETWORK.chainId) return SWARM_NETWORK;
  const network: NetworkIdentity = {
    chainId: chainId ?? DEV_NETWORK.chainId,
    name: read("VITE_CHAIN_NAME") ?? (chainId && chainId !== DEV_NETWORK.chainId ? chainId : DEV_NETWORK.name),
    ticker: read("VITE_CHAIN_TICKER") ?? (chainId ?? DEV_NETWORK.ticker),
    genesisTimestamp: read("VITE_CHAIN_GENESIS_TIMESTAMP") ?? DEV_NETWORK.genesisTimestamp,
    ...(read("VITE_CHAIN_SALT") ? { salt: read("VITE_CHAIN_SALT") } : {}),
  };
  if (!NETWORK_ID.test(network.chainId)) {
    throw new Error(`VITE_CHAIN_ID "${network.chainId}" must be 2 to 16 capital letters, digits or dashes, starting with a letter.`);
  }
  if (!TICKER.test(network.ticker) || TAKEN_TICKERS.has(network.ticker)) {
    throw new Error(`VITE_CHAIN_TICKER "${network.ticker}" must be 2 to 8 capital letters or digits, and not a ticker already in use.`);
  }
  const genesisAt = new Date(network.genesisTimestamp);
  if (Number.isNaN(genesisAt.getTime())) {
    throw new Error(`VITE_CHAIN_GENESIS_TIMESTAMP "${network.genesisTimestamp}" is not a date.`);
  }
  return { ...network, genesisTimestamp: genesisAt.toISOString() };
}

/** True for a tag that names a chain (as opposed to a coin deployed on one). */
export function isNetworkId(tag: unknown): tag is string {
  return typeof tag === "string" && NETWORK_ID.test(tag);
}
