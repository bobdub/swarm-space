// Bundles SWARM's engine for SwarmOS's node: node build.mjs [--test] → dist/main.mjs, and its parts beside it.
// It needs the packages of the site (the folder above all this) and its own (npm ci in this folder).
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.join(here, '../..')
const { build } = createRequire(path.join(root, 'package.json'))('esbuild')
const isTest = process.argv.includes('--test')
const out = path.join(here, isTest ? 'dist-test' : 'dist')
fs.rmSync(out, { recursive: true, force: true })

const result = await build({
  absWorkingDir: here,
  entryPoints: ['src/main.ts', ...(isTest ? ['test/peer.ts', 'test/door.test.ts', 'test/local.test.ts', 'test/mesh.test.ts', 'test/pace.test.ts', 'test/window.ts', 'test/mover.ts'] : [])],
  entryNames: '[name]',
  outdir: out,
  outExtension: { '.js': '.mjs' },
  bundle: true,
  splitting: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  mainFields: ['module', 'main'],
  conditions: ['browser', 'import'],
  nodePaths: [path.join(root, 'node_modules')],
  // Gun's build for a server opens files and ports of its own.
  alias: { '@': path.join(root, 'src'), gun: path.join(root, 'node_modules/gun/gun.js'),
    // It offers pages a stand-in that only throws.
    ws: path.join(here, 'node_modules/ws/index.js') },
  // It comes with a part for the processor, which stays a file (os/apps).
  external: ['node-datachannel'],
  loader: { '.png': 'dataurl', '.jpg': 'dataurl', '.webp': 'dataurl', '.svg': 'text', '.css': 'empty', '.wasm': 'binary', '.mp3': 'dataurl' },
  // The tests say at the start where their signaling is.
  ...(isTest && { inject: ['test/env.mjs'] }),
  define: {
    'import.meta.env': isTest ? 'SWARM_TEST_ENV' : JSON.stringify({ MODE: 'production', PROD: true, DEV: false, SSR: false, BASE_URL: '/' }),
  },
  banner: { js: "import { createRequire as requireOf } from 'node:module'; const require = requireOf(import.meta.url);" },
  plugins: [{
    // The workers of the site mine, and the node doesn't.
    name: 'no-workers',
    setup: ({ onResolve, onLoad }) => {
      onResolve({ filter: /\?worker/ }, ({ path: file }) => ({ path: file, namespace: 'worker' }))
      onLoad({ filter: /.*/, namespace: 'worker' }, () => ({ contents: "export default class { constructor() { throw new Error('SwarmOS\\'s node has no workers') } }" }))
    },
  }],
  metafile: true,
  logLevel: 'warning',
})
const size = Object.values(result.metafile.outputs).reduce((sum, { bytes }) => sum + bytes, 0)
console.log(`${out}: ${(size / 1e6).toFixed(1)} MB`)
