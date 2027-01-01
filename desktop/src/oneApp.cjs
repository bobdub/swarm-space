'use strict'

// Two copies at once would fight over the same stored account. So the app that is started while one runs tells it what
// was asked for, and goes.
//
// On Linux and a Mac that can go wrong without a word. When two start in the same moment, as the node and the browser of a
// SwarmOS do, neither finds a lock, and only one gets it. The other is told that it is not the first, exactly as if the
// first had heard from it, which it has not: no window ever came. So it says everything twice. By then the lock is there
// to be found. Each start has a name of its own, and is heard once.

const { randomUUID } = require('node:crypto')

let hear = () => {}
const heard = new Set()

/** Who is told about later starts from now on: `listener` gets their words. */
const onLaterStart = (listener) => { hear = listener }

/** Whether this is the one that runs. If not, the one that does knows of this start. */
function isOnlyApp(app, platform = process.platform) {
  app.on('second-instance', (_event, argv, _folder, said) => {
    if (said?.start) {
      if (heard.has(said.start)) return
      heard.add(said.start)
    }
    hear(argv)
  })
  const said = { start: randomUUID() }
  return app.requestSingleInstanceLock(said) || (platform !== 'win32' && app.requestSingleInstanceLock(said))
}

module.exports = { isOnlyApp, onLaterStart }
