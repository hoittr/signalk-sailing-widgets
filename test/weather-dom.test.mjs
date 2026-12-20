// Tests for the weather widget page (public/weather/app.js) in jsdom: the
// wind, waves and info kinds, chart drawing, picking an hour on the chart,
// and when the forecast is fetched again. Times are checked in UTC.
process.env.TZ = 'UTC'

import { test, beforeEach, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import {
  loadPage, unloadPage, fakeClock, advance, flush, fakeFetch, fakeClient, useClient,
  reply, deferred, pointer, FakeResizeObserver, START
} from './helpers.mjs'
import { mount } from '../public/weather/app.js'

const POS = '/signalk/v1/api/vessels/self/navigation/position/value'
const FORECAST = '/signalk/v2/api/weather/forecasts/point'
const SERIES = '/plugins/openmeteo-signalk/forecast?measure='
const WATER = '/signalk/v1/api/vessels/self/environment/forecast/water/temperature'
const H = 3600e3
const $ = id => document.getElementById(id)
const day = d => d.toLocaleDateString([], { weekday: 'short' })
const hourAt = i => new Date(START + i * H) // forecast hour i from the start (Monday 10:00 UTC)

// `n` forecast points an hour apart from `from`, with fields changed by `f(i)`.
function points(n, from = START, f = () => ({})) {
  return Array.from({ length: n }, (_, i) => ({
    date: new Date(from + i * H).toISOString(),
    description: 'Cloudy',
    wind: { speedTrue: 5 + (i % 5), gust: 8 + (i % 7), directionTrue: Math.PI / 2 },
    water: { waveSignificantHeight: 1 + (i % 4) / 10, wavePeriod: 6, waveDirection: Math.PI },
    outside: { temperature: 300, pressure: 101300, cloudCover: 0.5, horizontalVisibility: 18520 },
    ...f(i)
  }))
}

let net, calls, widget, client
const forecastCalls = () => calls.filter(c => c.url.startsWith(FORECAST))

function setUp(query, { width = 470, height = 100 } = {}) {
  loadPage('weather/index.html', query)
  setSize(width, height)
  // jsdom does no layout: give the chart box a size for picking hours.
  $('chartBox').getBoundingClientRect = () => ({ left: 0, top: 0, width: 470, height: 100, right: 470, bottom: 100 })
}
// jsdom does no layout: give the chart a size by hand.
function setSize(width, height) {
  const svg = $('chart')
  Object.defineProperty(svg, 'clientWidth', { value: width, configurable: true })
  Object.defineProperty(svg, 'clientHeight', { value: height, configurable: true })
}

beforeEach(() => {
  fakeClock()
  net = {
    pos: () => reply({ latitude: 12.5, longitude: -61.4 }),
    forecast: () => reply(points(60)),
    series: measure => reply({ data: [[START, { 'storm.energy': 1200, 'precipitation.probability': 0.5, 'precipitation.rain': 2.54 }[measure]]] }),
    water: () => reply({ value: 300 })
  }
  installFetch()
  client = null
})

// The fake server; answers come from `net`, which tests change as they go.
function installFetch() {
  calls = fakeFetch(url => {
    if (url === POS) return net.pos()
    if (url.startsWith(FORECAST)) return net.forecast(url)
    if (url.startsWith(SERIES)) return net.series(new URLSearchParams(url.split('?')[1]).get('measure'))
    if (url === WATER) return net.water()
    throw new Error(`unexpected fetch ${url}`)
  })
}

afterEach(async () => {
  widget?.stop()
  widget = null
  await flush()
  mock.timers.reset()
  unloadPage()
})

async function start(opts = { caps: ['nightMode'] }) {
  client = useClient(fakeClient(opts))
  widget = mount()
  await widget.host.ready
  await widget.loaded
  await flush()
}
const chartTexts = () => [...$('chart').querySelectorAll('.axis text')].map(t => t.textContent)

test('the entry script mounts the widget', async () => {
  setUp('?kind=waves')
  globalThis.__plotterextConnect = () => new Promise(() => {})
  globalThis.fetch = () => new Promise(() => {})
  await import('../public/weather/main.js')
  assert.ok(document.documentElement.classList.contains('kind-waves'))
  assert.match($('now').innerHTML, /No forecast/)
})

test('unknown kind falls back to wind', async () => {
  setUp('?kind=tides')
  await start()
  assert.ok(document.documentElement.classList.contains('kind-wind'))
})

test('wind: now column and the 48 h chart', async () => {
  setUp('?kind=wind')
  await start()
  assert.ok(document.documentElement.classList.contains('kind-wind'))
  const now = $('now').innerHTML
  assert.match(now, /<div class="label">Wind<\/div><div class="when">Now<\/div>/)
  assert.match(now, /<div class="big">10<small>kn<\/small>/) // 5 m/s
  assert.match(now, /<span class="dim">E<\/span>/)
  const first = forecastCalls()[0]
  assert.equal(first.url, `${FORECAST}?lat=12.5000&lon=-61.4000&count=48`)
  assert.equal(first.cache, 'no-store')
  // The wind kind never asks for the extra series.
  assert.equal(calls.filter(c => c.url.startsWith(SERIES) || c.url === WATER).length, 0)

  const svg = $('chart')
  // Axis: baseline, mid line, mid label in knots (scale top 30 kn).
  const axis = svg.querySelector('g.axis')
  assert.equal(axis.querySelectorAll('line').length, 2 + 2) // two axis lines and two day lines
  assert.equal(chartTexts()[0], '15 kn')
  // Midnights at hours 14 and 38 get a day line and the day name.
  const dayLines = [...axis.querySelectorAll('line.day')]
  assert.equal(dayLines.length, 2)
  assert.equal(Number(dayLines[0].getAttribute('x1')), (14 / 47) * 470)
  assert.ok(chartTexts().includes(day(hourAt(14))))
  assert.ok(chartTexts().includes(day(hourAt(38))))
  // Noon at hours 2 and 26 is labelled.
  assert.deepEqual(chartTexts().filter(t => t === '12p').length, 2)
  // Wind area and line, gust line.
  const paths = [...svg.querySelectorAll(':scope > path')]
  assert.equal(paths.length, 3)
  assert.equal(paths[0].getAttribute('opacity'), '0.22')
  assert.equal(paths[1].getAttribute('stroke-dasharray'), '')
  assert.equal(paths[2].getAttribute('stroke-dasharray'), '3 2')
  // Legend and the gust peak (14 m/s first reached at hour 6).
  const legend = [...svg.querySelectorAll('.legend tspan')]
  assert.deepEqual(legend.map(t => t.textContent), ['━ Wind', '┄ Gust'])
  assert.equal(legend[0].getAttribute('dx'), '0')
  assert.equal(legend[1].getAttribute('dx'), '8')
  assert.equal(legend[0].getAttribute('opacity'), null)
  assert.equal(legend[1].getAttribute('opacity'), '0.8')
  const peak = svg.querySelector('.peak')
  assert.equal(peak.textContent, '27')
  assert.equal(Number(peak.getAttribute('x')), (6 / 47) * 470)
  assert.equal(svg.querySelector('.cross'), null)
})

test('waves: now column and chart with a shared scale', async () => {
  setUp('?kind=waves')
  await start()
  const now = $('now').innerHTML
  assert.match(now, /<div class="label">Waves<\/div>/)
  assert.match(now, /3\.3<small>ft<\/small>/)
  assert.match(now, /6<span class="dim"> s<\/span>/)
  assert.match(now, /<span class="dim">S<\/span>/)
  assert.equal(chartTexts()[0], '4') // scale top 7 (period 6 s plus headroom), no unit
  const legend = [...$('chart').querySelectorAll('.legend tspan')].map(t => t.textContent)
  assert.deepEqual(legend, ['━ ft', '┄ s'])
  assert.equal($('chart').querySelector('.peak').textContent, '4.3') // 1.3 m
})

test('info: six tiles with CAPE, rain and water from the extra series', async () => {
  setUp('?kind=info')
  await start()
  const measures = calls.filter(c => c.url.startsWith(SERIES)).map(c => new URLSearchParams(c.url.split('?')[1]).get('measure'))
  assert.deepEqual(measures.sort(), ['precipitation.probability', 'precipitation.rain', 'storm.energy'])
  assert.equal(calls.filter(c => c.url === WATER).length, 1)
  const tiles = [...$('tiles').querySelectorAll('.tile')]
  assert.equal(tiles.length, 6)
  assert.deepEqual(tiles.map(t => t.querySelector('.label').textContent), ['CAPE', 'Rain 24 h', 'Air', 'Pressure', 'Water', 'Sky'])
  assert.equal(tiles[0].querySelector('.v').textContent, '1200J/kg')
  assert.ok(tiles[0].classList.contains('alert'))
  assert.equal(tiles[1].querySelector('.v').textContent, '50%')
  assert.equal(tiles[1].querySelector('.d').textContent, `0.10 in · peak ${day(hourAt(0))} 10a`)
  assert.equal(tiles[4].querySelector('.v').textContent, '80°F')
  assert.equal(tiles[5].querySelector('.d').textContent, 'Cloudy · vis 10 nm')
  // The info kind draws no chart.
  assert.equal($('now').innerHTML, '')
})

test('info: missing extra series and water still give tiles', async () => {
  setUp('?kind=info')
  net.series = () => reply({}, 404)
  net.water = () => { throw new TypeError('network down') }
  await start()
  const tiles = [...$('tiles').querySelectorAll('.tile')]
  assert.equal(tiles.length, 6)
  assert.equal(tiles[0].querySelector('.d').textContent, 'No data')
  assert.equal(tiles[1].querySelector('.v').textContent, '—')
  assert.equal(tiles[4].querySelector('.v').textContent, '—°F')
})

test('info: no forecast', async () => {
  setUp('?kind=info')
  net.forecast = () => reply({ message: 'no provider' }, 501)
  await start()
  assert.equal($('tiles').innerHTML, '<div class="tile"><div class="label">Weather</div><div class="d">No forecast</div></div>')
})

test('no position: no forecast is fetched', async () => {
  setUp('?kind=wind')
  net.pos = () => reply({ message: 'none' }, 404)
  await start()
  assert.equal($('now').innerHTML, '<div class="label">Wind</div><div class="when">No forecast</div>')
  assert.equal($('chart').innerHTML, '')
  assert.equal(forecastCalls().length, 0)
})

test('a position without a latitude counts as no position', async () => {
  setUp('?kind=waves')
  net.pos = () => reply({ longitude: 1 })
  await start()
  assert.equal($('now').innerHTML, '<div class="label">Waves</div><div class="when">No forecast</div>')
  assert.equal(forecastCalls().length, 0)
})

test('forecast request failing or empty: no forecast', async () => {
  setUp('?kind=wind')
  net.forecast = () => { throw new TypeError('network down') }
  await start()
  assert.match($('now').innerHTML, /No forecast/)
  widget.stop()
  unloadPage()

  setUp('?kind=wind')
  installFetch() // the page change removed the fake fetch
  net.forecast = () => reply([])
  await start()
  assert.match($('now').innerHTML, /No forecast/)
  assert.equal(forecastCalls().length, 1)
})

test('the last forecast is kept on failures, but not for more than 2 h', async () => {
  setUp('?kind=wind')
  await start()
  net.forecast = () => reply({}, 500)
  await advance(10 * 60e3, 60e3) // refresh due: the fetch fails
  assert.equal(forecastCalls().length, 2)
  assert.match($('now').innerHTML, /when">Now</)
  net.pos = () => { throw new TypeError('network down') }
  await advance(2 * H - 10 * 60e3 - 60e3, 60e3)
  assert.match($('now').innerHTML, /when">Now</) // just under 2 h old
  await advance(2 * 60e3, 60e3)
  assert.match($('now').innerHTML, /No forecast/)
  assert.equal($('chart').innerHTML, '')
  // Without a position the last known one is used for retries.
  assert.ok(forecastCalls().at(-1).url.includes('lat=12.5000'))
})

test('fetched again once the boat moves or after 10 minutes, not before', async () => {
  setUp('?kind=wind')
  await start()
  assert.equal(forecastCalls().length, 1)
  await advance(3 * 60e3, 60e3)
  assert.equal(forecastCalls().length, 1)
  net.pos = () => reply({ latitude: 12.7, longitude: -61.4 })
  await advance(60e3, 60e3)
  assert.equal(forecastCalls().length, 2)
  assert.ok(forecastCalls()[1].url.includes('lat=12.7000'))
  await advance(9 * 60e3, 60e3)
  assert.equal(forecastCalls().length, 2)
  await advance(60e3, 60e3)
  assert.equal(forecastCalls().length, 3)
})

test('too small a chart draws nothing, but the now column still shows', async () => {
  setUp('?kind=wind', { width: 39, height: 100 })
  await start()
  assert.match($('now').innerHTML, /when">Now</)
  assert.equal($('chart').innerHTML, '')
  setSize(470, 29)
  FakeResizeObserver.all[0].fire()
  assert.equal($('chart').innerHTML, '')
  setSize(470, 30)
  FakeResizeObserver.all[0].fire()
  assert.notEqual($('chart').innerHTML, '')
})

test('one hour only: no lines, the peak kept inside the chart', async () => {
  setUp('?kind=waves')
  net.forecast = () => reply(points(1))
  await start()
  assert.equal($('chart').querySelectorAll(':scope > path').length, 0)
  assert.equal($('chart').querySelector('.peak').getAttribute('x'), '10')
})

test('no gusts: the gust line and the peak label are left out', async () => {
  setUp('?kind=wind')
  net.forecast = () => reply(points(48, START, i => ({ wind: { speedTrue: 5 + i % 3 } })))
  await start()
  assert.equal($('chart').querySelectorAll(':scope > path').length, 2) // wind area and line
  assert.equal($('chart').querySelector('.peak'), null)
  assert.match($('now').innerHTML, /G<\/span> —/)
  assert.doesNotMatch($('now').innerHTML, /arrow/)
})

test('midnight first and noon last get no labels; the peak stays off the right edge', async () => {
  mock.timers.reset()
  const midnight = Date.UTC(2026, 0, 5, 0, 0)
  fakeClock(midnight)
  setUp('?kind=wind')
  net.forecast = () => reply(points(13, midnight, i => ({ wind: { speedTrue: i, gust: i } })))
  await start()
  assert.equal($('chart').querySelectorAll('line.day').length, 0)
  assert.deepEqual(chartTexts(), ['13 kn']) // only the mid label
  assert.equal($('chart').querySelector('.peak').getAttribute('x'), '460')
})

test('noon first gets no label: too close to the left edge', async () => {
  mock.timers.reset()
  const noon = Date.UTC(2026, 0, 5, 12, 0)
  fakeClock(noon)
  setUp('?kind=wind')
  net.forecast = () => reply(points(3, noon))
  await start()
  assert.deepEqual(chartTexts().filter(t => t === '12p'), [])
})

test('hover with a mouse picks an hour, with a crosshair and its time', async () => {
  setUp('?kind=wind')
  await start()
  pointer($('chart'), 'pointermove', { pointerType: 'mouse', clientX: 150 }) // hour 15
  const when = $('now').querySelector('.when')
  assert.ok(when.classList.contains('pinned'))
  assert.equal(when.textContent, `${day(hourAt(15))} 1a`)
  const cross = $('chart').querySelector('line.cross')
  assert.equal(Number(cross.getAttribute('x1')), (15 / 47) * 470)
  // The mouse leaving the chart returns to now at once.
  pointer($('chartBox'), 'pointerleave', { pointerType: 'mouse' })
  assert.equal($('now').querySelector('.when').textContent, 'Now')
  assert.equal($('chart').querySelector('line.cross'), null)
})

test('touch: a tap picks an hour; dragging moves it; it returns to now after 5 s', async () => {
  setUp('?kind=wind')
  await start()
  // A touch moving without contact does nothing.
  pointer($('chart'), 'pointermove', { pointerType: 'touch', buttons: 0, clientX: 300 })
  assert.equal($('now').querySelector('.when').textContent, 'Now')
  pointer($('chart'), 'pointerdown', { pointerType: 'touch', buttons: 1, clientX: 0 })
  assert.equal($('now').querySelector('.when').textContent, `${day(hourAt(0))} 10a`)
  pointer($('chart'), 'pointermove', { pointerType: 'touch', buttons: 1, clientX: 470 })
  assert.equal($('now').querySelector('.when').textContent, `${day(hourAt(47))} 9a`)
  // Lifting the finger off the chart keeps the picked hour.
  pointer($('chartBox'), 'pointerleave', { pointerType: 'touch' })
  assert.ok($('now').querySelector('.when').classList.contains('pinned'))
  await advance(4750)
  assert.ok($('now').querySelector('.when').classList.contains('pinned'))
  await advance(250)
  assert.equal($('now').querySelector('.when').textContent, 'Now')
  assert.equal($('chart').querySelector('line.cross'), null)
  // Pressing on the chart is not a long-press for the settings.
  pointer($('chart'), 'pointerdown', { pointerType: 'touch', buttons: 1, clientX: 10 })
  await advance(1000)
  assert.deepEqual(client.calls, [])
})

test('a press elsewhere on the widget still opens the settings', async () => {
  setUp('?kind=wind')
  await start()
  pointer($('now'), 'pointerdown', { pointerType: 'touch' })
  await advance(900)
  assert.deepEqual(client.calls, ['ui.openConfigPanel'])
})

test('pointing at the chart before the forecast arrives does nothing', async () => {
  setUp('?kind=wind')
  const pos = deferred()
  net.pos = () => pos.promise
  client = useClient(fakeClient())
  widget = mount()
  await widget.host.ready
  pointer($('chart'), 'pointerdown', { pointerType: 'touch', buttons: 1, clientX: 100 })
  assert.match($('now').innerHTML, /No forecast/)
  pos.resolve(reply({ latitude: 1, longitude: 2 }))
  await widget.loaded
  assert.equal($('now').querySelector('.when').textContent, 'Now')
})

test('a picked hour beyond a shorter new forecast returns to now', async () => {
  setUp('?kind=wind')
  await start()
  net.pos = () => reply({ latitude: 13, longitude: -61.4 })
  net.forecast = () => reply(points(5))
  // Keep picking the last hour until the next load (every 60 s) brings 5 hours.
  for (let t = 0; t < 60e3; t += 4000) {
    pointer($('chart'), 'pointermove', { pointerType: 'mouse', clientX: 470 })
    await advance(4000, 4000)
  }
  assert.equal(forecastCalls().length, 2)
  assert.equal($('now').querySelector('.when').textContent, 'Now')
})

test('night mode changes redraw the chart', async () => {
  setUp('?kind=wind')
  await start()
  const x2 = () => $('chart').querySelector('g.axis line').getAttribute('x2')
  assert.equal(x2(), '470')
  setSize(300, 100)
  client.emit('nightMode.changed', { enabled: true })
  assert.equal(x2(), '300')
  assert.ok(document.documentElement.classList.contains('night'))
})

test('a resize redraws the chart; stop disconnects the observer and the timers', async () => {
  setUp('?kind=wind')
  await start()
  const ro = FakeResizeObserver.all[0]
  assert.deepEqual(ro.observed, [document.body])
  setSize(200, 100)
  ro.fire()
  assert.equal($('chart').querySelector('g.axis line').getAttribute('x2'), '200')
  pointer($('chart'), 'pointerdown', { pointerType: 'touch', buttons: 1, clientX: 10 })
  widget.stop()
  assert.equal(ro.connected, false)
  const n = calls.length
  await advance(20 * 60e3, 60e3)
  assert.equal(calls.length, n)
  // The pin timer was cleared too: the picked hour stays on screen.
  assert.ok($('now').querySelector('.when').classList.contains('pinned'))
  widget = null
})
