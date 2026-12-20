// Tests for the wind widget's pure logic (public/wind/logic.js).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as L from '../public/wind/logic.js'

const rad = d => d * Math.PI / 180
const close = (a, b, eps = 1e-9, msg) => assert.ok(Math.abs(a - b) < eps, msg ?? `${a} ≉ ${b}`)

test('constants and unit helpers', () => {
  assert.equal(L.STALE_MS, 10000)
  assert.equal(L.DECAY_TAU_S, 10)
  assert.equal(L.MAX_SWING, 90)
  assert.equal(L.deg(Math.PI), 180)
  assert.equal(L.knots(null), '—')
  assert.equal(L.knots(1), '1.9')
  assert.equal(L.knots(0), '0.0')
})

test('wrap: any angle into -180..180, 180 becomes -180', () => {
  const cases = [[0, 0], [10, 10], [-10, -10], [179, 179], [180, -180], [-180, -180], [190, -170], [-190, 170],
    [360, 0], [725, 5], [-725, -5], [900, -180], [-900, -180], [1000, -80], [-1000, 80]]
  for (const [d, want] of cases) assert.equal(L.wrap(d), want, `wrap(${d})`)
})

test('side of the bow', () => {
  assert.equal(L.side(0), '0°')
  assert.equal(L.side(-0.4), '0°')
  assert.equal(L.side(180), '180°')
  assert.equal(L.side(-180), '180°')
  assert.equal(L.side(-35), '35° P')
  assert.equal(L.side(35.4), '35° S')
})

test('point, arc and sector geometry', () => {
  const [x, y] = L.point(10, 90)
  close(x, 10)
  close(y, 0)
  assert.deepEqual(L.point(10, 0).map(v => v + 0), [0, -10])
  assert.match(L.arc(10, 0, 90), /^M0\.00,-10\.00 A10,10 0 0 1 10\.00,-?0\.00$/)
  // More than half a turn sets the large-arc flag.
  assert.match(L.arc(10, 0, 270), /^M0\.00,-10\.00 A10,10 0 1 1 -10\.00,/)
  assert.match(L.sector(5, 10, 0, 90), /^M0\.00,-10\.00 A10,10 0 0 1 10\.00,-?0\.00 L5\.00,-?0\.00 A5,5 0 0 0 0\.00,-5\.00 Z$/)
  assert.match(L.sector(5, 10, -100, 100), / A10,10 0 1 1 .* A5,5 0 1 0 /)
})

test('ticks: 36 marks, longer every 30°, longest at the bow', () => {
  const t = L.ticks()
  assert.equal(t.length, 36)
  assert.equal(t.filter(x => x.cls.includes('major')).length, 12)
  assert.equal(t.filter(x => x.cls.includes('bow')).length, 1)
  assert.equal(t[0].cls, 'tick major bow')
  assert.equal(t[1].cls, 'tick')
  assert.equal(t[3].cls, 'tick major')
  close(t[0].y1, -74)
  close(t[0].y2, -90)
  close(t[9].x1, 79) // 90°: a major tick
  close(t[1].y2, -87 * Math.cos(rad(10)))
})

test('labels: 30..150 on both sides, 180 once', () => {
  const l = L.labels()
  assert.equal(l.length, 11)
  assert.deepEqual(l.map(x => x.text), ['30', '30', '60', '60', '90', '90', '120', '120', '150', '150', '180'])
  assert.deepEqual(l.find(x => x.text === '90' && Number(x.x) < 0), { x: '-69.0', y: '-0.0', text: '90' })
  assert.deepEqual(l.at(-1), { x: '0.0', y: '69.0', text: '180' })
})

test('envelope: first reading only sets the current angle', () => {
  const env = L.envelope()
  assert.deepEqual(env, { cur: null, hi: 0, lo: 0, t: 0 })
  L.feed(env, 30, 1000)
  assert.deepEqual(env, { cur: 30, hi: 0, lo: 0, t: 1000 })
})

test('envelope keeps old extremes measured from the new angle', () => {
  const env = L.envelope()
  L.feed(env, 30, 0)
  L.feed(env, 10, 0) // swung 20° to port: the old 30 is 20° to starboard
  assert.equal(env.cur, 10)
  assert.equal(env.hi, 20)
  assert.equal(env.lo, 0)
  L.feed(env, 40, 0)
  assert.equal(env.hi, 0)
  assert.equal(env.lo, -30)
})

test('envelope across the stern goes the short way round', () => {
  const env = L.envelope()
  L.feed(env, 170, 0)
  L.feed(env, -170, 0)
  assert.equal(env.cur, -170)
  // 170 is 20° counter-clockwise of -170, not 340° clockwise.
  assert.equal(env.lo, -20)
  assert.equal(env.hi, 0)
})

test('envelope never reaches beyond MAX_SWING', () => {
  const env = L.envelope()
  L.feed(env, 0, 0)
  L.feed(env, 100, 0)
  assert.equal(env.lo, -90)
  const other = L.envelope()
  L.feed(other, 0, 0)
  L.feed(other, -100, 0)
  assert.equal(other.hi, 90)
  assert.equal(other.lo, 0)
})

test('decay: down to about 5% after 30 s with a 10 s time constant', () => {
  const env = { cur: 0, hi: 20, lo: -10, t: 0 }
  L.decay(env, 30000)
  close(env.hi / 20, Math.exp(-3))
  close(env.lo / -10, Math.exp(-3))
  assert.ok(env.hi / 20 > 0.049 && env.hi / 20 < 0.051)
  assert.equal(env.t, 30000)
  L.decay(env, 30000) // no time passed: unchanged
  close(env.hi, 20 * Math.exp(-3))
})

test('bandPath: null when off, empty or too narrow', () => {
  assert.equal(L.bandPath({ cur: 0, hi: 10, lo: -10 }, false, 44, 87), null)
  assert.equal(L.bandPath(L.envelope(), true, 44, 87), null)
  assert.equal(L.bandPath({ cur: 0, hi: 1, lo: -0.4 }, true, 44, 87), null)
  assert.equal(L.bandPath({ cur: 20, hi: 10, lo: -10 }, true, 44, 87), L.sector(44, 87, 10, 30))
  assert.equal(typeof L.bandPath({ cur: 0, hi: 1, lo: -0.5 }, true, 44, 87), 'string')
})

test('needleRotation turns the short way and never spins', () => {
  assert.equal(L.needleRotation(null, 30), 30)
  assert.equal(L.needleRotation(170, -170), 190)
  assert.equal(L.needleRotation(190, 170), 170)
  assert.equal(L.needleRotation(-170, 170), -190)
  assert.equal(L.needleRotation(720, 10), 730)
})

test('trueWind from the instrument when it has angle and speed', () => {
  const v = { angleTrueWater: rad(45), speedTrue: 6, angleApparent: rad(30), speedApparent: 8, stw: 3, sog: 3 }
  const tw = L.trueWind(v)
  close(tw.a, 45)
  assert.equal(tw.s, 6)
  assert.equal(tw.from, '')
  close(L.trueWind({ ...v, angleTrueWater: rad(200) }).a, -160)
})

test('trueWind computed from apparent wind and speed through water', () => {
  const base = { angleTrueWater: null, speedTrue: null, angleApparent: 0, speedApparent: 10, stw: 4, sog: 6 }
  const tw = L.trueWind(base)
  close(tw.a, 0)
  close(tw.s, 6)
  assert.equal(tw.from, 'True from STW')
  // Half the instrument's true wind is not enough: falls back to the computation.
  assert.equal(L.trueWind({ ...base, angleTrueWater: 1 }).from, 'True from STW')
  assert.equal(L.trueWind({ ...base, speedTrue: 5 }).from, 'True from STW')
  const beam = L.trueWind({ ...base, angleApparent: rad(-90), stw: 0 })
  close(beam.a, -90)
  close(beam.s, 10)
})

test('trueWind computed over ground without STW', () => {
  const tw = L.trueWind({ angleTrueWater: null, speedTrue: null, angleApparent: 0, speedApparent: 10, stw: null, sog: 6 })
  close(tw.s, 4)
  assert.equal(tw.from, 'True from SOG')
})

test('trueWind is null when pieces are missing', () => {
  const base = { angleTrueWater: null, speedTrue: null, angleApparent: 0.5, speedApparent: 10, stw: 4, sog: 4 }
  assert.equal(L.trueWind({ ...base, angleApparent: null }), null)
  assert.equal(L.trueWind({ ...base, speedApparent: null }), null)
  assert.equal(L.trueWind({ ...base, stw: null, sog: null }), null)
})
