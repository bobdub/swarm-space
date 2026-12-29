/**
 * MintMe.com Coin (chain id 24734) — the chain's public details.
 *
 * The native wallet reads MintMe through its public nodes and signs with the
 * member's own cold key. Only donations from MetaMask switch its network here.
 */

import { getMetaMaskChainId, requestMetaMask } from "./metaMaskBridge";
import { METAMASK_RESPONSE_TIMEOUT_MS, waitForMetaMask } from "./metaMaskRequestTimeout";

export const MINTME_CHAIN_ID_DEC = 24734;
export const MINTME_CHAIN_ID_HEX = `0x${MINTME_CHAIN_ID_DEC.toString(16)}`; // 0x609e

export const MINTME_NETWORK = {
  chainId: MINTME_CHAIN_ID_HEX,
  chainName: "MintMe.com Coin",
  nativeCurrency: { name: "MintMe.com Coin", symbol: "MINTME", decimals: 18 },
  rpcUrls: [
    "https://node1.mintme.com",
    "https://node.1000x.ch",
    "https://0xrpc.io/mint",
  ],
  blockExplorerUrls: ["https://www.mintme.com/explorer"],
} as const;

export function isMintMeChain(chainId: unknown): boolean {
  if (typeof chainId === "number") return chainId === MINTME_CHAIN_ID_DEC;
  if (typeof chainId !== "string" || !/^(0x[\da-f]+|\d+)$/i.test(chainId.trim())) return false;
  return Number(chainId.trim()) === MINTME_CHAIN_ID_DEC;
}

export class MintMeNetworkMissingError extends Error {
  constructor() {
    super("MetaMask reports MintMe is not added. Add it in MetaMask, then try again.");
    this.name = "MintMeNetworkMissingError";
  }
}

export function readMintMeChainId(): Promise<string | null> {
  return waitForMetaMask(getMetaMaskChainId(), "MetaMask is taking longer than expected. Open MetaMask, unlock it if needed, and try again.");
}

/** A wallet acknowledgement alone is not proof that the active chain changed. */
async function waitForMintMe(readOnlyOnce = false): Promise<boolean> {
  const deadline = Date.now() + METAMASK_RESPONSE_TIMEOUT_MS;
  do {
    try {
      const chain = await waitForMetaMask(getMetaMaskChainId(), "Open MetaMask and try again.", Math.max(1, deadline - Date.now()));
      if (isMintMeChain(chain)) return true;
    } catch { /* retry read only */ }
    if (readOnlyOnce || Date.now() >= deadline) break;
    await new Promise((resolve) => setTimeout(resolve, 250));
  } while (Date.now() < deadline);
  return false;
}

export async function switchToMintMeNetwork(): Promise<void> {
  const current = await readMintMeChainId();
  if (isMintMeChain(current)) return;
  if (current == null) throw new Error("Could not read MetaMask's active network. Open MetaMask and try again.");
  let switchError: unknown;
  try {
    await waitForMetaMask(requestMetaMask("wallet_switchEthereumChain", [
      { chainId: MINTME_CHAIN_ID_HEX },
    ]), "MetaMask did not answer the switch request. Open MetaMask and try again.");
  } catch (err) {
    switchError = err;
  }
  if (await waitForMintMe(switchError !== undefined)) return;
  if ((switchError as { code?: number } | undefined)?.code === 4902) throw new MintMeNetworkMissingError();
  if (switchError) throw switchError;
  throw new Error("MetaMask has not switched to MintMe. Check the network in MetaMask and try again.");
}