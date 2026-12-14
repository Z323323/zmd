// Rendering delle anteprime: formule (KaTeX), diagrammi (Mermaid, caricato
// solo quando serve) e blocchi HTML (sanificati come su GitHub).

import katex from 'katex'
import { loadScript, isDark, sanitizeHTML } from './util.js'

const katexCache = new Map()
export function renderMath(latex, display) {
  const key = (display ? 'D' : 'I') + latex
  let html = katexCache.get(key)
  if (html === undefined) {
    try {
      html = katex.renderToString(latex, { displayMode: display, throwOnError: true, strict: 'ignore', trust: false, output: 'htmlAndMathml' })
    } catch (e) {
      const msg = String(e.message || e).replace(/^KaTeX parse error: /, '')
      const span = document.createElement('span')
      span.className = 'zmath-error'
      span.title = msg
      span.textContent = latex
      html = span.outerHTML
    }
    if (katexCache.size > 500) katexCache.clear()
    katexCache.set(key, html)
  }
  return html
}

// Esegue fn quando el si avvicina all'area visibile (rendering pigro dei
// documenti lunghi). Finché non è disegnato mostra il sorgente.
const lazy = new WeakMap()
const observer = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue
    const fn = lazy.get(e.target)
    observer.unobserve(e.target)
    lazy.delete(e.target)
    if (fn) fn()
  }
}, { rootMargin: '1500px 0px' })

// Le richieste si raccolgono e si valutano insieme (prima tutte le letture
// di posizione, poi le scritture) per non forzare un layout per formula.
let queue = []
function flush() {
  const items = queue
  queue = []
  const h = window.innerHeight
  const near = items.map(({ el }) => {
    if (!el.isConnected) return false
    const r = el.getBoundingClientRect()
    return r.top < h + 1500 && r.bottom > -1500
  })
  items.forEach(({ el, fn, placeholder }, i) => {
    if (lazy.get(el) !== fn) return
    if (near[i]) { lazy.delete(el); fn(); return }
    if (placeholder != null && !el.firstChild) el.textContent = placeholder
    observer.observe(el)
  })
}

export function whenVisible(el, fn, placeholder) {
  lazy.set(el, fn)
  if (!queue.length) queueMicrotask(flush)
  queue.push({ el, fn, placeholder })
}

// ---------- Mermaid ----------
let mermaidTheme = null
let mermaidSeq = 0
async function mermaidReady() {
  await loadScript('vendor/mermaid.min.js')
  const theme = isDark() ? 'dark' : 'neutral'
  if (theme !== mermaidTheme) {
    window.mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme,
      fontFamily: getComputedStyle(document.documentElement).getPropertyValue('--sans') || 'sans-serif',
    })
    mermaidTheme = theme
  }
  return window.mermaid
}

const PENDING = new WeakMap()
function renderMermaid(src, el) {
  clearTimeout(PENDING.get(el))
  // durante la scrittura aspetta una pausa: Mermaid è lento
  PENDING.set(el, setTimeout(async () => {
    if (!src.trim()) { el.innerHTML = '<span class="zpreview-empty">Diagramma vuoto</span>'; return }
    if (!el.firstChild) el.innerHTML = '<span class="zpreview-empty">Caricamento del diagramma…</span>'
    try {
      const mermaid = await mermaidReady()
      const { svg } = await mermaid.render('zmd-mermaid-' + (++mermaidSeq), src)
      el.innerHTML = svg
    } catch (e) {
      el.innerHTML = ''
      const err = document.createElement('span')
      err.className = 'zmath-error'
      err.textContent = 'Errore nel diagramma: ' + String(e.message || e).split('\n')[0]
      el.append(err)
      document.querySelectorAll('[id^="dzmd-mermaid-"]').forEach((n) => n.remove())
    }
  }, el.firstChild ? 250 : 0))
}

// Riempie `el` con l'anteprima del tipo indicato.
export function renderPreview(kind, src, el) {
  if (kind === 'math') {
    el.innerHTML = src.trim() ? renderMath(src, true) : '<span class="zpreview-empty">Formula vuota</span>'
  } else if (kind === 'mermaid') {
    renderMermaid(src, el)
  } else if (kind === 'html') {
    el.innerHTML = sanitizeHTML(src)
    const visible = el.textContent.trim() || el.querySelector('img, hr, br, table, picture, video')
    el.classList.toggle('zpreview-raw', !visible)
    if (!visible) el.textContent = src
  }
}

// Ridisegna i diagrammi quando cambia il tema.
export function rerenderThemed() {
  for (const el of document.querySelectorAll('.zblock[data-preview="mermaid"]')) {
    el.dispatchEvent(new CustomEvent('zmd-rerender'))
  }
}
