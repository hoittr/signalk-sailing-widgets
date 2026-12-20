// Pure logic of the wind widget: no DOM, so it can be tested in Node.
// Signal K gives angles in radians and speeds in m/s; the widget works in
// degrees relative to the bow (negative is port) and shows knots.

export const STALE_MS = 10000 // readings older than this are ignored
export const DECAY_TAU_S = 10 // time constant of the envelope: down to ~5% after 30 s
export const MAX_SWING = 90 // the envelope never reaches more than this either side
export const KN = 1.943844 // knots per m/s

export const deg = r => r * 180 / Math.PI
// Any angle in degrees to -180..180 (180 itself becomes -180).
export const wrap = d => ((((d % 360) + 540) % 360) - 180)
export const knots = ms => (ms === null ? '—' : (ms * KN).toFixed(1))
// Angle to one side of the bow: "35° P", "35° S", "0°", "180°".
export const side = d => {
  const a = Math.round(d)
  return a === 0 || Math.abs(a) === 180 ? `${Math.abs(a)}°` : `${Math.abs(a)}° ${a < 0 ? 'P' : 'S'}`
}

// --- Dial geometry. The dial is drawn on a -100..100 square, bow up, angles clockwise.
const f = n => n.toFixed(2)
export const point = (r, a) => [r * Math.sin(a * Math.PI / 180), -r * Math.cos(a * Math.PI / 180)]
// Arc of radius r, clockwise from angle a1 to a2.
export function arc(r, a1, a2) {
  const [x1, y1] = point(r, a1), [x2, y2] = point(r, a2)
  return `M${f(x1)},${f(y1)} A${r},${r} 0 ${a2 - a1 > 180 ? 1 : 0} 1 ${f(x2)},${f(y2)}`
}
// Filled ring sector between radii r1 < r2, clockwise from angle a1 to a2.
export function sector(r1, r2, a1, a2) {
  const large = a2 - a1 > 180 ? 1 : 0
  const [x1, y1] = point(r2, a1), [x2, y2] = point(r2, a2), [x3, y3] = point(r1, a2), [x4, y4] = point(r1, a1)
  return `M${f(x1)},${f(y1)} A${r2},${r2} 0 ${large} 1 ${f(x2)},${f(y2)} L${f(x3)},${f(y3)} A${r1},${r1} 0 ${large} 0 ${f(x4)},${f(y4)} Z`
}
// Tick marks every 10°: longer every 30°, longest at the bow.
export function ticks() {
  const out = []
  for (let a = 0; a < 360; a += 10) {
    const major = a % 30 === 0, bow = a === 0
    const [x1, y1] = point(bow ? 74 : major ? 79 : 82, a), [x2, y2] = point(bow ? 90 : 87, a)
    out.push({ x1, y1, x2, y2, cls: `tick${major ? ' major' : ''}${bow ? ' bow' : ''}` })
  }
  return out
}
// Labels 30..180 on both sides (180 once).
export function labels() {
  const out = []
  for (const a of [30, 60, 90, 120, 150, 180]) {
    for (const s of a === 180 ? [1] : [-1, 1]) {
      const [x, y] = point(69, a * s)
      out.push({ x: x.toFixed(1), y: y.toFixed(1), text: String(a) })
    }
  }
  return out
}

// --- Min/max envelope: how far the angle has swung either side of the current
// angle recently. `hi` (>= 0) and `lo` (<= 0) are offsets from `cur` in degrees,
// and shrink back toward the current angle with time constant DECAY_TAU_S.
export const envelope = () => ({ cur: null, hi: 0, lo: 0, t: 0 })
export function decay(env, now) {
  const k = Math.exp(-(now - env.t) / 1000 / DECAY_TAU_S)
  env.hi *= k
  env.lo *= k
  env.t = now
}
export function feed(env, a, now) {
  if (env.cur === null) {
    Object.assign(env, { cur: a, hi: 0, lo: 0, t: now })
    return
  }
  decay(env, now)
  // Keep the old extremes where they were, measured from the new angle the short way round.
  const absHi = env.cur + env.hi, absLo = env.cur + env.lo
  env.hi = Math.min(MAX_SWING, Math.max(0, wrap(absHi - a)))
  env.lo = Math.max(-MAX_SWING, Math.min(0, wrap(absLo - a)))
  env.cur = a
}
// The band to draw for an envelope: null when there is nothing worth drawing.
export function bandPath(env, on, r1, r2) {
  if (!on || env.cur === null || env.hi - env.lo < 1.5) return null
  return sector(r1, r2, env.cur + env.lo, env.cur + env.hi)
}

// Needles turn the short way round, never spinning through 360: the new
// rotation is the old one plus the shortest turn to the new angle.
export const needleRotation = (shown, a) => (shown === null ? a : shown + wrap(a - shown))

/**
 * True wind relative to the bow. `v` holds fresh readings (null when missing):
 * { angleTrueWater, speedTrue, angleApparent, speedApparent, stw, sog }.
 * Uses the instrument's true wind when it has one; otherwise computes it from
 * apparent wind and boat speed, through the water if known, else over ground,
 * and says which in `from`. Returns null when it cannot be known.
 */
export function trueWind(v) {
  if (v.angleTrueWater !== null && v.speedTrue !== null) return { a: wrap(deg(v.angleTrueWater)), s: v.speedTrue, from: '' }
  const speed = v.stw ?? v.sog
  if (v.angleApparent === null || v.speedApparent === null || speed === null) return null
  // Apparent wind minus the headwind the boat makes by moving forward.
  const x = v.speedApparent * Math.cos(v.angleApparent) - speed, y = v.speedApparent * Math.sin(v.angleApparent)
  return { a: wrap(deg(Math.atan2(y, x))), s: Math.hypot(x, y), from: v.stw !== null ? 'True from STW' : 'True from SOG' }
}
