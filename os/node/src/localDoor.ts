// Serves the node's localStorage to SWARM's page (src/lib/osNode/remoteLocal.ts). The engine hears what the page changes as a
// browser's tab hears another.
import type { LocalAnswer, LocalAsk } from '@/lib/osNode/remoteLocal'
import { speak, type Line } from '@/lib/osNode/wire'
import { storage } from './globals.mjs'

const all = () => Object.entries(storage.localStorage) as [string, string][]

export function serveLocal(line: Line): void {
  /** What this page changes is no news to it. */
  let itsOwn = false
  const say = speak<LocalAnswer, LocalAsk>(line, ({ n, key, value }) => {
    const before = key === null ? null : localStorage.getItem(key)
    try {
      itsOwn = true
      if (key === null) localStorage.clear()
      else if (value === null) localStorage.removeItem(key)
      else localStorage.setItem(key, value)
    } catch (error) {
      console.error('[local] Not kept:', error)
      return say({ say: 'kept', n, instead: all() })
    } finally { itsOwn = false }
    say({ say: 'kept', n })
    window.dispatchEvent(Object.assign(new Event('storage'), { key, oldValue: before, newValue: value }))
  }, (error) => console.error('[local] The page was not understood:', error))
  say({ say: 'all', kept: all() })
  line.onEnd(storage.onLocal((key: string | null, value: string | null) => { if (!itsOwn) say({ say: 'changed', key, value }) }))
}
