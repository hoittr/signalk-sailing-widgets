// Shared helpers for the browser-side tests: a jsdom page per test, a fake
// fetch, a fake plotter host client, and ways to let promises settle while
// node:test's fake timers are in control.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { mock } from 'node:test'
import { JSDOM } from 'jsdom'

export const PUBLIC = fileURLToPath(new URL('../public/', import.meta.url))
export const BASE = 'http://localhost/plotterext/signalk-sailing-widgets/'

// Records every ResizeObserver so a test can fire its callback by hand.
export class FakeResizeObserver {
  static all = []
  constructor(cb) { this.cb = cb; this.observed = []; this.connected = true; FakeResizeObserver.all.push(this) }
  observe(target) { this.observed.push(target) }
  disconnect() { this.connected = false }
  fire() { this.cb([], this) }
}

// Loads public/<page> into a fresh jsdom and makes it the global page, the
// way the widget code expects to find it in a browser. Scripts in the page
// are not run; the test imports and mounts the widget itself.
export function loadPage(page, query = '') {
  const html = readFileSync(PUBLIC + page, 'utf8')
  const dom = new JSDOM(html, { url: BASE + page + query })
  globalThis.window = dom.window
  globalThis.document = dom.window.document
  globalThis.ResizeObserver = FakeResizeObserver
  FakeResizeObserver.all = []
  return dom
}

export function unloadPage() {
  globalThis.window?.close()
  delete globalThis.window
  delete globalThis.document
  delete globalThis.ResizeObserver
  delete globalThis.fetch
  delete globalThis.__plotterextConnect
}

// Lets pending promise callbacks and I/O run. setImmediate is never faked here.
export async function flush(rounds = 8) {
  for (let i = 0; i < rounds; i++) await new Promise(r => setImmediate(r))
}

// Moves the fake clock forward in small steps, letting promises settle after
// each step so loops like "fetch, then schedule the next fetch" keep going.
export async function advance(ms, step = 250) {
  for (let done = 0; done < ms; done += step) {
    mock.timers.tick(Math.min(step, ms - done))
    await flush(3)
  }
}

export const START = Date.UTC(2026, 0, 5, 10, 0, 0) // a Monday, 10:00 UTC
export function fakeClock(now = START) {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now })
}

// A minimal fetch Response.
export const reply = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body })
// A response whose body is not JSON.
export const replyNoJson = status => ({ ok: false, status, json: async () => { throw new SyntaxError('not JSON') } })

// A promise that the test settles by hand.
export function deferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

// Installs a fake global fetch. `route(url, opts)` returns a response, a
// promise of one, or throws. Every call is recorded in `calls`.
export function fakeFetch(route) {
  const calls = []
  globalThis.fetch = async (url, opts = {}) => {
    calls.push({ url, ...opts })
    return route(url, opts)
  }
  return calls
}

/**
 * A fake plotter host client with the parts the widgets use.
 * Options: caps (capability names), state (what state.get resolves to, or an
 * Error to reject with), display, night, callFails (ui.openConfigPanel rejects).
 */
export function fakeClient({ caps = [], state = {}, display = {}, night = { enabled: false }, callFails = false } = {}) {
  const handlers = {}
  const client = {
    handlers,
    calls: [],
    saved: [],
    streamPaths: null,
    stream: null,
    hasCapability: name => caps.includes(name),
    subscribe: async (names, handler) => { for (const n of names) handlers[n] = handler },
    emit: (name, payload) => handlers[name](name, payload),
    state: {
      get: async () => { if (state instanceof Error) throw state; return state },
      set: async obj => { client.saved.push(obj) }
    },
    display: { get: async () => display },
    nightMode: { get: async () => night },
    signalk: { subscribe: async (paths, cb) => { client.streamPaths = paths; client.stream = cb } },
    call: name => {
      client.calls.push(name)
      return callFails ? Promise.reject(new Error('refused')) : Promise.resolve()
    }
  }
  return client
}

// Makes the next connectHost() use `client` instead of the real bus.
export function useClient(client) {
  globalThis.__plotterextConnect = async () => client
  return client
}

// Dispatches a pointer event with the given pointerType and buttons.
export function pointer(target, type, { pointerType = 'mouse', buttons = 0, clientX = 0 } = {}) {
  const win = globalThis.window
  const e = new win.PointerEvent(type, { bubbles: true, pointerType, buttons, clientX })
  target.dispatchEvent(e)
  return e
}
