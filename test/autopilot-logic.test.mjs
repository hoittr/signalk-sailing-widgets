// Tests for the autopilot widget's pure logic (public/autopilot/logic.js).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as L from '../public/autopilot/logic.js'

const rad = d => d * Math.PI / 180

test('constants', () => {
  assert.equal(L.API, '/signalk/v2/api/vessels/self/autopilots/_default')
  assert.equal(L.V1, '/signalk/v1/api/vessels/self/')
  assert.equal(L.POLL_MS, 1000)
  assert.equal(L.STALE_MS, 4000)
  assert.equal(L.SENSOR_STALE_MS, 10000)
  assert.equal(L.VARIATION_STALE_MS, 3600000)
  assert.equal(L.COMMAND_TIMEOUT_MS, 5000)
  assert.equal(L.RUDDER_FULL_DEG, 35)
})

test('deg converts radians', () => {
  assert.equal(L.deg(Math.PI), 180)
  assert.equal(L.deg(0), 0)
})

test('compass: three digits, wrapped into 0..359', () => {
  assert.equal(L.compass(0.1), '006°')
  assert.equal(L.compass(0), '000°')
  assert.equal(L.compass(2 * Math.PI), '000°')
  assert.equal(L.compass(rad(-10)), '350°')
  assert.equal(L.compass(rad(725)), '005°')
  assert.equal(L.compass(rad(-900)), '180°')
  // 359.7° rounds up to 360, which must show as 000.
  assert.equal(L.compass(rad(359.7)), '000°')
})

test('side: port negative, starboard positive, zero plain', () => {
  assert.equal(L.side(-0.1), '6° P')
  assert.equal(L.side(0.1), '6° S')
  assert.equal(L.side(0), '0°')
  assert.equal(L.side(rad(0.4)), '0°')
})

test('freshValue: value while recent, null once older than the limit', () => {
  const r = { v: 5, at: 1000 }
  assert.equal(L.freshValue(r, 1000 + 9999), 5)
  assert.equal(L.freshValue(r, 1000 + 10000), null)
  assert.equal(L.freshValue(r, 1000 + 500, 400), null)
  assert.equal(L.freshValue(r, 1000 + 300, 400), 5)
})

test('pilotView', () => {
  const now = 10000
  assert.deepEqual(L.pilotView(null, 0, now), { online: false, state: 'off-line', engaged: false, target: null })
  const auto = { state: 'auto', engaged: true, target: 1.2 }
  assert.deepEqual(L.pilotView(auto, now - 100, now), { online: true, state: 'auto', engaged: true, target: 1.2 })
  // Data exactly STALE_MS old counts as no connection.
  assert.deepEqual(L.pilotView(auto, now - 4000, now), { online: false, state: 'off-line', engaged: false, target: null })
  assert.equal(L.pilotView({ state: 'off-line', engaged: true }, now, now).online, false)
  // Standby is never engaged, even if the provider says so.
  assert.deepEqual(L.pilotView({ state: 'standby', engaged: true, target: 1 }, now, now), { online: true, state: 'standby', engaged: false, target: 1 })
  assert.equal(L.pilotView({ state: 'auto' }, now, now).engaged, false)
  assert.equal(L.pilotView({ state: 'auto', engaged: 'yes' }, now, now).engaged, false)
  assert.equal(L.pilotView({ state: 'wind', engaged: true }, now, now).engaged, true)
})

test('buttonRules', () => {
  const engaged = { online: true, state: 'auto', engaged: true }
  assert.deepEqual(L.buttonRules(engaged, false), { adjust: true, auto: false, standby: true })
  assert.deepEqual(L.buttonRules(engaged, true), { adjust: false, auto: false, standby: false })
  assert.deepEqual(L.buttonRules({ online: true, state: 'standby', engaged: false }, false), { adjust: false, auto: true, standby: true })
  assert.deepEqual(L.buttonRules({ online: false, state: 'off-line', engaged: false }, false), { adjust: false, auto: false, standby: true })
  assert.deepEqual(L.buttonRules({ online: true, state: 'wind', engaged: true }, false), { adjust: true, auto: true, standby: true })
})

test('reference and toShown: true with a variation, magnetic without', () => {
  assert.equal(L.reference(null), 'M')
  assert.equal(L.reference(0), 'T')
  assert.equal(L.reference(rad(-10.9)), 'T')
  assert.equal(L.toShown(1, null), 1)
  assert.equal(L.toShown(1, -0.2), 0.8)
})

test('targetView: compass target, wind angle in wind mode, dash when unknown', () => {
  assert.deepEqual(L.targetView({ state: 'auto', target: 0.1 }), { label: 'Target', text: '006°M' })
  // Magnetic 149.8° with 10.9° W variation is 138.9° true.
  assert.deepEqual(L.targetView({ state: 'auto', target: rad(149.8) }, rad(-10.9)), { label: 'Target', text: '139°T' })
  assert.deepEqual(L.targetView({ state: 'route', target: rad(5) }, rad(-10)), { label: 'Target', text: '355°T' })
  // A wind angle is relative to the boat, so the variation does not apply.
  assert.deepEqual(L.targetView({ state: 'wind', target: -0.1 }, rad(-10)), { label: 'Wind angle', text: '6° P' })
  assert.deepEqual(L.targetView({ state: 'auto', target: null }, rad(-10)), { label: 'Target', text: '—' })
  assert.deepEqual(L.targetView({ state: 'wind', target: -0.1 }), { label: 'Wind angle', text: '6° P' })
  assert.deepEqual(L.targetView({ state: 'auto', target: null }), { label: 'Target', text: '—' })
  assert.deepEqual(L.targetView({ state: 'wind', target: undefined }), { label: 'Wind angle', text: '—' })
})

test('headingText', () => {
  assert.equal(L.headingText(null), '—')
  assert.equal(L.headingText(0.1), '006')
  assert.equal(L.headingText(null, rad(-10)), '—')
  assert.equal(L.headingText(rad(148.85), rad(-10.87)), '138')
  assert.equal(L.headingText(rad(3), rad(-10)), '353')
})

test('rudderBar: half width at full rudder, drawn from the centre', () => {
  assert.equal(L.rudderBar(null), null)
  // 17.5° is half of full rudder, so the fill is a quarter of the track.
  assert.deepEqual(L.rudderBar(rad(-17.5)), { text: L.side(rad(-17.5)), width: '25%', left: '25%', port: true })
  assert.deepEqual(L.rudderBar(rad(17.5)), { text: L.side(rad(17.5)), width: '25%', left: '50%', port: false })
  assert.match(L.rudderBar(rad(-17.5)).text, /^1[78]° P$/)
  // Beyond RUDDER_FULL_DEG the bar is clamped to half the track.
  assert.deepEqual(L.rudderBar(rad(50)), { text: '50° S', width: '50%', left: '50%', port: false })
  assert.deepEqual(L.rudderBar(rad(-50)), { text: '50° P', width: '50%', left: '0%', port: true })
  assert.deepEqual(L.rudderBar(0), { text: '0°', width: '0%', left: '50%', port: false })
})

test('stepLabel and adjustCommand', () => {
  assert.equal(L.stepLabel(1), '+1°')
  assert.equal(L.stepLabel(10), '+10°')
  assert.equal(L.stepLabel(-1), '−1°')
  assert.equal(L.stepLabel(-10), '−10°')
  assert.deepEqual(L.adjustCommand(-10), { label: '−10°', method: 'PUT', path: '/target/adjust', body: { value: -10, units: 'deg' } })
  assert.deepEqual(L.adjustCommand(1), { label: '+1°', method: 'PUT', path: '/target/adjust', body: { value: 1, units: 'deg' } })
})

test('AUTO and STANDBY requests', () => {
  assert.deepEqual(L.AUTO, { label: 'Auto', method: 'PUT', path: '/state', body: { value: 'auto' } })
  assert.deepEqual(L.STANDBY, { label: 'Standby', method: 'POST', path: '/disengage' })
})

test('refusalText', () => {
  assert.equal(L.refusalText(401, 'x'), 'Log in to Signal K to steer')
  assert.equal(L.refusalText(403, ''), 'Log in to Signal K to steer')
  assert.equal(L.refusalText(500, 'Pilot not engaged'), 'Pilot not engaged')
  assert.equal(L.refusalText(500, ''), 'Refused (500)')
  assert.equal(L.refusalText(400, undefined), 'Refused (400)')
})

test('noAnswerText', () => {
  assert.equal(L.noAnswerText('+10°'), 'No answer after +10°. Check the pilot.')
})
