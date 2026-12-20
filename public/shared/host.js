// Connection to the plotter that hosts a widget (Freeboard-SK or another host of
// plotter extensions), shared by all widgets in this package.
//
// It takes care of the widget's look and of its settings:
//  - background opacity: the widget's own setting (saved by the settings panel
//    in this widget's instance state), else the host's panel opacity
//    (`display.panelOpacity`), else DEFAULT_ALPHA;
//  - the host's light or dark theme (`display.colorScheme`);
//  - night mode: the `night` class on <html>;
//  - live Signal K values from the host's own stream, when it offers one;
//  - long-press on the widget to open its settings panel.
// Opened outside a host (e.g. straight in a browser tab), the connection gives
// up after STANDALONE_MS and the widget keeps working with its default look.
import { connectExtension } from './vendor/extension.js'

export const DEFAULT_ALPHA = 0.88
export const STANDALONE_MS = 3000
export const LONG_PRESS_MS = 900

// The CSS value for --alpha: own setting, then the host's, then the default.
export const alphaCss = (own, hostAlpha) => `${Math.round((own ?? hostAlpha ?? DEFAULT_ALPHA) * 100)}%`
const numberOrNull = v => (typeof v === 'number' ? v : null)

// Tests replace the bus connection by setting globalThis.__plotterextConnect.
export const connect = () => (globalThis.__plotterextConnect ?? connectExtension)()

/**
 * Connects to the host and keeps the widget's look in step with it.
 * Options:
 *  - pressTarget: element (or window) where a long-press opens the settings;
 *  - ignore: CSS selector of areas where a press is not a long-press (buttons, charts);
 *  - paths, onValue: Signal K paths to follow on the host's stream, and the
 *    callback for each value ({ path, value });
 *  - onNight: called with true or false after the night class changes.
 * Returns { ready, stop }: `ready` resolves to the client, or null without a host.
 */
export function connectHost({ pressTarget = window, ignore = null, paths = [], onValue = null, onNight = null } = {}) {
  const root = document.documentElement
  let own = null, hostAlpha = null, giveUp, press
  const apply = () => root.style.setProperty('--alpha', alphaCss(own, hostAlpha))
  apply()

  async function setUp() {
    const client = await Promise.race([
      connect(),
      new Promise((_, no) => { giveUp = setTimeout(() => no(new Error('standalone')), STANDALONE_MS) })
    ])
    clearTimeout(giveUp)
    const has = c => client.hasCapability(c)
    const loadOwn = async () => {
      const s = await client.state.get().catch(() => ({}))
      own = numberOrNull(s?.opacity)
      apply()
    }
    await client.subscribe(['state.changed'], loadOwn)
    await loadOwn()
    if (has('display')) {
      const display = s => {
        hostAlpha = numberOrNull(s?.panelOpacity)
        if (s?.colorScheme) root.style.colorScheme = s.colorScheme
        apply()
      }
      display(await client.display.get())
      await client.subscribe(['display.changed'], (_name, s) => display(s))
    }
    if (has('nightMode')) {
      const night = s => {
        root.classList.toggle('night', !!s?.enabled)
        if (onNight) onNight(!!s?.enabled)
      }
      night(await client.nightMode.get())
      await client.subscribe(['nightMode.changed'], (_name, s) => night(s))
    }
    if (onValue && paths.length && has('signalk.stream')) await client.signalk.subscribe(paths, onValue)

    // Pointer events inside the iframe never reach the host, so the widget
    // detects its own long-press and asks the host to open the settings.
    pressTarget.addEventListener('pointerdown', e => {
      if (ignore && e.target.closest(ignore)) return
      press = setTimeout(() => client.call('ui.openConfigPanel').catch(() => {}), LONG_PRESS_MS)
    })
    for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) pressTarget.addEventListener(ev, () => clearTimeout(press))
    return client
  }

  const ready = setUp().catch(() => null)
  return {
    ready,
    stop() { clearTimeout(giveUp); clearTimeout(press) }
  }
}
