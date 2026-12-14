// Utilità condivise dal motore GFM di zmd.

// Cartella di web/ calcolata al caricamento: il <base> della pagina viene poi
// spostato nella cartella del file aperto, quindi gli URL relativi non vanno.
const here = (document.currentScript && document.currentScript.src) || document.baseURI
export const assetURL = (path) => new URL(path, here).href

const scripts = {}
export function loadScript(path) {
  const src = assetURL(path)
  return scripts[src] ||= new Promise((resolve, reject) => {
    const s = document.createElement('script')
    s.src = src
    s.onload = resolve
    s.onerror = () => { delete scripts[src]; reject(new Error('impossibile caricare ' + path)) }
    document.head.append(s)
  })
}

// Hook impostato da editor.js per aprire i link (Ctrl+clic) tramite Python.
export const hooks = { openLink: () => {} }

export function isDark() {
  return document.documentElement.dataset.theme === 'dark'
}

// Decodifica di un'entità HTML (&amp;, &#169;, &copy;…), con cache.
const entityCache = new Map()
const entityEl = document.createElement('textarea')
export function decodeEntity(s) {
  let v = entityCache.get(s)
  if (v === undefined) {
    entityEl.innerHTML = s
    v = entityEl.value
    entityCache.set(s, v)
  }
  return v
}

// ---------- sanitizzazione HTML, sulla falsariga di quella di GitHub ----------
const ALLOWED_TAGS = new Set(`a abbr b bdi bdo blockquote br caption center cite code col colgroup dd del details
dfn div dl dt em figcaption figure font h1 h2 h3 h4 h5 h6 hr i img ins kbd li mark ol p picture pre q rp rt ruby
s samp small source span strike strong sub summary sup table tbody td tfoot th thead time tr tt u ul var wbr`.split(/\s+/))
const DROP_WITH_CONTENT = new Set(['script', 'style', 'iframe', 'object', 'embed', 'template', 'noscript', 'svg', 'math', 'form', 'textarea', 'select', 'button', 'input', 'title', 'head'])
const ALLOWED_ATTRS = new Set(`abbr align alt axis border cellpadding cellspacing char charoff charset cite clear color
cols colspan compact coords datetime dir face headers height href hreflang hspace ismap itemprop lang media name
nowrap open rel rev rowspan rules scope shape size span src srcset start summary tabindex target title type valign
value vspace width id`.split(/\s+/))
const URL_ATTRS = new Set(['href', 'src', 'cite', 'srcset'])
const SAFE_URL = /^(?:https?:|mailto:|file:|#|\.{0,2}\/|[^:]*$)/i

function cleanNode(node) {
  for (const child of [...node.childNodes]) {
    if (child.nodeType === 8) { child.remove(); continue } // commenti
    if (child.nodeType !== 1) continue
    const tag = child.tagName.toLowerCase()
    if (DROP_WITH_CONTENT.has(tag)) { child.remove(); continue }
    if (!ALLOWED_TAGS.has(tag)) {
      cleanNode(child)
      child.replaceWith(...child.childNodes)
      continue
    }
    for (const attr of [...child.attributes]) {
      const name = attr.name.toLowerCase()
      if (!ALLOWED_ATTRS.has(name)) { child.removeAttribute(attr.name); continue }
      if (URL_ATTRS.has(name) && !SAFE_URL.test(attr.value.trim())) child.removeAttribute(attr.name)
    }
    if (tag === 'a') child.removeAttribute('target')
    cleanNode(child)
  }
}

export function sanitizeHTML(html) {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html')
  cleanNode(doc.body)
  return doc.body.innerHTML
}

// Stringa di un blocco di testo con un carattere per ogni nodo foglia,
// così gli offset coincidono con le posizioni ProseMirror (+ inizio blocco).
export const LEAF = '\ufffc'
export function blockText(node) {
  return node.textBetween(0, node.content.size, null, LEAF)
}

// Intervalli [da, a) del blocco coperti da un mark "code" (codice inline).
export function codeRanges(node) {
  const out = []
  node.forEach((child, offset) => {
    if (child.isText && child.marks.some((m) => m.type.spec.code)) out.push([offset, offset + child.nodeSize])
  })
  return out
}
export function overlaps(ranges, a, b) {
  for (const [x, y] of ranges) if (a < y && b > x) return true
  return false
}

// true se il carattere in posizione i è preceduto da un numero dispari di "\"
export function isEscaped(text, i) {
  let n = 0
  while (i - 1 - n >= 0 && text[i - 1 - n] === '\\') n++
  return n % 2 === 1
}
