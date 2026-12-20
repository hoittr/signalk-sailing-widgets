// Tests for the shared settings panel (public/shared/config.js and its page).
import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { loadPage, unloadPage, flush, fakeClient, useClient } from './helpers.mjs'
import { mountConfig } from '../public/shared/config.js'

afterEach(unloadPage)

const $ = id => document.getElementById(id)
const change = (el, type) => el.dispatchEvent(new window.Event(type, { bubbles: true }))

test('the entry script mounts the panel', async () => {
  loadPage('shared/config.html', '?w=Wind')
  const client = useClient(fakeClient({ state: { opacity: 0.4 } }))
  await import('../public/shared/config-main.js')
  await flush()
  assert.equal(document.querySelector('h1').textContent, 'Wind widget')
  assert.equal($('op').value, '40')
  $('save').click()
  await flush()
  assert.deepEqual(client.saved, [{ opacity: 0.4 }])
})

test('title from ?w=, own opacity shown on the slider', async () => {
  loadPage('shared/config.html', '?w=Autopilot')
  useClient(fakeClient({ state: { opacity: 0.6 } }))
  await mountConfig()
  assert.equal(document.querySelector('h1').textContent, 'Autopilot widget')
  assert.equal(document.title, 'Autopilot widget settings')
  assert.equal($('follow').checked, false)
  assert.equal($('op').disabled, false)
  assert.equal($('op').value, '60')
  assert.equal($('out').textContent, '60%')
})

test('without ?w= the page title stays; no saved opacity means follow the plotter', async () => {
  loadPage('shared/config.html')
  useClient(fakeClient({ state: {} }))
  await mountConfig()
  assert.equal(document.querySelector('h1').textContent, 'Widget settings')
  assert.equal(document.title, 'Widget settings')
  assert.equal($('follow').checked, true)
  assert.equal($('op').disabled, true)
  assert.equal($('op').value, '88') // the default opacity
  assert.equal($('out').textContent, '')
})

test('state that cannot be read, or is not a number, means follow the plotter', async () => {
  loadPage('shared/config.html', '?w=Weather')
  useClient(fakeClient({ state: new Error('no state') }))
  await mountConfig()
  assert.equal($('follow').checked, true)
  unloadPage()
  loadPage('shared/config.html', '?w=Weather')
  useClient(fakeClient({ state: { opacity: '0.5' } }))
  await mountConfig()
  assert.equal($('follow').checked, true)
  unloadPage()
  loadPage('shared/config.html', '?w=Weather')
  useClient(fakeClient({ state: null }))
  await mountConfig()
  assert.equal($('follow').checked, true)
})

test('save writes the slider value, or null when following, and says Saved', async () => {
  loadPage('shared/config.html', '?w=Wind')
  const client = useClient(fakeClient({ state: {} }))
  assert.equal(await mountConfig(), client)
  // Unticking "follow" enables the slider; moving it updates the label.
  $('follow').checked = false
  change($('follow'), 'change')
  assert.equal($('op').disabled, false)
  $('op').value = '60'
  change($('op'), 'input')
  assert.equal($('out').textContent, '60%')
  $('save').click()
  await flush()
  assert.deepEqual(client.saved, [{ opacity: 0.6 }])
  assert.equal($('out').textContent, 'Saved')
  $('follow').checked = true
  change($('follow'), 'change')
  assert.equal($('op').disabled, true)
  assert.equal($('out').textContent, '')
  $('save').click()
  await flush()
  assert.deepEqual(client.saved, [{ opacity: 0.6 }, { opacity: null }])
  assert.equal($('out').textContent, 'Saved')
})
