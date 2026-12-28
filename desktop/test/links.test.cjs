'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { linkPath, linkPlace, pathIn, withLink, registerLinks } = require('../src/links.cjs')
const { MAX_TABS } = require('../src/tabs.cjs')

/** The same cases are in mobile's AppTest.java. */
test('a swarm:// link leads to a page of SWARM, and to nothing else', () => {
  assert.equal(linkPath('swarm://home/brain/join#peer-a'), '/brain/join#peer-a')
  assert.equal(linkPath('SWARM://home/connect?cell=u%2Fbob%2Fab#peer-a'), '/connect?cell=u%2Fbob%2Fab#peer-a')
  assert.equal(linkPath('swarm://garden'), '/sites/garden')
  for (const link of ['swarm://example.com/', 'swarm:javascript:alert(1)', 'swarm://', 'https://example.com/', '--no-sandbox', '']) assert.equal(linkPath(link), null, link)
})

test('a web link from another program opens as a website, and one to SWARM as its page', () => {
  assert.equal(linkPlace('https://example.com/a?b=1#c'), 'https://example.com/a?b=1#c')
  assert.equal(linkPlace('http://example.com/'), 'http://example.com/')
  assert.equal(linkPlace('https://swarm-space.lovable.app/wallet'), '/wallet')
  assert.equal(linkPlace('swarm://home/wallet'), '/wallet')
  for (const link of ['https://user:secret@example.com/', 'https://wallet.app.link/x', 'file:///etc/passwd', '/etc/passwd', 'javascript:alert(1)',
    'ftp://example.com/', 'https://', 'https://exa mple.com/', 'example.com', '--no-sandbox', '', null]) assert.equal(linkPlace(link), null, String(link))
})

test('the link the app was started with is found among the rest', () => {
  assert.equal(pathIn(['app.exe', '--', 'swarm://home/meetings/tea/peer-a']), '/meetings/tea/peer-a')
  assert.equal(pathIn(['app.exe', '--', 'https://example.com/page']), 'https://example.com/page')
  assert.equal(pathIn(['app.exe', '--installed']), null)
})

test('its page comes after the tabs of the last time', () => {
  const saved = { paths: ['/', '/wallet'], active: 0 }
  assert.equal(withLink(saved, null), saved)
  assert.deepEqual(withLink(saved, '/connect#peer-a'), { paths: ['/', '/wallet', '/connect#peer-a'], active: 2 })
  assert.deepEqual(withLink(null, '/connect'), { paths: ['/connect'], active: 0 })
  assert.equal(withLink({ paths: Array(MAX_TABS).fill('/'), active: 0 }, '/connect').paths.length, MAX_TABS)
})

test('Windows is told which file opens the links', () => {
  const asked = []
  const app = { isPackaged: true, setAsDefaultProtocolClient: (...said) => asked.push(said) }
  registerLinks(app, { platform: 'win32', env: {}, execPath: 'C:\\app.exe' })
  registerLinks(app, { platform: 'win32', env: { PORTABLE_EXECUTABLE_FILE: 'D:\\portable.exe' }, execPath: 'C:\\Temp\\app.exe' })
  registerLinks(app, { platform: 'linux', env: {}, execPath: '/opt/app' })
  registerLinks({ ...app, isPackaged: false }, { platform: 'win32', env: {}, execPath: 'C:\\electron.exe' })
  assert.deepEqual(asked, [['swarm', 'C:\\app.exe', ['--']], ['swarm', 'D:\\portable.exe', ['--']]])
})
