'use strict'

// The node of a SwarmOS: Swarm Browser's own engine, started by the system with `--node`, without a window and before
// anybody opens the browser (os/files/usr/lib/systemd/user/swarmos-node.service). There is one engine, one identity and
// one line to the mesh. Opening the browser puts a window on what runs already, and closing the window leaves it running.

const NODE = '--node'
/** A node that starts again for a new version, and had its window open. */
const SHOW = '--show'

let node = process.platform === 'linux' && process.argv.includes(NODE)

const isNode = () => node

/** What starting the app with these words asks for: a node, a window, or a node with its window. */
function asks(argv) {
  const forNode = process.platform === 'linux' && argv.includes(NODE)
  return { node: forNode, window: !forNode || argv.includes(SHOW) }
}

/**
 * The person opened the browser before the system had started the node. The two are the same from here on. `page` asked for
 * the account of the set-up when it loaded, which may have been too early: it asks again (src/lib/app/nodeAccount.ts).
 */
function becomeNode(page) {
  node = true
  page?.executeJavaScript("dispatchEvent(new Event('swarm:account')); 0").catch(() => {})
}

/** The words to start again with. `show` is whether the window comes back too. */
const again = ({ show = true } = {}) => [...process.argv.slice(1).filter((word) => word !== NODE && word !== SHOW && word.startsWith('--')), ...(node ? [NODE, ...(show ? [SHOW] : [])] : [])]

module.exports = { isNode, asks, becomeNode, again }
