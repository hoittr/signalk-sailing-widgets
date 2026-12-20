// Wind widget: a boat-relative dial (bow always up) with apparent and true wind
// needles, a fading band showing how far each has swung recently, and the
// numbers in the corners. Read-only: it never sends anything to the server.
import { connectHost } from '../shared/host.js'
import {
  STALE_MS, deg, wrap, knots, side, arc, ticks, labels, envelope, feed, decay, bandPath, needleRotation, trueWind
} from './logic.js'

const V1 = '/signalk/v1/api/vessels/self/'
const NS = 'http://www.w3.org/2000/svg'
const PATHS = {
  angleApparent: 'environment.wind.angleApparent',
  speedApparent: 'environment.wind.speedApparent',
  angleTrueWater: 'environment.wind.angleTrueWater',
  speedTrue: 'environment.wind.speedTrue',
  stw: 'navigation.speedThroughWater',
  sog: 'navigation.speedOverGround'
}
const REST_GROUPS = ['environment/wind', 'navigation'] // fetched when the host's stream is quiet
const BAND_R1 = 44, BAND_R2 = 87

export function mount() {
  const doc = document
  const $ = id => doc.getElementById(id)
  const el = (tag, attrs, parent, text) => {
    const e = doc.createElementNS(NS, tag)
    for (const k in attrs) e.setAttribute(k, attrs[k])
    if (text !== undefined) e.textContent = text
    parent.appendChild(e)
    return e
  }

  // Static dial: track, close-hauled zones, ticks, labels.
  const ring = $('ring')
  el('circle', { class: 'track', r: 92 }, ring)
  el('path', { class: 'zone port', d: arc(92, -60, -20) }, ring)
  el('path', { class: 'zone stbd', d: arc(92, 20, 60) }, ring)
  for (const t of ticks()) el('line', { class: t.cls, x1: t.x1, y1: t.y1, x2: t.x2, y2: t.y2 }, ring)
  for (const l of labels()) el('text', { class: 'lbl', x: l.x, y: l.y }, ring, l.text)

  // Latest readings by Signal K path: { v, at } in SI units.
  const readings = {}
  const set = (path, v) => { if (typeof v === 'number' && isFinite(v)) readings[path] = { v, at: Date.now() } }
  const fresh = path => (readings[path] && Date.now() - readings[path].at < STALE_MS ? readings[path].v : null)

  const envA = envelope(), envT = envelope()
  const shown = { a: null, t: null }
  let lastA = 0, lastT = 0, streamAt = 0

  function turn(id, key, a) {
    const g = $(id)
    if (a === null) { g.classList.add('off'); return }
    shown[key] = needleRotation(shown[key], a)
    g.classList.remove('off')
    g.style.transform = `rotate(${shown[key]}deg)`
  }
  const band = (id, env, on) => $(id).setAttribute('d', bandPath(env, on, BAND_R1, BAND_R2) ?? '')

  function render() {
    const now = Date.now()
    const v = {}
    for (const k in PATHS) v[k] = fresh(PATHS[k])
    const awa = v.angleApparent === null ? null : wrap(deg(v.angleApparent))
    // Feed the apparent envelope once per new reading; true wind at most every 400 ms.
    const aAt = awa === null ? 0 : readings[PATHS.angleApparent].at
    if (awa !== null && aAt !== lastA) { lastA = aAt; feed(envA, awa, now) } else decay(envA, now)
    const tw = trueWind(v)
    if (tw && now - lastT > 400) { lastT = now; feed(envT, tw.a, now) } else decay(envT, now)

    turn('aNeedle', 'a', awa)
    band('aBand', envA, awa !== null)
    turn('tNeedle', 't', tw ? tw.a : null)
    band('tBand', envT, !!tw)
    $('aws').textContent = knots(v.speedApparent)
    $('awa').textContent = awa === null ? '—' : side(awa)
    $('tws').textContent = tw ? knots(tw.s) : '—'
    $('twa').textContent = tw ? side(tw.a) : '—'
    $('note').textContent = tw ? tw.from : ''
    // Start a new envelope when the wind comes back after a gap.
    if (awa === null) envA.cur = null
    if (!tw) envT.cur = null
  }

  async function poll() {
    if (Date.now() - streamAt < 2500) return
    for (const group of REST_GROUPS) {
      try {
        const j = await (await fetch(V1 + group, { cache: 'no-store', credentials: 'same-origin' })).json()
        for (const p of Object.values(PATHS)) {
          const dot = p.lastIndexOf('.')
          if (p.slice(0, dot).replace('.', '/') === group && j?.[p.slice(dot + 1)]) set(p, j[p.slice(dot + 1)].value)
        }
      } catch { /* ignored once stale */ }
    }
  }

  const host = connectHost({
    paths: Object.values(PATHS),
    onValue: ev => { streamAt = Date.now(); set(ev.path, ev.value) }
  })

  poll()
  const pollTimer = setInterval(poll, 1000)
  const renderTimer = setInterval(render, 250)
  render()

  return {
    host,
    render,
    stop() {
      clearInterval(pollTimer)
      clearInterval(renderTimer)
      host.stop()
    }
  }
}
