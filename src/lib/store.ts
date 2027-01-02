import { BOUND_COIN, isCitizenCoin } from "@/lib/agents/citizenship/boundCoin";
import { APP_DB_NAME } from "@/lib/blockchain/network";
// IndexedDB wrapper for local storage

const DB_VERSION = 29;


export interface Chunk {
  ref: string;
  seq: number;
  total: number | null;
  size: number;
  iv: string;
  cipher: string;
  meta: {
    mime?: string;
    originalName?: string;
  };
}

export interface Manifest {
  fileId: string;
  chunks: string[];
  mime?: string;
  size?: number;
  originalName?: string;
  createdAt: string;
  owner?: string;
  fileKey?: string;
  signature?: string;
  signatureAlgorithm?: 'ed25519';
  signerPublicKey?: string;
  signedAt?: string;
}

export interface MetaEntry {
  k: string;
  v: unknown;
}

let dbInstance: IDBDatabase | null = null;
let dbReadyPromise: Promise<IDBDatabase> | null = null;

export async function openDB(): Promise<IDBDatabase> {
  if (dbInstance) return dbInstance;
  if (dbReadyPromise) return dbReadyPromise;

  dbReadyPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(APP_DB_NAME, DB_VERSION);

    req.onerror = () => {
      const error = req.error;
      if (error?.name === 'VersionError') {
        // BUG-14 FIX: On version mismatch (old tab blocking), wait for the
        // blocker to release, then retry automatically instead of nuking data.
        console.warn('[Store] VersionError — another tab holds an older version. Retrying…');
        dbReadyPromise = null;
        // Dispatch a UI event so the app can show a spinner
        window.dispatchEvent(new CustomEvent('db-upgrade-blocked', { detail: { reason: 'version' } }));
        // Retry after a short delay — the other tab's onversionchange handler
        // will close its connection, unblocking us.
        setTimeout(() => {
          openDB().then(resolve, reject);
        }, 1500);
      } else {
        dbReadyPromise = null;
        reject(error);
      }
    };

    req.onblocked = () => {
      console.warn('[Store] Database upgrade blocked — waiting for other tabs to release…');
      window.dispatchEvent(new CustomEvent('db-upgrade-blocked', { detail: { reason: 'blocked' } }));
    };

    req.onupgradeneeded = (e) => {
      const request = e.target as IDBOpenDBRequest;
      const db = request.result;
      const upgradeTx = request.transaction;
      if (!db.objectStoreNames.contains("chunks")) {
        db.createObjectStore("chunks", { keyPath: "ref" });
      }
      if (!db.objectStoreNames.contains("manifests")) {
        db.createObjectStore("manifests", { keyPath: "fileId" });
      }
      if (!db.objectStoreNames.contains("meta")) {
        db.createObjectStore("meta", { keyPath: "k" });
      }
      if (!db.objectStoreNames.contains("personalServerSecrets")) {
        db.createObjectStore("personalServerSecrets", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("personalServerSync")) {
        const syncStore = db.createObjectStore("personalServerSync", { keyPath: "id" });
        syncStore.createIndex("status", "status", { unique: false });
        syncStore.createIndex("nextAttemptAt", "nextAttemptAt", { unique: false });
      }
      if (!db.objectStoreNames.contains("posts")) {
        db.createObjectStore("posts", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("postMetrics")) {
        const metricsStore = db.createObjectStore("postMetrics", { keyPath: "postId" });
        metricsStore.createIndex("viewCount", "viewCount", { unique: false });
        metricsStore.createIndex("viewTotal", "viewTotal", { unique: false });
        metricsStore.createIndex("creditTotal", "creditTotal", { unique: false });
        metricsStore.createIndex("creditCount", "creditCount", { unique: false });
        metricsStore.createIndex("updatedAt", "updatedAt", { unique: false });
      } else if (upgradeTx) {
        const metricsStore = upgradeTx.objectStore("postMetrics");
        if (!metricsStore.indexNames.contains("viewCount")) {
          metricsStore.createIndex("viewCount", "viewCount", { unique: false });
        }
        if (!metricsStore.indexNames.contains("viewTotal")) {
          metricsStore.createIndex("viewTotal", "viewTotal", { unique: false });
        }
        if (!metricsStore.indexNames.contains("creditTotal")) {
          metricsStore.createIndex("creditTotal", "creditTotal", { unique: false });
        }
        if (!metricsStore.indexNames.contains("creditCount")) {
          metricsStore.createIndex("creditCount", "creditCount", { unique: false });
        }
        if (!metricsStore.indexNames.contains("updatedAt")) {
          metricsStore.createIndex("updatedAt", "updatedAt", { unique: false });
        }
      }
      if (!db.objectStoreNames.contains("projects")) {
        db.createObjectStore("projects", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("users")) {
        db.createObjectStore("users", { keyPath: "id" });
      }

      if (!db.objectStoreNames.contains("comments")) {
        const commentStore = db.createObjectStore("comments", { keyPath: "id" });
        commentStore.createIndex("author", "author", { unique: false });
        commentStore.createIndex("createdAt", "createdAt", { unique: false });
        commentStore.createIndex("postId", "postId", { unique: false });
      } else if (upgradeTx) {
        const commentStore = upgradeTx.objectStore("comments");
        if (!commentStore.indexNames.contains("author")) {
          commentStore.createIndex("author", "author", { unique: false });
        }
        if (!commentStore.indexNames.contains("createdAt")) {
          commentStore.createIndex("createdAt", "createdAt", { unique: false });
        }
        if (!commentStore.indexNames.contains("postId")) {
          commentStore.createIndex("postId", "postId", { unique: false });
        }
      }

      if (!db.objectStoreNames.contains("notifications")) {
        const notifStore = db.createObjectStore("notifications", {
          keyPath: "id",
        });
        notifStore.createIndex("userId", "userId", { unique: false });
        notifStore.createIndex("read", "read", { unique: false });
        notifStore.createIndex("createdAt", "createdAt", { unique: false });
      }
      if (!db.objectStoreNames.contains("entanglements")) {
        const entangleStore = db.createObjectStore("entanglements", {
          keyPath: "id",
        });
        entangleStore.createIndex("userId", "userId", { unique: false });
        entangleStore.createIndex("targetUserId", "targetUserId", { unique: false });
        entangleStore.createIndex("userTargetKey", "userTargetKey", { unique: true });
      } else if (upgradeTx) {
        const entangleStore = upgradeTx.objectStore("entanglements");
        if (!entangleStore.indexNames.contains("userId")) {
          entangleStore.createIndex("userId", "userId", { unique: false });
        }
        if (!entangleStore.indexNames.contains("targetUserId")) {
          entangleStore.createIndex("targetUserId", "targetUserId", { unique: false });
        }
        if (!entangleStore.indexNames.contains("userTargetKey")) {
          entangleStore.createIndex("userTargetKey", "userTargetKey", { unique: true });
        }
      }
      if (!db.objectStoreNames.contains("tasks")) {
        const taskStore = db.createObjectStore("tasks", { keyPath: "id" });
        taskStore.createIndex("projectId", "projectId", { unique: false });
        taskStore.createIndex("status", "status", { unique: false });
        taskStore.createIndex("assignees", "assignees", { multiEntry: true });
      }
      if (!db.objectStoreNames.contains("milestones")) {
        const milestoneStore = db.createObjectStore("milestones", { keyPath: "id" });
        milestoneStore.createIndex("projectId", "projectId", { unique: false });
        milestoneStore.createIndex("dueDate", "dueDate", { unique: false });
      }
      if (!db.objectStoreNames.contains("creditTransactions")) {
        const txStore = db.createObjectStore("creditTransactions", { keyPath: "id" });
        txStore.createIndex("fromUserId", "fromUserId", { unique: false });
        txStore.createIndex("toUserId", "toUserId", { unique: false });
        txStore.createIndex("type", "type", { unique: false });
        txStore.createIndex("createdAt", "createdAt", { unique: false });
      }
      if (!db.objectStoreNames.contains("creditBalances")) {
        db.createObjectStore("creditBalances", { keyPath: "userId" });
      }
      if (!db.objectStoreNames.contains("connections")) {
        const connStore = db.createObjectStore("connections", { keyPath: "id" });
        connStore.createIndex("userId", "userId", { unique: false });
        connStore.createIndex("connectedUserId", "connectedUserId", { unique: false });
        connStore.createIndex("status", "status", { unique: false });
        connStore.createIndex("createdAt", "createdAt", { unique: false });
      }
      if (!db.objectStoreNames.contains("replicas")) {
        const replicaStore = db.createObjectStore("replicas", { keyPath: "manifestId" });
        replicaStore.createIndex("storedAt", "storedAt", { unique: false });
        replicaStore.createIndex("redundancyTarget", "redundancyTarget", { unique: false });
      }
      if (!db.objectStoreNames.contains("achievementDefinitions")) {
        const achievementStore = db.createObjectStore("achievementDefinitions", { keyPath: "id" });
        achievementStore.createIndex("slug", "slug", { unique: true });
        achievementStore.createIndex("category", "category", { unique: false });
      } else if (upgradeTx) {
        const achievementStore = upgradeTx.objectStore("achievementDefinitions");
        if (!achievementStore.indexNames.contains("slug")) {
          achievementStore.createIndex("slug", "slug", { unique: true });
        }
        if (!achievementStore.indexNames.contains("category")) {
          achievementStore.createIndex("category", "category", { unique: false });
        }
      }
      if (!db.objectStoreNames.contains("achievementProgress")) {
        const progressStore = db.createObjectStore("achievementProgress", { keyPath: "id" });
        progressStore.createIndex("userId", "userId", { unique: false });
        progressStore.createIndex("achievementId", "achievementId", { unique: false });
        progressStore.createIndex("unlocked", "unlocked", { unique: false });
        progressStore.createIndex("userAchievement", "userAchievementKey", { unique: true });
      } else if (upgradeTx) {
        const progressStore = upgradeTx.objectStore("achievementProgress");
        if (!progressStore.indexNames.contains("userId")) {
          progressStore.createIndex("userId", "userId", { unique: false });
        }
        if (!progressStore.indexNames.contains("achievementId")) {
          progressStore.createIndex("achievementId", "achievementId", { unique: false });
        }
        if (!progressStore.indexNames.contains("unlocked")) {
          progressStore.createIndex("unlocked", "unlocked", { unique: false });
        }
        if (!progressStore.indexNames.contains("userAchievement")) {
          progressStore.createIndex("userAchievement", "userAchievementKey", { unique: true });
        }
      }
      if (!db.objectStoreNames.contains("qcmSamples")) {
        const qcmStore = db.createObjectStore("qcmSamples", { keyPath: "id" });
        qcmStore.createIndex("userId", "userId", { unique: false });
        qcmStore.createIndex("series", "series", { unique: false });
        qcmStore.createIndex("recordedAt", "recordedAt", { unique: false });
        qcmStore.createIndex("userSeries", "userSeriesKey", { unique: false });
      } else if (upgradeTx) {
        const qcmStore = upgradeTx.objectStore("qcmSamples");
        if (!qcmStore.indexNames.contains("userId")) {
          qcmStore.createIndex("userId", "userId", { unique: false });
        }
        if (!qcmStore.indexNames.contains("series")) {
          qcmStore.createIndex("series", "series", { unique: false });
        }
        if (!qcmStore.indexNames.contains("recordedAt")) {
          qcmStore.createIndex("recordedAt", "recordedAt", { unique: false });
        }
        if (!qcmStore.indexNames.contains("userSeries")) {
          qcmStore.createIndex("userSeries", "userSeriesKey", { unique: false });
        }
      }
      if (!db.objectStoreNames.contains("nodeMetricAggregates")) {
        const metricsStore = db.createObjectStore("nodeMetricAggregates", { keyPath: "id" });
        metricsStore.createIndex("userId", "userId", { unique: false });
        metricsStore.createIndex("metric", "metric", { unique: false });
        metricsStore.createIndex("bucket", "bucket", { unique: false });
        metricsStore.createIndex("userMetric", ["userId", "metric"], { unique: false });
        metricsStore.createIndex("userMetricBucket", ["userId", "metric", "bucket"], { unique: true });
      } else if (upgradeTx) {
        const metricsStore = upgradeTx.objectStore("nodeMetricAggregates");
        if (!metricsStore.indexNames.contains("userId")) {
          metricsStore.createIndex("userId", "userId", { unique: false });
        }
        if (!metricsStore.indexNames.contains("metric")) {
          metricsStore.createIndex("metric", "metric", { unique: false });
        }
        if (!metricsStore.indexNames.contains("bucket")) {
          metricsStore.createIndex("bucket", "bucket", { unique: false });
        }
        if (!metricsStore.indexNames.contains("userMetric")) {
          metricsStore.createIndex("userMetric", ["userId", "metric"], { unique: false });
        }
        if (!metricsStore.indexNames.contains("userMetricBucket")) {
          metricsStore.createIndex("userMetricBucket", ["userId", "metric", "bucket"], { unique: true });
        }
      }
      if (!db.objectStoreNames.contains("verificationStates")) {
        db.createObjectStore("verificationStates", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("verificationProofs")) {
        const proofStore = db.createObjectStore("verificationProofs", { keyPath: "userId" });
        proofStore.createIndex("timestamp", "timestamp", { unique: false });
      }
      
      // Blockchain stores
      if (!db.objectStoreNames.contains("blockchain")) {
        db.createObjectStore("blockchain", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("tokenBalances")) {
        db.createObjectStore("tokenBalances", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("nfts")) {
        const nftStore = db.createObjectStore("nfts", { keyPath: "id" });
        nftStore.createIndex("minter", "minter", { unique: false });
        nftStore.createIndex("achievementId", "achievementId", { unique: false });
        nftStore.createIndex("badgeId", "badgeId", { unique: false });
      }
      if (!db.objectStoreNames.contains("bridges")) {
        const bridgeStore = db.createObjectStore("bridges", { keyPath: "id" });
        bridgeStore.createIndex("sourceChain", "sourceChain", { unique: false });
        bridgeStore.createIndex("targetChain", "targetChain", { unique: false });
        bridgeStore.createIndex("status", "status", { unique: false });
      }
      if (!db.objectStoreNames.contains("miningSessions")) {
        const miningStore = db.createObjectStore("miningSessions", { keyPath: "id" });
        miningStore.createIndex("userId", "userId", { unique: false });
        miningStore.createIndex("status", "status", { unique: false });
      }
      
      // Profile tokens
      if (!db.objectStoreNames.contains("profileTokens")) {
        db.createObjectStore("profileTokens", { keyPath: "id" });
      }
      
      // Profile token holdings
      if (!db.objectStoreNames.contains("profileTokenHoldings")) {
        db.createObjectStore("profileTokenHoldings", { keyPath: "id" });
      }

      // Token unlock states
      if (!db.objectStoreNames.contains("tokenUnlockStates")) {
        db.createObjectStore("tokenUnlockStates", { keyPath: "tokenId" });
      }

      // Reward pool for credit wrapping
      if (!db.objectStoreNames.contains("rewardPool")) {
        db.createObjectStore("rewardPool", { keyPath: "id" });
      }

      // Credit wrap requests
      if (!db.objectStoreNames.contains("wrapRequests")) {
        const wrapStore = db.createObjectStore("wrapRequests", { keyPath: "id" });
        wrapStore.createIndex("userId", "userId", { unique: false });
        wrapStore.createIndex("status", "status", { unique: false });
        wrapStore.createIndex("createdAt", "createdAt", { unique: false });
      }

      // Deployed coins (user-created sub-chains)
      if (!db.objectStoreNames.contains("deployedCoins")) {
        const coinStore = db.createObjectStore("deployedCoins", { keyPath: "id" });
        coinStore.createIndex("deployerUserId", "deployerUserId", { unique: false });
        coinStore.createIndex("ticker", "ticker", { unique: false });
        coinStore.createIndex("status", "status", { unique: false });
      }

      // SWARM coins (mined-only, used for Literal Wrap)
      if (!db.objectStoreNames.contains("swarmCoins")) {
        const swarmCoinStore = db.createObjectStore("swarmCoins", { keyPath: "coinId" });
        swarmCoinStore.createIndex("ownerId", "ownerId", { unique: false });
        swarmCoinStore.createIndex("status", "status", { unique: false });
        swarmCoinStore.createIndex("weight", "weight", { unique: false });
      }

      // Walled posts (encrypted paywall locks)
      if (!db.objectStoreNames.contains("walledPosts")) {
        const walledStore = db.createObjectStore("walledPosts", { keyPath: "postId" });
        walledStore.createIndex("creatorId", "creatorId", { unique: false });
        walledStore.createIndex("coinId", "coinId", { unique: false });
      }

      // Creator Vaults (Profile User Markets)
      if (!db.objectStoreNames.contains("creatorVaults")) {
        const vaultStore = db.createObjectStore("creatorVaults", { keyPath: "tokenId" });
        vaultStore.createIndex("creatorUserId", "creatorUserId", { unique: false });
      }

      // Coin Market — peer-to-peer sale listings for mined SWARM coins
      if (!db.objectStoreNames.contains("coinListings")) {
        const listingStore = db.createObjectStore("coinListings", { keyPath: "listingId" });
        listingStore.createIndex("sellerId", "sellerId", { unique: false });
        listingStore.createIndex("status", "status", { unique: false });
        listingStore.createIndex("askCurrency", "askCurrency", { unique: false });
      }

      // Participant Listings — user↔user Creator Token trades
      if (!db.objectStoreNames.contains("participantListings")) {
        const pStore = db.createObjectStore("participantListings", { keyPath: "listingId" });
        pStore.createIndex("tokenId", "tokenId", { unique: false });
        pStore.createIndex("userId", "userId", { unique: false });
        pStore.createIndex("status", "status", { unique: false });
      }

      // Sync Vaults — per-peer local media cache backed by sealed SWARM coins.
      // Non-destructive addition; existing stores untouched.
      if (!db.objectStoreNames.contains("syncVaults")) {
        const vStore = db.createObjectStore("syncVaults", { keyPath: "peerId" });
        vStore.createIndex("updatedAt", "updatedAt", { unique: false });
      }

      // Content lifecycle (src/lib/p2p/contentLifecycle.ts): signed deletion
      // tombstones, per-author last-seen for the 15-day fadeout, and this
      // device's favorites. Non-destructive addition.
      if (!db.objectStoreNames.contains("contentTombstones")) {
        db.createObjectStore("contentTombstones", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("authorPresence")) {
        db.createObjectStore("authorPresence", { keyPath: "authorId" });
      }
      if (!db.objectStoreNames.contains("postFavorites")) {
        db.createObjectStore("postFavorites", { keyPath: "postId" });
      }

      // Direct messages (src/lib/chat/directMessages.ts): end-to-end
      // encrypted peer conversations, stored decrypted on this device so
      // history loads instantly. Non-destructive addition.
      if (!db.objectStoreNames.contains("direct_messages")) {
        const dmStore = db.createObjectStore("direct_messages", { keyPath: "id" });
        dmStore.createIndex("conversationId", "conversationId", { unique: false });
        dmStore.createIndex("peerId", "peerId", { unique: false });
      }
    };
    
    req.onsuccess = () => {
      dbInstance = req.result;

      // When a NEWER tab opens and requests an upgrade, cooperate by closing
      // our connection so the upgrade isn't blocked indefinitely.
      req.result.onversionchange = () => {
        console.warn('[Store] Another tab needs a DB upgrade — releasing connection…');
        req.result.close();
        dbInstance = null;
        dbReadyPromise = null;
        window.dispatchEvent(new CustomEvent('db-upgrade-blocked', { detail: { reason: 'versionchange' } }));
        // Re-open after a short delay so this tab recovers automatically
        setTimeout(() => { void openDB(); }, 2000);
      };

      // Clear the blocked overlay if it was shown
      window.dispatchEvent(new CustomEvent('db-upgrade-resolved'));
      resolve(req.result);
    };
  });

  return dbReadyPromise;
}

/**
 * An entity's founding coin never changes once it is written, whichever code
 * asks: this is the last guard under every path that spends or engraves coins.
 */
function unlessBound(store: IDBObjectStore, coinId: string, next: unknown, work: () => void, refuse: (error: Error) => void): void {
  const held = store.get(coinId);
  held.onsuccess = () => {
    if (!isCitizenCoin(held.result) || JSON.stringify(held.result) === JSON.stringify(next)) { work(); return; }
    refuse(new Error(BOUND_COIN));
  };
}

export async function put<T>(storeName: string, val: T): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    const store = tx.objectStore(storeName);
    if (storeName === "swarmCoins") unlessBound(store, (val as { coinId: string }).coinId, val, () => store.put(val), reject);
    else store.put(val);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function get<T>(storeName: string, key: string): Promise<T | undefined> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readonly");
    const req = tx.objectStore(storeName).get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function getAll<T>(storeName: string): Promise<T[]> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readonly");
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function getAllByIndex<T>(
  storeName: string,
  indexName: string,
  query: IDBValidKey | IDBKeyRange
): Promise<T[]> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readonly");
    const store = tx.objectStore(storeName);
    const index = store.index(indexName);
    const req = index.getAll(query);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function remove(storeName: string, key: string): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    const store = tx.objectStore(storeName);
    if (storeName === "swarmCoins") unlessBound(store, key, undefined, () => store.delete(key), reject);
    else store.delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// Get chunk data by reference
export async function getChunk(ref: string): Promise<Uint8Array | null> {
  const chunk = await get<Chunk>("chunks", ref);
  if (!chunk) return null;
  
  // Decode base64 cipher text to Uint8Array
  const binary = atob(chunk.cipher);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}
