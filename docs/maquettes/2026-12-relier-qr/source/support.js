// Rendu statique minimal des fichiers .dc.html, hors de claude.ai (aperçu local).
// Évalue renderVals() une fois, puis développe <sc-for>, <sc-if> et les trous {{chemin}}.
(function () {
  class DCLogic {
    constructor(props) { this.props = props || {}; this.state = {} }
    setState(s) { Object.assign(this.state, s) }
    forceUpdate() {}
  }
  window.DCLogic = DCLogic

  const get = (scope, path) => {
    path = path.trim()
    if (path === 'true') return true
    if (path === 'false') return false
    return path.split('.').reduce((v, k) => (v == null ? undefined : v[k]), scope)
  }
  const fill = (s, scope) => s.replace(/\{\{([^}]+)\}\}/g, (_, p) => { const v = get(scope, p); return v == null ? '' : String(v) })
  const whole = (s, scope) => { const m = /^\s*\{\{([^}]+)\}\}\s*$/.exec(s || ''); return m ? get(scope, m[1]) : s }

  function walk(node, scope) {
    if (node.nodeType === 3) { node.textContent = fill(node.textContent, scope); return }
    if (node.nodeType !== 1) return
    const tag = node.tagName.toLowerCase()
    if (tag === 'sc-for') {
      const list = whole(node.getAttribute('list'), scope) || []
      const as = node.getAttribute('as') || 'item'
      const frag = document.createDocumentFragment()
      list.forEach((item, i) => {
        const tpl = node.cloneNode(true)
        const inner = { ...scope, [as]: item, $index: i }
        Array.from(tpl.childNodes).forEach((c) => { walk(c, inner); frag.appendChild(c) })
      })
      node.replaceWith(frag)
      return
    }
    if (tag === 'sc-if') {
      if (whole(node.getAttribute('value'), scope)) {
        const kids = Array.from(node.childNodes)
        kids.forEach((c) => walk(c, scope))
        node.replaceWith(...kids)
      } else node.remove()
      return
    }
    for (const a of Array.from(node.attributes)) {
      if (/^on[A-Z]/.test(a.name) || /^on/.test(a.name) && a.value.includes('{{')) node.removeAttribute(a.name)
      else if (a.value.includes('{{')) node.setAttribute(a.name, fill(a.value, scope))
    }
    Array.from(node.childNodes).forEach((c) => walk(c, scope))
  }

  document.addEventListener('DOMContentLoaded', () => {
    const src = document.querySelector('script[data-dc-script]')
    let vals = {}
    if (src) {
      const Component = new Function('DCLogic', src.textContent + '\n;return Component')(DCLogic)
      vals = new Component({}).renderVals() || {}
    }
    const root = document.querySelector('x-dc')
    const helmet = root.querySelector('helmet')
    if (helmet) { Array.from(helmet.children).forEach((c) => document.head.appendChild(c)); helmet.remove() }
    Array.from(root.childNodes).forEach((c) => walk(c, vals))
    root.replaceWith(...Array.from(root.childNodes))
    document.documentElement.dataset.rendered = '1'
  })
})()
