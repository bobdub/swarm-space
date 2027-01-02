// The node's door: a socket in the person's own runtime folder, which nobody else on the computer can open. A question is one
// line of JSON, and so is its answer. After {"ask":"storage"} the line stays open and is the page's IndexedDB (storageDoor.ts), after {"ask":"local"}
// its localStorage (localDoor.ts), and after {"ask":"mesh"} its mesh (meshDoor.ts).
import fs from 'node:fs'
import net from 'node:net'
import { KeyObject } from 'node:crypto'
import { readKeysWith, type Line } from '@/lib/osNode/wire'
import { serveLocal } from './localDoor'
import { serveStorage } from './storageDoor'

/** What a line can become, by the word that asks for it. */
export type Lines = Record<string, (line: Line) => void>

readKeysWith((key) => KeyObject.from(key as Parameters<typeof KeyObject.from>[0]).export({ format: 'jwk' }) as JsonWebKey)

/** The longest question: a private message of the longest kind. What a page stores over its own line may be longer. */
const LONGEST = 256 * 1024

/** A socket as a line of texts. `first` is what was read of it already. */
export function lineOf(socket: net.Socket, first = ''): Line {
  let parts = first ? [first] : []
  let hear = (_: string) => {}
  const read = (part: string) => {
    let from = 0
    for (let end = part.indexOf('\n'); end >= 0; end = part.indexOf('\n', from)) {
      const text = parts.join('') + part.slice(from, end)
      parts = []
      from = end + 1
      hear(text)
    }
    if (from < part.length) parts.push(part.slice(from))
  }
  return {
    send: (text) => { if (socket.writable) socket.write(`${text}\n`) },
    onText: (listener) => {
      hear = listener
      const before = parts.splice(0)
      for (const part of before) read(part)
      socket.setEncoding('utf8').on('data', read)
    },
    onEnd: (listener) => { socket.once('close', listener) },
  }
}

export function openDoor(place: string, answers: Record<string, (choice?: object) => unknown>, more: Lines = {}): net.Server {
  const lines: Lines = { storage: serveStorage, local: serveLocal, ...more }
  const server = net.createServer({ allowHalfOpen: true }, (socket) => {
    let heard = ''
    socket.setEncoding('utf8').on('error', () => socket.destroy())
    const listen = async (part: string) => {
      heard += part
      const end = heard.indexOf('\n')
      if (end < 0) {
        if (heard.length > LONGEST) socket.destroy()
        return
      }
      socket.off('data', listen)
      let said: unknown
      try {
        const { ask, choice } = JSON.parse(heard.slice(0, end))
        if (Object.hasOwn(lines, ask)) {
          socket.once('end', () => socket.end())
          return lines[ask](lineOf(socket, heard.slice(end + 1)))
        }
        said = Object.hasOwn(answers, ask) ? await answers[ask](choice) : { error: 'unknown' }
      } catch (error) { said = { error: error instanceof Error ? error.message : 'failed' } }
      socket.end(`${JSON.stringify(said)}\n`)
      socket.resume()
    }
    socket.on('data', listen)
  })
  // The storage is ours, so a socket that is there was left by a node that is gone.
  fs.rmSync(place, { force: true })
  process.umask(0o077)
  return server.listen(place)
}
