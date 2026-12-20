// Settings panel shared by all widgets (config.html?w=<widget name>).
// The host opens it for one placed widget; whatever it saves goes to that
// widget instance's state, which fires `state.changed` in the widget.
// Saved: { opacity: 0..1 } for an own background opacity, or
// { opacity: null } to follow the plotter's panel opacity.
import { connect, DEFAULT_ALPHA } from './host.js'

export async function mountConfig() {
  const $ = id => document.getElementById(id)
  const name = new URLSearchParams(window.location.search).get('w')
  if (name) {
    document.querySelector('h1').textContent = `${name} widget`
    document.title = `${name} widget settings`
  }
  const client = await connect()
  const follow = $('follow'), op = $('op'), out = $('out')
  const show = () => {
    op.disabled = follow.checked
    out.textContent = follow.checked ? '' : `${op.value}%`
  }
  const s = await client.state.get().catch(() => ({}))
  const own = typeof s?.opacity === 'number' ? s.opacity : null
  follow.checked = own === null
  op.value = Math.round((own ?? DEFAULT_ALPHA) * 100)
  show()
  follow.onchange = show
  op.oninput = show
  $('save').onclick = async () => {
    await client.state.set({ opacity: follow.checked ? null : Number(op.value) / 100 })
    out.textContent = 'Saved'
  }
  return client
}
