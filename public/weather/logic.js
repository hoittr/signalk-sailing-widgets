// Pure logic of the weather widgets: no DOM and no network, so it can be tested in Node.
// Signal K units come in (m/s, m, K, Pa, ratios 0..1, radians); the widgets
// show knots, feet, °F, millibars, inches of rain and nautical miles.

export const KINDS = ['wind', 'waves', 'info']
export const HOURS = 48 // forecast length
export const REFRESH_MS = 10 * 60e3 // fetch again after this long...
export const MOVED_DEG = 0.1 // ...or once the boat has moved this far (degrees of lat/lon)
export const KEEP_MS = 2 * 3600e3 // a forecast older than this is not shown
export const KN = 1.943844 // knots per m/s
export const FT = 3.28084 // feet per metre
const MM_PER_IN = 25.4, M_PER_NM = 1852

export const parseKind = search => {
  const k = new URLSearchParams(search).get('kind')
  return KINDS.includes(k) ? k : 'wind'
}
export const num = v => typeof v === 'number' && isFinite(v)
export const fmt = (v, digits = 0) => (num(v) ? v.toFixed(digits) : '—')
export const fahrenheit = k => (k - 273.15) * 9 / 5 + 32

const CARD = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW']
export const cardinal = r => CARD[Math.round(((r * 180 / Math.PI) % 360 + 360) % 360 / 22.5) % 16]
// Local time labels: "12a", "3p", "Mon 3p".
export const hourLabel = d => {
  const h = d.getHours()
  return h === 0 ? '12a' : h === 12 ? '12p' : h < 12 ? `${h}a` : `${h - 12}p`
}
export const dayName = d => d.toLocaleDateString([], { weekday: 'short' })
export const whenLabel = d => `${dayName(d)} ${hourLabel(d)}`
// Arrow pointing where the wind or sea is going (a direction is where it comes from).
export const arrowSvg = r => `<svg class="arrow" viewBox="-10 -10 20 20" style="transform:rotate(${(r * 180 / Math.PI + 180).toFixed(0)}deg)"><path d="M0,-8 L5,4 L0,1.5 L-5,4 Z" fill="currentColor"/></svg>`

// --- Fetching
export const forecastUrl = pos => `/signalk/v2/api/weather/forecasts/point?lat=${pos.latitude.toFixed(4)}&lon=${pos.longitude.toFixed(4)}&count=${HOURS}`
export const seriesUrl = measure => `/plugins/openmeteo-signalk/forecast?measure=${measure}&hours=${HOURS}&resolution=1h`
// The openmeteo-signalk plugin answers { data: [[timeMs, value], ...] }; key by whole hour.
export const hourKey = t => Math.round(t / 3600e3)
export const seriesMap = json => new Map((json?.data || []).map(([t, v]) => [hourKey(t), v]))
export const moved = (a, b) => !b || Math.hypot(a.latitude - b.latitude, a.longitude - b.longitude) > MOVED_DEG
export const needsFetch = ({ force, pos, fetchedPos, fetchedAt, now }) =>
  force || moved(pos, fetchedPos) || now - fetchedAt >= REFRESH_MS

/**
 * Turns the weather API's forecast points into the hours the widgets show:
 * from the current hour on, at most HOURS of them. `extra` holds Maps from
 * hourKey to CAPE (J/kg), rain probability (0..1) and rain (mm).
 */
export function parseForecast(points, extra, now) {
  const from = now - 3600e3
  return (Array.isArray(points) ? points : [])
    .filter(p => Date.parse(p.date) > from)
    .slice(0, HOURS)
    .map(p => {
      const t = Date.parse(p.date), h = hourKey(t), wind = p.wind || {}, water = p.water || {}, outside = p.outside || {}
      return {
        t: new Date(t), wind: wind.speedTrue, gust: wind.gust, dir: wind.directionTrue,
        wave: water.waveSignificantHeight, period: water.wavePeriod, waveDir: water.waveDirection,
        temp: outside.temperature, pressure: outside.pressure, vis: outside.horizontalVisibility,
        cloud: outside.cloudCover, sky: p.description, cape: extra.cape.get(h), rainP: extra.rainP.get(h), rain: extra.rain.get(h)
      }
    })
}

// --- "Now" column of the wind and waves widgets, for hour `h`. `pinnedLabel`
// is the time label when the user has picked an hour on the chart, else null.
export function nowHtml(kind, h, pinnedLabel) {
  const when = `<div class="when${pinnedLabel ? ' pinned' : ''}">${pinnedLabel || 'Now'}</div>`
  const direction = r => (num(r) ? `${arrowSvg(r)}<span class="dim">${cardinal(r)}</span>` : '')
  if (kind === 'wind') {
    return `<div><div class="label">Wind</div>${when}</div>
    <div class="big">${fmt(h.wind * KN)}<small>kn</small></div>
    <div class="sub"><span><span class="dim">G</span> ${fmt(h.gust * KN)}</span>${direction(h.dir)}</div>`
  }
  return `<div><div class="label">Waves</div>${when}</div>
    <div class="big">${fmt(h.wave * FT, 1)}<small>ft</small></div>
    <div class="sub"><span>${fmt(h.period)}<span class="dim"> s</span></span>${direction(h.waveDir)}</div>`
}
export const noForecastHtml = kind => (kind === 'info'
  ? '<div class="tile"><div class="label">Weather</div><div class="d">No forecast</div></div>'
  : `<div class="label">${kind === 'wind' ? 'Wind' : 'Waves'}</div><div class="when">No forecast</div>`)

// --- Chart. Wind: wind and gust in knots. Waves: height (ft) and period (s)
// on one shared scale, so both can be read off the same axis.
export function chartLines(hours, kind) {
  return kind === 'wind'
    ? [{ v: hours.map(h => h.wind * KN), color: 'var(--wind)', area: true, name: 'Wind' },
        { v: hours.map(h => h.gust * KN), color: 'var(--wind)', dash: '3 2', name: 'Gust' }]
    : [{ v: hours.map(h => h.wave * FT), color: 'var(--wave)', area: true, name: 'ft' },
        { v: hours.map(h => h.period), color: 'CanvasText', dash: '3 2', name: 's' }]
}
// Top of the scale: 10% headroom over the highest value, at least 10 kn or 4 ft/s.
export function chartMax(lines, kind) {
  const all = lines.flatMap(l => l.v).filter(num)
  // With no numbers at all, Math.max() is -Infinity and the floor wins.
  return Math.max(kind === 'wind' ? 10 : 4, Math.ceil(Math.max(...all) * 1.1))
}
// Index of the highest number in `values`, or -1 when there is none.
export function peakIndex(values) {
  let best = -1
  values.forEach((v, i) => { if (num(v) && (best < 0 || v > values[best])) best = i })
  return best
}
// SVG path through [x, y] points.
export const linePath = pts => pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('')
// Hour index under a pointer at clientX over a chart spanning `rect`.
export const pinIndex = (clientX, rect, n) => Math.max(0, Math.min(n - 1, Math.round(((clientX - rect.left) / rect.width) * (n - 1))))

// --- Info tiles
export const capeWord = v => (v >= 4000 ? 'Extreme' : v >= 2500 ? 'Strong' : v >= 1000 ? 'Moderate' : v >= 300 ? 'Weak' : 'Low')
// Pressure trend over 6 h, change in mb: rising, falling or steady.
export const trendArrow = dp => (dp > 0.5 ? '↑' : dp < -0.5 ? '↓' : '→')
// The hour with the highest number under `key`, or null.
export const maxBy = (hours, key) => hours.reduce((m, h) => (num(h[key]) && (!m || h[key] > m[key]) ? h : m), null)

/** The six info tiles as { label, value (HTML), detail, alert }. */
export function infoTiles({ hours, water }) {
  const h0 = hours[0], day = hours.slice(0, 24)
  const capeMax = maxBy(hours, 'cape')
  const rainMax = maxBy(day, 'rainP')
  const rainIn = (day.reduce((s, h) => s + (num(h.rain) ? h.rain : 0), 0) / MM_PER_IN).toFixed(2)
  const temps = day.map(h => h.temp).filter(num)
  const p0 = h0.pressure, p6 = hours[6]?.pressure
  const dp = num(p0) && num(p6) ? (p6 - p0) / 100 : null
  return [
    {
      label: 'CAPE', value: `${fmt(h0.cape)}<small>J/kg</small>`,
      detail: !capeMax ? 'No data' : capeMax.cape < 100 ? 'None in 48 h' : `${capeWord(capeMax.cape)} · max ${fmt(capeMax.cape)} ${whenLabel(capeMax.t)}`,
      alert: !!capeMax && capeMax.cape >= 1000
    },
    {
      label: 'Rain 24 h', value: rainMax ? `${fmt(rainMax.rainP * 100)}<small>%</small>` : '—',
      detail: rainMax && rainMax.rainP >= 0.3 ? `${rainIn} in · peak ${whenLabel(rainMax.t)}` : `${rainIn} in`,
      alert: false
    },
    {
      label: 'Air', value: `${fmt(fahrenheit(h0.temp))}<small>°F</small>`,
      detail: temps.length ? `${fmt(fahrenheit(Math.min(...temps)))}–${fmt(fahrenheit(Math.max(...temps)))}° next 24 h` : '',
      alert: false
    },
    {
      label: 'Pressure', value: `${fmt(p0 / 100)}<small>mb</small>`,
      detail: dp === null ? '' : `${trendArrow(dp)} ${Math.abs(dp).toFixed(1)} mb in 6 h`,
      alert: dp !== null && dp <= -4
    },
    { label: 'Water', value: `${num(water) ? fmt(fahrenheit(water)) : '—'}<small>°F</small>`, detail: 'Sea surface', alert: false },
    {
      label: 'Sky', value: `${num(h0.cloud) ? fmt(h0.cloud * 100) : '—'}<small>% cloud</small>`,
      detail: `${h0.sky || ''}${num(h0.vis) ? ` · vis ${fmt(h0.vis / M_PER_NM)} nm` : ''}`,
      alert: false
    }
  ]
}
export const tileHtml = t => `<div class="tile${t.alert ? ' alert' : ''}"><div class="label">${t.label}</div><div class="v">${t.value}</div><div class="d">${t.detail}</div></div>`
