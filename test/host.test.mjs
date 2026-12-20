// Tests for the shared host connection (public/shared/host.js): look,
// settings, night mode, live values and long-press, with a fake host client.
import { test, afterEach, beforeEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { loadPage, unloadPage, fakeClock, advance, flush, fakeClient, useClient, pointer } from './helpers.mjs'
import { connectHost, connect, alphaCss, DEFAULT_ALPHA, STANDALONE_MS, LONG_PRESS_MS } from '../public/shared/host.js'

const alpha = () => document.documentElement.style.getPropertyValue('--alpha')
let handle

beforeEach(() => {
  loadPage('autopilot/index.html')
  fakeClock()
})
afterEach(() => {
  handle?.stop()
  handle = null
  mock.timers.reset()
  unloadPage()
})

test('constants and alphaCss order: own, then host, then default', () => {
  assert.equal(DEFAULT_ALPHA, 0.88)
  assert.equal(STANDALONE_MS, 3000)
  assert.equal(LONG_PRESS_MS, 900)
  assert.equal(alphaCss(0.5, 0.7), '50%')
  assert.equal(alphaCss(0, 0.7), '0%')
  assert.equal(alphaCss(null, 0.7), '70%')
  assert.equal(alphaCss(null, null), '88%')
  assert.equal(alphaCss(undefined, undefined), '88%')
})

test('connect uses the test hook when set', async () => {
  const client = fakeClient()
  useClient(client)
  assert.equal(await connect(), client)
})

test('without the test hook the real bus is used; outside a host it gives up', async () => {
  delete globalThis.__plotterextConnect
  handle = connectHost()
  assert.equal(alpha(), '88%')
  await advance(STANDALONE_MS + 100)
  assert.equal(await handle.ready, null)
})

test('standalone: no answer from the host resolves ready to null after 3 s', async () => {
  globalThis.__plotterextConnect = () => new Promise(() => {}) // a host that never answers
  handle = connectHost()
  let result = 'pending'
  handle.ready.then(v => { result = v })
  await advance(STANDALONE_MS - 250)
  assert.equal(result, 'pending')
  await advance(250)
  assert.equal(result, null)
  // The default look stays.
  assert.equal(alpha(), '88%')
  assert.equal(document.documentElement.classList.contains('night'), false)
})

test('stop before the host answers cancels the 3 s wait', async () => {
  globalThis.__plotterextConnect = () => new Promise(() => {})
  handle = connectHost()
  let result = 'pending'
  handle.ready.then(v => { result = v })
  handle.stop()
  await advance(STANDALONE_MS * 2)
  assert.equal(result, 'pending')
})

test('a host without optional capabilities: own opacity only, no stream', async () => {
  const client = useClient(fakeClient({ caps: [], state: { opacity: 0.5 } }))
  const onValue = mock.fn()
  handle = connectHost({ paths: ['a.b'], onValue })
  assert.equal(await handle.ready, client)
  assert.equal(alpha(), '50%')
  assert.equal(client.stream, null) // no signalk.stream capability, so no subscription
  assert.ok(client.handlers['state.changed'])
  assert.equal(client.handlers['display.changed'], undefined)
  assert.equal(client.handlers['nightMode.changed'], undefined)
})

test('instance state changes update the opacity; non-numbers and failures fall back', async () => {
  const client = useClient(fakeClient({ caps: ['display'], state: { opacity: 0.3 }, display: { panelOpacity: 0.6 } }))
  handle = connectHost()
  await handle.ready
  assert.equal(alpha(), '30%')
  client.state.get = async () => ({ opacity: 'high' })
  await client.emit('state.changed')
  assert.equal(alpha(), '60%')
  client.state.get = async () => null
  await client.emit('state.changed')
  assert.equal(alpha(), '60%')
  client.state.get = async () => { throw new Error('no state') }
  await client.emit('state.changed')
  assert.equal(alpha(), '60%')
  client.state.get = async () => ({ opacity: 0.45 })
  await client.emit('state.changed')
  assert.equal(alpha(), '45%')
})

test('display: panel opacity, colour scheme, changes and missing values', async () => {
  const client = useClient(fakeClient({ caps: ['display'], display: { panelOpacity: 0.7, colorScheme: 'dark' } }))
  handle = connectHost()
  await handle.ready
  const root = document.documentElement
  assert.equal(alpha(), '70%')
  assert.equal(root.style.colorScheme, 'dark')
  client.emit('display.changed', { panelOpacity: 0.4, colorScheme: 'light' })
  assert.equal(alpha(), '40%')
  assert.equal(root.style.colorScheme, 'light')
  // No colour scheme given: the last one stays. No opacity: the default.
  client.emit('display.changed', { panelOpacity: 'x' })
  assert.equal(alpha(), '88%')
  assert.equal(root.style.colorScheme, 'light')
  client.emit('display.changed', null)
  assert.equal(alpha(), '88%')
})

test('night mode toggles the night class and calls onNight', async () => {
  const client = useClient(fakeClient({ caps: ['nightMode'], night: { enabled: true } }))
  const onNight = mock.fn()
  handle = connectHost({ onNight })
  await handle.ready
  const root = document.documentElement
  assert.equal(root.classList.contains('night'), true)
  client.emit('nightMode.changed', { enabled: false })
  assert.equal(root.classList.contains('night'), false)
  client.emit('nightMode.changed', null)
  assert.equal(root.classList.contains('night'), false)
  assert.deepEqual(onNight.mock.calls.map(c => c.arguments), [[true], [false], [false]])
})

test('night mode without onNight', async () => {
  const client = useClient(fakeClient({ caps: ['nightMode'], night: null }))
  handle = connectHost()
  await handle.ready
  assert.equal(document.documentElement.classList.contains('night'), false)
  client.emit('nightMode.changed', { enabled: true })
  assert.equal(document.documentElement.classList.contains('night'), true)
})

test('live values: subscribed only with onValue, paths and the stream capability', async () => {
  const onValue = mock.fn()
  let client = useClient(fakeClient({ caps: ['signalk.stream'] }))
  handle = connectHost({ paths: ['x.y', 'x.z'], onValue })
  await handle.ready
  assert.deepEqual(client.streamPaths, ['x.y', 'x.z'])
  client.stream({ path: 'x.y', value: 1 })
  assert.deepEqual(onValue.mock.calls[0].arguments, [{ path: 'x.y', value: 1 }])
  handle.stop()

  client = useClient(fakeClient({ caps: ['signalk.stream'] }))
  handle = connectHost({ paths: [], onValue })
  await handle.ready
  assert.equal(client.stream, null) // no paths
  handle.stop()

  client = useClient(fakeClient({ caps: ['signalk.stream'] }))
  handle = connectHost({ paths: ['x.y'] })
  await handle.ready
  assert.equal(client.stream, null) // no callback
})

test('long-press opens the settings after 900 ms; early release does not', async () => {
  const client = useClient(fakeClient())
  handle = connectHost() // press target defaults to the window
  await handle.ready
  const card = document.getElementById('card')
  pointer(card, 'pointerdown')
  await advance(LONG_PRESS_MS - 100, 100)
  assert.deepEqual(client.calls, [])
  await advance(100)
  assert.deepEqual(client.calls, ['ui.openConfigPanel'])
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) {
    pointer(card, 'pointerdown')
    await advance(LONG_PRESS_MS - 100, 100)
    pointer(card, ev)
    await advance(LONG_PRESS_MS)
  }
  assert.equal(client.calls.length, 1)
})

test('long-press on an ignored area does nothing; a refused open is swallowed', async () => {
  const client = useClient(fakeClient({ callFails: true }))
  const card = document.getElementById('card')
  handle = connectHost({ pressTarget: card, ignore: 'button' })
  await handle.ready
  pointer(document.querySelector('[data-step="1"]'), 'pointerdown')
  await advance(LONG_PRESS_MS * 2)
  assert.deepEqual(client.calls, [])
  pointer(document.getElementById('state'), 'pointerdown')
  await advance(LONG_PRESS_MS)
  await flush()
  assert.deepEqual(client.calls, ['ui.openConfigPanel'])
})

test('stop cancels a pending long-press', async () => {
  const client = useClient(fakeClient())
  handle = connectHost()
  await handle.ready
  pointer(document.getElementById('card'), 'pointerdown')
  handle.stop()
  await advance(LONG_PRESS_MS * 2)
  assert.deepEqual(client.calls, [])
})
