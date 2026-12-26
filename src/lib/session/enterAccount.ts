import { restoreLocalAccount, type UserMeta } from "@/lib/auth";
import { setFeatureFlag } from "@/config/featureFlags";
import { loadConnectionState, updateConnectionState } from "@/lib/p2p/connectionState";
import { copyOriginalAccount, type AccountChoice } from "./accountRecords";

/** Sign in with an account the person picked, bringing it over from the original storage if it is there. */
export async function enterAccount({ user, original }: AccountChoice): Promise<UserMeta | null> {
  if (original && !(await copyOriginalAccount(user.id))) return null;
  const restored = await restoreLocalAccount(user.id);
  if (!restored) return null;
  // Keep feature flags aligned with the unified connection-state store.
  const isBuilder = loadConnectionState().mode === "builder";
  setFeatureFlag("swarmMeshMode", !isBuilder);
  updateConnectionState({ enabled: true, mode: isBuilder ? "builder" : "swarm" });
  return restored;
}
