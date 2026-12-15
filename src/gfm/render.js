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
const waiting = new Set() // elementi ancora da disegnare (per renderAll)
const bgOK = new WeakMap() // si possono disegnare in anticipo (non Mermaid)
const observer = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue
    const fn = lazy.get(e.target)
    observer.unobserve(e.target)
    lazy.delete(e.target)
    waiting.delete(e.target)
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
    if (near[i]) { lazy.delete(el); waiting.delete(el); fn(); return }
    if (placeholder != null && !el.firstChild) el.textContent = placeholder
    if (waiting.size > 2000) for (const w of waiting) if (!w.isConnected) waiting.delete(w)
    waiting.add(el)
    if (bgOK.get(el)) background.add(el)
    observer.observe(el)
  })
}

export function whenVisible(el, fn, placeholder, { background = true } = {}) {
  lazy.set(el, fn)
  if (!queue.length) queueMicrotask(flush)
  queue.push({ el, fn, placeholder })
  bgOK.set(el, background)
  if (background) scheduleBackground()
}

// Quando lo scorrimento è fermo le formule ancora in attesa si disegnano in
// anticipo, a blocchi di pochi millisecondi, dalla più vicina allo schermo:
// disegnarle mentre entrano nello schermo cambierebbe l'altezza delle righe
// durante lo scroll, e WebKit dovrebbe ridipingere tutto ciò che sta sotto.
const background = new WeakSet()
let bgTimer = 0
function scheduleBackground() {
  if (!bgTimer) bgTimer = setTimeout(() => whenStill(backgroundSlice), 0)
}
function backgroundSlice() {
  bgTimer = 0
  const items = []
  const mid = innerHeight / 2
  for (const el of waiting) {
    if (!el.isConnected) { waiting.delete(el); continue }
    if (!background.has(el)) continue
    const r = el.getBoundingClientRect()
    items.push([Math.abs((r.top + r.bottom) / 2 - mid), el])
  }
  if (!items.length) return
  items.sort((a, b) => a[0] - b[0])
  const t0 = performance.now()
  for (const [, el] of items) {
    if (performance.now() - t0 > 6) break
    const fn = lazy.get(el)
    waiting.delete(el)
    lazy.delete(el)
    observer.unobserve(el)
    if (fn) fn()
  }
  if (waiting.size) bgTimer = requestAnimationFrame(() => requestAnimationFrame(() => whenStill(backgroundSlice)))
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

// Mermaid impiega 100-400 ms per diagramma e blocca la pagina: si disegna solo
// quando il diagramma sta per entrare nello schermo e lo scorrimento è fermo,
// così lo scroll (anche veloce, a inerzia) resta fluido. I diagrammi già
// disegnati si riprendono dalla cache.
const PENDING = new WeakMap()
const GEN = new WeakMap()
const svgCache = new Map()
let lastScroll = -1e9
// pausa dopo l'ultimo scorrimento prima di disegnare: tra due colpi di
// touchpad di fila passano di solito 400-500 ms
const STILL_MS = 500
addEventListener('scroll', () => { lastScroll = performance.now() }, { capture: true, passive: true })
function whenStill(fn) {
  const wait = () => {
    const quiet = performance.now() - lastScroll
    if (quiet >= STILL_MS) fn()
    else setTimeout(wait, STILL_MS - quiet)
  }
  wait()
}
// un diagramma alla volta, il più vicino allo schermo per primo, e prima di
// ognuno si ricontrolla che lo scorrimento sia fermo: se si ricomincia a
// scorrere la coda aspetta
const mermaidQueue = new Map() // el → run
let pumping = false
function enqueueMermaid(el, run) {
  mermaidQueue.set(el, run)
  if (!pumping) { pumping = true; whenStill(pumpMermaid) }
}
async function pumpMermaid() {
  let best = null, dist = Infinity
  const mid = innerHeight / 2
  for (const el of mermaidQueue.keys()) {
    if (!el.isConnected) { mermaidQueue.delete(el); continue }
    const r = el.getBoundingClientRect()
    const d = Math.abs((r.top + r.bottom) / 2 - mid)
    if (d < dist) { dist = d; best = el }
  }
  // superato mentre si scorreva: aspetta di tornare vicino allo schermo
  if (best && dist > innerHeight / 2 + 1500) {
    for (const [el, run] of mermaidQueue) whenVisible(el, () => enqueueMermaid(el, run), null, { background: false })
    mermaidQueue.clear()
    best = null
  }
  if (!best) { pumping = false; return }
  const run = mermaidQueue.get(best)
  mermaidQueue.delete(best)
  await run()
  // mentre Mermaid lavora la pagina è ferma e gli eventi di scroll arrivano
  // solo al disegno successivo: si aspettano due fotogrammi prima di
  // ricontrollare che lo scorrimento sia davvero fermo
  requestAnimationFrame(() => requestAnimationFrame(() => whenStill(pumpMermaid)))
}
function renderMermaid(src, el) {
  clearTimeout(PENDING.get(el))
  const gen = (GEN.get(el) || 0) + 1
  GEN.set(el, gen)
  if (!src.trim()) { el.innerHTML = '<span class="zpreview-empty">Empty diagram</span>'; return }
  const key = (isDark() ? 'D' : 'L') + src
  const cached = svgCache.get(key)
  if (cached) { el.innerHTML = cached; return }
  const run = async () => {
    if (GEN.get(el) !== gen || !el.isConnected) return
    if (!el.firstChild) el.innerHTML = '<span class="zpreview-empty">Loading diagram…</span>'
    try {
      const mermaid = await mermaidReady()
      const { svg } = await mermaid.render('zmd-mermaid-' + (++mermaidSeq), src)
      if (svgCache.size > 100) svgCache.clear()
      svgCache.set(key, svg)
      if (GEN.get(el) === gen) el.innerHTML = svg
    } catch (e) {
      if (GEN.get(el) !== gen) return
      el.innerHTML = ''
      const err = document.createElement('span')
      err.className = 'zmath-error'
      err.textContent = 'Diagram error: ' + String(e.message || e).split('\n')[0]
      el.append(err)
      document.querySelectorAll('[id^="dzmd-mermaid-"]').forEach((n) => n.remove())
    }
  }
  if (el.firstChild && el.querySelector('svg')) {
    // durante la scrittura aspetta una pausa
    PENDING.set(el, setTimeout(() => enqueueMermaid(el, run), 250))
  } else {
    if (!el.firstChild) el.innerHTML = '<span class="zpreview-empty">Loading diagram…</span>'
    whenVisible(el, () => enqueueMermaid(el, run), null, { background: false })
  }
}

// Disegna subito tutto ciò che aspetta di entrare nello schermo: formule e
// diagrammi. Serve prima di stampare.
export async function renderAll() {
  flush()
  for (const el of [...waiting]) {
    waiting.delete(el)
    const fn = lazy.get(el)
    lazy.delete(el)
    observer.unobserve(el)
    if (fn && el.isConnected) fn()
  }
  const runs = [...mermaidQueue].filter(([el]) => el.isConnected).map(([, run]) => run)
  mermaidQueue.clear()
  await Promise.all(runs.map((run) => run()))
}

// Riempie `el` con l'anteprima del tipo indicato.
export function renderPreview(kind, src, el) {
  if (kind === 'math') {
    el.innerHTML = src.trim() ? renderMath(src, true) : '<span class="zpreview-empty">Empty formula</span>'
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
