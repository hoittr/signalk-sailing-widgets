// Tests for the weather widgets' pure logic (public/weather/logic.js).
// Local-time labels are checked in UTC so results do not depend on the machine.
process.env.TZ = 'UTC'

import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as L from '../public/weather/logic.js'

const rad = d => d * Math.PI / 180
const day = d => d.toLocaleDateString([], { weekday: 'short' })
const at = (h, base = Date.UTC(2026, 0, 5)) => new Date(base + h * 3600e3) // hours after Monday 00:00 UTC
const K = f => (f - 32) * 5 / 9 + 273.15 // °F to kelvin

test('constants', () => {
  assert.deepEqual(L.KINDS, ['wind', 'waves', 'info'])
  assert.equal(L.HOURS, 48)
  assert.equal(L.REFRESH_MS, 600000)
  assert.equal(L.MOVED_DEG, 0.1)
  assert.equal(L.KEEP_MS, 7200000)
})

test('parseKind: known kinds, else wind', () => {
  assert.equal(L.parseKind('?kind=info'), 'info')
  assert.equal(L.parseKind('?kind=waves'), 'waves')
  assert.equal(L.parseKind('?kind=wind'), 'wind')
  assert.equal(L.parseKind('?kind=tides'), 'wind')
  assert.equal(L.parseKind(''), 'wind')
})

test('num, fmt and fahrenheit', () => {
  assert.equal(L.num(1), true)
  assert.equal(L.num(NaN), false)
  assert.equal(L.num(Infinity), false)
  assert.equal(L.num('1'), false)
  assert.equal(L.num(null), false)
  assert.equal(L.fmt(1.26), '1')
  assert.equal(L.fmt(1.26, 1), '1.3')
  assert.equal(L.fmt(undefined), '—')
  assert.equal(L.fmt(NaN, 1), '—')
  assert.equal(L.fahrenheit(273.15), 32)
  assert.equal(Math.round(L.fahrenheit(373.15)), 212)
})

test('cardinal: 16 points, wrapping at north', () => {
  assert.equal(L.cardinal(0), 'N')
  assert.equal(L.cardinal(rad(90)), 'E')
  assert.equal(L.cardinal(Math.PI), 'S')
  assert.equal(L.cardinal(rad(-90)), 'W')
  assert.equal(L.cardinal(rad(22.5)), 'NNE')
  assert.equal(L.cardinal(rad(337.5)), 'NNW')
  assert.equal(L.cardinal(rad(350)), 'N')
  assert.equal(L.cardinal(rad(720 + 45)), 'NE')
})

test('hourLabel: 12a, 12p, morning and afternoon', () => {
  assert.equal(L.hourLabel(at(0)), '12a')
  assert.equal(L.hourLabel(at(12)), '12p')
  assert.equal(L.hourLabel(at(9)), '9a')
  assert.equal(L.hourLabel(at(11)), '11a')
  assert.equal(L.hourLabel(at(13)), '1p')
  assert.equal(L.hourLabel(at(23)), '11p')
})

test('dayName and whenLabel use the local short weekday', () => {
  assert.equal(L.dayName(at(15)), day(at(15)))
  assert.equal(L.whenLabel(at(15)), `${day(at(15))} 3p`)
  assert.equal(L.whenLabel(at(24)), `${day(at(24))} 12a`)
  assert.notEqual(day(at(15)), day(at(39)))
})

test('arrowSvg points where the wind is going', () => {
  assert.match(L.arrowSvg(0), /rotate\(180deg\)/)
  assert.match(L.arrowSvg(Math.PI / 2), /rotate\(270deg\)/)
  assert.match(L.arrowSvg(0), /^<svg class="arrow"/)
})

test('URLs', () => {
  assert.equal(L.forecastUrl({ latitude: 12.345678, longitude: -61.5 }),
    '/signalk/v2/api/weather/forecasts/point?lat=12.3457&lon=-61.5000&count=48')
  assert.equal(L.seriesUrl('storm.energy'), '/plugins/openmeteo-signalk/forecast?measure=storm.energy&hours=48&resolution=1h')
})

test('hourKey and seriesMap', () => {
  assert.equal(L.hourKey(3600e3 * 5), 5)
  assert.equal(L.hourKey(3600e3 * 5 + 1000), 5)
  assert.deepEqual([...L.seriesMap({ data: [[3600e3, 1], [7200e3, 2]] })], [[1, 1], [2, 2]])
  assert.equal(L.seriesMap(null).size, 0)
  assert.equal(L.seriesMap({}).size, 0)
  assert.equal(L.seriesMap(undefined).size, 0)
})

test('moved and needsFetch', () => {
  const a = { latitude: 10, longitude: 20 }
  assert.equal(L.moved(a, null), true)
  assert.equal(L.moved(a, { latitude: 10.05, longitude: 20.05 }), false)
  assert.equal(L.moved(a, { latitude: 10.2, longitude: 20 }), true)
  const base = { force: false, pos: a, fetchedPos: a, fetchedAt: 0, now: 1000 }
  assert.equal(L.needsFetch(base), false)
  assert.equal(L.needsFetch({ ...base, force: true }), true)
  assert.equal(L.needsFetch({ ...base, fetchedPos: null }), true)
  assert.equal(L.needsFetch({ ...base, pos: { latitude: 11, longitude: 20 } }), true)
  assert.equal(L.needsFetch({ ...base, now: L.REFRESH_MS }), true)
  assert.equal(L.needsFetch({ ...base, now: L.REFRESH_MS - 1 }), false)
})

const NONE = { cape: new Map(), rainP: new Map(), rain: new Map() }

test('parseForecast: empty and non-array input give no hours', () => {
  assert.deepEqual(L.parseForecast([], NONE, 0), [])
  assert.deepEqual(L.parseForecast(null, NONE, 0), [])
  assert.deepEqual(L.parseForecast({ points: [] }, NONE, 0), [])
})

test('parseForecast maps fields, joins the extra series and tolerates missing groups', () => {
  const now = at(10).getTime()
  const h = L.hourKey(at(10).getTime())
  const extra = { cape: new Map([[h, 500]]), rainP: new Map([[h, 0.4]]), rain: new Map([[h, 2]]) }
  const [full, bare] = L.parseForecast([
    {
      date: at(10).toISOString(), description: 'Cloudy',
      wind: { speedTrue: 5, gust: 8, directionTrue: 1 },
      water: { waveSignificantHeight: 1.2, wavePeriod: 7, waveDirection: 2 },
      outside: { temperature: 300, pressure: 101300, horizontalVisibility: 9000, cloudCover: 0.5 }
    },
    { date: at(11).toISOString() }
  ], extra, now)
  assert.deepEqual(full, {
    t: at(10), wind: 5, gust: 8, dir: 1, wave: 1.2, period: 7, waveDir: 2, temp: 300, pressure: 101300,
    vis: 9000, cloud: 0.5, sky: 'Cloudy', cape: 500, rainP: 0.4, rain: 2
  })
  assert.deepEqual(bare, {
    t: at(11), wind: undefined, gust: undefined, dir: undefined, wave: undefined, period: undefined, waveDir: undefined,
    temp: undefined, pressure: undefined, vis: undefined, cloud: undefined, sky: undefined, cape: undefined, rainP: undefined, rain: undefined
  })
})

test('parseForecast drops past hours, keeps the current one and caps at 48', () => {
  const now = at(10).getTime() + 30 * 60e3 // 10:30
  const pts = Array.from({ length: 80 }, (_, i) => ({ date: at(i).toISOString() }))
  const hours = L.parseForecast(pts, NONE, now)
  assert.equal(hours.length, 48)
  assert.deepEqual(hours[0].t, at(10)) // started within the last hour: still shown
  assert.deepEqual(hours.at(-1).t, at(57))
  // An hour that started exactly an hour ago is dropped.
  assert.deepEqual(L.parseForecast([{ date: at(9).toISOString() }], NONE, at(10).getTime()), [])
})

test('nowHtml for wind: speed, gust and direction in knots', () => {
  const html = L.nowHtml('wind', { wind: 5, gust: 8, dir: Math.PI }, null)
  assert.match(html, /<div class="label">Wind<\/div><div class="when">Now<\/div>/)
  assert.match(html, /<div class="big">10<small>kn<\/small>/)
  assert.match(html, /<span class="dim">G<\/span> 16/)
  assert.match(html, /<svg class="arrow"/)
  assert.match(html, /<span class="dim">S<\/span>/)
})

test('nowHtml for waves, pinned, and without direction', () => {
  const html = L.nowHtml('waves', { wave: 1, period: 7.4 }, 'Mon 3p')
  assert.match(html, /<div class="label">Waves<\/div><div class="when pinned">Mon 3p<\/div>/)
  assert.match(html, /3\.3<small>ft<\/small>/)
  assert.match(html, /7<span class="dim"> s<\/span>/)
  assert.doesNotMatch(html, /arrow/)
  assert.match(L.nowHtml('waves', { wave: 1, period: 7, waveDir: 0 }, null), /<span class="dim">N<\/span>/)
  const empty = L.nowHtml('wind', {}, null)
  assert.match(empty, /—<small>kn/)
  assert.doesNotMatch(empty, /arrow/)
})

test('noForecastHtml', () => {
  assert.equal(L.noForecastHtml('info'), '<div class="tile"><div class="label">Weather</div><div class="d">No forecast</div></div>')
  assert.equal(L.noForecastHtml('wind'), '<div class="label">Wind</div><div class="when">No forecast</div>')
  assert.equal(L.noForecastHtml('waves'), '<div class="label">Waves</div><div class="when">No forecast</div>')
})

test('chartLines', () => {
  const hours = [{ wind: 1, gust: 2, wave: 1, period: 5 }, { wind: 2, gust: undefined, wave: 2, period: 6 }]
  const wind = L.chartLines(hours, 'wind')
  assert.deepEqual(wind.map(l => [l.name, l.color, l.area, l.dash]), [['Wind', 'var(--wind)', true, undefined], ['Gust', 'var(--wind)', undefined, '3 2']])
  assert.equal(wind[0].v[0], L.KN)
  assert.ok(Number.isNaN(wind[1].v[1]))
  const waves = L.chartLines(hours, 'waves')
  assert.deepEqual(waves.map(l => [l.name, l.color, l.area, l.dash]), [['ft', 'var(--wave)', true, undefined], ['s', 'CanvasText', undefined, '3 2']])
  assert.equal(waves[0].v[1], 2 * L.FT)
  assert.deepEqual(waves[1].v, [5, 6])
})

test('chartMax: floor, 10% headroom, no numbers', () => {
  assert.equal(L.chartMax([{ v: [1, 2] }], 'wind'), 10)
  assert.equal(L.chartMax([{ v: [1, 2] }], 'waves'), 4)
  assert.equal(L.chartMax([{ v: [20] }, { v: [NaN, 15] }], 'wind'), 22)
  assert.equal(L.chartMax([{ v: [5] }], 'waves'), 6)
  assert.equal(L.chartMax([{ v: [NaN] }, { v: [] }], 'wind'), 10)
  assert.equal(L.chartMax([], 'waves'), 4)
})

test('peakIndex', () => {
  assert.equal(L.peakIndex([]), -1)
  assert.equal(L.peakIndex([NaN, undefined]), -1)
  assert.equal(L.peakIndex([NaN, 3, 5, 4]), 2)
  assert.equal(L.peakIndex([5, 5]), 0) // first of equal peaks
})

test('linePath', () => {
  assert.equal(L.linePath([[0, 1], [2.25, 3.333]]), 'M0.0,1.0L2.3,3.3')
  assert.equal(L.linePath([]), '')
})

test('pinIndex clamps to the chart', () => {
  const rect = { left: 100, width: 200 }
  assert.equal(L.pinIndex(100, rect, 11), 0)
  assert.equal(L.pinIndex(200, rect, 11), 5)
  assert.equal(L.pinIndex(300, rect, 11), 10)
  assert.equal(L.pinIndex(0, rect, 11), 0)
  assert.equal(L.pinIndex(1000, rect, 11), 10)
})

test('capeWord thresholds', () => {
  const cases = [[0, 'Low'], [299, 'Low'], [300, 'Weak'], [999, 'Weak'], [1000, 'Moderate'], [2499, 'Moderate'],
    [2500, 'Strong'], [3999, 'Strong'], [4000, 'Extreme']]
  for (const [v, w] of cases) assert.equal(L.capeWord(v), w, String(v))
})

test('trendArrow', () => {
  assert.equal(L.trendArrow(0.6), '↑')
  assert.equal(L.trendArrow(-0.6), '↓')
  assert.equal(L.trendArrow(0.5), '→')
  assert.equal(L.trendArrow(-0.5), '→')
  assert.equal(L.trendArrow(0), '→')
})

test('maxBy', () => {
  assert.equal(L.maxBy([], 'cape'), null)
  assert.equal(L.maxBy([{ cape: undefined }, { cape: NaN }], 'cape'), null)
  const a = { cape: 1 }, b = { cape: 5 }, c = { cape: 3 }
  assert.equal(L.maxBy([{}, a, b, c], 'cape'), b)
  assert.equal(L.maxBy([b, { cape: 5 }], 'cape'), b)
})

// Hours for the info tiles: `n` hours from Monday 10:00, each field from `f(i)`.
const hoursOf = (n, f) => Array.from({ length: n }, (_, i) => ({ t: at(10 + i), ...f(i) }))
const tile = (tiles, label) => tiles.find(t => t.label === label)

test('infoTiles with full data', () => {
  const hours = hoursOf(30, i => ({
    cape: i === 5 ? 1500 : 50, rainP: i === 3 ? 0.6 : 0.1, rain: i < 2 ? 25.4 : undefined,
    temp: K(70 + (i % 10)), pressure: 101300 - i * 100, cloud: 0.42, sky: 'Rain', vis: 18520
  }))
  const tiles = L.infoTiles({ hours, water: K(80) })
  assert.deepEqual(tiles.map(t => t.label), ['CAPE', 'Rain 24 h', 'Air', 'Pressure', 'Water', 'Sky'])
  assert.deepEqual(tile(tiles, 'CAPE'), {
    label: 'CAPE', value: '50<small>J/kg</small>', detail: `Moderate · max 1500 ${day(at(15))} 3p`, alert: true
  })
  assert.deepEqual(tile(tiles, 'Rain 24 h'), {
    label: 'Rain 24 h', value: '60<small>%</small>', detail: `2.00 in · peak ${day(at(13))} 1p`, alert: false
  })
  const air = tile(tiles, 'Air')
  assert.equal(air.value, '70<small>°F</small>')
  assert.equal(air.detail, '70–79° next 24 h')
  // 6 mb drop in 6 h: an alert.
  assert.deepEqual(tile(tiles, 'Pressure'), { label: 'Pressure', value: '1013<small>mb</small>', detail: '↓ 6.0 mb in 6 h', alert: true })
  assert.deepEqual(tile(tiles, 'Water'), { label: 'Water', value: '80<small>°F</small>', detail: 'Sea surface', alert: false })
  assert.deepEqual(tile(tiles, 'Sky'), { label: 'Sky', value: '42<small>% cloud</small>', detail: 'Rain · vis 10 nm', alert: false })
})

test('infoTiles: CAPE missing, small, or high but below the alert', () => {
  assert.equal(tile(L.infoTiles({ hours: hoursOf(3, () => ({})) }), 'CAPE').detail, 'No data')
  assert.equal(tile(L.infoTiles({ hours: hoursOf(3, () => ({})) }), 'CAPE').alert, false)
  assert.equal(tile(L.infoTiles({ hours: hoursOf(3, () => ({})) }), 'CAPE').value, '—<small>J/kg</small>')
  const small = tile(L.infoTiles({ hours: hoursOf(3, () => ({ cape: 99 })) }), 'CAPE')
  assert.equal(small.detail, 'None in 48 h')
  assert.equal(small.alert, false)
  const weak = tile(L.infoTiles({ hours: hoursOf(3, i => ({ cape: i === 0 ? 999 : 100 })) }), 'CAPE')
  assert.equal(weak.detail, `Weak · max 999 ${day(at(10))} 10a`)
  assert.equal(weak.alert, false)
  assert.equal(tile(L.infoTiles({ hours: hoursOf(3, () => ({ cape: 1000 })) }), 'CAPE').alert, true)
})

test('infoTiles: rain below 30% shows no peak; no rain data shows a dash', () => {
  const low = tile(L.infoTiles({ hours: hoursOf(3, () => ({ rainP: 0.29, rain: 1 })) }), 'Rain 24 h')
  assert.equal(low.value, '29<small>%</small>')
  assert.equal(low.detail, `${(3 / 25.4).toFixed(2)} in`)
  const none = tile(L.infoTiles({ hours: hoursOf(3, () => ({})) }), 'Rain 24 h')
  assert.equal(none.value, '—')
  assert.equal(none.detail, '0.00 in')
  // Only the first 24 hours count toward rain.
  const late = tile(L.infoTiles({ hours: hoursOf(30, i => ({ rainP: i >= 24 ? 0.9 : undefined, rain: i >= 24 ? 100 : undefined })) }), 'Rain 24 h')
  assert.equal(late.value, '—')
  assert.equal(late.detail, '0.00 in')
})

test('infoTiles: no temperatures, pressure missing or rising, no water, no sky or visibility', () => {
  const tiles = L.infoTiles({ hours: hoursOf(3, () => ({})), water: null })
  assert.deepEqual(tile(tiles, 'Air'), { label: 'Air', value: '—<small>°F</small>', detail: '', alert: false })
  assert.deepEqual(tile(tiles, 'Pressure'), { label: 'Pressure', value: '—<small>mb</small>', detail: '', alert: false })
  assert.equal(tile(tiles, 'Water').value, '—<small>°F</small>')
  assert.deepEqual(tile(tiles, 'Sky'), { label: 'Sky', value: '—<small>% cloud</small>', detail: '', alert: false })
  // Pressure now but not in 6 h (forecast too short).
  assert.equal(tile(L.infoTiles({ hours: hoursOf(6, () => ({ pressure: 101300 })) }), 'Pressure').detail, '')
  // Pressure in 6 h but not now.
  assert.equal(tile(L.infoTiles({ hours: hoursOf(8, i => ({ pressure: i ? 101300 : undefined })) }), 'Pressure').detail, '')
  const rising = tile(L.infoTiles({ hours: hoursOf(8, i => ({ pressure: 101000 + i * 50 })) }), 'Pressure')
  assert.equal(rising.detail, '↑ 3.0 mb in 6 h')
  assert.equal(rising.alert, false)
  const steady = tile(L.infoTiles({ hours: hoursOf(8, () => ({ pressure: 101000 })) }), 'Pressure')
  assert.equal(steady.detail, '→ 0.0 mb in 6 h')
  // A fall of exactly 4 mb is an alert; 3.9 is not.
  assert.equal(tile(L.infoTiles({ hours: hoursOf(8, i => ({ pressure: 101000 - (i === 6 ? 400 : 0) })) }), 'Pressure').alert, true)
  assert.equal(tile(L.infoTiles({ hours: hoursOf(8, i => ({ pressure: 101000 - (i === 6 ? 390 : 0) })) }), 'Pressure').alert, false)
  assert.equal(tile(L.infoTiles({ hours: hoursOf(1, () => ({ sky: 'Clear' })) }), 'Sky').detail, 'Clear')
  assert.equal(tile(L.infoTiles({ hours: hoursOf(1, () => ({ vis: 1852 })) }), 'Sky').detail, ' · vis 1 nm')
})

test('tileHtml', () => {
  assert.equal(L.tileHtml({ label: 'A', value: '1', detail: 'd', alert: false }),
    '<div class="tile"><div class="label">A</div><div class="v">1</div><div class="d">d</div></div>')
  assert.match(L.tileHtml({ label: 'A', value: '1', detail: 'd', alert: true }), /^<div class="tile alert">/)
})
