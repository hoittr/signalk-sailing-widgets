// Tests for the wind widget page (public/wind/app.js) in jsdom, fed either by
// a fake host stream or by a fake REST API.
import { test, beforeEach, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { loadPage, unloadPage, fakeClock, advance, flush, fakeFetch, fakeClient, useClient, reply } from './helpers.mjs'
import { mount } from '../public/wind/app.js'

const V1 = '/signalk/v1/api/vessels/self/'
const rad = d => d * Math.PI / 180
const $ = id => document.getElementById(id)
const P = {
  awa: 'environment.wind.angleApparent',
  aws: 'environment.wind.speedApparent',
  twa: 'environment.wind.angleTrueWater',
  tws: 'environment.wind.speedTrue',
  stw: 'navigation.speedThroughWater',
  sog: 'navigation.speedOverGround'
}
// The needle's rotation in degrees, read back from its CSS transform.
const rotation = id => Number(/rotate\((.*)deg\)/.exec($(id).style.transform)[1])
const off = id => $(id).classList.contains('off')

let net, calls, widget, client

beforeEach(() => {
  loadPage('wind/index.html')
  fakeClock()
  net = { wind: () => reply({}), navigation: () => reply({}) }
  calls = fakeFetch(url => {
    if (url === V1 + 'environment/wind') return net.wind()
    if (url === V1 + 'navigation') return net.navigation()
    throw new Error(`unexpected fetch ${url}`)
  })
  client = null
})

afterEach(async () => {
  widget?.stop()
  widget = null
  await flush()
  mock.timers.reset()
  unloadPage()
})

async function start({ standalone = false } = {}) {
  if (standalone) globalThis.__plotterextConnect = async () => { throw new Error('no host') }
  else client = useClient(fakeClient({ caps: ['signalk.stream'] }))
  widget = mount()
  await widget.host.ready
  await flush()
}
// Sends values on the host stream and lets one render pass run.
async function push(values) {
  for (const [k, v] of Object.entries(values)) client.stream({ path: P[k], value: v })
  await advance(250)
}

test('the entry script mounts the widget', async () => {
  globalThis.__plotterextConnect = () => new Promise(() => {})
  globalThis.fetch = () => new Promise(() => {})
  await import('../public/wind/main.js')
  assert.equal(document.querySelectorAll('#ring line').length, 36)
})

test('static dial: track, two zones, 36 ticks and 11 labels', async () => {
  await start()
  const ring = $('ring')
  assert.equal(ring.querySelectorAll('circle.track').length, 1)
  assert.equal(ring.querySelectorAll('path.zone').length, 2)
  assert.equal(ring.querySelectorAll('line').length, 36)
  assert.equal(ring.querySelectorAll('line.major').length, 12)
  assert.equal(ring.querySelectorAll('line.bow').length, 1)
  const labels = [...ring.querySelectorAll('text.lbl')]
  assert.equal(labels.length, 11)
  assert.deepEqual(labels.map(l => l.textContent), ['30', '30', '60', '60', '90', '90', '120', '120', '150', '150', '180'])
  // Elements are real SVG elements.
  assert.equal(ring.firstChild.namespaceURI, 'http://www.w3.org/2000/svg')
})

test('no data: needles hidden, dashes everywhere, no bands', async () => {
  await start()
  assert.ok(off('aNeedle'))
  assert.ok(off('tNeedle'))
  for (const id of ['aws', 'awa', 'tws', 'twa']) assert.equal($(id).textContent, '—', id)
  assert.equal($('note').textContent, '')
  assert.equal($('aBand').getAttribute('d'), '')
  assert.equal($('tBand').getAttribute('d'), '')
})

test('apparent wind turns its needle and shows knots and side', async () => {
  await start()
  await push({ awa: rad(30), aws: 5 })
  assert.ok(!off('aNeedle'))
  assert.ok(Math.abs(rotation('aNeedle') - 30) < 1e-9)
  assert.equal($('aws').textContent, '9.7')
  assert.equal($('awa').textContent, '30° S')
  // No boat speed and no instrument true wind: true wind unknown.
  assert.ok(off('tNeedle'))
  assert.equal($('tws').textContent, '—')
  await push({ awa: rad(-45) })
  assert.equal($('awa').textContent, '45° P')
})

test('needles turn the short way across the stern', async () => {
  await start()
  await push({ awa: rad(170), aws: 5 })
  await push({ awa: rad(-170) })
  assert.ok(Math.abs(rotation('aNeedle') - 190) < 1e-9)
})

test('bands appear after the angle swings and fade away', async () => {
  await start()
  await push({ awa: 0, aws: 5 })
  assert.equal($('aBand').getAttribute('d'), '')
  await push({ awa: rad(20) })
  assert.match($('aBand').getAttribute('d'), /^M.* Z$/)
  // The same angle keeps arriving; the band shrinks back to nothing (~5% after 30 s).
  for (let i = 0; i < 32; i++) {
    await push({ awa: rad(20) })
    await advance(750)
  }
  assert.equal($('aBand').getAttribute('d'), '')
  assert.ok(!off('aNeedle'))
})

test('the true-wind band follows the instrument true wind', async () => {
  await start()
  await push({ twa: 0, tws: 5 })
  await advance(500)
  await push({ twa: rad(-25) })
  await advance(500)
  assert.match($('tBand').getAttribute('d'), /^M.* Z$/)
})

test('true wind from the instrument has no note', async () => {
  await start()
  await push({ awa: rad(30), aws: 8, twa: rad(45), tws: 6, stw: 3 })
  assert.ok(!off('tNeedle'))
  assert.ok(Math.abs(rotation('tNeedle') - 45) < 1e-9)
  assert.equal($('tws').textContent, '11.7')
  assert.equal($('twa').textContent, '45° S')
  assert.equal($('note').textContent, '')
})

test('true wind computed from STW, else from SOG, says which', async () => {
  await start()
  await push({ awa: 0, aws: 10, stw: 4, sog: 6 })
  assert.equal($('note').textContent, 'True from STW')
  assert.equal($('tws').textContent, (6 * 1.943844).toFixed(1))
  assert.equal($('twa').textContent, '0°')
  widget.stop()
  unloadPage()

  loadPage('wind/index.html')
  calls = fakeFetch(() => reply({}))
  await start()
  await push({ awa: 0, aws: 10, sog: 6 })
  assert.equal($('note').textContent, 'True from SOG')
  assert.equal($('tws').textContent, (4 * 1.943844).toFixed(1))
})

test('non-numbers and non-finite values are ignored', async () => {
  await start()
  await push({ awa: rad(30), aws: 5 })
  await push({ aws: NaN, awa: '0.1' })
  await push({ aws: Infinity, awa: null })
  assert.equal($('aws').textContent, '9.7')
  assert.equal($('awa').textContent, '30° S')
})

test('readings go stale after 10 s and the envelope starts again', async () => {
  await start()
  await push({ awa: 0, aws: 5, twa: 0, tws: 5 })
  await push({ awa: rad(20), aws: 5, twa: rad(20), tws: 5 })
  await advance(9500)
  assert.equal($('aws').textContent, '9.7')
  await advance(500)
  assert.equal($('aws').textContent, '—')
  assert.equal($('awa').textContent, '—')
  assert.equal($('tws').textContent, '—')
  assert.ok(off('aNeedle'))
  assert.ok(off('tNeedle'))
  assert.equal($('aBand').getAttribute('d'), '')
  assert.equal($('tBand').getAttribute('d'), '')
  // Wind returns: a fresh envelope, so no band from the old swing.
  await push({ awa: rad(-40), aws: 5 })
  assert.equal($('aBand').getAttribute('d'), '')
})

test('without a host stream the readings come from REST every second', async () => {
  net.wind = () => reply({
    angleApparent: { value: rad(30) }, speedApparent: { value: 5 },
    angleTrueWater: { value: rad(50) }, speedTrue: { value: 4 }
  })
  net.navigation = () => reply({ speedOverGround: { value: 2 }, position: { value: {} } })
  await start({ standalone: true })
  assert.deepEqual(calls.map(c => c.url), [V1 + 'environment/wind', V1 + 'navigation'])
  assert.equal(calls[0].cache, 'no-store')
  assert.equal(calls[0].credentials, 'same-origin')
  await advance(250)
  assert.equal($('aws').textContent, '9.7')
  assert.equal($('twa').textContent, '50° S')
  assert.equal($('note').textContent, '')
  await advance(1000)
  assert.equal(calls.length, 4)
})

test('REST: missing groups, null bodies, bad values and errors are skipped', async () => {
  net.wind = () => reply({ angleApparent: { value: null }, speedApparent: { value: 'x' } })
  net.navigation = () => reply(null)
  await start({ standalone: true })
  await advance(250)
  assert.equal($('aws').textContent, '—')
  net.wind = () => { throw new TypeError('network down') }
  net.navigation = () => ({ ok: false, status: 500, json: async () => { throw new SyntaxError('bad') } })
  await advance(1000)
  assert.equal($('aws').textContent, '—')
  net.wind = () => reply({ angleApparent: { value: 0 }, speedApparent: { value: 10 } })
  net.navigation = () => reply({ speedThroughWater: { value: 4 } })
  await advance(1000)
  assert.equal($('note').textContent, 'True from STW')
})

test('REST polling is skipped while the host stream is recent', async () => {
  await start()
  const atStart = calls.length // one round before the stream started
  for (let i = 0; i < 8; i++) await push({ awa: 0, aws: 5 })
  assert.equal(calls.length, atStart)
  await advance(3500) // stream quiet for more than 2.5 s
  assert.ok(calls.length > atStart)
})

test('render can be called directly; stop ends polling', async () => {
  await start({ standalone: true })
  widget.render()
  const n = calls.length
  widget.stop()
  await advance(5000)
  assert.equal(calls.length, n)
})

test('the 1x1 page (small.html) renders the same dial with the compact class', async () => {
  unloadPage()
  loadPage('wind/small.html')
  calls = fakeFetch(() => reply({}))
  await start()
  assert.ok(document.documentElement.classList.contains('compact'))
  assert.equal(document.querySelectorAll('#ring line').length, 36)
  await push({ awa: rad(-40), aws: 8, sog: 3 })
  assert.equal($('aws').textContent, (8 * 1.943844).toFixed(1))
  assert.equal(off('aNeedle'), false)
  assert.equal(off('tNeedle'), false)
  assert.equal(rotation('aNeedle'), -40)
})
