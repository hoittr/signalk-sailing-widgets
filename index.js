// Signal K server plugin: offers sailing widgets (autopilot, wind, weather
// forecast) to chart plotters that support plotter extensions, such as
// Freeboard-SK 3.6 and later.
//
// The plugin itself does two small things:
//  1. registers a read-only `plotterExtensions` resource holding the manifest,
//     which tells the plotter which widgets and settings panels exist;
//  2. serves the widget pages (the `public/` folder) under
//     /plotterext/signalk-sailing-widgets/.
// All the user interface runs in the browser, inside the plotter's iframes.
const fs = require('node:fs')
const path = require('node:path')

const ID = 'signalk-sailing-widgets'
const PREFIX = `/plotterext/${ID}`
const PUBLIC_DIR = path.join(__dirname, 'public')
const VERSION = require('./package.json').version

// Only files with one of these extensions are served. Anything else under
// public/ (licence texts, package.json) ships with the package but is not served.
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml'
}

// Lists the servable files under `dir` as POSIX paths relative to it,
// e.g. "wind/index.html", mapped to their content type.
function listAssets(dir, base = '') {
  const found = new Map()
  for (const entry of fs.readdirSync(path.join(dir, base), { withFileTypes: true })) {
    const rel = base ? `${base}/${entry.name}` : entry.name
    if (entry.isDirectory()) {
      for (const [k, v] of listAssets(dir, rel)) found.set(k, v)
    } else if (entry.isFile() && TYPES[path.extname(entry.name)]) {
      found.set(rel, TYPES[path.extname(entry.name)])
    }
  }
  return found
}

const url = page => `${PREFIX}/${page}`

// The manifest read by the plotter. See the Plotter Extensions API for the format.
const manifest = () => ({
  name: 'Sailing Widgets',
  description: 'Autopilot, wind and weather forecast widgets.',
  version: VERSION,
  apiVersion: '1',
  requires: ['widgets'],
  optional: ['signalk.stream', 'display', 'nightMode', 'panels.iframe'],
  widgets: [
    { id: 'autopilot', title: 'Autopilot', type: 'iframe', url: url('autopilot/index.html'), size: '2x2', configPanel: 'autopilot-config' },
    { id: 'autopilot-wide', title: 'Autopilot (wide)', type: 'iframe', url: url('autopilot/index.html'), size: '2x1', configPanel: 'autopilot-config' },
    { id: 'wind', title: 'Wind', type: 'iframe', url: url('wind/index.html'), size: '2x2', configPanel: 'wind-config' },
    { id: 'wind-small', title: 'Wind (small)', type: 'iframe', url: url('wind/small.html'), size: '1x1', configPanel: 'wind-config' },
    { id: 'wx-wind', title: 'Wind forecast', type: 'iframe', url: url('weather/index.html?kind=wind'), size: '2x1', configPanel: 'wx-config' },
    { id: 'wx-waves', title: 'Wave forecast', type: 'iframe', url: url('weather/index.html?kind=waves'), size: '2x1', configPanel: 'wx-config' },
    { id: 'wx-info', title: 'Weather info', type: 'iframe', url: url('weather/index.html?kind=info'), size: '2x1', configPanel: 'wx-config' }
  ],
  panels: [
    { id: 'autopilot-config', title: 'Autopilot widget', type: 'iframe', url: url('shared/config.html?w=Autopilot') },
    { id: 'wind-config', title: 'Wind widget', type: 'iframe', url: url('shared/config.html?w=Wind') },
    { id: 'wx-config', title: 'Weather widget', type: 'iframe', url: url('shared/config.html?w=Weather') }
  ]
})

module.exports = function (app) {
  let running = false
  let assets = new Map()
  // Express routes and resource providers cannot be removed again, so both are
  // registered on the first start only; `running` decides what they answer.
  let routed = false
  let providerRegistered = false

  const notFound = res => {
    res.statusCode = 404
    res.end()
  }

  // Mounted with app.use(PREFIX, ...), so req.url is the part after the prefix.
  // Uses only Node's own request/response API, so it also works without Express.
  function serve(req, res) {
    if (!running || (req.method !== 'GET' && req.method !== 'HEAD')) return notFound(res)
    let rel
    try {
      rel = decodeURIComponent(new URL(req.url, 'http://localhost').pathname).slice(1)
    } catch {
      return notFound(res) // malformed %-encoding
    }
    // Exact lookup in the list made at start: "..", absolute paths and
    // anything not found under public/ never match.
    const type = assets.get(rel)
    if (!type) return notFound(res)
    res.statusCode = 200
    res.setHeader('Content-Type', type)
    res.setHeader('Cache-Control', 'no-cache')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    if (req.method === 'HEAD') return res.end()
    fs.createReadStream(path.join(PUBLIC_DIR, ...rel.split('/')))
      .on('error', () => {
        if (!res.headersSent) res.statusCode = 500
        res.end()
      })
      .pipe(res)
  }

  function registerProvider() {
    if (providerRegistered) return
    if (typeof app.registerResourceProvider !== 'function') {
      app.setPluginError('This server cannot register resource providers: the widgets are not offered to plotters.')
      return
    }
    const readOnly = async () => {
      throw new Error(`${ID} is a read-only provider`)
    }
    try {
      app.registerResourceProvider({
        type: 'plotterExtensions',
        methods: {
          listResources: async () => (running ? { [ID]: manifest() } : {}),
          getResource: async id => {
            if (!running || id !== ID) throw new Error(`No such plotterExtensions resource: ${id}`)
            return manifest()
          },
          setResource: readOnly,
          deleteResource: readOnly
        }
      })
      providerRegistered = true
    } catch (e) {
      app.setPluginError(`Widgets not offered to plotters: ${e.message}`)
    }
  }

  return {
    id: ID,
    name: 'Sailing Widgets',
    description: 'Autopilot, wind and weather forecast widgets for Freeboard-SK and other plotters with plotter extensions.',
    schema: { type: 'object', properties: {} },
    start() {
      assets = listAssets(PUBLIC_DIR)
      running = true
      if (!routed && typeof app.use === 'function') {
        app.use(PREFIX, serve)
        routed = true
      }
      registerProvider()
      if (providerRegistered) app.setPluginStatus(`Serving ${assets.size} widget files`)
    },
    stop() {
      running = false
    }
  }
}
