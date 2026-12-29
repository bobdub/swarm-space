/**
 * SWARM EVM network — canonical MetaMask chain descriptor.
 *
 * MetaMask validates RPC availability and chain ID when adding a network,
 * so registration requires a reachable public HTTPS SWARM RPC — either the
 * default URL or one advertised by a GroupWare Personal Server host.
 *
 * The chain id is chosen from the unassigned range at chainlist.org to
 * avoid collision with any known public chain.
 */

import { getExternalMetaMaskProvider } from "./metaMaskSdk";
import { validatePublicRpc } from "./publicRpcValidation";
import { appLinkOf, inSwarmBrowser } from "@/lib/routing/appLink";
import { PUBLIC_ORIGIN, publicOrigin } from "@/lib/routing/publicOrigin";

async function requestWallet(method: string, params: unknown[]): Promise<void> {
  const wallet = await getExternalMetaMaskProvider();
  if (!wallet?.request) throw new Error("MetaMask provider not available");
  await wallet.request({ method, params });
}

export const SWARM_EVM_CHAIN_ID_DEC = 74747;
export const SWARM_EVM_CHAIN_ID_HEX = "0x123fb"; // 74747

/** The explorer page, as an app route. */
export const SWARM_SCAN_PATH = "/SwarmScan";
/** MetaMask takes only an https explorer address. */
export const SWARM_EXPLORER_URL = `${PUBLIC_ORIGIN}${SWARM_SCAN_PATH}`;

/**
 * Both addresses of a public page, and the one that opens where this app is running.
 * Another deployment is its own chain: its links stay on its own address, and it has
 * no `swarm://` one, because Swarm Browser opens SWARM.
 */
export function swarmPageLinks(
  path: string = SWARM_SCAN_PATH, origin: string = publicOrigin(),
): { web: string; app: string | null; here: string } {
  const web = `${origin}${path}`;
  const app = origin === PUBLIC_ORIGIN ? appLinkOf(web) : null;
  return { web, app, here: app && inSwarmBrowser() ? app : web };
}

export const SWARM_EVM_NETWORK = {
  chainId: SWARM_EVM_CHAIN_ID_HEX,
  chainName: "Swarm-Space",
  nativeCurrency: {
    name: "SWARM",
    symbol: "SWARM",
    decimals: 18,
  },
  rpcUrls: ["https://rpc.swarm-space.lovable.app"],
  blockExplorerUrls: [SWARM_EXPLORER_URL],
} as const;

/** A successful preflight proves reachability/chain ID, not full EVM compatibility. */
export function verifySwarmPublicRpc(rpcUrl: string = SWARM_EVM_NETWORK.rpcUrls[0]): Promise<void> {
  return validatePublicRpc(rpcUrl, SWARM_EVM_CHAIN_ID_HEX);
}

/** Ask MetaMask to add the SWARM network, optionally via a peer-hosted RPC. */
export async function addSwarmNetworkToMetaMask(rpcUrl?: string): Promise<void> {
  const url = rpcUrl ?? SWARM_EVM_NETWORK.rpcUrls[0];
  await verifySwarmPublicRpc(url);
  await requestWallet("wallet_addEthereumChain", [{ ...SWARM_EVM_NETWORK, rpcUrls: [url] }]);
}

/** Ask MetaMask to switch the active chain to SWARM (adds it if missing). */
export async function switchToSwarmNetwork(rpcUrl?: string): Promise<void> {
  await verifySwarmPublicRpc(rpcUrl);
  try {
    await requestWallet("wallet_switchEthereumChain", [
      { chainId: SWARM_EVM_CHAIN_ID_HEX },
    ]);
  } catch (err) {
    // 4902 = chain not added yet
    const code = (err as { code?: number })?.code;
    if (code === 4902) {
      await addSwarmNetworkToMetaMask(rpcUrl);
      await requestWallet("wallet_switchEthereumChain", [
        { chainId: SWARM_EVM_CHAIN_ID_HEX },
      ]);
      return;
    }
    throw err;
  }
}

export function isSwarmChain(chainId: string | null | undefined): boolean {
  return !!chainId && chainId.toLowerCase() === SWARM_EVM_CHAIN_ID_HEX;
}
