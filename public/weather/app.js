// Weather widgets, one page for three widgets chosen by ?kind=:
//  - wind:  wind and gust now, and a 48 h chart;
//  - waves: wave height and period now, and a 48 h chart;
//  - info:  six tiles (CAPE, rain, air, pressure, water, sky).
// The forecast is for the boat's position, from this Signal K server's weather
// API; CAPE, rain and water temperature come from the openmeteo-signalk plugin
// when it is installed. Read-only: it never changes anything on the server.
import { connectHost } from '../shared/host.js'
import {
  KEEP_MS, parseKind, num, fmt, dayName, whenLabel, forecastUrl, seriesUrl, seriesMap, needsFetch,
  parseForecast, nowHtml, noForecastHtml, chartLines, chartMax, peakIndex, linePath, pinIndex, infoTiles, tileHtml
} from './logic.js'

const NS = 'http://www.w3.org/2000/svg'
const PIN_MS = 5000 // a picked hour returns to "now" after this long

export function mount() {
  const doc = document
  const $ = id => doc.getElementById(id)
  const kind = parseKind(window.location.search)
  doc.documentElement.classList.add(`kind-${kind}`)
  const el = (tag, attrs, parent, text) => {
    const e = doc.createElementNS(NS, tag)
    for (const k in attrs) e.setAttribute(k, attrs[k])
    if (text !== undefined) e.textContent = text
    parent.appendChild(e)
    return e
  }

  let data = null, fetchedAt = 0, fetchedPos = null, pinned = null, pinTimer

  async function getJSON(url) {
    const r = await fetch(url, { cache: 'no-store', credentials: 'same-origin' })
    if (!r.ok) throw new Error(String(r.status))
    return r.json()
  }
  async function position() {
    const p = await getJSON('/signalk/v1/api/vessels/self/navigation/position/value')
    if (typeof p?.latitude !== 'number') throw new Error('no position')
    return p
  }
  const series = measure => getJSON(seriesUrl(measure)).then(seriesMap, () => new Map())

  async function load(force = false) {
    let pos
    try { pos = await position() } catch { pos = fetchedPos }
    if (!pos) return
    if (!needsFetch({ force, pos, fetchedPos, fetchedAt, now: Date.now() })) return
    try {
      const pts = await getJSON(forecastUrl(pos))
      const [cape, rainP, rain, water] = kind === 'info'
        ? await Promise.all([series('storm.energy'), series('precipitation.probability'), series('precipitation.rain'),
          getJSON('/signalk/v1/api/vessels/self/environment/forecast/water/temperature').then(j => j.value, () => null)])
        : [new Map(), new Map(), new Map(), null]
      const hours = parseForecast(pts, { cape, rainP, rain }, Date.now())
      if (hours.length) { data = { hours, water }; fetchedAt = Date.now(); fetchedPos = pos }
    } catch { /* keep the last forecast, shown for up to KEEP_MS */ }
    draw()
  }

  function drawChart() {
    const svg = $('chart'), W = svg.clientWidth, H = svg.clientHeight
    svg.innerHTML = ''
    if (W < 40 || H < 30) return
    const hs = data.hours, n = hs.length, top = 12, bottom = H - 12
    const x = i => (n > 1 ? (i / (n - 1)) * W : 0)
    const lines = chartLines(hs, kind)
    const ymax = chartMax(lines, kind)
    const y = v => bottom - (v / ymax) * (bottom - top)
    const ax = el('g', { class: 'axis' }, svg)
    el('line', { x1: 0, x2: W, y1: bottom, y2: bottom }, ax)
    el('line', { x1: 0, x2: W, y1: y(ymax / 2), y2: y(ymax / 2), 'stroke-dasharray': '2 3' }, ax)
    el('text', { x: 0, y: y(ymax / 2) - 2 }, ax, `${Math.round(ymax / 2)}${kind === 'wind' ? ' kn' : ''}`)
    // Day names at midnight, "12p" at noon where it fits.
    hs.forEach((h, i) => {
      const hr = h.t.getHours()
      if (i > 0 && hr === 0) {
        el('line', { class: 'day', x1: x(i), x2: x(i), y1: top - 4, y2: bottom }, ax)
        el('text', { x: x(i) + 2, y: H - 1 }, ax, dayName(h.t))
      } else if (hr === 12 && x(i) > 16 && x(i) < W - 12) el('text', { x: x(i), y: H - 1, 'text-anchor': 'middle' }, ax, '12p')
    })
    for (const l of lines) {
      const pts = l.v.map((v, i) => (num(v) ? [x(i), y(v)] : null)).filter(Boolean)
      if (pts.length < 2) continue
      const d = linePath(pts)
      if (l.area) el('path', { d: `${d}L${pts.at(-1)[0].toFixed(1)},${bottom}L${pts[0][0].toFixed(1)},${bottom}Z`, fill: l.color, opacity: 0.22 }, svg)
      el('path', { d, fill: 'none', stroke: l.color, 'stroke-width': l.area ? 2 : 1.3, 'stroke-dasharray': l.dash || '', 'stroke-linejoin': 'round', opacity: l.area ? 1 : 0.75 }, svg)
    }
    // Legend top-left; the peak labelled (gusts for wind, height for waves).
    const legend = el('text', { class: 'legend', x: 0, y: 8 }, svg)
    lines.forEach((l, k) => {
      const s = el('tspan', { fill: l.color, dx: k ? 8 : 0 }, legend, `${l.dash ? '┄' : '━'} ${l.name}`)
      if (!l.area) s.setAttribute('opacity', 0.8)
    })
    const peakOf = kind === 'wind' ? lines[1].v : lines[0].v
    const pi = peakIndex(peakOf)
    if (pi >= 0) el('text', { class: 'peak', x: Math.min(Math.max(x(pi), 10), W - 10), y: y(peakOf[pi]) - 3, 'text-anchor': 'middle' }, svg, fmt(peakOf[pi], kind === 'wind' ? 0 : 1))
    if (pinned !== null) el('line', { class: 'cross', x1: x(pinned), x2: x(pinned), y1: top - 4, y2: bottom }, svg)
  }

  function draw() {
    if (!data || Date.now() - fetchedAt > KEEP_MS) {
      if (kind === 'info') $('tiles').innerHTML = noForecastHtml(kind)
      else { $('now').innerHTML = noForecastHtml(kind); $('chart').innerHTML = '' }
      return
    }
    if (kind === 'info') { $('tiles').innerHTML = infoTiles(data).map(tileHtml).join(''); return }
    if (pinned !== null && pinned >= data.hours.length) pinned = null
    const i = pinned ?? 0
    $('now').innerHTML = nowHtml(kind, data.hours[i], pinned === null ? null : whenLabel(data.hours[i].t))
    drawChart()
  }

  // Tap or hover the chart to read any hour; it returns to now after PIN_MS or on leaving.
  const box = $('chartBox')
  function pin(e) {
    if (!data) return
    pinned = pinIndex(e.clientX, box.getBoundingClientRect(), data.hours.length)
    clearTimeout(pinTimer)
    pinTimer = setTimeout(() => { pinned = null; draw() }, PIN_MS)
    draw()
  }
  box.addEventListener('pointermove', e => { if (e.pointerType === 'mouse' || e.buttons) pin(e) })
  box.addEventListener('pointerdown', pin)
  box.addEventListener('pointerleave', e => {
    if (e.pointerType !== 'mouse') return
    pinned = null
    clearTimeout(pinTimer)
    draw()
  })
  const resize = new ResizeObserver(() => draw())
  resize.observe(doc.body)

  const host = connectHost({ ignore: '#chartBox', onNight: () => draw() })

  draw()
  const loaded = load(true)
  const loadTimer = setInterval(load, 60e3)
  const drawTimer = setInterval(draw, 60e3)

  return {
    host,
    loaded,
    stop() {
      clearInterval(loadTimer)
      clearInterval(drawTimer)
      clearTimeout(pinTimer)
      resize.disconnect()
      host.stop()
    }
  }
}
