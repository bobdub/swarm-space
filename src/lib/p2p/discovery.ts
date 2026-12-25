/**
 * Peer Discovery
 * Discovers peers and manages available content inventory
 */

import { openDB, Manifest, get, getAll } from '../store';
import { getProviderForStore } from '../storage/providers';
import type { User } from '@/types';
import type { ReplicaRecord } from './replication';

type PeerHealthStatus = 'healthy' | 'degraded' | 'stale' | 'unknown';

export interface DiscoveredPeer {
  peerId: string;
  userId: string;
  availableContent: Set<string>; // manifest hashes
  discoveredAt: Date;
  lastSeen: Date;
  profile?: PeerProfile;
  replicaCount?: number;
  replicaManifests?: string[];
  healthStatus: PeerHealthStatus;
  avgRtt?: number;
}

export interface PeerProfile {
  username?: string;
  displayName?: string;
  avatarRef?: string;
}

interface CachedPeerProfile extends PeerProfile {
  fetchedAt: number;
}

export interface PeerHealthSnapshot {
  status?: PeerHealthStatus;
  avgRtt?: number;
  updatedAt?: number;
}

export interface PeerRegistrationOptions {
  replicaCount?: number;
  replicaManifests?: string[];
  health?: PeerHealthSnapshot;
}

export interface ContentInventory {
  manifestHash: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  availablePeers: string[];
}

const XOR_KEY_LENGTH = 32;

const HEALTH_PRIORITY: Record<PeerHealthStatus, number> = {
  healthy: 0,
  degraded: 1,
  stale: 2,
  unknown: 3
};

const textEncoder = new TextEncoder();

function toKeyBytes(value: string): Uint8Array {
  const encoded = textEncoder.encode(value);
  if (encoded.length >= XOR_KEY_LENGTH) {
    return encoded.slice(0, XOR_KEY_LENGTH);
  }
  const padded = new Uint8Array(XOR_KEY_LENGTH);
  padded.set(encoded);
  return padded;
}

export function xorDistance(a: string, b: string): bigint {
  const aBytes = toKeyBytes(a);
  const bBytes = toKeyBytes(b);
  let distance = 0n;
  for (let i = 0; i < XOR_KEY_LENGTH; i++) {
    distance = (distance << 8n) | BigInt(aBytes[i] ^ bBytes[i]);
  }
  return distance;
}

export class PeerDiscovery {
  private discoveredPeers: Map<string, DiscoveredPeer> = new Map();
  private contentInventory: Map<string, ContentInventory> = new Map();
  private localContent: Set<string> = new Set();
  private localPrimaryContent: Set<string> = new Set();
  private localReplicaContent: Set<string> = new Set();
  private localReplicaMetadata: Map<string, ReplicaRecord> = new Map();
  private profileCache: Map<string, CachedPeerProfile> = new Map();
  private profileRequests: Map<string, Promise<CachedPeerProfile | undefined>> = new Map();
  private peerHealth: Map<string, PeerHealthSnapshot> = new Map();
  private readonly profileTtlMs = 5 * 60 * 1000;

  constructor(private localPeerId: string, private localUserId: string) {}

  /**
   * Register a newly discovered peer
   * @returns true if this peer was newly discovered
   */
  registerPeer(
    peerId: string,
    userId: string,
    availableContent: string[],
    options: PeerRegistrationOptions = {}
  ): boolean {
    console.log(`[Discovery] Registering peer ${peerId} with ${availableContent.length} items`);

    const existing = this.discoveredPeers.get(peerId);
    const isNewPeer = !existing;

    const cachedProfile = userId ? this.getCachedProfileSnapshot(userId) : undefined;
    const replicaCount = options.replicaCount ?? options.replicaManifests?.length;
    const health = options.health ?? this.peerHealth.get(peerId) ?? {
      status: existing?.healthStatus ?? 'unknown',
      avgRtt: existing?.avgRtt,
      updatedAt: Date.now()
    };

    if (existing) {
      existing.availableContent = new Set(availableContent);
      existing.lastSeen = new Date();
      existing.profile = cachedProfile ?? existing.profile;
      existing.replicaCount = replicaCount ?? existing.replicaCount;
      existing.replicaManifests = options.replicaManifests ?? existing.replicaManifests;
      existing.healthStatus = health.status ?? 'unknown';
      existing.avgRtt = health.avgRtt;
    } else {
      this.discoveredPeers.set(peerId, {
        peerId,
        userId,
        availableContent: new Set(availableContent),
        discoveredAt: new Date(),
        lastSeen: new Date(),
        profile: cachedProfile,
        replicaCount: replicaCount,
        replicaManifests: options.replicaManifests,
        healthStatus: health.status ?? 'unknown',
        avgRtt: health.avgRtt
      });
    }

    if (health) {
      this.peerHealth.set(peerId, { ...health, status: health.status ?? 'unknown', updatedAt: Date.now() });
    }

    // Update content inventory
    this.updateInventory(peerId, availableContent);

    if (userId) {
      void this.populatePeerProfile(userId, peerId);
    }

    return isNewPeer;
  }

  /**
   * Update peer's last seen timestamp
   */
  updatePeerSeen(peerId: string): void {
    const peer = this.discoveredPeers.get(peerId);
    if (peer) {
      peer.lastSeen = new Date();
      const health = this.peerHealth.get(peerId);
      if (health) {
        health.updatedAt = Date.now();
        peer.healthStatus = health.status ?? 'unknown';
        peer.avgRtt = health.avgRtt;
      }
      if (peer.userId) {
        void this.populatePeerProfile(peer.userId, peerId);
      }
    }
  }

  /**
   * Remove a peer
   */
  removePeer(peerId: string): string[] {
    console.log(`[Discovery] Removing peer ${peerId}`);

    const peer = this.discoveredPeers.get(peerId);
    const removedContent: string[] = [];
    if (peer) {
      // Remove from content inventory
      for (const manifestHash of peer.availableContent) {
        const inventory = this.contentInventory.get(manifestHash);
        if (inventory) {
          inventory.availablePeers = inventory.availablePeers.filter(p => p !== peerId);
          if (inventory.availablePeers.length === 0) {
            this.contentInventory.delete(manifestHash);
          }
        }
        removedContent.push(manifestHash);
      }
    }

    this.discoveredPeers.delete(peerId);
    this.peerHealth.delete(peerId);
    return removedContent;
  }

  /**
   * Get all discovered peers
   */
  getAllPeers(): DiscoveredPeer[] {
    for (const peer of this.discoveredPeers.values()) {
      if (peer.userId) {
        void this.populatePeerProfile(peer.userId, peer.peerId);
      }
    }
    return Array.from(this.discoveredPeers.values());
  }

  /**
   * Get a discovered peer by peer ID
   */
  getPeer(peerId: string): DiscoveredPeer | undefined {
    const peer = this.discoveredPeers.get(peerId);
    if (peer?.userId) {
      void this.populatePeerProfile(peer.userId, peer.peerId);
    }
    return peer;
  }

  /**
   * Get peers that have specific content
   */
  getPeersWithContent(manifestHash: string): string[] {
    const inventory = this.contentInventory.get(manifestHash);
    return inventory ? inventory.availablePeers : [];
  }

  /**
   * Get best peer for content (lowest load, closest, etc.)
   */
  getBestPeerForContent(manifestHash: string): string | null {
    const peers = this.getPeersWithContent(manifestHash);
    if (peers.length === 0) return null;

    const ranked = peers
      .map(peerId => {
        const peer = this.discoveredPeers.get(peerId);
        const health = peer?.healthStatus ?? 'unknown';
        const distance = xorDistance(peerId, manifestHash);
        const avgRtt = peer?.avgRtt ?? Number.POSITIVE_INFINITY;
        const lastSeen = peer?.lastSeen?.getTime() ?? 0;
        return {
          peerId,
          healthScore: HEALTH_PRIORITY[health] ?? HEALTH_PRIORITY.unknown,
          distance,
          avgRtt,
          lastSeen
        };
      })
      .sort((a, b) => {
        if (a.healthScore !== b.healthScore) {
          return a.healthScore - b.healthScore;
        }
        if (a.distance !== b.distance) {
          return a.distance < b.distance ? -1 : 1;
        }
        if (a.avgRtt !== b.avgRtt) {
          return a.avgRtt - b.avgRtt;
        }
        return b.lastSeen - a.lastSeen;
      });

    return ranked.length > 0 ? ranked[0].peerId : null;
  }

  /**
   * Check if content is available on network
   */
  isContentAvailable(manifestHash: string): boolean {
    return this.contentInventory.has(manifestHash) && 
           this.getPeersWithContent(manifestHash).length > 0;
  }

  /**
   * Get content inventory
   */
  getInventory(): ContentInventory[] {
    return Array.from(this.contentInventory.values());
  }

  /**
   * Scan local storage and build content list
   */
  async scanLocalContent(): Promise<string[]> {
    console.log('[Discovery] 🔍 ========== STARTING CONTENT SCAN ==========');
    console.log('[Discovery] Peer ID:', this.localPeerId);
    console.log('[Discovery] User ID:', this.localUserId);
    
    try {
      console.log('[Discovery] 🗄️ Opening IndexedDB...');
      const db = await openDB();
      console.log('[Discovery] ✅ IndexedDB opened successfully');
      console.log('[Discovery] 📋 Available stores:', Array.from(db.objectStoreNames));
      
      const contentIds: string[] = [];
      
      // Scan manifests (files)
      console.log('[Discovery] 📁 === SCANNING FILE MANIFESTS ===');
      const manifestTx = db.transaction('manifests', 'readonly');
      const manifestStore = manifestTx.objectStore('manifests');
      
      const manifestPromise = new Promise<string[]>((resolve, reject) => {
        const req = manifestStore.getAll();
        req.onsuccess = () => {
          type StoredManifest = Manifest & { hash?: string };
          const manifests = req.result as StoredManifest[];
          console.log(`[Discovery] ✅ Found ${manifests.length} file manifests`);
          
          if (manifests.length > 0) {
            console.log('[Discovery] 📄 Sample manifest:', manifests[0]);
          }
          
          const hashes = manifests.map((manifest) => {
            const hash = manifest.hash ?? manifest.fileId;
            console.log(`[Discovery]   - File ID: ${hash}`);
            return hash;
          });
          
          console.log(`[Discovery] 📊 Total manifest hashes: ${hashes.length}`);
          resolve(hashes);
        };
        req.onerror = () => {
          console.error('[Discovery] ❌ Error reading manifests:', req.error);
          reject(req.error);
        };
      });
      
      // Scan posts (all posts, not just by user - they're all locally stored content)
      console.log('[Discovery] 📝 === SCANNING POSTS ===');
      const postTx = db.transaction('posts', 'readonly');
      const postStore = postTx.objectStore('posts');
      
      const postPromise = new Promise<string[]>((resolve, reject) => {
        const req = postStore.getAll();
        req.onsuccess = () => {
          const posts = req.result as Array<{ id: string; author: string; content?: string }>;
          console.log(`[Discovery] ✅ Found ${posts.length} posts in DB`);
          
          if (posts.length > 0) {
            console.log('[Discovery] 📄 Sample post:', {
              id: posts[0].id,
              author: posts[0].author,
              contentPreview: posts[0].content?.substring(0, 50)
            });
          }
          
          // Count ALL posts - they're all stored locally and can be shared
          const postIds = posts.map(p => {
            console.log(`[Discovery]   - Post by ${p.author}: ${p.id}`);
            return p.id;
          });
          
          console.log(`[Discovery] 📊 Total post IDs: ${postIds.length}`);
          resolve(postIds);
        };
        req.onerror = () => {
          console.error('[Discovery] ❌ Error reading posts:', req.error);
          reject(req.error);
        };
      });
      
      console.log('[Discovery] ⏳ Waiting for scan promises...');
      const [manifestHashes, postIds] = await Promise.all([manifestPromise, postPromise]);
      
      contentIds.push(...manifestHashes, ...postIds);
      
      console.log('[Discovery] 📦 === SCAN RESULTS ===');
      console.log(`[Discovery]   Files: ${manifestHashes.length}`);
      console.log(`[Discovery]   Posts: ${postIds.length}`);
      console.log(`[Discovery]   TOTAL: ${contentIds.length}`);
      
      this.localPrimaryContent = new Set(contentIds);
      this.localReplicaContent.clear();
      this.localReplicaMetadata.clear();

      try {
        const replicas = await getProviderForStore('replicas').getAll<ReplicaRecord>('replicas');
        for (const replica of replicas) {
          this.localReplicaMetadata.set(replica.manifestId, replica);
          this.localReplicaContent.add(replica.manifestId);
        }
      } catch (error) {
        console.warn('[Discovery] ⚠️ Failed to load replica metadata during scan', error);
      }

      this.rebuildLocalContent();

      console.log('[Discovery] 🎯 Local content Set initialized');
      console.log('[Discovery] 🎯 Set size:', this.localContent.size);
      console.log('[Discovery] 🎯 Array length:', contentIds.length);
      console.log('[Discovery] ✅ ========== SCAN COMPLETE ==========');
      
      // Verification
      if (contentIds.length !== this.localPrimaryContent.size) {
        console.warn('[Discovery] ⚠️ WARNING: Duplicate content IDs detected!');
        console.warn(`[Discovery] Array: ${contentIds.length}, Set: ${this.localPrimaryContent.size}`);
      }

      return contentIds;
    } catch (error) {
      console.error('[Discovery] ❌ ========== SCAN FAILED ==========');
      console.error('[Discovery] Error:', error);
      console.error('[Discovery] Stack:', error instanceof Error ? error.stack : 'No stack trace');
      return [];
    }
  }

  /**
   * Get local content list
   */
  getLocalContent(): string[] {
    return Array.from(this.localContent);
  }

  /**
   * Update local content (when new files are added)
   */
  addLocalContent(manifestHash: string): void {
    this.localPrimaryContent.add(manifestHash);
    this.rebuildLocalContent();
  }

  addLocalReplica(record: ReplicaRecord): void {
    this.localReplicaMetadata.set(record.manifestId, record);
    this.localReplicaContent.add(record.manifestId);
    this.rebuildLocalContent();
  }

  removeLocalReplica(manifestHash: string): void {
    this.localReplicaMetadata.delete(manifestHash);
    this.localReplicaContent.delete(manifestHash);
    this.rebuildLocalContent();
  }

  applyReplicaRecords(records: ReplicaRecord[]): void {
    for (const record of records) {
      this.localReplicaMetadata.set(record.manifestId, record);
      this.localReplicaContent.add(record.manifestId);
    }
    if (records.length > 0) {
      this.rebuildLocalContent();
    }
  }

  hasLocalContent(manifestHash: string): boolean {
    return this.localContent.has(manifestHash);
  }

  getReplicaRecords(): ReplicaRecord[] {
    return Array.from(this.localReplicaMetadata.values());
  }

  getReplicaAdvertisement(limit = 16): { count: number; manifests: string[] } {
    const manifests = Array.from(this.localReplicaContent);
    return {
      count: manifests.length,
      manifests: manifests.slice(0, limit)
    };
  }

  updatePeerHealth(peerId: string, snapshot: PeerHealthSnapshot): void {
    const normalized: PeerHealthSnapshot = {
      status: snapshot.status ?? 'unknown',
      avgRtt: snapshot.avgRtt,
      updatedAt: snapshot.updatedAt ?? Date.now()
    };
    this.peerHealth.set(peerId, normalized);
    const peer = this.discoveredPeers.get(peerId);
    if (peer) {
      peer.healthStatus = normalized.status ?? 'unknown';
      peer.avgRtt = normalized.avgRtt;
    }
  }

  /**
   * Cleanup stale peers
   */
  cleanup(maxAge: number = 300000): void {
    const now = Date.now();
    const stalePeers: string[] = [];

    for (const [peerId, peer] of this.discoveredPeers.entries()) {
      if (now - peer.lastSeen.getTime() > maxAge) {
        stalePeers.push(peerId);
      }
    }

    stalePeers.forEach(peerId => this.removePeer(peerId));

    if (stalePeers.length > 0) {
      console.log(`[Discovery] Cleaned up ${stalePeers.length} stale peers`);
    }
  }

  /**
   * Get discovery statistics
   */
  getStats() {
    return {
      totalPeers: this.discoveredPeers.size,
      totalContent: this.contentInventory.size,
      localContent: this.localContent.size,
      replicas: this.localReplicaContent.size
    };
  }

  // Private methods

  private updateInventory(peerId: string, manifestHashes: string[]): void {
    for (const hash of manifestHashes) {
      let inventory = this.contentInventory.get(hash);

      if (!inventory) {
        inventory = {
          manifestHash: hash,
          fileName: 'Unknown',
          fileSize: 0,
          mimeType: 'application/octet-stream',
          availablePeers: []
        };
        this.contentInventory.set(hash, inventory);
      }

      if (!inventory.availablePeers.includes(peerId)) {
        inventory.availablePeers.push(peerId);
      }
    }
  }

  private rebuildLocalContent(): void {
    this.localContent = new Set([
      ...this.localPrimaryContent,
      ...this.localReplicaContent
    ]);
  }

  private getCachedProfileSnapshot(userId: string): PeerProfile | undefined {
    const cached = this.profileCache.get(userId);
    if (!cached) {
      return undefined;
    }
    const { fetchedAt: _ignored, ...profile } = cached;
    const hasData = Boolean(profile.username || profile.displayName || profile.avatarRef);
    return hasData ? profile : undefined;
  }

  private async populatePeerProfile(userId: string, peerId: string): Promise<void> {
    const now = Date.now();
    const cached = this.profileCache.get(userId);

    if (cached && now - cached.fetchedAt < this.profileTtlMs) {
      this.applyProfileToPeer(peerId, cached);
      return;
    }

    const existingRequest = this.profileRequests.get(userId);
    if (existingRequest) {
      const profile = await existingRequest;
      if (profile) {
        this.applyProfileToPeer(peerId, profile);
      }
      return;
    }

    const request = this.loadPeerProfile(userId)
      .then((profile) => {
        if (profile) {
          this.profileCache.set(userId, profile);
          this.applyProfileToPeer(peerId, profile);
        }
        return profile;
      })
      .catch((error) => {
        console.warn(`[Discovery] Failed to resolve profile for ${userId}:`, error);
        const placeholder: CachedPeerProfile = { fetchedAt: Date.now() };
        this.profileCache.set(userId, placeholder);
        this.applyProfileToPeer(peerId, placeholder);
        return placeholder;
      })
      .finally(() => {
        this.profileRequests.delete(userId);
      });

    this.profileRequests.set(userId, request);
    await request;
  }

  private async loadPeerProfile(userId: string): Promise<CachedPeerProfile | undefined> {
    try {
      const record = await get<User>('users', userId);
      const fetchedAt = Date.now();
      if (!record) {
        return { fetchedAt };
      }
      return {
        fetchedAt,
        username: record.username || undefined,
        displayName: record.displayName || record.username || undefined,
        avatarRef: record.profile?.avatarRef || undefined,
      };
    } catch (error) {
      console.warn('[Discovery] Unable to load peer profile:', error);
      return { fetchedAt: Date.now() };
    }
  }

  private applyProfileToPeer(peerId: string, cached: CachedPeerProfile | undefined): void {
    if (!cached) {
      return;
    }
    const peer = this.discoveredPeers.get(peerId);
    if (!peer) {
      return;
    }
    const { fetchedAt: _ignored, ...profile } = cached;
    const hasData = Boolean(profile.username || profile.displayName || profile.avatarRef);
    peer.profile = hasData ? profile : undefined;
  }
}
