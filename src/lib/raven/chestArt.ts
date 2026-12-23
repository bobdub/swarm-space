/// <reference types="vite/client" />
/**
 * The Raven · pictures of Botty's chest: locked, locked with the key to hand,
 * and open. Stills of the 3D chest in RavenBridge.tsx.
 *
 * Imported, not served from public/raven/, so the library build carries them
 * inside itself and a host app has no extra files to copy.
 */
import keyStill from "./art/chest-key.webp"
import lockedStill from "./art/chest-locked.webp"
import openStill from "./art/chest-open.webp"
import type { SceneArt } from "./scenes"
import { hasBrassKey, type Voyage } from "./voyage"

export const CHEST_ART = {
  locked: { src: lockedStill, alt: "Botty’s old sea chest, shut, with brass corners, a small keyhole and SAFE stencilled on the lid." },
  key: { src: keyStill, alt: "Botty’s old sea chest, shut, with SAFE stencilled on the lid. The brass keyhole is glowing." },
  open: { src: openStill, alt: "Botty’s sea chest standing open. The star book, with a gold star on its cover, lies inside next to a small note." },
} satisfies Record<string, SceneArt>

/** The chest as it stands in this voyage. */
export const chestArt = (v: Voyage): SceneArt => (v.chestOpen ? CHEST_ART.open : hasBrassKey(v) ? CHEST_ART.key : CHEST_ART.locked)
