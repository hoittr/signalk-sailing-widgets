// Tests for the server side (index.js): the manifest, the read-only resource
// provider, and the file server mounted under the plugin's URL prefix.
import { test, describe, mock, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import http from 'node:http'
import fs from 'node:fs'
import { Readable } from 'node:stream'

const require = createRequire(import.meta.url)
const createPlugin = require('../index.js')
const { version } = require('../package.json')

const ID = 'signalk-sailing-widgets'
const PREFIX = `/plotterext/${ID}`

// A stand-in for the Signal K server's plugin API. Options leave out
// registerResourceProvider or use to imitate older or unusual servers.
function fakeApp({ provider = true, use = true } = {}) {
  const app = {
    routes: [],
    providers: [],
    errors: [],
    statuses: [],
    failRegister: 0, // how many registrations should throw
    setPluginError: m => app.errors.push(m),
    setPluginStatus: m => app.statuses.push(m)
  }
  if (use) app.use = (prefix, handler) => app.routes.push({ prefix, handler })
  if (provider) {
    app.registerResourceProvider = p => {
      if (app.failRegister > 0) { app.failRegister--; throw new Error('provider type taken') }
      app.providers.push(p)
    }
  }
  return app
}

function started(opts) {
  const app = fakeApp(opts)
  const plugin = createPlugin(app)
  plugin.start({})
  return { app, plugin }
}

// Mounts the plugin's handler on a plain HTTP server the way Express's
// app.use(prefix, handler) does: only URLs under the prefix reach it, with the
// prefix cut off req.url.
async function serveOn(handler) {
  const server = http.createServer((req, res) => {
    if (req.url === PREFIX || req.url.startsWith(PREFIX + '/')) {
      req.url = req.url.slice(PREFIX.length) || '/'
      handler(req, res)
    } else {
      res.statusCode = 418
      res.end()
    }
  })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${server.address().port}`
  return {
    base,
    close: () => new Promise(r => { server.closeAllConnections(); server.close(r) }),
    // fetch() tidies paths ("..", "%2e"), so traversal attempts go through
    // http.request, which sends the path exactly as written.
    raw: (method, path) => new Promise((resolve, reject) => {
      const req = http.request(base + '/', { method, path }, res => {
        let body = ''
        res.setEncoding('utf8')
        res.on('data', c => { body += c })
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }))
      })
      req.on('error', reject)
      req.end()
    })
  }
}

describe('manifest and resource provider', () => {
  test('plugin identity and schema', () => {
    const plugin = createPlugin(fakeApp())
    assert.equal(plugin.id, ID)
    assert.equal(plugin.name, 'Sailing Widgets')
    assert.match(plugin.description, /plotter extensions/)
    // The admin UI serialises the schema, so it must survive a JSON round trip.
    assert.deepEqual(JSON.parse(JSON.stringify(plugin.schema)), plugin.schema)
    assert.deepEqual(plugin.schema, { type: 'object', properties: {} })
  })

  test('lists the manifest with 6 widgets and 3 settings panels', async () => {
    const { app } = started()
    assert.equal(app.providers.length, 1)
    const p = app.providers[0]
    assert.equal(p.type, 'plotterExtensions')
    const list = await p.methods.listResources({})
    assert.deepEqual(Object.keys(list), [ID])
    const m = list[ID]
    assert.equal(m.name, 'Sailing Widgets')
    assert.equal(m.version, version)
    assert.equal(m.apiVersion, '1')
    assert.deepEqual(m.requires, ['widgets'])
    assert.deepEqual(m.optional, ['signalk.stream', 'display', 'nightMode', 'panels.iframe'])
    assert.deepEqual(m.widgets.map(w => [w.id, w.size, w.url, w.configPanel, w.type]), [
      ['autopilot', '2x2', `${PREFIX}/autopilot/index.html`, 'autopilot-config', 'iframe'],
      ['autopilot-wide', '2x1', `${PREFIX}/autopilot/index.html`, 'autopilot-config', 'iframe'],
      ['wind', '2x2', `${PREFIX}/wind/index.html`, 'wind-config', 'iframe'],
      ['wind-small', '1x1', `${PREFIX}/wind/small.html`, 'wind-config', 'iframe'],
      ['wx-wind', '2x1', `${PREFIX}/weather/index.html?kind=wind`, 'wx-config', 'iframe'],
      ['wx-waves', '2x1', `${PREFIX}/weather/index.html?kind=waves`, 'wx-config', 'iframe'],
      ['wx-info', '2x1', `${PREFIX}/weather/index.html?kind=info`, 'wx-config', 'iframe']
    ])
    assert.deepEqual(m.panels.map(p => [p.id, p.url, p.type]), [
      ['autopilot-config', `${PREFIX}/shared/config.html?w=Autopilot`, 'iframe'],
      ['wind-config', `${PREFIX}/shared/config.html?w=Wind`, 'iframe'],
      ['wx-config', `${PREFIX}/shared/config.html?w=Weather`, 'iframe']
    ])
    // Every widget's settings panel exists.
    const panelIds = new Set(m.panels.map(p => p.id))
    for (const w of m.widgets) assert.ok(panelIds.has(w.configPanel), w.id)
    assert.deepEqual(app.errors, [])
    assert.match(app.statuses.at(-1), /^Serving \d+ widget files$/)
  })

  test('get returns the manifest; unknown ids reject', async () => {
    const { app } = started()
    const { methods } = app.providers[0]
    const list = await methods.listResources({})
    assert.deepEqual(await methods.getResource(ID), list[ID])
    await assert.rejects(methods.getResource('other'), /No such plotterExtensions resource: other/)
  })

  test('set and delete reject: the provider is read-only', async () => {
    const { app } = started()
    const { methods } = app.providers[0]
    await assert.rejects(methods.setResource(ID, {}), /read-only provider/)
    await assert.rejects(methods.deleteResource(ID), /read-only provider/)
  })

  test('nothing is listed or returned while stopped', async () => {
    const { app, plugin } = started()
    plugin.stop()
    const { methods } = app.providers[0]
    assert.deepEqual(await methods.listResources({}), {})
    await assert.rejects(methods.getResource(ID), /No such plotterExtensions resource/)
  })

  test('start, stop, start registers the route and the provider once', async () => {
    const { app, plugin } = started()
    plugin.stop()
    plugin.start({})
    assert.equal(app.routes.length, 1)
    assert.equal(app.routes[0].prefix, PREFIX)
    assert.equal(app.providers.length, 1)
    // Listing works again after the restart.
    assert.deepEqual(Object.keys(await app.providers[0].methods.listResources({})), [ID])
  })

  test('a server without registerResourceProvider gets a plugin error, not a crash', () => {
    const app = fakeApp({ provider: false })
    const plugin = createPlugin(app)
    assert.doesNotThrow(() => plugin.start({}))
    assert.equal(app.errors.length, 1)
    assert.match(app.errors[0], /cannot register resource providers/)
    assert.deepEqual(app.statuses, [])
    // The files are still served.
    assert.equal(app.routes.length, 1)
  })

  test('a server without app.use still registers the provider and does not throw', () => {
    const app = fakeApp({ use: false })
    const plugin = createPlugin(app)
    assert.doesNotThrow(() => plugin.start({}))
    assert.equal(app.providers.length, 1)
    assert.deepEqual(app.errors, [])
  })

  test('a failing registration is reported and retried on the next start', () => {
    const app = fakeApp()
    app.failRegister = 1
    const plugin = createPlugin(app)
    assert.doesNotThrow(() => plugin.start({}))
    assert.deepEqual(app.errors, ['Widgets not offered to plotters: provider type taken'])
    assert.equal(app.providers.length, 0)
    assert.deepEqual(app.statuses, [])
    plugin.stop()
    plugin.start({})
    assert.equal(app.providers.length, 1)
    assert.equal(app.statuses.length, 1)
    assert.equal(app.routes.length, 1)
  })
})

describe('file server', () => {
  let srv, plugin
  const setUp = async () => {
    const s = started()
    plugin = s.plugin
    srv = await serveOn(s.app.routes[0].handler)
  }
  afterEach(async () => {
    mock.restoreAll()
    await srv?.close()
    srv = null
  })

  test('serves html, css and js with their types and no-cache', async () => {
    await setUp()
    const cases = [
      ['autopilot/index.html', 'text/html; charset=utf-8'],
      ['shared/config.html', 'text/html; charset=utf-8'],
      ['wind/style.css', 'text/css; charset=utf-8'],
      ['weather/app.js', 'text/javascript; charset=utf-8'],
      ['shared/vendor/extension.js', 'text/javascript; charset=utf-8']
    ]
    for (const [file, type] of cases) {
      const r = await fetch(`${srv.base}${PREFIX}/${file}`)
      assert.equal(r.status, 200, file)
      assert.equal(r.headers.get('content-type'), type, file)
      assert.equal(r.headers.get('cache-control'), 'no-cache', file)
      assert.equal(r.headers.get('x-content-type-options'), 'nosniff', file)
      assert.equal(await r.text(), fs.readFileSync(new URL(`../public/${file}`, import.meta.url), 'utf8'), file)
    }
  })

  test('query strings are ignored when looking up the file', async () => {
    await setUp()
    const r = await fetch(`${srv.base}${PREFIX}/weather/index.html?kind=info`)
    assert.equal(r.status, 200)
    await r.text()
  })

  test('HEAD answers with headers and no body', async () => {
    await setUp()
    const r = await fetch(`${srv.base}${PREFIX}/wind/index.html`, { method: 'HEAD' })
    assert.equal(r.status, 200)
    assert.equal(r.headers.get('content-type'), 'text/html; charset=utf-8')
    assert.equal(r.headers.get('cache-control'), 'no-cache')
    assert.equal(await r.text(), '')
  })

  test('404 for unknown files, the bare prefix and files that are not served', async () => {
    await setUp()
    for (const p of ['/nope.html', '/', '', '/wind', '/shared/vendor/LICENSE-signalk-plotterext-bus',
      '/shared/vendor/VERSION', '/package.json', '/shared/vendor/extension.js.map']) {
      const r = await fetch(`${srv.base}${PREFIX}${p}`)
      assert.equal(r.status, 404, p)
      await r.text()
    }
  })

  test('404 for path traversal, plain and %-encoded, and for malformed %', async () => {
    await setUp()
    for (const p of [
      '/../index.js', '/../package.json', '/wind/../../index.js',
      '/%2e%2e%2findex.js', '/%2e%2e%2fpackage.json', '/wind/%2e%2e/%2e%2e/index.js', '/..%2findex.js',
      '/%2fetc%2fpasswd', '//etc/passwd',
      '/%zz', '/wind/%E0%A4%A.html', '/%'
    ]) {
      const r = await srv.raw('GET', PREFIX + p)
      assert.equal(r.status, 404, p)
      assert.equal(r.body, '', p)
    }
  })

  test('404 for methods other than GET and HEAD', async () => {
    await setUp()
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
      const r = await fetch(`${srv.base}${PREFIX}/wind/index.html`, { method })
      assert.equal(r.status, 404, method)
      await r.text()
    }
  })

  test('404 for everything while stopped, served again after restart', async () => {
    await setUp()
    plugin.stop()
    for (const method of ['GET', 'HEAD']) {
      const r = await fetch(`${srv.base}${PREFIX}/wind/index.html`, { method })
      assert.equal(r.status, 404, method)
      await r.text()
    }
    plugin.start({})
    const r = await fetch(`${srv.base}${PREFIX}/wind/index.html`)
    assert.equal(r.status, 200)
    await r.text()
  })

  test('500 when the file cannot be read before anything was sent', async () => {
    await setUp()
    mock.method(fs, 'createReadStream', () => new Readable({
      read() { this.destroy(new Error('disk error')) }
    }))
    const r = await srv.raw('GET', `${PREFIX}/wind/index.html`)
    assert.equal(r.status, 500)
    assert.equal(r.body, '')
  })

  test('a read error after the first bytes ends the response without changing the status', async () => {
    await setUp()
    mock.method(fs, 'createReadStream', () => {
      let sent = false
      return new Readable({
        read() {
          if (!sent) { sent = true; this.push('partial') } else setTimeout(() => this.destroy(new Error('disk error')), 20)
        }
      })
    })
    const r = await srv.raw('GET', `${PREFIX}/wind/index.html`)
    assert.equal(r.status, 200)
    assert.equal(r.body, 'partial')
  })
})
