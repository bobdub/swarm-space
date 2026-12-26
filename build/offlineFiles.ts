import type { Plugin } from "vite";
import { createHash } from "crypto";
import { readdirSync, readFileSync, writeFileSync } from "fs";
import path from "path";

export const OFFLINE_FILES = "offline-files.json";

/**
 * Lists every file of the finished build with its SHA-256, so the desktop app
 * (`desktop/src/offlineCopy.cjs`) can keep a complete, checked copy of the
 * site for when it can't be reached. Downloads are left out: they are not part
 * of the running app. So are the two pages that frames load, because the host
 * may add its badge to a page, which would fail the check: the desktop app shows
 * sites in a view of its own, and hosting (rules-frame.html) needs a connection.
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
        for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
          if (!entry.isFile()) continue;
          const full = path.join(entry.parentPath, entry.name);
          const name = path.relative(dir, full).split(path.sep).join("/");
          if (name === OFFLINE_FILES || name === "site-frame.html" || name === "rules-frame.html" || name.startsWith("downloads/")) continue;
          files[name] = createHash("sha256").update(readFileSync(full)).digest("hex");
        }
        writeFileSync(path.join(dir, OFFLINE_FILES), JSON.stringify({ ...stamp, files }));
      },
    },
  };
}
