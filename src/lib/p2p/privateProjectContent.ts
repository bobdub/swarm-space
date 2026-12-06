/**
 * Posts and comments written inside a private project carry
 * `_privateProject: <projectId>`. Content with that stamp never joins the
 * public mesh (content store, inventories, pushes, PostSync, coins or chain
 * records); it is handed only to the project's proven members by
 * `SwarmMeshStandalone.sendPrivateProjectContent`, and it cannot be shared.
 */
export function privateProjectOf(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const value = (data as { _privateProject?: unknown })._privateProject;
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export function isPrivateProjectContent(data: unknown): boolean {
  return privateProjectOf(data) !== null;
}

/**
 * Stamp the files of a private-project post, so the manifest (which holds
 * the file key) is only handed to the project's proven members.
 */
export async function markPrivateProjectManifests(manifestIds: string[], projectId: string): Promise<void> {
  if (manifestIds.length === 0) return;
  const { get, put } = await import('../store');
  for (const id of manifestIds) {
    try {
      const manifest = await get<Record<string, unknown>>('manifests', id);
      if (manifest && manifest._privateProject !== projectId) {
        await put('manifests', { ...manifest, _privateProject: projectId });
      }
    } catch (err) {
      console.warn('[privateProjectContent] failed to mark manifest', id, err);
    }
  }
}
