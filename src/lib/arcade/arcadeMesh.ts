/** The arcade over the app's mesh, on direct links only. */
import { hostedMesh } from '@/lib/hosted/hostedMesh';
import { attachArcadeHost } from './arcadeHost';
import type { ArcadeMesh } from './arcadeWire';

export { dialHost } from '@/lib/hosted/hostedMesh';
export const arcadeMesh = (): ArcadeMesh => hostedMesh();
/** Returns how to let go. */
export const attachArcadeToMesh = (): (() => void) => attachArcadeHost(arcadeMesh());
