import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";
import { nodePolyfills } from 'vite-plugin-node-polyfills';
import { execSync } from "child_process";
import { readFileSync } from "fs";
import type { Plugin } from "vite";
import { resolveNetwork } from "./src/lib/blockchain/networkIdentity";
import { contentSecurityPolicyPlugin } from "./build/contentSecurityPolicy";
import { offlineFilesPlugin } from "./build/offlineFiles";

// Release stamp: peers swap { release, id } over the mesh and compare the
// release counter to learn that a newer version exists
// (src/lib/p2p/appVersion.ts). version.json carries the same stamp so a tab
// can ask its own host what is live. No build time is published.
function resolveBuildId(release: number): string {
  const fromEnv = process.env.VITE_BUILD_ID?.trim();
  if (fromEnv) return fromEnv.slice(0, 64);
  try {
    return execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim() || `r${release}`;
  } catch {
    return `r${release}`;
  }
}
// Human-facing release counter (release.json, bumped on every push to main).
function readRelease(): number {
  try {
    const r = JSON.parse(readFileSync(path.resolve(__dirname, "release.json"), "utf8")).release;
    return Number.isSafeInteger(r) && r >= 0 ? r : 0;
  } catch {
    return 0;
  }
}
const APP_RELEASE = readRelease();

const APP_BUILD = { release: APP_RELEASE, id: resolveBuildId(APP_RELEASE) };

/** Stop a build whose chain settings are unusable, instead of shipping a page that can't start. */
function chainSettingsPlugin(): Plugin {
  return {
    name: "swarm-chain-settings",
    config(_config, { mode }) {
      const network = resolveNetwork(loadEnv(mode, __dirname, "VITE_"));
      console.log(`[chain] ${network.name} (${network.chainId}); official addresses always run SWARM`);
    },
  };
}

function buildStampPlugin(): Plugin {
  return {
    name: "swarm-build-stamp",
    apply: "build",
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "version.json", source: JSON.stringify(APP_BUILD) });
    },
  };
}

/** The page for SwarmOS's node (os/node) starts at src/swarmos.ts. Everywhere else nothing changes. */
function swarmosPagePlugin(): Plugin {
  return {
    name: "swarm-swarmos-page",
    transformIndexHtml: {
      order: "pre",
      handler: (html) => {
        if (!html.includes("/src/main.tsx")) throw new Error("index.html starts somewhere else now");
        return html.replace("/src/main.tsx", "/src/swarmos.ts");
      },
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  server: {
    host: "::",
    port: 8080,
  },
  define: {
    __APP_BUILD__: JSON.stringify(APP_BUILD),
    __APP_RELEASE__: JSON.stringify(APP_RELEASE),
  },
  plugins: [
    react(),
    chainSettingsPlugin(),
    buildStampPlugin(),
    contentSecurityPolicyPlugin(),
    offlineFilesPlugin(APP_BUILD),
    mode === "development" && componentTagger(),
    mode === "swarmos" && swarmosPagePlugin(),
    nodePolyfills({
      // Enable polyfills for specific modules
      include: ['events', 'path', 'crypto', 'stream', 'buffer'],
      globals: {
        Buffer: true,
        global: true,
        process: true,
      },
    })
  ].filter(Boolean),
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      // Stub out problematic Node.js modules
      'bittorrent-dht': path.resolve(__dirname, './src/lib/p2p/transports/stubs/dht-stub.ts'),
      'torrent-discovery': path.resolve(__dirname, './src/lib/p2p/transports/stubs/discovery-stub.ts'),
      'webtorrent': path.resolve(__dirname, './src/lib/p2p/transports/stubs/webtorrent-stub.ts'),
    },
  },
  optimizeDeps: {
    esbuildOptions: {
      define: {
        global: 'globalThis',
      },
    },
    exclude: ['webtorrent'],
  },
  build: {
    rollupOptions: {
      external: ['webtorrent', 'bittorrent-dht', 'torrent-discovery'],
    },
  },
}));
