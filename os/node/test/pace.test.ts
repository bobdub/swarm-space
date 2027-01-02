// How SWARM slows down while the computer is busy, with a manifold that says what the test wants.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { askManifold, Pace } from '../src/pace'

test('it slows at once, and gives the full speed back only after three calm looks', async () => {
  const fired: string[] = [], speeds: number[] = []
  let says: string | undefined
  const pace = new Pace(async () => says, (what) => fired.push(what), (speed) => speeds.push(speed))
  const look = async (...answers: (string | undefined)[]) => { for (says of answers) await pace.look() }
  await look('allow', undefined)
  assert.deepEqual([speeds, fired, pace.slowed], [[], [], false])
  await look('throttle', 'allow', 'allow', 'defer')
  assert.equal(pace.slowed, true)
  assert.ok(speeds.length === 2 && speeds[0] > speeds[1] && speeds[1] > 0)
  await look('allow', undefined)
  assert.equal(speeds.length, 2)
  await look('allow')
  assert.deepEqual([speeds.at(-1), fired, pace.slowed], [0, ['swarm.slow', 'swarm.free'], false])
})

test('the manifold is asked as uqrcd hears it, and its silence is no answer', async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-pace-')), door = path.join(folder, 'door')
  assert.equal(await askManifold({ op: 'gate' }, door), null)
  let silent = false
  const server = net.createServer((socket) => socket.on('error', () => {}).on('data', (said) => { if (!silent) socket.write(`${JSON.stringify({ gate: JSON.parse(String(said)).id })}\n`) }))
  await new Promise<void>((resolve) => server.listen(door, resolve))
  assert.deepEqual(await askManifold({ op: 'gate', id: 'throttle' }, door), { gate: 'throttle' })
  silent = true
  assert.equal(await askManifold({ op: 'gate', id: 'throttle' }, door), null)
  server.close()
  fs.rmSync(folder, { recursive: true, force: true })
})
