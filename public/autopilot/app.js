// Autopilot widget: shows the server's default autopilot (Autopilot v2 API) with
// heading and rudder, and offers -10, -1, +1, +10, Standby and Auto.
// Heading and target are shown true when the magnetic variation is known.
//
// Safety:
//  - one tap sends one request; it is never retried, queued or repeated;
//  - while a request is out, every steering button is locked;
//  - course buttons only work while the pilot is engaged and its data is fresh;
//  - Standby stays available whenever no request is out.
import { connectHost } from '../shared/host.js'
import {
  API, V1, POLL_MS, COMMAND_TIMEOUT_MS, pilotView, buttonRules, targetView, headingText, rudderBar,
  freshValue, reference, VARIATION_STALE_MS, adjustCommand, AUTO, STANDBY, refusalText, noAnswerText
} from './logic.js'

const SENSORS = { heading: 'navigation.headingMagnetic', rudder: 'steering.rudderAngle', variation: 'navigation.magneticVariation' }
const KEY_OF = Object.fromEntries(Object.entries(SENSORS).map(([k, p]) => [p, k]))
const REST_AFTER_MS = 2500 // ask over REST when the host's stream has been quiet this long

export function mount() {
  const doc = document
  const $ = id => doc.getElementById(id)
  const card = $('card'), adjustButtons = [...doc.querySelectorAll('[data-step]')]
  let pilot = null, pilotAt = 0, busy = false, stopped = false, msgTimer, pollTimer
  const sensor = { heading: { v: null, at: 0 }, rudder: { v: null, at: 0 }, variation: { v: null, at: 0 } }

  function say(text, error = false, ms = 4000) {
    const m = $('msg')
    m.textContent = text
    m.classList.toggle('error', error)
    clearTimeout(msgTimer)
    msgTimer = setTimeout(() => { m.textContent = '' }, ms)
  }

  function render() {
    const now = Date.now()
    const view = pilotView(pilot, pilotAt, now)
    card.classList.toggle('offline', !view.online)
    card.classList.toggle('engaged', view.engaged)
    card.classList.toggle('standby', view.online && !view.engaged)
    $('state').textContent = view.online ? view.state : 'No connection'

    const variation = freshValue(sensor.variation, now, VARIATION_STALE_MS)
    $('hdg').textContent = headingText(freshValue(sensor.heading, now), variation)
    $('hdgRef').textContent = '°' + reference(variation)
    const target = targetView(view, variation)
    $('tgtLabel').textContent = target.label
    $('tgt').textContent = target.text

    const bar = rudderBar(freshValue(sensor.rudder, now)), fill = $('fill')
    if (!bar) {
      $('rud').textContent = '—'
      fill.style.width = '0'
    } else {
      $('rud').textContent = bar.text
      fill.style.width = bar.width
      fill.style.left = bar.left
      fill.style.background = bar.port ? 'var(--port)' : 'var(--stbd)'
    }

    const allow = buttonRules(view, busy)
    adjustButtons.forEach(b => { b.disabled = !allow.adjust })
    $('auto').disabled = !allow.auto
    $('standby').disabled = !allow.standby
    $('auto').classList.toggle('on', view.state === 'auto')
    $('standby').classList.toggle('on', view.online && view.state === 'standby')
  }

  async function poll() {
    try {
      const r = await fetch(API, { cache: 'no-store', credentials: 'same-origin' })
      if (r.ok) { pilot = await r.json(); pilotAt = Date.now() }
    } catch { /* shown as "No connection" once the data is stale */ }
    if (stopped) return
    render()
    pollTimer = setTimeout(poll, POLL_MS)
  }

  async function pollSensors() {
    for (const [key, path] of Object.entries(SENSORS)) {
      try {
        const r = await fetch(V1 + path.replace('.', '/'), { cache: 'no-store', credentials: 'same-origin' })
        const j = r.ok ? await r.json() : null
        if (typeof j?.value === 'number') sensor[key] = { v: j.value, at: Date.now() }
      } catch { /* hidden once stale */ }
    }
    if (!stopped) render()
  }

  // Sends one request. Never retried: after a failure the user decides what to do.
  async function send({ label, method, path, body }, button) {
    if (busy) return
    busy = true
    button.classList.add('busy')
    render()
    const ac = new AbortController(), limit = setTimeout(() => ac.abort(), COMMAND_TIMEOUT_MS)
    try {
      const r = await fetch(API + path, {
        method, credentials: 'same-origin', cache: 'no-store', signal: ac.signal,
        headers: body ? { 'Content-Type': 'application/json' } : {},
        body: body ? JSON.stringify(body) : undefined
      })
      if (r.ok) say(label)
      else {
        let message = ''
        try { message = (await r.json()).message } catch { /* no JSON body */ }
        say(refusalText(r.status, message), true, 6000)
      }
    } catch {
      say(noAnswerText(label), true, 8000)
    } finally {
      clearTimeout(limit)
      busy = false
      button.classList.remove('busy')
      render()
    }
  }

  adjustButtons.forEach(b => b.addEventListener('click', () => send(adjustCommand(Number(b.dataset.step)), b)))
  $('auto').addEventListener('click', e => send(AUTO, e.currentTarget))
  $('standby').addEventListener('click', e => send(STANDBY, e.currentTarget))

  const host = connectHost({
    pressTarget: card,
    ignore: 'button',
    paths: Object.values(SENSORS),
    onValue: ev => {
      if (typeof ev.value !== 'number') return
      sensor[KEY_OF[ev.path]] = { v: ev.value, at: Date.now() }
      render()
    }
  })

  render()
  poll()
  pollSensors()
  // REST keeps the readings fresh when there is no host stream (standalone, or a gap in the stream).
  const restTimer = setInterval(() => {
    if (Date.now() - Math.min(sensor.heading.at, sensor.rudder.at) > REST_AFTER_MS) pollSensors()
  }, 1000)

  return {
    host,
    stop() {
      stopped = true
      clearTimeout(pollTimer)
      clearTimeout(msgTimer)
      clearInterval(restTimer)
      host.stop()
    }
  }
}
