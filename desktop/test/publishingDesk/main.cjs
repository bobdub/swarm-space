'use strict'

// Run by publishingDesk.test.cjs inside Electron: a person makes a vault, adds a key, plans a video and lets it go out,
// with a pretend MintMe and YouTube and a pretend SWARM page. With SHOTS=<folder> it also takes pictures.

const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { BrowserWindow, app, session } = require('electron')

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-desk-')))

if (process.env.SHOTS) app.commandLine.appendSwitch('force-device-scale-factor', '2')

const { APP_ORIGIN } = require('../../src/address.cjs')
const { PublishingDesk } = require('../../src/publishingDesk/index.cjs')

const PASS = 'copper lantern river moth'
const SECRET = 'my-secret-key-456'
const VIDEO = 'aBcDeFgHiJ1'
const PAGE = `<!doctype html><title>app</title><script>
addEventListener('swarm:desk', (event) => {
  event.preventDefault()
  const { ask, answer } = event.detail
  window.heard = [...(window.heard ?? []), ask]
  if (ask.what === 'who') answer({ id: 'me', name: 'bobdub' })
  if (ask.what === 'post') answer({ sent: true, postId: 'post-desk-' + ask.id })
})</script>`

async function until(what, look) {
  for (const end = Date.now() + 20_000; Date.now() < end; await new Promise((done) => setTimeout(done, 50))) {
    const seen = await look()
    if (seen) return seen
  }
  assert.fail(`${what} did not come`)
}

async function main() {
  session.defaultSession.protocol.handle('https', () => new Response(PAGE, { headers: { 'content-type': 'text/html' } }))
  const swarm = new BrowserWindow({ show: false })
  await swarm.loadURL(`${APP_ORIGIN}/`)

  const fetch = async (url, { method } = {}) => {
    if (url.startsWith('https://www.youtube.com/oembed')) return Response.json({ title: 'A song', author_name: 'Embers Ashes' })
    return method === 'POST' ? Response.json({ id: 1, url: 'https://www.mintme.com/token/Moon-Cats/posts/a' }, { status: 201 }) : Response.json([])
  }
  const desk = new PublishingDesk({ page: () => swarm.webContents, fetch })
  let protectedFrom = false
  const { setContentProtection } = BrowserWindow.prototype
  BrowserWindow.prototype.setContentProtection = function (on) { protectedFrom = on; return setContentProtection?.call(this, on) }
  desk.show()
  const { window } = desk
  const contents = window.webContents
  if (process.env.SHOTS) window.setContentSize(860, 900)
  const run = (code) => contents.executeJavaScript(code)
  await until('the window', () => !contents.isLoading() && run('!!view'))
  const shot = async (name) => {
    if (!process.env.SHOTS) return
    await run('new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))')
    fs.writeFileSync(path.join(process.env.SHOTS, `${name}.png`), (await contents.capturePage()).toPNG())
  }
  const states = []
  const state = async () => states.push(await run('view.state'))
  /** Fills a form as a person would and sends it. */
  const send = (form, fields) => run(`(() => {
    for (const [id, value] of Object.entries(${JSON.stringify(fields)})) document.getElementById(id).value = value
    document.getElementById('${form}').requestSubmit()
  })()`)
  const said = () => run('document.getElementById("said").textContent')
  const asks = (name, value) => run(`window.desk.ask(${JSON.stringify(name)}, ${JSON.stringify(value)})`)

  await state()
  await shot('1-create-vault')
  await send('create', { 'create-pass': PASS, 'create-again': PASS })
  await until('the vault', () => run('view.state === "open"'))
  await state()

  const links = `https://youtu.be/${VIDEO}`
  const now = new Date(Date.now() + 60_000)
  const two = (n) => String(n).padStart(2, '0')
  const when = { day: `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`, time: `${two(now.getHours())}:${two(now.getMinutes())}`, words: '{title}\n\n{link}' }
  const shares = [{ app: 'mintme', ...when }, { app: 'swarm', ...when }]
  const noKeyYet = (await asks('schedule', { links, shares })).wrong

  await run('open("apps")')
  await shot('4-apps-and-safety')
  await send('mintme', { 'mintme-name': 'Moon Cats', 'mintme-id': 'my-api-id-123', 'mintme-secret': SECRET })
  await until('the key', () => run('!!view.mintme'))

  await run(`open('add'); document.getElementById('links').value = '${links}'; document.getElementById('links').dispatchEvent(new Event('change'));
    for (const app of ['swarm', 'mintme', 'x']) document.getElementById('pick-' + app).click()`)
  await until('the title', () => run('document.getElementById("found").textContent.includes("A song")'))
  await shot('2-add-a-video')

  assert.deepEqual((await asks('schedule', { links, shares })).given, { added: 1 })
  const twice = !!(await asks('schedule', { links, shares })).given.twice
  // Its time comes now.
  desk.sender.now = () => Date.now() + 2 * 60_000
  desk.vault.change((posts) => { for (const { shares: all } of posts.cards) for (const share of all) share.day = require('../../src/publishingDesk/plan.cjs').dayOf(desk.sender.now()) })
  await desk.sender.tick()
  const sent = desk.vault.posts.cards[0].shares.filter(({ status }) => status === 'sent').map(({ app: name }) => name)
  await asks('schedule', { links: 'https://youtu.be/aBcDeFgHiJ2 Embers Ashes, second song\nhttps://youtu.be/aBcDeFgHiJ3 Embers Ashes, third song', shares: ['swarm', 'mintme', 'x'].map((name) => ({ app: name, ...when, day: '2030-02-01', time: '18:30' })) })
  await run('open("list"); ask("view")')
  await shot('3-your-posts')

  // A person gives one a new title and time.
  await run(`[...document.querySelectorAll('#shares button')].find((each) => each.textContent === 'Change').click()
    document.querySelector('#shares form input').value = 'A better title'
    document.querySelector('#shares input[type=time]').value = '07:15'
    document.querySelector('#shares form').requestSubmit()`)
  await until('the change', () => desk.vault.posts.cards[1].shares.some(({ time }) => time === '07:15'))
  assert.equal(desk.vault.posts.cards[1].title, 'A better title')

  const everything = await run('JSON.stringify(view) + document.documentElement.outerHTML')
  const inWindow = {
    node: await run('typeof require'),
    network: await run('fetch("https://www.mintme.com/").then(() => "open", () => "blocked")'),
    keyInWindow: everything.includes(SECRET) || everything.includes('my-api-id-123'),
    protected: protectedFrom
  }
  const heard = await swarm.webContents.executeJavaScript('window.heard')
  const { id: _id, ...swarmGot } = heard.find(({ what }) => what === 'post')

  await asks('lock')
  await run('ask("view")')
  await state()
  await send('unlock', { 'unlock-pass': 'not the passphrase' })
  const wrongPass = await until('the refusal', async () => { const words = await said(); return words.includes('passphrase') && words })
  await state()
  await send('unlock', { 'unlock-pass': PASS })
  await until('the vault again', () => run('view.state === "open"'))
  await state()

  // A key must not follow MintMe to another address, whatever it answers.
  let reached = 0
  const elsewhere = http.createServer((_request, response) => { reached++; response.end('{}') }).listen(0, '127.0.0.1')
  const here = http.createServer((_request, response) => { response.writeHead(307, { location: `http://127.0.0.1:${elsewhere.address().port}/` }).end() }).listen(0, '127.0.0.1')
  await until('the servers', () => elsewhere.listening && here.listening)
  // The app does not start anew by itself (replaced.cjs) while somebody works here, or while posts wait for an open vault.
  const inUse = [desk.inUse]
  desk.close()
  await until('the window to close', () => desk.window === null)
  inUse.push(desk.inUse)
  desk.vault.lock()
  inUse.push(desk.inUse)
  assert.deepEqual(inUse, [true, true, false])
  const refused = await session.fromPartition('publishing-desk-out')
    .fetch(`http://127.0.0.1:${here.address().port}/`, { method: 'POST', body: '{}', redirect: 'error', headers: { 'X-API-KEY': SECRET } }).then(() => false, () => true)

  console.log(`RESULT ${JSON.stringify({
    offered: { ...desk.offer({ isPrivate: false }), privately: desk.offer({ isPrivate: true }) },
    states, wrongPass, window: inWindow, noKeyYet, twice, sent, swarmGot,
    keyInPage: JSON.stringify(heard).includes(SECRET),
    redirect: { refused, reached }
  })}`)
  app.exit(0)
}

app.whenReady().then(main).catch((error) => {
  console.error(error)
  app.exit(1)
})
