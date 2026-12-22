// Pure logic of the autopilot widget: no DOM, no network, so it can be tested in Node.
// Angles from Signal K are in radians; the widget shows whole degrees.

// The server's default autopilot, whichever Autopilot v2 provider that is.
export const API = '/signalk/v2/api/vessels/self/autopilots/_default'
export const V1 = '/signalk/v1/api/vessels/self/'
export const POLL_MS = 1000
export const STALE_MS = 4000 // autopilot data older than this counts as no connection
export const SENSOR_STALE_MS = 10000 // heading and rudder older than this are hidden
export const VARIATION_STALE_MS = 3600000 // variation changes slowly: a reading up to an hour old is used
export const COMMAND_TIMEOUT_MS = 5000
export const RUDDER_FULL_DEG = 35 // rudder angle drawn as a full bar

export const deg = r => r * 180 / Math.PI
// Compass heading, three digits: 0.1 rad → "006°".
export const compass = r => String(Math.round(((deg(r) % 360) + 360) % 360) % 360).padStart(3, '0') + '°'
// Angle to one side: negative is port. -0.1 rad → "6° P".
export const side = r => {
  const d = Math.round(deg(r))
  return d === 0 ? '0°' : `${Math.abs(d)}° ${d < 0 ? 'P' : 'S'}`
}

// A sensor reading { v, at } if it is recent enough, else null.
export const freshValue = (reading, now, maxAge = SENSOR_STALE_MS) => (now - reading.at < maxAge ? reading.v : null)

// What the autopilot data means for the screen. `pilot` is the last answer
// from the Autopilot API, `pilotAt` when it arrived.
export function pilotView(pilot, pilotAt, now) {
  const online = !!pilot && now - pilotAt < STALE_MS && pilot.state !== 'off-line'
  const state = online ? pilot.state : 'off-line'
  const engaged = online && pilot.engaged === true && state !== 'standby'
  return { online, state, engaged, target: online ? pilot.target : null }
}

// Which buttons may be pressed. Safety rules:
//  - while a request is out (busy) nothing may be pressed;
//  - course changes only while the pilot is engaged, with fresh data;
//  - Auto only when connected and not already in auto;
//  - Standby whenever no request is out, even without a connection.
export function buttonRules({ online, state, engaged }, busy) {
  return {
    adjust: !busy && engaged,
    auto: !busy && online && state !== 'auto',
    standby: !busy
  }
}

// Pilots report heading and target as magnetic. With the magnetic variation
// known (radians, east positive) both are shown true, magnetic + variation;
// without it both stay magnetic and are marked M, so the two always match.
export const reference = variation => (variation === null ? 'M' : 'T')
export const toShown = (magnetic, variation) => magnetic + (variation ?? 0)

// Target line: in wind mode the target is a wind angle to one side.
export function targetView({ state, target }, variation = null) {
  const wind = state === 'wind'
  return {
    label: wind ? 'Wind angle' : 'Target',
    text: typeof target !== 'number' ? '—' : wind ? side(target) : compass(toShown(target, variation)) + reference(variation)
  }
}

export const headingText = (h, variation = null) => (h === null ? '—' : compass(toShown(h, variation)).slice(0, -1))

// Rudder bar: a fill from the centre, to the left for port. null when unknown.
export function rudderBar(r) {
  if (r === null) return null
  const d = deg(r), pct = Math.min(Math.abs(d), RUDDER_FULL_DEG) / RUDDER_FULL_DEG * 50
  return { text: side(r), width: `${pct}%`, left: d < 0 ? `${50 - pct}%` : '50%', port: d < 0 }
}

// The requests the buttons send, as the Autopilot v2 API expects them.
export const stepLabel = step => `${step > 0 ? '+' : '−'}${Math.abs(step)}°`
export const adjustCommand = step => ({ label: stepLabel(step), method: 'PUT', path: '/target/adjust', body: { value: step, units: 'deg' } })
export const AUTO = { label: 'Auto', method: 'PUT', path: '/state', body: { value: 'auto' } }
export const STANDBY = { label: 'Standby', method: 'POST', path: '/disengage' }

// The text shown after a refused request.
export function refusalText(status, message) {
  if (status === 401 || status === 403) return 'Log in to Signal K to steer'
  return message || `Refused (${status})`
}
// After a timeout or network failure the pilot may or may not have acted.
export const noAnswerText = label => `No answer after ${label}. Check the pilot.`
