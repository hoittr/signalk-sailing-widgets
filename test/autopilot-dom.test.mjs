// Tests for the autopilot widget page (public/autopilot/app.js) in jsdom, with
// a fake fetch standing in for the Signal K server and a fake plotter host.
// The safety rules matter most here: one tap sends exactly one request, never
// retried, and buttons are locked whenever a course change would be unsafe.
import { test, beforeEach, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import {
  loadPage, unloadPage, fakeClock, advance, flush, fakeFetch, fakeClient, useClient,
  reply, replyNoJson, deferred, pointer
} from './helpers.mjs'
import { mount } from '../public/autopilot/app.js'

const API = '/signalk/v2/api/vessels/self/autopilots/_default'
const V1 = '/signalk/v1/api/vessels/self/'
const HEADING = V1 + 'navigation/headingMagnetic'
const RUDDER = V1 + 'steering/rudderAngle'
const VARIATION = V1 + 'navigation/magneticVariation'
const rad = d => d * Math.PI / 180

const $ = id => document.getElementById(id)
const step = n => document.querySelector(`[data-step="${n}"]`)
const adjustButtons = () => [-10, -1, 1, 10].map(step)
const allButtons = () => [...adjustButtons(), $('auto'), $('standby')]

// What the fake server answers. Tests change these as they go.
let net, calls, widget, client
const commands = () => calls.filter(c => c.method)
const pilotPolls = () => calls.filter(c => c.url === API && !c.method)
const sensorPolls = () => calls.filter(c => c.url === HEADING || c.url === RUDDER || c.url === VARIATION)

function route(url, opts) {
  if (opts.method) return net.command(url, opts)
  if (url === API) return net.pilot()
  if (url === HEADING) return net.heading()
  if (url === RUDDER) return net.rudder()
  if (url === VARIATION) return net.variation()
  throw new Error(`unexpected fetch ${url}`)
}

beforeEach(() => {
  loadPage('autopilot/index.html')
  fakeClock()
  net = {
    pilot: () => reply({ state: 'auto', engaged: true, target: 0.1 }),
    heading: () => reply({ message: 'not found' }, 404),
    rudder: () => reply(null, 404),
    variation: () => reply(null, 404),
    command: () => reply({ state: 'ok' })
  }
  calls = fakeFetch(route)
  client = null
})

afterEach(async () => {
  widget?.stop()
  widget = null
  await flush()
  mock.timers.reset()
  unloadPage()
})

// Mounts the widget, with a fake host client unless `standalone`.
async function start({ standalone = false, ...clientOpts } = {}) {
  if (standalone) globalThis.__plotterextConnect = async () => { throw new Error('no host') }
  else client = useClient(fakeClient({ caps: ['signalk.stream', 'display', 'nightMode'], ...clientOpts }))
  widget = mount()
  await widget.host.ready
  await flush()
}
const pilotSays = body => { net.pilot = () => reply(body) }
// Changes what the server says and waits for the next poll to show it.
async function nextPoll(body) {
  pilotSays(body)
  await advance(1000)
}

test('the entry script mounts the widget', async () => {
  // Nothing ever answers, so nothing from this mount runs after the test.
  globalThis.__plotterextConnect = () => new Promise(() => {})
  globalThis.fetch = () => new Promise(() => {})
  await import('../public/autopilot/main.js')
  assert.equal($('state').textContent, 'No connection')
  assert.ok($('card').classList.contains('offline'))
})

test('renders state, heading, compass target and a port rudder bar', async () => {
  await start()
  client.stream({ path: 'navigation.headingMagnetic', value: 0.1 })
  client.stream({ path: 'steering.rudderAngle', value: rad(-17.5) })
  assert.equal($('state').textContent, 'auto')
  assert.equal($('hdg').textContent, '006')
  assert.equal($('tgtLabel').textContent, 'Target')
  assert.equal($('tgt').textContent, '006°M')
  assert.equal($('hdgRef').textContent, '°M')
  assert.match($('rud').textContent, /^1[78]° P$/)
  const fill = $('fill')
  assert.equal(fill.style.width, '25%')
  assert.equal(fill.style.left, '25%')
  assert.equal(fill.style.background, 'var(--port)')
  const card = $('card')
  assert.ok(card.classList.contains('engaged'))
  assert.ok(!card.classList.contains('offline'))
  assert.ok(!card.classList.contains('standby'))
  assert.ok($('auto').classList.contains('on'))
  assert.ok(!$('standby').classList.contains('on'))
})

test('with the magnetic variation known, heading and target are shown true', async () => {
  pilotSays({ state: 'auto', engaged: true, target: rad(149.8) })
  await start()
  client.stream({ path: 'navigation.headingMagnetic', value: rad(148.85) })
  assert.equal($('hdg').textContent, '149')
  assert.equal($('hdgRef').textContent, '°M')
  assert.equal($('tgt').textContent, '150°M')
  client.stream({ path: 'navigation.magneticVariation', value: rad(-10.87) })
  assert.equal($('hdg').textContent, '138')
  assert.equal($('hdgRef').textContent, '°T')
  assert.equal($('tgt').textContent, '139°T')
  // A variation reading is used for up to an hour, then the widget goes back to magnetic.
  for (let i = 0; i < 60; i++) {
    client.stream({ path: 'navigation.headingMagnetic', value: rad(148.85) })
    await advance(59000)
  }
  assert.equal($('hdgRef').textContent, '°T')
  await advance(60000)
  client.stream({ path: 'navigation.headingMagnetic', value: rad(148.85) })
  assert.equal($('hdgRef').textContent, '°M')
  assert.equal($('hdg').textContent, '149')
})

test('without a host stream, the variation comes from REST too', async () => {
  net.heading = () => reply({ value: rad(5) })
  net.variation = () => reply({ value: rad(-10) })
  await start({ standalone: true })
  assert.equal($('hdg').textContent, '355')
  assert.equal($('hdgRef').textContent, '°T')
  assert.equal($('tgt').textContent, '356°T')
})

test('messages show in the heading area, not squeezed into the state line', async () => {
  await start()
  const msg = $('msg')
  assert.ok(msg.parentElement.classList.contains('headings'))
  assert.equal(document.querySelector('header').contains(msg), false)
})

test('starboard rudder bar starts at the centre', async () => {
  await start()
  client.stream({ path: 'steering.rudderAngle', value: rad(17.5) })
  const fill = $('fill')
  assert.match($('rud').textContent, /^1[78]° S$/)
  assert.equal(fill.style.width, '25%')
  assert.equal(fill.style.left, '50%')
  assert.equal(fill.style.background, 'var(--stbd)')
})

test('wind mode shows the target as a wind angle to one side', async () => {
  pilotSays({ state: 'wind', engaged: true, target: -0.1 })
  await start()
  assert.equal($('state').textContent, 'wind')
  assert.equal($('tgtLabel').textContent, 'Wind angle')
  assert.equal($('tgt').textContent, '6° P')
  assert.ok(!$('auto').classList.contains('on'))
})

test('standby: shown as standby, course buttons locked', async () => {
  pilotSays({ state: 'standby', engaged: false, target: 0.1 })
  await start()
  assert.equal($('state').textContent, 'standby')
  assert.ok($('card').classList.contains('standby'))
  assert.ok($('standby').classList.contains('on'))
  for (const b of adjustButtons()) assert.equal(b.disabled, true)
  assert.equal($('auto').disabled, false)
  assert.equal($('standby').disabled, false)
  // A click on a disabled button sends nothing.
  step(1).click()
  await flush()
  assert.deepEqual(commands(), [])
})

test('course buttons locked when the pilot says it is not engaged', async () => {
  pilotSays({ state: 'auto', engaged: false, target: 0.1 })
  await start()
  for (const b of adjustButtons()) assert.equal(b.disabled, true)
  assert.equal($('auto').disabled, true) // already in auto
  assert.equal($('standby').disabled, false)
})

test('heading and rudder go stale after 10 s without readings', async () => {
  await start()
  client.stream({ path: 'navigation.headingMagnetic', value: 0.1 })
  client.stream({ path: 'steering.rudderAngle', value: rad(10) })
  await advance(9750)
  assert.equal($('hdg').textContent, '006')
  await advance(500)
  assert.equal($('hdg').textContent, '—')
  assert.equal($('rud').textContent, '—')
  assert.equal($('fill').style.width, '0px')
  assert.equal($('state').textContent, 'auto') // the pilot itself is still answering
})

test('stream values update heading and rudder; non-numbers are ignored', async () => {
  await start()
  assert.deepEqual(client.streamPaths, ['navigation.headingMagnetic', 'steering.rudderAngle', 'navigation.magneticVariation'])
  client.stream({ path: 'navigation.headingMagnetic', value: rad(90) })
  assert.equal($('hdg').textContent, '090')
  client.stream({ path: 'navigation.headingMagnetic', value: null })
  client.stream({ path: 'navigation.headingMagnetic', value: '180' })
  assert.equal($('hdg').textContent, '090')
  client.stream({ path: 'steering.rudderAngle', value: 0 })
  assert.equal($('rud').textContent, '0°')
})

test('a steady stream means no REST sensor polling', async () => {
  await start()
  const before = sensorPolls().length // one round at start
  for (let i = 0; i < 5; i++) {
    client.stream({ path: 'navigation.headingMagnetic', value: 0.1 })
    client.stream({ path: 'steering.rudderAngle', value: 0 })
    await advance(1000)
  }
  assert.equal(sensorPolls().length, before)
  // Once the stream has been quiet for more than 2.5 s, REST takes over.
  await advance(3000)
  assert.ok(sensorPolls().length > before)
})

test('without a host stream, heading and rudder come from REST', async () => {
  net.heading = () => reply({ value: rad(11) })
  net.rudder = () => reply({ value: rad(-5) })
  await start({ standalone: true })
  assert.equal(client, null)
  assert.equal($('hdg').textContent, '011')
  assert.equal($('rud').textContent, '5° P')
  const first = sensorPolls()
  assert.deepEqual(first.map(c => c.url), [HEADING, RUDDER, VARIATION])
  assert.equal(first[0].cache, 'no-store')
  assert.equal(first[0].credentials, 'same-origin')
  // Bad answers are skipped: a non-number value, a failed request.
  net.heading = () => reply({ value: 'n/a' })
  net.rudder = () => { throw new TypeError('network down') }
  await advance(10500)
  assert.equal($('hdg').textContent, '—')
  assert.equal($('rud').textContent, '—')
})

test('polls the pilot every second; failures and errors show no connection once stale', async () => {
  await start()
  assert.equal(pilotPolls().length, 1)
  assert.equal(pilotPolls()[0].cache, 'no-store')
  await advance(1000)
  assert.equal(pilotPolls().length, 2)
  net.pilot = () => reply({ message: 'busy' }, 503)
  await advance(2000)
  assert.equal($('state').textContent, 'auto') // last good answer is 2 s old: still fresh
  net.pilot = () => { throw new TypeError('network down') }
  await advance(2500)
  assert.equal($('state').textContent, 'No connection')
  assert.ok($('card').classList.contains('offline'))
  assert.equal($('tgt').textContent, '—')
})

test('course buttons lock once pilot data is older than 4 s', async () => {
  await start()
  for (const b of adjustButtons()) assert.equal(b.disabled, false)
  net.pilot = () => reply(null, 500)
  await advance(3750)
  for (const b of adjustButtons()) assert.equal(b.disabled, false)
  await advance(500)
  for (const b of adjustButtons()) assert.equal(b.disabled, true)
  assert.equal($('auto').disabled, true)
  assert.equal($('standby').disabled, false)
})

test('offline: only Standby can be pressed', async () => {
  net.pilot = () => reply({ state: 'off-line', engaged: false })
  await start()
  assert.equal($('state').textContent, 'No connection')
  for (const b of adjustButtons()) assert.equal(b.disabled, true)
  assert.equal($('auto').disabled, true)
  assert.equal($('standby').disabled, false)
  assert.ok(!$('standby').classList.contains('on'))
  $('standby').click()
  await flush()
  assert.equal(commands().length, 1)
  assert.equal(commands()[0].url, API + '/disengage')
})

test('each tap sends exactly one correct request', async () => {
  // In wind mode both the course buttons and Auto are available.
  pilotSays({ state: 'wind', engaged: true, target: 0.5 })
  await start()
  const expected = [
    [step(-10), 'PUT', '/target/adjust', { value: -10, units: 'deg' }, '−10°'],
    [step(-1), 'PUT', '/target/adjust', { value: -1, units: 'deg' }, '−1°'],
    [step(1), 'PUT', '/target/adjust', { value: 1, units: 'deg' }, '+1°'],
    [step(10), 'PUT', '/target/adjust', { value: 10, units: 'deg' }, '+10°'],
    [$('auto'), 'PUT', '/state', { value: 'auto' }, 'Auto']
  ]
  for (const [button, method, path, body, label] of expected) {
    const before = commands().length
    button.click()
    await flush()
    assert.equal(commands().length, before + 1, label)
    const c = commands().at(-1)
    assert.equal(c.url, API + path, label)
    assert.equal(c.method, method, label)
    assert.deepEqual(JSON.parse(c.body), body, label)
    assert.deepEqual(c.headers, { 'Content-Type': 'application/json' }, label)
    assert.equal(c.credentials, 'same-origin')
    assert.equal(c.cache, 'no-store')
    assert.ok(c.signal)
    assert.equal($('msg').textContent, label)
    assert.ok(!$('msg').classList.contains('error'))
  }
  $('standby').click()
  await flush()
  const c = commands().at(-1)
  assert.equal(commands().length, 6)
  assert.equal(c.url, API + '/disengage')
  assert.equal(c.method, 'POST')
  assert.equal(c.body, undefined)
  assert.deepEqual(c.headers, {})
  assert.equal($('msg').textContent, 'Standby')
  // Nothing is ever sent again on its own.
  await advance(30000)
  assert.equal(commands().length, 6)
})

test('while a request is out every button is locked and further taps send nothing', async () => {
  pilotSays({ state: 'wind', engaged: true, target: 0.5 })
  await start()
  const pending = deferred()
  net.command = () => pending.promise
  step(1).click()
  await flush()
  assert.equal(commands().length, 1)
  assert.ok(step(1).classList.contains('busy'))
  for (const b of allButtons()) assert.equal(b.disabled, true)
  // Even a click event delivered straight to a locked button is ignored.
  for (const b of allButtons()) b.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
  await advance(1000) // polls keep rendering; the lock holds
  for (const b of allButtons()) assert.equal(b.disabled, true)
  assert.equal(commands().length, 1)
  pending.resolve(reply({}))
  await flush()
  assert.ok(!step(1).classList.contains('busy'))
  for (const b of adjustButtons()) assert.equal(b.disabled, false)
  assert.equal($('msg').textContent, '+1°')
  assert.equal(commands().length, 1)
})

test('401 and 403 ask the user to log in', async () => {
  await start()
  for (const status of [401, 403]) {
    net.command = () => reply({ message: 'denied' }, status)
    step(-1).click()
    await flush()
    assert.equal($('msg').textContent, 'Log in to Signal K to steer')
    assert.ok($('msg').classList.contains('error'))
  }
  assert.equal(commands().length, 2)
})

test('a refusal shows the server message, or the status without JSON', async () => {
  await start()
  net.command = () => reply({ message: 'Autopilot not engaged' }, 400)
  step(1).click()
  await flush()
  assert.equal($('msg').textContent, 'Autopilot not engaged')
  net.command = () => replyNoJson(500)
  step(1).click()
  await flush()
  assert.equal($('msg').textContent, 'Refused (500)')
  net.command = () => reply({}, 500)
  step(1).click()
  await flush()
  assert.equal($('msg').textContent, 'Refused (500)')
  assert.equal(commands().length, 3)
})

test('no answer within 5 s aborts the request and says so; never retried', async () => {
  await start()
  let signal
  net.command = (_url, opts) => {
    signal = opts.signal
    return new Promise((_, no) => signal.addEventListener('abort', () => no(new DOMException('aborted', 'AbortError'))))
  }
  step(10).click()
  await flush()
  await advance(4750)
  assert.equal(signal.aborted, false)
  assert.equal($('msg').textContent, '')
  await advance(250)
  assert.equal(signal.aborted, true)
  assert.equal($('msg').textContent, 'No answer after +10°. Check the pilot.')
  assert.ok($('msg').classList.contains('error'))
  for (const b of adjustButtons()) assert.equal(b.disabled, false)
  await advance(30000)
  assert.equal(commands().length, 1)
})

test('a network error says the same and is not retried', async () => {
  await start()
  net.command = () => { throw new TypeError('fetch failed') }
  step(10).click()
  await flush()
  assert.equal($('msg').textContent, 'No answer after +10°. Check the pilot.')
  await advance(30000)
  assert.equal(commands().length, 1)
})

test('messages clear after their time: 4 s, 6 s for refusals, 8 s for no answer', async () => {
  await start()
  const cases = [
    [() => reply({}), '+1°', 4000],
    [() => reply({ message: 'no' }, 400), 'no', 6000],
    [() => { throw new TypeError('down') }, 'No answer after +1°. Check the pilot.', 8000]
  ]
  for (const [answer, text, ms] of cases) {
    net.command = answer
    step(1).click()
    await flush()
    assert.equal($('msg').textContent, text)
    await advance(ms - 250)
    assert.equal($('msg').textContent, text)
    await advance(250)
    assert.equal($('msg').textContent, '')
  }
})

test('a new message restarts the clearing timer', async () => {
  await start()
  step(1).click()
  await flush()
  await advance(3000)
  step(-1).click()
  await flush()
  await advance(3000)
  assert.equal($('msg').textContent, '−1°')
  await advance(1000)
  assert.equal($('msg').textContent, '')
})

test('long-press on the card opens the settings, not on a button, not if released early', async () => {
  await start()
  const card = $('card')
  pointer($('hdg'), 'pointerdown')
  await advance(900)
  assert.deepEqual(client.calls, ['ui.openConfigPanel'])
  pointer(step(1), 'pointerdown')
  await advance(2000)
  pointer(step(1), 'pointerup')
  assert.equal(client.calls.length, 1)
  pointer(card, 'pointerdown')
  await advance(500)
  pointer(card, 'pointerup')
  await advance(2000)
  assert.equal(client.calls.length, 1)
  // A press never sends a steering request.
  assert.deepEqual(commands(), [])
})

test('opacity: instance state first', async () => {
  await start({ state: { opacity: 0.5 }, display: { panelOpacity: 0.7 } })
  assert.equal(document.documentElement.style.getPropertyValue('--alpha'), '50%')
})

test('opacity: the host panel opacity without an own setting; colour scheme applied', async () => {
  await start({ state: {}, display: { panelOpacity: 0.7, colorScheme: 'dark' } })
  assert.equal(document.documentElement.style.getPropertyValue('--alpha'), '70%')
  assert.equal(document.documentElement.style.colorScheme, 'dark')
})

test('opacity: 88% by default', async () => {
  await start({ state: {}, display: {} })
  assert.equal(document.documentElement.style.getPropertyValue('--alpha'), '88%')
})

test('night class follows the host night mode', async () => {
  await start()
  const root = document.documentElement
  assert.equal(root.classList.contains('night'), false)
  client.emit('nightMode.changed', { enabled: true })
  assert.equal(root.classList.contains('night'), true)
  client.emit('nightMode.changed', { enabled: false })
  assert.equal(root.classList.contains('night'), false)
})

test('stop() while requests are in flight: nothing more is rendered or fetched', async () => {
  const pilot = deferred(), heading = deferred()
  net.pilot = () => pilot.promise
  net.heading = () => heading.promise
  await start()
  widget.stop()
  pilot.resolve(reply({ state: 'standby', engaged: false }))
  heading.resolve(reply({ value: 0.1 }))
  await flush()
  assert.equal($('state').textContent, 'No connection')
  assert.equal($('hdg').textContent, '—')
  const n = calls.length
  await advance(10000)
  assert.equal(calls.length, n)
  widget = null
})
