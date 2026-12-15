// Cursore di testo disegnato da zmd.
//
// WebKit (WebKitGTK su Linux e WKWebView su macOS) disegna il cursore nativo
// alto quanto la "selezione di riga": sulla prima riga di un blocco è alto
// quanto il carattere, dalla seconda in poi copre tutta l'interlinea (1.7),
// cioè più del cursore di un titolo. Qui il cursore nativo diventa trasparente
// e al suo posto si disegna una barra alta quanto il carattere in cui si scrive.
// Se la posizione non si riesce a calcolare torna visibile quello nativo.

const caret = document.createElement('div')
caret.id = 'zcaret'
caret.setAttribute('aria-hidden', 'true')

let opts = null
let raf = 0
let last = ''

// altezza del carattere (ascendente + discendente) per un dato font: serve sulle
// righe vuote, dove non c'è testo da misurare
const probe = document.createElement('span')
probe.className = 'zcaret-probe'
probe.textContent = 'x'
const fontHeights = new Map()
function fontHeight(cs) {
  const key = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
  let h = fontHeights.get(key)
  if (h === undefined) {
    probe.style.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
    probe.style.lineHeight = 'normal'
    h = probe.getBoundingClientRect().height || parseFloat(cs.fontSize) * 1.2
    fontHeights.set(key, h)
  }
  return h
}

const usable = (r) => r && r.height > 0 && (r.top || r.left || r.width || r.bottom)

// Testo modificabile (ProseMirror): il rettangolo di un intervallo chiuso è
// quello del carattere nel punto del cursore, non quello della riga.
function proseRect(root) {
  const sel = getSelection()
  if (!sel.rangeCount || !sel.isCollapsed || !root.contains(sel.focusNode)) return null
  const node = sel.focusNode, off = sel.focusOffset
  const range = document.createRange()
  range.setStart(node, off)
  range.collapse(true)
  const r = range.getBoundingClientRect()
  if (usable(r)) return { left: r.left, top: r.top, height: r.height }
  // tra due elementi (riga vuota, accanto a un'immagine…): altezza dal font
  // del blocco, centrata nella prima riga come farebbe il testo
  const el = node.nodeType === 1 ? node : node.parentElement
  if (!el) return null
  const child = node.nodeType === 1 ? node.childNodes[off] : null
  // riga vuota: WebKit dà al <br> il rettangolo del carattere
  if (child && child.nodeName === 'BR') {
    const b = child.getBoundingClientRect()
    if (usable(b)) return { left: b.left, top: b.top, height: b.height }
  }
  const box = (child && child.nodeType === 1 ? child : el).getBoundingClientRect()
  const cs = getComputedStyle(el)
  const h = fontHeight(cs)
  const lh = parseFloat(cs.lineHeight) || h
  const padTop = child && child.nodeType === 1 ? 0 : parseFloat(cs.paddingTop) + parseFloat(cs.borderTopWidth)
  const padLeft = child && child.nodeType === 1 ? 0 : parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth)
  if (!box.width && !box.height) return null
  return { left: box.left + padLeft, top: box.top + padTop + Math.max(0, (lh - h) / 2), height: h }
}

// Area di testo (vista sorgente): una copia invisibile con lo stesso testo e
// gli stessi stili, con un segnaposto vuoto nel punto del cursore.
const mirror = document.createElement('div')
mirror.className = 'zcaret-mirror'
const before = document.createTextNode('')
const marker = document.createElement('span')
const after = document.createTextNode('')
mirror.append(before, marker, after)
const COPY = ['boxSizing', 'width', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
  'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'borderStyle',
  'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing', 'wordSpacing',
  'lineHeight', 'tabSize', 'textIndent', 'textTransform', 'whiteSpace', 'overflowWrap', 'wordBreak']
function textareaRect(ta) {
  if (ta.selectionStart !== ta.selectionEnd) return null
  const cs = getComputedStyle(ta)
  for (const p of COPY) mirror.style[p] = cs[p]
  mirror.style.whiteSpace = 'pre-wrap'
  if (cs.overflowWrap === 'normal') mirror.style.overflowWrap = 'break-word'
  const box = ta.getBoundingClientRect()
  mirror.style.left = `${box.left + scrollX}px`
  mirror.style.top = `${box.top + scrollY}px`
  // con una barra di scorrimento interna il testo va a capo prima
  mirror.style.width = `${ta.clientWidth + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth)}px`
  mirror.style.boxSizing = 'border-box'
  const v = ta.value, pos = ta.selectionEnd
  before.data = v.slice(0, pos)
  after.data = v.slice(pos) || '​'
  const r = marker.getBoundingClientRect()
  if (!r.height) return null
  return { left: r.left - ta.scrollLeft, top: r.top - ta.scrollTop, height: r.height }
}

function draw() {
  raf = 0
  const active = document.activeElement
  let rect = null, owner = null
  if (document.hasFocus() && active) {
    if (active === opts.source) owner = active
    else if (active === opts.prose) owner = active
  }
  if (owner === opts.source) rect = textareaRect(owner)
  else if (owner && opts.allowed()) rect = proseRect(owner)
  // focus nel testo, cursore non calcolabile: meglio quello nativo che nessuno
  document.documentElement.classList.toggle('zcaret-native', !!owner && !rect && isCollapsed(owner))
  if (!rect) { caret.style.display = 'none'; last = ''; return }
  const left = Math.round(rect.left + scrollX), top = Math.round(rect.top + scrollY), height = Math.round(rect.height)
  const key = `${left},${top},${height}`
  caret.style.display = 'block'
  if (key === last) return
  last = key
  caret.style.transform = `translate(${left}px, ${top}px)`
  caret.style.height = `${height}px`
  // il cursore che si sposta resta acceso, poi riprende a lampeggiare
  caret.style.animation = 'none'
  void caret.offsetWidth
  caret.style.animation = ''
}

function isCollapsed(owner) {
  if (owner.tagName === 'TEXTAREA') return owner.selectionStart === owner.selectionEnd
  const sel = getSelection()
  return sel.rangeCount > 0 && sel.isCollapsed
}

export function updateCaret() {
  if (opts && !raf) raf = requestAnimationFrame(draw)
}

// prose: l'elemento contenteditable dell'editor; source: la textarea;
// allowed(): false quando l'editor ha una selezione che non è un cursore di testo
export function setupCaret(o) {
  opts = o
  document.body.append(caret, mirror, probe)
  document.documentElement.classList.add('zcaret')
  const on = (t, ev) => t.addEventListener(ev, updateCaret, { passive: true, capture: true })
  for (const ev of ['selectionchange', 'focusin', 'focusout', 'keydown', 'keyup', 'input', 'mouseup']) on(document, ev)
  // il cursore sta in coordinate del documento: lo scorrimento della pagina non
  // lo sposta, solo quello di un blocco interno (codice o tabella larghi)
  document.addEventListener('scroll', (e) => { if (e.target !== document) updateCaret() }, { passive: true, capture: true })
  for (const ev of ['focus', 'blur', 'resize']) on(window, ev)
  new ResizeObserver(updateCaret).observe(document.getElementById('page'))
  if (document.fonts) document.fonts.addEventListener('loadingdone', () => { fontHeights.clear(); updateCaret() })
  updateCaret()
}
