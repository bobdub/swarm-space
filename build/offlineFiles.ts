import type { Plugin } from "vite";
import { createHash } from "crypto";
import { readdirSync, readFileSync, writeFileSync } from "fs";
import path from "path";
import { OFFICIAL_HOSTS } from "../src/lib/blockchain/networkIdentity";

export const OFFLINE_FILES = "offline-files.json";
const FRAMES = new Set(["site-frame.html", "rules-frame.html"]);

/**
 * Lists every file of the finished build with its SHA-256. Swarm Browser runs
 * from such a copy (`desktop/src/offlineCopy.cjs`, `OfflineCopy.java`). Downloads
 * are left out: they are not part of the running app. The two pages that frames
 * load stand apart, under `frames`: apps up to 1.7 (Android 1.3) check `files`
 * against the hosted site, whose badge would fail them. `hosts` tells the apps under
 * which addresses this build runs the official network: elsewhere it would be DEV.
 */
export function offlineFilesPlugin(stamp: { release: number; id: string }): Plugin {
  return {
    name: "swarm-offline-files",
    apply: "build",
    writeBundle: {
      order: "post",
      sequential: true,
      handler({ dir }) {
        if (!dir) return;
        const files: Record<string, string> = {};
        const frames: Record<string, string> = {};
        for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
          if (!entry.isFile()) continue;
          const full = path.join(entry.parentPath, entry.name);
          const name = path.relative(dir, full).split(path.sep).join("/");
          if (name === OFFLINE_FILES || name.startsWith("downloads/")) continue;
          (FRAMES.has(name) ? frames : files)[name] = createHash("sha256").update(readFileSync(full)).digest("hex");
        }
        writeFileSync(path.join(dir, OFFLINE_FILES), JSON.stringify({ ...stamp, hosts: OFFICIAL_HOSTS, files, frames }));
      },
    },
  };
}
