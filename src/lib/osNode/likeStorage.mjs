/**
 * What `kept` (a Map of texts) has, as the localStorage of a browser: its names can be listed and read like those of any object.
 * `changed(key, value)` is asked before each change, with null for what goes, and with no key when all of it does. When it
 * throws, nothing changes. Used by SwarmOS's node (os/node/src/storage.mjs, which runs as it is) and by SWARM's page on it.
 */
export function likeStorage(kept, changed = () => {}) {
  const storage = {
    get length() { return kept.size },
    key: (at) => [...kept.keys()][at] ?? null,
    getItem: (key) => kept.get(String(key)) ?? null,
    setItem: (key, value) => {
      if (kept.get(String(key)) === String(value)) return
      changed(String(key), String(value))
      kept.set(String(key), String(value))
    },
    removeItem: (key) => {
      if (!kept.has(String(key))) return
      changed(String(key), null)
      kept.delete(String(key))
    },
    clear: () => {
      if (!kept.size) return
      changed(null, null)
      kept.clear()
    },
  }
  const isOwn = (name) => typeof name === 'symbol' || name in storage
  return new Proxy(storage, {
    get: (_, name) => (isOwn(name) ? storage[name] : kept.get(name)),
    set: (_, name, value) => { storage.setItem(name, value); return true },
    deleteProperty: (_, name) => { storage.removeItem(name); return true },
    has: (_, name) => isOwn(name) || kept.has(name),
    ownKeys: () => [...kept.keys()],
    getOwnPropertyDescriptor: (_, name) => (kept.has(name) ? { value: kept.get(name), writable: true, enumerable: true, configurable: true } : undefined),
  })
}
